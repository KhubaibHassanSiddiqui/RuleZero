'use client';

import { useRef, useState, type SubmitEvent } from 'react';
import type { RunExport } from '../../../shared/contract/export';
import { experimentInputSchema, type ExperimentInput } from '../../../shared/contract/experiment-input';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import { needsSession, type ApiFailure } from '../../api/client';
import { explainFailure, explainRunError } from '../../api/errors';
import { shortId } from '../../format';
import { differenceText, inputCells, priceText } from '../../run/presentation';
import type { AnyInput } from '../../../shared/contract/any-domain';
import { inputSchemaFor } from '../../../shared/contract/quote-model';
import { listingAt } from '../../../shared/target-catalog';
import { GENERAL_INPUT_ERROR, GeneralFields, generalInput } from './general-fields';
import { isTerminal } from '../../run/status';
import { Chip, Notice, Problem, TableRegion } from '../common';
import { useComparisons, useHealth, type Health } from '../hooks';
import { addComparison, api, type TimedComparison } from '../runtime';

const MIN_DOLLARS = 1;
const MAX_DOLLARS = 500;

/** Whole dollars as typed, to integer cents without any floating-point step. */
export function amountCentsOf(text: string): number | null {
  if (!/^[1-9]\d{0,2}$/.test(text)) return null;
  const dollars = Number(text);
  return dollars >= MIN_DOLLARS && dollars <= MAX_DOLLARS ? dollars * 100 : null;
}

interface ComparisonRow {
  readonly key: string;
  readonly input: AnyInput;
  readonly actualCents: number | null;
  readonly predictedCents: number | null;
  readonly differenceCents: number | null;
  readonly match: boolean | null;
  readonly errorCode: string | null;
}

export function comparisonRows(report: RunExport | null, made: readonly TimedComparison[]): ComparisonRow[] {
  const exported: ComparisonRow[] = (report?.manualComparisons ?? []).map((entry) => ({
    key: entry.observation.id,
    input: entry.observation.input,
    actualCents: entry.observation.actualCents,
    predictedCents: entry.predictedCents,
    differenceCents: entry.differenceCents,
    match: entry.match,
    errorCode: entry.observation.errorCode,
  }));
  const known = new Set(exported.map((row) => row.key));
  const coveredUntil = report ? Date.parse(report.generatedAt) : Number.NEGATIVE_INFINITY;
  const fromPage = made.flatMap(({ input, outcome, at }, index): ComparisonRow[] => {
    if (outcome.ok) {
      if (known.has(outcome.observationId)) return [];
      const { observationId, actualCents, predictedCents, differenceCents, match } = outcome;
      return [{ key: observationId, input, actualCents, predictedCents, differenceCents, match, errorCode: null }];
    }
    // A failed comparison has no ID: an export made after it already lists it.
    if (at <= coveredUntil) return [];
    return [
      {
        key: `failed-${index}`,
        input,
        actualCents: null,
        predictedCents: null,
        differenceCents: null,
        match: null,
        errorCode: outcome.code,
      },
    ];
  });
  return [...exported, ...fromPage];
}

const blockedReason = (snapshot: RunSnapshot, health: Health): string | null => {
  if (!isTerminal(snapshot.status)) return 'A comparison is possible after the run has finished.';
  if (!snapshot.frozenModel) return 'This run has no frozen model, so there is nothing to compare.';
  if (snapshot.manualRemaining === 0) return 'No manual comparison is left for this run.';
  if (health === 'checking') return 'Checking service status…';
  if (health !== 'available') {
    return 'Comparisons are temporarily unavailable: the service is paused or not ready.';
  }
  return null;
};

export function Compare({
  snapshot,
  report,
  onCompared,
}: Readonly<{ snapshot: RunSnapshot; report: RunExport | null; onCompared: () => void }>) {
  const [amount, setAmount] = useState('');
  const [membership, setMembership] = useState<ExperimentInput['membership']>('standard');
  const [region, setRegion] = useState<ExperimentInput['region']>('domestic');
  const [weekend, setWeekend] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const listing = listingAt(snapshot.targetUrl);
  const [general, setGeneral] = useState<Readonly<Record<string, string | boolean>>>({});
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [last, setLast] = useState<ComparisonRow | null>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const { health, recheck, check } = useHealth();
  const made = useComparisons(snapshot.runId);
  const rows = comparisonRows(report, made);
  const blocked = blockedReason(snapshot, health);
  const pausedOnly = isTerminal(snapshot.status) && snapshot.frozenModel !== null && snapshot.manualRemaining > 0;

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current || blocked !== null) return;
    const amountCents = amountCentsOf(amount);
    const parsed = listing
      ? inputSchemaFor(listing.domain).safeParse(generalInput(listing, general))
      : experimentInputSchema.safeParse({ amountCents, membership, region, weekend });
    if (!parsed.success || (!listing && amountCents === null)) {
      setFieldError(
        listing ? GENERAL_INPUT_ERROR : `Enter a whole number of dollars from ${MIN_DOLLARS} to ${MAX_DOLLARS}.`,
      );
      amountInput.current?.focus();
      return;
    }
    sending.current = true;
    setPending(true);
    setFailure(null);
    setLast(null);
    try {
      if ((await check()) !== 'available') return;
      let result = await api.compare(snapshot.runId, parsed.data);
      // Refused before anything was done, so it is safe to send once more with a renewed session.
      if (!result.ok && needsSession(result.failure) && (await api.session()).ok) {
        result = await api.compare(snapshot.runId, parsed.data);
      }
      if (result.ok) {
        const outcome = { ok: true as const, ...result.data };
        addComparison(snapshot.runId, { input: parsed.data, outcome, at: Date.now() });
        setLast({ key: result.data.observationId, input: parsed.data, errorCode: null, ...result.data });
      } else {
        setFailure(result.failure);
        // `502`: the target gave no result, and the comparison is used (docs/17).
        if (result.failure.kind === 'api' && result.failure.status === 502) {
          addComparison(snapshot.runId, {
            input: parsed.data,
            outcome: { ok: false, code: result.failure.code },
            at: Date.now(),
          });
        }
      }
      // The quota that remains is whatever the server now says.
      onCompared();
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  const targetFailed = failure?.kind === 'api' && failure.status === 502;

  return (
    <div className="stack">
      <p>
        Send one input of your own to the target in a fresh browser and compare its price with the frozen model’s
        prediction. No model is called, and the verification result and frozen model never change.
      </p>
      <p data-testid="quota">
        Comparisons left for this run: <strong>{snapshot.manualRemaining}</strong>
      </p>
      {blocked === null ? null : (
        <Notice tone={pausedOnly ? 'warning' : 'neutral'} title={blocked}>
          {pausedOnly && health !== 'checking' && health !== 'available' ? (
            <button type="button" className="button quiet" onClick={() => void recheck()}>
              Check again
            </button>
          ) : null}
        </Notice>
      )}

      <form className="compare-form" onSubmit={(event) => void submit(event)} noValidate aria-busy={pending}>
        <fieldset disabled={blocked !== null || pending}>
          <legend>Your input</legend>
          {listing ? (
            <GeneralFields
              listing={listing}
              values={general}
              error={fieldError}
              first={amountInput}
              onChange={(key, value) => {
                setGeneral((current) => ({ ...current, [key]: value }));
                setFieldError(null);
              }}
            />
          ) : (
            <>
          <div className="field">
            <label htmlFor="compare-amount">Cart amount (whole USD, 1 to 500)</label>
            <input
              id="compare-amount"
              ref={amountInput}
              inputMode="numeric"
              autoComplete="off"
              value={amount}
              aria-invalid={fieldError !== null}
              aria-describedby={fieldError === null ? undefined : 'compare-amount-error'}
              onChange={(event) => {
                setAmount(event.target.value.trim());
                setFieldError(null);
              }}
            />
            {fieldError === null ? null : (
              <p id="compare-amount-error" className="field-error" role="alert">
                {fieldError}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="compare-membership">Membership</label>
            <select
              id="compare-membership"
              value={membership}
              onChange={(event) => {
                setMembership(event.target.value === 'gold' ? 'gold' : 'standard');
              }}
            >
              <option value="standard">standard</option>
              <option value="gold">gold</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="compare-region">Region</label>
            <select
              id="compare-region"
              value={region}
              onChange={(event) => {
                setRegion(event.target.value === 'international' ? 'international' : 'domestic');
              }}
            >
              <option value="domestic">domestic</option>
              <option value="international">international</option>
            </select>
          </div>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={weekend}
              onChange={(event) => {
                setWeekend(event.target.checked);
              }}
            />
            Weekend order
          </label>
            </>
          )}
          <button type="submit" className="button primary">
            Compare
          </button>
        </fieldset>
        <p role="status">{pending ? 'Comparing in a fresh browser. This can take a moment…' : ''}</p>
      </form>

      {failure ? (
        <Problem explanation={explainFailure(failure, 'compare')}>
          {targetFailed ? (
            <p>
              One comparison was used. The target returned no price, so no actual value is shown. It is not retried
              automatically.
            </p>
          ) : null}
          {failure.kind !== 'api' ? (
            <p>
              Whether a comparison was used is unknown. Check the number left above. Nothing is retried automatically.
            </p>
          ) : null}
        </Problem>
      ) : null}

      {last && last.actualCents !== null && last.predictedCents !== null && last.differenceCents !== null ? (
        <section className="result" aria-labelledby="result-heading" aria-live="polite">
          <h3 id="result-heading">Latest comparison</h3>
          <p>
            {last.match ? <Chip tone="success">Exact match</Chip> : <Chip tone="danger">Mismatch</Chip>}
          </p>
          <dl className="side-by-side">
            <div>
              <dt>Target (fresh browser)</dt>
              <dd>{priceText(last.actualCents, last.input)}</dd>
            </div>
            <div>
              <dt>Frozen model prediction</dt>
              <dd>{priceText(last.predictedCents, last.input)}</dd>
            </div>
            <div>
              <dt>Predicted − actual</dt>
              <dd>{differenceText(last.differenceCents, last.input)}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      <section aria-labelledby="history-heading">
        <h3 id="history-heading">Comparisons</h3>
        {rows.length === 0 ? (
          <p className="muted">None recorded.</p>
        ) : (
          <TableRegion label="Manual comparisons table">
            <table>
              <caption className="visually-hidden">Manual comparisons of this run</caption>
              <thead>
                <tr>
                  <th scope="col">Evidence</th>
                  {rows.slice(0, 1).flatMap((row) => inputCells(row.input)).map((cell) => (
                    <th key={cell.label} scope="col">
                      {cell.label}
                    </th>
                  ))}
                  <th scope="col">Target</th>
                  <th scope="col">Predicted</th>
                  <th scope="col">Predicted − actual</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row" className="mono">
                      {row.errorCode === null ? shortId(row.key) : '—'}
                    </th>
                    {inputCells(row.input).map((cell) => (
                      <td key={cell.label} className={cell.numeric ? 'number' : undefined}>
                        {cell.text}
                      </td>
                    ))}
                    <td className="number">
                      {row.actualCents === null ? 'no price' : priceText(row.actualCents, row.input)}
                    </td>
                    <td className="number">
                      {row.predictedCents === null ? '—' : priceText(row.predictedCents, row.input)}
                    </td>
                    <td className="number">
                      {row.differenceCents === null ? '—' : differenceText(row.differenceCents, row.input)}
                    </td>
                    <td>
                      {row.match === null ? (
                        <Chip tone="warning">Target gave no price{row.errorCode ? ` (${row.errorCode})` : ''}</Chip>
                      ) : row.match ? (
                        <Chip tone="success">Exact match</Chip>
                      ) : (
                        <Chip tone="danger">Mismatch</Chip>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
        {rows.some((row) => row.errorCode !== null) ? (
          <p className="muted">
            {explainRunError(rows.find((row) => row.errorCode !== null)?.errorCode ?? '').detail}
          </p>
        ) : null}
      </section>
    </div>
  );
}
