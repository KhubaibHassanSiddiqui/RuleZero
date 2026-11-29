import type { RunExport } from '../../../shared/contract/export';
import { isQuoteModel, type AnyModel } from '../../../shared/contract/any-domain';
import { listingAt, type TargetListing } from '../../../shared/target-catalog';
import { inputLine, moneyLike, priceText } from '../../run/presentation';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import { shortId } from '../../format';
import {
  describeModel,
  describeQuoteModel,
  EVALUATION_ORDER,
  modelJson,
  QUOTE_EVALUATION_ORDER,
  type RuleLine,
} from '../../run/rules-text';
import { isTerminal } from '../../run/status';
import type { CandidateView, CounterexampleView, EvidenceRow } from '../../run/view-model';
import { Chip, CopyButton, Empty, Notice, TableRegion } from '../common';

function RuleLines({ title, lines }: Readonly<{ title: string; lines: readonly RuleLine[] }>) {
  return (
    <>
      <h5>{title}</h5>
      {lines.length === 0 ? (
        <p className="muted">None.</p>
      ) : (
        <ul className="rules">
          {lines.map((line) => (
            <li key={line.id}>
              <code>{line.id}</code>
              <span>
                {line.condition}: {line.effect}.
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The sentences and the JSON they were made from, side by side where there is room. */
export function Rules({
  model,
  name,
  listing,
}: Readonly<{ model: AnyModel; name: string; listing?: TargetListing | undefined }>) {
  const json = modelJson(model);
  return (
    <div className="rule-view">
      <div>
        <p>
          <Chip tone="info" icon="info">
            Inferred from behavior, not observed code
          </Chip>
        </p>
        {isQuoteModel(model) ? (
          <>
            <RuleLines title="Charges" lines={describeQuoteModel(model, listing).charges} />
            <RuleLines title="Percentage adjustments" lines={describeQuoteModel(model, listing).adjustments} />
          </>
        ) : (
          <>
            <RuleLines title="Discount rules" lines={describeModel(model).discounts} />
            <RuleLines title="Surcharge rules" lines={describeModel(model).surcharges} />
            <p>{describeModel(model).cap}</p>
          </>
        )}
        <details>
          <summary>How these rules are applied</summary>
          <ol>
            {(isQuoteModel(model) ? QUOTE_EVALUATION_ORDER : EVALUATION_ORDER).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </details>
      </div>
      <div>
        <div className="code-head">
          <h5>Rule model JSON</h5>
          <CopyButton text={json} label={`Copy JSON of ${name}`} />
        </div>
        <pre className="code" tabIndex={0} aria-label={`Rule model JSON of ${name}`}>
          {json}
        </pre>
      </div>
    </div>
  );
}

function Counterexample({
  entry,
  rows,
}: Readonly<{ entry: CounterexampleView; rows: ReadonlyMap<string, EvidenceRow> }>) {
  const row = rows.get(entry.observationId);
  return (
    <li className="counterexample">
      <p>
        {row ? (
          <span className="mono">{inputLine(row.input)}</span>
        ) : (
          <span className="muted">The input is not among the records read.</span>
        )}
      </p>
      <p>
        Predicted <strong>{moneyLike(row?.input)(entry.predictedCents)}</strong> · the target showed{' '}
        <strong>{moneyLike(row?.input)(entry.actualCents)}</strong>
      </p>
      <p className="muted">
        Evidence <code>{shortId(entry.observationId)}</code>
      </p>
    </li>
  );
}

function CandidateBadges({ candidate, finished }: Readonly<{ candidate: CandidateView; finished: boolean }>) {
  return (
    <span className="badges">
      {candidate.frozen ? (
        <Chip tone="info" icon="check">
          Frozen
        </Chip>
      ) : null}
      {candidate.adjustedByCode ? <Chip tone="warning">Thresholds moved by code, not by an agent</Chip> : null}
      {candidate.highestFit ? <Chip>{finished ? 'Highest training fit' : 'Highest training fit so far'}</Chip> : null}
      {candidate.counterexamples.length > 0 ? (
        <Chip tone="warning">
          Challenged: {candidate.counterexamples.length}{' '}
          {candidate.counterexamples.length === 1 ? 'counterexample' : 'counterexamples'}
        </Chip>
      ) : null}
      {candidate.challenges.some((entry) => entry.outcome === 'NO_COUNTEREXAMPLE') ? (
        <Chip>A challenge found no counterexample</Chip>
      ) : null}
      {candidate.challenges.some((entry) => entry.outcome === 'INCONCLUSIVE') ? (
        <Chip tone="warning">A challenge was inconclusive</Chip>
      ) : null}
      {candidate.revisedFrom.length > 0 ? <Chip>Revised (recorded)</Chip> : null}
      {candidate.revisionOf.length > 0 ? <Chip>Recorded revision</Chip> : null}
      {candidate.revisionOf.length === 0 && candidate.afterCounterexample ? (
        <Chip>New after a counterexample</Chip>
      ) : null}
    </span>
  );
}

export function Models({
  snapshot,
  report,
  candidates,
  rows,
}: Readonly<{
  snapshot: RunSnapshot;
  report: RunExport | null;
  candidates: readonly CandidateView[];
  rows: readonly EvidenceRow[];
}>) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const names = new Map(candidates.map((candidate) => [candidate.candidateId, candidate.name]));
  const name = (id: string) => names.get(id) ?? shortId(id);
  const frozen = snapshot.frozenModel ?? report?.frozen?.model ?? null;
  const hash = snapshot.modelHash ?? report?.frozen?.modelHash ?? null;
  const finished = isTerminal(snapshot.status);

  return (
    <div className="stack">
      <section aria-labelledby="frozen-heading">
        <h3 id="frozen-heading">Frozen model</h3>
        {frozen ? (
          <>
            <dl className="inline-list">
              <dt>Model hash (SHA-256)</dt>
              <dd className="mono wrap">{hash ?? 'not recorded'}</dd>
              {report?.frozen?.trainingFit ? (
                <>
                  <dt>Training fit</dt>
                  <dd>
                    {report.frozen.trainingFit.matches} of {report.frozen.trainingFit.total}
                  </dd>
                </>
              ) : null}
            </dl>
            {report?.frozen?.statement ? <Notice tone="info" title={report.frozen.statement} /> : null}
            <Rules model={frozen} name="the frozen model" listing={listingAt(snapshot.targetUrl)} />
          </>
        ) : (
          <Empty title={finished ? 'No model was frozen' : 'No model is frozen yet'} />
        )}
      </section>

      <section aria-labelledby="candidates-heading">
        <h3 id="candidates-heading">Candidate models</h3>
        {candidates.length === 0 ? (
          <Empty title={finished ? 'No candidate was recorded' : 'No candidate yet'}>
            {finished ? null : <p>Candidates appear when the Hypothesis agent’s proposals have been scored.</p>}
          </Empty>
        ) : (
          <>
            <p className="muted">
              Fit is the number of training observations reproduced exactly. Scores recorded at different times can rest
              on different amounts of evidence. A model is not rejected because another scored higher.
            </p>
            <TableRegion label="Candidate comparison table">
              <table>
                <caption className="visually-hidden">Candidate models and their latest recorded scores</caption>
                <thead>
                  <tr>
                    <th scope="col">Candidate</th>
                    <th scope="col">Round</th>
                    <th scope="col">Training fit</th>
                    <th scope="col">Total residual</th>
                    <th scope="col">Complexity</th>
                    <th scope="col">Evidence cited</th>
                    <th scope="col">Recorded status</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((candidate) => (
                    <tr key={candidate.candidateId}>
                      <th scope="row">
                        <a href={`#candidate-${candidate.candidateId}`}>{candidate.name}</a>
                      </th>
                      <td>{candidate.round ?? 'unknown'}</td>
                      <td className="number">
                        {candidate.score ? `${candidate.score.matches} of ${candidate.score.total}` : 'not recorded'}
                      </td>
                      <td className="number">
                        {candidate.score ? moneyLike(rows[0]?.input)(candidate.score.totalResidualCents) : 'not recorded'}
                      </td>
                      <td className="number">{candidate.score?.complexity ?? 'not recorded'}</td>
                      <td className="number">{candidate.score?.evidenceIds.length ?? 'not recorded'}</td>
                      <td>
                        <CandidateBadges candidate={candidate} finished={finished} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
            {candidates.map((candidate) => (
              <article key={candidate.candidateId} id={`candidate-${candidate.candidateId}`} className="candidate">
                <h4>
                  {candidate.name} <span className="muted mono">{shortId(candidate.candidateId)}</span>
                </h4>
                <CandidateBadges candidate={candidate} finished={finished} />
                <details open={candidate.frozen && !frozen}>
                  <summary>Rules and JSON</summary>
                  <Rules model={candidate.model} name={candidate.name} listing={listingAt(snapshot.targetUrl)} />
                </details>
                {candidate.score && candidate.score.evidenceIds.length > 0 ? (
                  <details>
                    <summary>Evidence cited ({candidate.score.evidenceIds.length})</summary>
                    <ul className="id-list">
                      {candidate.score.evidenceIds.map((id) => {
                        const row = byId.get(id);
                        return (
                          <li key={id}>
                            <code>{shortId(id)}</code>{' '}
                            {row ? (
                              <span className="mono">
                                {inputLine(row.input)} →{' '}
                                {row.actualCents === null ? 'no price' : priceText(row.actualCents, row.input)}
                              </span>
                            ) : (
                              <span className="muted">record not read</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                ) : null}
                {candidate.limitations === null ? (
                  <p className="muted">Agent-stated limitations come from the export.</p>
                ) : candidate.limitations.length > 0 ? (
                  <>
                    <h5>Limitations stated by the agent (unverified)</h5>
                    <ul>
                      {candidate.limitations.map((text, index) => (
                        <li key={index}>{text}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {candidate.counterexamples.length > 0 ? (
                  <>
                    <h5>Counterexamples to {candidate.name}</h5>
                    <ul className="counterexamples">
                      {candidate.counterexamples.map((entry) => (
                        <Counterexample key={entry.observationId} entry={entry} rows={byId} />
                      ))}
                    </ul>
                  </>
                ) : null}
              </article>
            ))}
          </>
        )}
      </section>

      <section aria-labelledby="revisions-heading">
        <h3 id="revisions-heading">Recorded revisions</h3>
        {!report ? (
          <p className="muted">
            Revision records come from the export, available once the run has finished. Until then, a candidate marked
            “New after a counterexample” is only that: it is not a recorded revision.
          </p>
        ) : !report.reportAvailable ? (
          <p>This run ended without writing its report, so revision records are not available.</p>
        ) : report.revisions.length === 0 ? (
          <p>No revision was recorded.</p>
        ) : (
          <TableRegion label="Revision table">
            <table>
              <caption className="visually-hidden">Recorded revisions with fit before and after</caption>
              <thead>
                <tr>
                  <th scope="col">Round</th>
                  <th scope="col">From</th>
                  <th scope="col">New candidates</th>
                  <th scope="col">Open mismatches</th>
                  <th scope="col">Fit before</th>
                  <th scope="col">Fit after</th>
                </tr>
              </thead>
              <tbody>
                {report.revisions.map((revision) => (
                  <tr key={`${revision.round}-${revision.fromCandidateId}`}>
                    <td>{revision.round}</td>
                    <th scope="row">{name(revision.fromCandidateId)}</th>
                    <td>{revision.newCandidateIds.map(name).join(', ') || 'none'}</td>
                    <td className="number">{revision.openMismatches}</td>
                    <td className="number">
                      {revision.fitBefore.matches} of {revision.fitBefore.total}
                    </td>
                    <td className="number">
                      {revision.fitAfter.matches} of {revision.fitAfter.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>
    </div>
  );
}
