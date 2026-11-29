'use client';

// The Generated code view. Everything here happens in the browser from data already read: choosing a
// language, copying and downloading send no request.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { RunExport } from '../../../shared/contract/export';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import type { VerificationSummary } from '../../../shared/contract/verification-summary';
import {
  ACCURACY_STATEMENT,
  accuracyText,
  ARTIFACT_STATEMENT,
  bundleFilename,
  createBundle,
  parityStatement,
  type ModelDescription,
} from '../../codegen/bundle';
import { generateAll, identifyModel } from '../../codegen/generate';
import { generateAllQuote, identifyQuoteModel } from '../../codegen/quote/generate';
import { highlight } from '../../codegen/highlight';
import { codeSubject, type ModelChoice } from '../../codegen/subject';
import { LANGUAGE_INFO, LANGUAGES, type CodegenErrorCode, type GeneratedSource, type Language } from '../../codegen/types';
import { saveFile } from '../../download';
import { shortId } from '../../format';
import { verdictOf, type CandidateView } from '../../run/view-model';
import { Chip, CopyButton, Empty, Icon, Notice } from '../common';
import { ExportButton } from './export-button';
import { VerdictNotice, verdictText } from './verification';

const FAILURES: Readonly<Record<CodegenErrorCode, { title: string; detail: string }>> = {
  INVALID_MODEL: {
    title: 'This model is not valid, so no code is generated',
    detail: 'It does not satisfy the rule language. No other model is used in its place.',
  },
  MODEL_IDENTITY_MISMATCH: {
    title: 'The model does not match its recorded identity, so no code is generated',
    detail: 'Its SHA-256 differs from the hash recorded for it. No other model is used in its place.',
  },
  UNSUPPORTED_CONSTRUCT: {
    title: 'This model cannot be translated',
    detail: 'It holds a construct the generator does not support. No partial or simplified code is produced.',
  },
};

function Failure({ code }: Readonly<{ code: CodegenErrorCode }>) {
  return (
    <div data-codegen-failure={code}>
      <Notice tone="danger" title={FAILURES[code].title} role="alert">
        <p>{FAILURES[code].detail}</p>
        <p className="support">
          Code <code>{code}</code>
        </p>
      </Notice>
    </div>
  );
}

function CodeViewer({ file }: Readonly<{ file: GeneratedSource }>) {
  const lines = useMemo(() => highlight(file.source, file.language), [file]);
  return (
    <pre
      className="code source"
      tabIndex={0}
      aria-label={`${LANGUAGE_INFO[file.language].label} source, ${file.filename}`}
    >
      <code>
        {lines.map((tokens, line) => (
          <span key={line} className="source-line">
            {tokens.map((token, index) =>
              token.kind === 'plain' ? (
                token.text
              ) : (
                <span key={index} className={`tok-${token.kind}`}>
                  {token.text}
                </span>
              ),
            )}
            {'\n'}
          </span>
        ))}
      </code>
    </pre>
  );
}

function Source({ files, description }: Readonly<{ files: readonly GeneratedSource[]; description: ModelDescription }>) {
  const [language, setLanguage] = useState<Language>('csharp');
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);
  const file = files.find((entry) => entry.language === language);
  if (!file) return null;
  const info = LANGUAGE_INFO[language];

  const save = (filename: string, content: () => Blob) => {
    try {
      saveFile(filename, content());
      setSaved({ ok: true, text: `Download of ${filename} started.` });
    } catch {
      setSaved({ ok: false, text: `The download of ${filename} failed. Copy the source instead.` });
    }
  };

  return (
    <section aria-labelledby="source-heading">
      <h3 id="source-heading">Source</h3>
      <fieldset className="languages">
        <legend>Language</legend>
        <div className="filters">
          {LANGUAGES.map((option) => (
            <label key={option} className="filter">
              <input
                type="radio"
                name="source-language"
                value={option}
                checked={language === option}
                onChange={() => {
                  setLanguage(option);
                  setSaved(null);
                }}
              />
              <span>{LANGUAGE_INFO[option].label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="code-head">
        <p className="source-file">
          <code className="wrap">{file.filename}</code> <span className="muted">{info.runtime}</span>
        </p>
        <div className="buttons">
          <CopyButton key={language} text={file.source} label={`Copy ${info.label} source`} />
          <button
            type="button"
            className="button quiet"
            onClick={() => {
              save(file.filename, () => new Blob([file.source], { type: file.mimeType }));
            }}
          >
            <Icon name="download" />
            Download {file.filename}
          </button>
        </div>
      </div>
      <CodeViewer file={file} />
      <div className="buttons">
        <button
          type="button"
          className="button primary"
          onClick={() => {
            save(bundleFilename(file.modelHash), () => new Blob([createBundle(description, files)], { type: 'application/zip' }));
          }}
        >
          <Icon name="download" />
          Download all four (ZIP)
        </button>
      </div>
      <p role="status" className={saved && !saved.ok ? 'text-danger' : 'muted'}>
        {saved?.text ?? ''}
      </p>
    </section>
  );
}

/** Confirms the model's identity, then translates it into all four languages. */
function useSources(choice: ModelChoice | null) {
  const [held, setHeld] = useState<{ key: string; result: Translation } | null>(null);
  const key = choice ? `${choice.modelHash}:${JSON.stringify(choice.model)}` : null;
  useEffect(() => {
    if (!choice || key === null) return;
    let live = true;
    translate(choice).then(
      (result) => {
        if (live) setHeld({ key, result });
      },
      // Web Crypto is missing only outside a secure context. Without it identity cannot be shown.
      () => {
        if (live) setHeld({ key, result: { ok: false, code: 'MODEL_IDENTITY_MISMATCH' } });
      },
    );
    return () => {
      live = false;
    };
    // `key` covers both the model and its hash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const translated = held && held.key === key ? held.result : null;
  return useMemo(() => {
    if (translated === null) return { state: 'checking' } as const;
    return translated.ok
      ? ({ state: 'ready', files: translated.files } as const)
      : ({ state: 'failed', code: translated.code } as const);
  }, [translated]);
}

type Translation = ReturnType<typeof generateAll>;

/** Confirms the identity first, in the model's own rule language, then translates it. */
async function translate(choice: ModelChoice): Promise<Translation> {
  if (choice.domain) {
    const identity = await identifyQuoteModel(choice.model, choice.domain, choice.modelHash);
    return identity.ok ? generateAllQuote(identity) : identity;
  }
  const identity = await identifyModel(choice.model, choice.modelHash);
  return identity.ok ? generateAll(identity) : identity;
}

function Generated({
  choice,
  description,
  children,
}: Readonly<{ choice: ModelChoice; description: ModelDescription; children: ReactNode }>) {
  const sources = useSources(choice);
  if (sources.state === 'checking') return <p role="status">Checking the model’s identity…</p>;
  if (sources.state === 'failed') return <Failure code={sources.code} />;
  return (
    <>
      <section aria-labelledby="code-model-heading">
        <h3 id="code-model-heading">Model</h3>
        <p className="badges">
          {description.kind === 'frozen' ? (
            <Chip tone="info" icon="check">
              Frozen model
            </Chip>
          ) : (
            <Chip tone="warning">Unverified candidate, never frozen</Chip>
          )}
          <Chip tone="info" icon="info">
            Inferred from behavior, not the original source code
          </Chip>
        </p>
        {children}
        <dl className="inline-list">
          <dt>Model hash (SHA-256)</dt>
          <dd className="mono wrap">{choice.modelHash}</dd>
          <dt>Behavioral accuracy</dt>
          <dd>{accuracyText(description.verification)}</dd>
          <dt>Valid holdout comparisons</dt>
          <dd>{description.verification?.valid ?? 'none apply to this model'}</dd>
        </dl>
      </section>
      <Source files={sources.files} description={description} />
      <section aria-labelledby="checked-heading">
        <h3 id="checked-heading">What has and has not been checked</h3>
        <dl className="inline-list">
          <dt>The generator</dt>
          <dd>{parityStatement(description.domain)}</dd>
          <dt>This file</dt>
          <dd>{ARTIFACT_STATEMENT}</dd>
          <dt>The reconstruction</dt>
          <dd>{ACCURACY_STATEMENT}</dd>
        </dl>
      </section>
    </>
  );
}

export function GeneratedCode({
  snapshot,
  report,
  reportState,
  summary,
  candidates,
}: Readonly<{
  snapshot: RunSnapshot;
  report: RunExport | null;
  reportState: 'idle' | 'loading' | 'ready' | 'error';
  summary: VerificationSummary | null;
  candidates: readonly CandidateView[];
}>) {
  const subject = codeSubject(snapshot, report, reportState);
  const [chosen, setChosen] = useState<string | null>(null);

  const body = (): ReactNode => {
    switch (subject.state) {
      case 'running':
        return (
          <Empty title="Source code is generated when the run has finished">
            <p>It is made from the final model and shown with that model’s verification result.</p>
          </Empty>
        );
      case 'loading':
        return <p role="status">Reading the models of this run…</p>;
      case 'unavailable':
        return (
          <Empty title="The models of this run cannot be read, so no code is generated">
            <p>No model was frozen in the run’s record, and the export that lists candidates is unavailable.</p>
          </Empty>
        );
      case 'no-model':
        return (
          <Empty title="No valid model exists, so there is no code to generate">
            <p>This run froze no model and recorded no candidate.</p>
          </Empty>
        );
      case 'unsupported-language':
        return (
          <Empty title="Source code generation is not available for this application">
            <p>
              Its model uses the general rule language, and the inputs of this application are not known to this page, so
              no function can be typed for it.
            </p>
          </Empty>
        );
      case 'inconsistent':
        return <Failure code="MODEL_IDENTITY_MISMATCH" />;
      case 'frozen': {
        const verdict = verdictText(verdictOf(snapshot.status, summary), summary);
        return (
          <Generated
            key={subject.modelHash}
            choice={subject}
            description={{
              modelHash: subject.modelHash,
              kind: 'frozen',
              verdict: verdict.title,
              verification: summary,
              ...(subject.domain ? { domain: subject.domain } : {}),
            }}
          >
            <VerdictNotice snapshot={snapshot} summary={summary} />
          </Generated>
        );
      }
      case 'candidates': {
        const selected = subject.candidates.find((entry) => entry.candidateId === chosen) ?? null;
        const name = (id: string) => candidates.find((entry) => entry.candidateId === id)?.name ?? shortId(id);
        return (
          <>
            <section aria-labelledby="candidate-choice-heading">
              <h3 id="candidate-choice-heading">No model was frozen</h3>
              <Notice tone="warning" title="Nothing here was independently verified">
                <p>
                  You may generate code from a candidate the run proposed. No candidate is chosen for you, and none of
                  them was tested on unseen inputs.
                </p>
              </Notice>
              <label className="candidate-select">
                Candidate model
                <select
                  value={chosen ?? ''}
                  onChange={(event) => {
                    setChosen(event.target.value || null);
                  }}
                >
                  <option value="">Choose a candidate…</option>
                  {subject.candidates.map((entry) => (
                    <option key={entry.candidateId} value={entry.candidateId}>
                      {name(entry.candidateId)} (unverified)
                    </option>
                  ))}
                </select>
              </label>
            </section>
            {selected ? (
              <Generated
                key={selected.candidateId}
                choice={selected}
                description={{
                  modelHash: selected.modelHash,
                  ...(selected.domain ? { domain: selected.domain } : {}),
                  kind: 'candidate',
                  verdict: 'Not verified: this candidate was never frozen',
                  verification: null,
                }}
              >
                <Notice tone="warning" title="Unverified candidate: not frozen, no independent verification" />
              </Generated>
            ) : null}
          </>
        );
      }
    }
  };

  return (
    <div className="stack">
      <p className="muted">
        Portable source in C#, TypeScript, Python and Java, translated from the inferred rule model by ordinary code. No
        AI call is made.
      </p>
      {body()}
      {snapshot.limitations.length > 0 && subject.state !== 'running' ? (
        <section aria-labelledby="code-limits-heading">
          <h3 id="code-limits-heading">Known limitations of this run</h3>
          <ul>
            {snapshot.limitations.map((text, index) => (
              <li key={index}>{text}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {subject.state === 'running' ? null : (
        <section aria-labelledby="code-evidence-heading">
          <h3 id="code-evidence-heading">Evidence export</h3>
          <ExportButton runId={snapshot.runId} finished />
        </section>
      )}
    </div>
  );
}
