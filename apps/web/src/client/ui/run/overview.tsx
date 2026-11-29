import Link from 'next/link';
import type { RunExport } from '../../../shared/contract/export';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import type { VerificationSummary } from '../../../shared/contract/verification-summary';
import { DOCUMENTED_LIMITS } from '../../limits';
import { explainRunError } from '../../api/errors';
import { formatCount, formatDateTime } from '../../format';
import { ruleCount } from '../../run/rules-text';
import { isTerminal } from '../../run/status';
import type { CandidateView, CounterexampleView, EvidenceRow } from '../../run/view-model';
import { ExternalLink, Problem } from '../common';
import { ExportButton } from './export-button';
import { VerdictNotice } from './verification';

export type TabId = 'overview' | 'evidence' | 'models' | 'verification' | 'code' | 'compare' | 'activity';

function Limits({ report }: Readonly<{ report: RunExport | null }>) {
  const limits = report?.limits ?? DOCUMENTED_LIMITS;
  return (
    <section aria-labelledby="run-limits-heading">
      <h3 id="run-limits-heading">{report ? 'Effective limits of this run' : 'Documented limits'}</h3>
      {report ? null : (
        <p className="muted">
          These are the documented values. The limits in force are stated by the export when the run has finished.
        </p>
      )}
      <dl className="inline-list">
        <dt>Model calls, repairs included</dt>
        <dd>{limits.modelCalls}</dd>
        <dt>Reported tokens</dt>
        <dd>{formatCount(limits.reportedTokens)}</dd>
        <dt>Target attempts</dt>
        <dd>
          {limits.targetAttempts}, of which {limits.holdoutAttempts} for verification
        </dd>
        <dt>Rounds</dt>
        <dd>{limits.refinementRounds}</dd>
        <dt>Duration</dt>
        <dd>{limits.durationMs / 1_000} seconds</dd>
        <dt>Manual comparisons</dt>
        <dd>{limits.manualComparisons}</dd>
      </dl>
    </section>
  );
}

export function Overview({
  snapshot,
  report,
  summary,
  candidates,
  rows,
  counterexamples,
  openTarget,
  expiresAt,
  onSelect,
}: Readonly<{
  snapshot: RunSnapshot;
  report: RunExport | null;
  summary: VerificationSummary | null;
  candidates: readonly CandidateView[];
  rows: readonly EvidenceRow[];
  counterexamples: readonly CounterexampleView[];
  /** The challenge link, only while this page still holds it. */
  openTarget: string | null;
  expiresAt: string | null;
  onSelect: (tab: TabId) => void;
}>) {
  const finished = isTerminal(snapshot.status);
  const training = rows.filter((row) => row.phase === 'TRAIN').length;
  const challenged = new Set(counterexamples.map((entry) => entry.candidateId)).size;
  const frozen = snapshot.frozenModel;
  const error = snapshot.errorCode === null ? null : explainRunError(snapshot.errorCode);

  return (
    <div className="stack">
      {error ? (
        <Problem explanation={error} tone={snapshot.status === 'FAILED' ? 'danger' : 'warning'}>
          {finished ? <p>Whatever was recorded before the end is kept below and in the export.</p> : null}
        </Problem>
      ) : null}
      {report && !report.reportAvailable ? (
        <p>This run ended without writing its report. Its export holds the stored evidence only.</p>
      ) : null}
      <VerdictNotice snapshot={snapshot} summary={summary} />

      <section aria-labelledby="answers-heading">
        <h3 id="answers-heading">{finished ? 'Result' : 'So far'}</h3>
        <dl className="answers">
          <div>
            <dt>What was discovered?</dt>
            <dd>
              {frozen
                ? `A frozen rule model with ${ruleCount(frozen)} ${ruleCount(frozen) === 1 ? 'rule' : 'rules'}, inferred from behavior.`
                : candidates.length > 0
                  ? `${candidates.length} candidate ${candidates.length === 1 ? 'model' : 'models'}; none is frozen.`
                  : finished
                    ? 'No rule model.'
                    : 'No rule model yet.'}
              {frozen || candidates.length > 0 ? (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    onSelect('models');
                  }}
                >
                  Inspect the rules
                </button>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Which evidence supports it?</dt>
            <dd>
              {snapshot.validTrainingObservations} valid training observations
              {rows.length > 0 ? ` (${training} training records read)` : ''}.
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onSelect('evidence');
                }}
              >
                Inspect the evidence
              </button>
            </dd>
          </div>
          <div>
            <dt>Which hypotheses were challenged?</dt>
            <dd>
              {snapshot.candidateCount === 0
                ? finished
                  ? 'No hypothesis was formed, so none was challenged.'
                  : 'No hypothesis has been formed yet.'
                : snapshot.counterexampleCount === 0
                ? finished
                  ? 'No counterexample was recorded. That is not proof of correctness.'
                  : 'No counterexample has been recorded.'
                : `${snapshot.counterexampleCount} ${snapshot.counterexampleCount === 1 ? 'counterexample' : 'counterexamples'}${challenged > 0 ? ` against ${challenged} ${challenged === 1 ? 'candidate' : 'candidates'}` : ''}.`}
              {report?.challenges.length
                ? ` Recorded challenges: ${report.challenges.length}, with ${report.challenges.reduce((sum, entry) => sum + entry.freshProbes, 0)} new probes.`
                : ''}
            </dd>
          </div>
          <div>
            <dt>What did verification establish?</dt>
            <dd>
              {summary && summary.accuracy !== null
                ? `${summary.passed} of ${summary.valid} sampled independent comparisons agreed exactly.`
                : 'Nothing measured.'}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onSelect('verification');
                }}
              >
                Verification details
              </button>
            </dd>
          </div>
          <div>
            <dt>What remains uncertain?</dt>
            <dd>
              <ul>
                {snapshot.limitations.map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="actions-heading">
        <h3 id="actions-heading">Actions</h3>
        <div className="buttons">
          {finished && frozen ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                onSelect('compare');
              }}
            >
              Compare your own input
            </button>
          ) : null}
          <Link className="button" href="/">
            Start a new challenge
          </Link>
        </div>
        <ExportButton runId={snapshot.runId} finished={finished} />
        {openTarget ? (
          <p>
            <ExternalLink href={openTarget}>Open this run’s target</ExternalLink>{' '}
            <span className="muted">
              Available only while this page holds the link.{expiresAt ? ` It expires ${formatDateTime(expiresAt)}.` : ''}
            </span>
          </p>
        ) : (
          <p className="muted">The challenge link is not stored, so only the redacted address is shown.</p>
        )}
      </section>

      <Limits report={report} />
      <p className="muted">
        Created {formatDateTime(snapshot.createdAt)}. Stored runs expire about 24 hours after creation.
      </p>
    </div>
  );
}
