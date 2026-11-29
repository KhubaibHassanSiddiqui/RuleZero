import type { RunExport } from '../../../shared/contract/export';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import {
  LOW_MATCH_BELOW,
  MIN_SUFFICIENT_COMPARISONS,
  type VerificationSummary,
} from '../../../shared/contract/verification-summary';
import { formatCents, formatMeanCents, formatShare, shortId } from '../../format';
import { combinationsOf, differenceText, formatUnits, inputCells, priceText } from '../../run/presentation';
import { listingAt } from '../../../shared/target-catalog';
import type { Tone } from '../../run/status';
import { verdictOf, type VerdictKind } from '../../run/view-model';
import { Empty, Notice, TableRegion } from '../common';

export function verdictText(kind: VerdictKind, summary: VerificationSummary | null): { tone: Tone; title: string; detail: string } {
  const score = summary ? `${summary.passed} of ${summary.valid}` : '';
  switch (kind) {
    case 'not-started':
      return {
        tone: 'neutral',
        title: 'Verification has not started',
        detail: 'It begins after a model has been frozen.',
      };
    case 'in-progress':
      return {
        tone: 'info',
        title: 'Verification in progress',
        detail: 'These figures are partial and are not a result yet.',
      };
    case 'none':
      return {
        tone: 'warning',
        title: 'Not verified',
        detail: 'The run ended without any independent comparison. Nothing here shows how well a model matches.',
      };
    case 'no-valid':
      return {
        tone: 'warning',
        title: 'No valid comparison: accuracy is unknown',
        detail: 'Every attempted comparison failed at the target. This is not an accuracy of 0%.',
      };
    case 'insufficient':
      return {
        tone: 'warning',
        title: 'Insufficient evidence',
        detail: `${score} sampled comparisons agreed, but fewer than ${MIN_SUFFICIENT_COMPARISONS} were valid.`,
      };
    case 'low-match':
      return {
        tone: 'danger',
        title: 'Low match: not a verified reconstruction',
        detail: `Only ${score} sampled comparisons agreed exactly, below the ${LOW_MATCH_BELOW * 100}% threshold.`,
      };
    case 'incomplete-agreement':
      return {
        tone: 'warning',
        title: 'High agreement in an incomplete run',
        detail: `${score} sampled comparisons agreed exactly, but the run did not finish all of its work.`,
      };
    case 'agreed-on-sample':
      return {
        tone: 'success',
        title: 'Agreement on the sampled inputs',
        detail: `${score} independent comparisons agreed exactly. Sampled agreement does not prove the model equals the target.`,
      };
  }
}

export function VerdictNotice({ snapshot, summary }: Readonly<{ snapshot: RunSnapshot; summary: VerificationSummary | null }>) {
  const kind = verdictOf(snapshot.status, summary);
  const shown = verdictText(kind, summary);
  return (
    <div data-verdict={kind}>
      <Notice tone={shown.tone} title={shown.title}>
        <p>{shown.detail}</p>
      </Notice>
    </div>
  );
}

/** Drawn only from recorded counts, with the same numbers in the table below it. */
function OutcomeBar({ summary }: Readonly<{ summary: VerificationSummary }>) {
  const parts = [
    { label: 'Exact', value: summary.passed, className: 'bar-pass' },
    { label: 'Different', value: summary.failed, className: 'bar-fail' },
    { label: 'Target errors', value: summary.targetErrors, className: 'bar-error' },
  ].filter((part) => part.value > 0);
  if (parts.length === 0) return null;
  return (
    <div
      className="bar"
      role="img"
      aria-label={`Attempted comparisons: ${parts.map((part) => `${part.value} ${part.label.toLowerCase()}`).join(', ')}`}
    >
      {parts.map((part) => (
        <span key={part.label} className={part.className} style={{ flexGrow: part.value }}>
          {part.value}
        </span>
      ))}
    </div>
  );
}

export function Verification({
  snapshot,
  report,
  summary,
}: Readonly<{ snapshot: RunSnapshot; report: RunExport | null; summary: VerificationSummary | null }>) {
  const detail = report?.verification ?? null;
  const frozen = snapshot.frozenModel !== null;
  const listing = listingAt(snapshot.targetUrl);
  return (
    <div className="stack">
      <VerdictNotice snapshot={snapshot} summary={summary} />

      <section aria-labelledby="protocol-heading">
        <h3 id="protocol-heading">Which rules were tested</h3>
        {frozen ? (
          <>
            <p className="mono wrap">{snapshot.modelHash ?? 'hash not recorded'}</p>
            <p>
              The rules were frozen under this fingerprint (SHA-256) before any test input was chosen. The test inputs were
              never used to learn the rules, and no agent saw them.
            </p>
          </>
        ) : (
          <p>No model has been frozen, so there is nothing to verify.</p>
        )}
      </section>

      {summary ? (
        <section aria-labelledby="figures-heading">
          <h3 id="figures-heading">Results</h3>
          <p className="score">
            {summary.accuracy === null ? (
              <>Exact-match accuracy: not measured</>
            ) : (
              <>
                Exact match: <strong>{summary.passed}</strong> of <strong>{summary.valid}</strong> valid comparisons (
                {formatShare(summary.passed, summary.valid)})
              </>
            )}
          </p>
          <OutcomeBar summary={summary} />
          <TableRegion label="Verification figures table">
            <table className="figures">
              <caption className="visually-hidden">Verification figures</caption>
              <tbody>
                <tr>
                  <th scope="row">Attempted</th>
                  <td>{summary.attempted}</td>
                </tr>
                <tr>
                  <th scope="row">Valid (target returned a price)</th>
                  <td>{summary.valid}</td>
                </tr>
                <tr>
                  <th scope="row">Exact</th>
                  <td>{summary.passed}</td>
                </tr>
                <tr>
                  <th scope="row">Different</th>
                  <td>{summary.failed}</td>
                </tr>
                <tr>
                  <th scope="row">Target errors</th>
                  <td>{summary.targetErrors}</td>
                </tr>
                <tr>
                  <th scope="row">Missing (planned, never attempted)</th>
                  <td>{detail?.missing ?? 'not recorded'}</td>
                </tr>
                <tr>
                  <th scope="row">Mean absolute error</th>
                  <td>{summary.maeCents === null
                      ? 'not measured'
                      : listing
                        ? `${listing.currency} ${summary.maeCents.toFixed(2)}`
                        : formatMeanCents(summary.maeCents)}</td>
                </tr>
                <tr>
                  <th scope="row">Largest error</th>
                  <td>{summary.maxErrorCents === null
                      ? 'not measured'
                      : listing
                        ? formatUnits(summary.maxErrorCents, listing.currency)
                        : formatCents(summary.maxErrorCents)}</td>
                </tr>
                <tr>
                  <th scope="row">Category combinations covered</th>
                  <td>
                    {summary.coverage.categoryCombinations} of {listing ? combinationsOf(listing) : 8}
                  </td>
                </tr>
                {listing ? null : (
                  <tr>
                    <th scope="row">Amounts covered</th>
                    <td>
                      {summary.coverage.minAmountCents === null || summary.coverage.maxAmountCents === null
                        ? 'none'
                        : `${formatCents(summary.coverage.minAmountCents)} to ${formatCents(summary.coverage.maxAmountCents)}`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableRegion>
        </section>
      ) : (
        <Empty title="No independent comparison is recorded" />
      )}

      <section aria-labelledby="sampling-heading">
        <h3 id="sampling-heading">Sampling and differences</h3>
        {!report ? (
          <p className="muted">
            The sampling distribution, seed and differences come from the export, available once the run has finished.
          </p>
        ) : !detail ? (
          <p>{report.reportAvailable ? 'No sample was recorded.' : 'No verification record is available for this run.'}</p>
        ) : (
          <>
            <dl className="inline-list">
              <dt>Planned inputs</dt>
              <dd>{detail.planned}</dd>
              <dt>Distribution</dt>
              <dd>
                {detail.distribution.stratified} stratified, {detail.distribution.boundary} near boundaries,{' '}
                {detail.distribution.uniform} uniform
              </dd>
              <dt>Sampling seed (chosen after the freeze)</dt>
              <dd className="mono wrap">{detail.seed}</dd>
              <dt>Submissions, retries included</dt>
              <dd>{detail.submissions ?? 'not recorded'}</dd>
              {detail.stopReason === null ? null : (
                <>
                  <dt>Stopped early</dt>
                  <dd>
                    <code>{detail.stopReason}</code>
                  </dd>
                </>
              )}
              {Object.entries(detail.errorsByCode).map(([code, number]) => (
                <div key={code} className="detail-group">
                  <dt>
                    Target error <code>{code}</code>
                  </dt>
                  <dd>{number}</dd>
                </div>
              ))}
            </dl>
            {detail.differences.length === 0 ? (
              <p>No difference was recorded among the valid comparisons.</p>
            ) : (
              <TableRegion label="Differences table">
                <table>
                  <caption>Comparisons where the frozen model differed from the target</caption>
                  <thead>
                    <tr>
                      <th scope="col">Evidence</th>
                      {detail.differences.slice(0, 1).flatMap((row) => inputCells(row.input)).map((cell) => (
                        <th key={cell.label} scope="col">
                          {cell.label}
                        </th>
                      ))}
                      <th scope="col">Predicted</th>
                      <th scope="col">Actual</th>
                      <th scope="col">Predicted − actual</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.differences.map((entry) => (
                      <tr key={entry.observationId}>
                        <th scope="row" className="mono">
                          {shortId(entry.observationId)}
                        </th>
                        {inputCells(entry.input).map((cell) => (
                          <td key={cell.label} className={cell.numeric ? 'number' : undefined}>
                            {cell.text}
                          </td>
                        ))}
                        <td className="number">{priceText(entry.predictedCents, entry.input)}</td>
                        <td className="number">{priceText(entry.actualCents, entry.input)}</td>
                        <td className="number text-danger">{differenceText(entry.differenceCents, entry.input)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableRegion>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="limits-heading">
        <h3 id="limits-heading">Limitations</h3>
        <ul>
          {snapshot.limitations.map((text, index) => (
            <li key={index}>{text}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
