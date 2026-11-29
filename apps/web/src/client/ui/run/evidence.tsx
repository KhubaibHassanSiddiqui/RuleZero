'use client';

import { Fragment, useMemo, useState } from 'react';
import { formatDateTime, formatDurationMs, shortId } from '../../format';
import { differenceText, inputCells, priceText } from '../../run/presentation';
import {
  matchesFilter,
  pageOf,
  sortRows,
  type CandidateView,
  type EvidenceFilter,
  type EvidenceRow,
  type Sort,
  type SortKey,
} from '../../run/view-model';
import { Chip, CopyButton, Empty, TableRegion } from '../common';
import { Dialog } from './dialog';

const FILTERS: readonly (readonly [EvidenceFilter, string])[] = [
  ['all', 'All'],
  ['training', 'Training'],
  ['adversarial', 'Adversarial'],
  ['holdout', 'Holdout'],
  ['manual', 'Manual'],
  ['successful', 'Successful'],
  ['failed', 'Failed'],
  ['counterexample', 'Counterexample'],
];

/** The attempt kind comes with the export, so a repeat is marked once the run has finished. */
const trainingText = (row: EvidenceRow): string =>
  row.attempt === 'REPEAT' ? 'Training · repeat' : row.adversarial ? 'Training · adversarial' : 'Training';

const phaseText = (row: EvidenceRow): string =>
  row.phase === 'TRAIN' ? trainingText(row) : row.phase === 'HOLDOUT' ? 'Holdout' : 'Manual';

function Flags({ row }: Readonly<{ row: EvidenceRow }>) {
  return (
    <>
      {row.counterexamples.length > 0 ? (
        <Chip tone="warning">Counterexample</Chip>
      ) : null}
      {row.differenceCents !== null && row.differenceCents !== 0 ? (
        <Chip tone="danger">Differs from frozen model</Chip>
      ) : null}
    </>
  );
}

function RowDetail({
  row,
  names,
  exported,
  onClose,
}: Readonly<{ row: EvidenceRow; names: ReadonlyMap<string, string>; exported: boolean; onClose: () => void }>) {
  const later = exported ? 'Not recorded' : 'In the export, once the run has finished';
  return (
    <Dialog title="Evidence record" onClose={onClose} className="dialog drawer">
      <dl className="detail-list">
        <dt>Evidence ID</dt>
        <dd className="mono wrap">{row.id}</dd>
        <dt>Phase</dt>
        <dd>{phaseText(row)}</dd>
        {inputCells(row.input).map((cell) => (
          <Fragment key={cell.label}>
            <dt>{cell.label}</dt>
            <dd>{cell.text}</dd>
          </Fragment>
        ))}
        <dt>Observed price</dt>
        <dd>{row.actualCents === null ? 'No price: the submission failed' : priceText(row.actualCents, row.input)}</dd>
        <dt>Status</dt>
        <dd>{row.status === 'OK' ? 'OK' : `Error ${row.errorCode ?? ''}`}</dd>
        <dt>Duration</dt>
        <dd>{row.durationMs === null ? 'Not reported' : formatDurationMs(row.durationMs)}</dd>
        <dt>Recorded at</dt>
        <dd>{row.timestamp === null ? 'Not reported' : formatDateTime(row.timestamp)}</dd>
        <dt>Purpose</dt>
        <dd>{row.purpose ?? later}</dd>
        <dt>Attempt kind</dt>
        <dd>{row.attempt ?? later}</dd>
        {row.counterexamples.map((entry) => (
          <div key={entry.candidateId} className="detail-group">
            <dt>Counterexample to {names.get(entry.candidateId) ?? shortId(entry.candidateId)}</dt>
            <dd>
              Predicted {priceText(entry.predictedCents, row.input)}, the target showed {priceText(entry.actualCents, row.input)}
              <br />
              <span className="mono wrap">{entry.candidateId}</span>
            </dd>
          </div>
        ))}
        {row.predictedCents === null ? null : (
          <>
            <dt>Frozen model’s prediction</dt>
            <dd>
              {priceText(row.predictedCents, row.input)}
              {row.differenceCents === null ? '' : ` (predicted minus actual: ${differenceText(row.differenceCents, row.input)})`}
            </dd>
          </>
        )}
      </dl>
      <div className="buttons">
        <CopyButton text={row.id} label="Copy ID" />
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

/** The input columns come from the rows themselves; the first number among them sorts as the amount. */
const columnsFor = (sample: EvidenceRow | undefined): readonly (readonly [string, SortKey | null])[] => {
  const cells = sample ? inputCells(sample.input) : [];
  const first = cells.findIndex((cell) => cell.numeric);
  return [
    ['ID', 'order'],
    ...cells.map((cell, index) => [cell.label, index === first ? 'amount' : null] as const),
    ...AFTER_INPUTS,
  ];
};

const AFTER_INPUTS: readonly (readonly [string, SortKey | null])[] = [
  ['Result', 'result'],
  ['Phase', null],
  ['Status', 'status'],
  ['Error code', null],
  ['Duration', 'duration'],
];

function EvidenceTable({
  caption,
  description,
  rows,
  exported,
  onOpen,
}: Readonly<{
  caption: string;
  description: string;
  rows: readonly EvidenceRow[];
  exported: boolean;
  onOpen: (id: string) => void;
}>) {
  const [sort, setSort] = useState<Sort>({ key: 'order', descending: false });
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const shown = pageOf(sorted, page);
  const choose = (key: SortKey) => {
    setPage(0);
    setSort((current) => ({ key, descending: current.key === key && !current.descending }));
  };
  return (
    <section className="evidence-set">
      <h3>{caption}</h3>
      <p className="muted">{description}</p>
      {rows.length === 0 ? (
        <Empty title="No records match" />
      ) : (
        <>
          <TableRegion label={`${caption} table`}>
            <table>
              <caption className="visually-hidden">
                {caption}: {rows.length} records, page {shown.page + 1} of {shown.pages}
              </caption>
              <thead>
                <tr>
                  {columnsFor(rows[0]).map(([label, key]) => (
                    <th
                      key={label}
                      scope="col"
                      aria-sort={
                        key !== null && sort.key === key ? (sort.descending ? 'descending' : 'ascending') : undefined
                      }
                    >
                      {key === null ? (
                        label
                      ) : (
                        <button
                          type="button"
                          className="sort-button"
                          onClick={() => {
                            choose(key);
                          }}
                        >
                          {label}
                          <span aria-hidden="true">{sort.key === key ? (sort.descending ? ' ▼' : ' ▲') : ''}</span>
                        </button>
                      )}
                    </th>
                  ))}
                  {exported ? (
                    <>
                      <th scope="col">Purpose</th>
                      <th scope="col">Attempt</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {shown.rows.map((row) => (
                  <tr key={row.id} data-phase={row.phase}>
                    <th scope="row">
                      <button
                        type="button"
                        className="link-button mono"
                        aria-label={`Details of evidence ${shortId(row.id)}`}
                        onClick={() => {
                          onOpen(row.id);
                        }}
                      >
                        {shortId(row.id)}
                      </button>
                    </th>
                    {inputCells(row.input).map((cell) => (
                      <td key={cell.label} className={cell.numeric ? 'number' : undefined}>
                        {cell.text}
                      </td>
                    ))}
                    <td className="number">
                      {row.actualCents === null ? 'no price' : priceText(row.actualCents, row.input)}
                    </td>
                    <td>
                      <span className="cell-flags">
                        {phaseText(row)}
                        <Flags row={row} />
                      </span>
                    </td>
                    <td>{row.status === 'OK' ? 'OK' : <Chip tone="danger">Error</Chip>}</td>
                    <td>{row.errorCode === null ? '—' : <code>{row.errorCode}</code>}</td>
                    <td className="number">
                      {row.durationMs === null ? 'not reported' : formatDurationMs(row.durationMs)}
                    </td>
                    {exported ? (
                      <>
                        <td className="wide-cell">{row.purpose ?? 'not recorded'}</td>
                        <td>{row.attempt ?? 'not recorded'}</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          {shown.pages > 1 ? (
            <nav className="pager" aria-label={`${caption} pages`}>
              <button
                type="button"
                className="button quiet"
                disabled={shown.page === 0}
                onClick={() => {
                  setPage(shown.page - 1);
                }}
              >
                Previous
              </button>
              <span>
                Page {shown.page + 1} of {shown.pages} · {rows.length} records
              </span>
              <button
                type="button"
                className="button quiet"
                disabled={shown.page + 1 >= shown.pages}
                onClick={() => {
                  setPage(shown.page + 1);
                }}
              >
                Next
              </button>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}

const TRAINING_FILTERS: ReadonlySet<EvidenceFilter> = new Set(['training', 'adversarial', 'counterexample']);
const INDEPENDENT_FILTERS: ReadonlySet<EvidenceFilter> = new Set(['holdout', 'manual']);

export function Evidence({
  rows,
  candidates,
  exported,
  discoverySummary,
}: Readonly<{
  rows: readonly EvidenceRow[];
  candidates: readonly CandidateView[];
  exported: boolean;
  discoverySummary: string | null;
}>) {
  const [filter, setFilter] = useState<EvidenceFilter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const names = new Map(candidates.map((candidate) => [candidate.candidateId, candidate.name]));
  const matching = rows.filter((row) => matchesFilter(row, filter));
  const training = matching.filter((row) => row.phase === 'TRAIN');
  const independent = matching.filter((row) => row.phase !== 'TRAIN');
  const open = rows.find((row) => row.id === openId) ?? null;
  const total = (phase: EvidenceRow['phase']) => rows.filter((row) => row.phase === phase).length;
  const adversarial = rows.filter((row) => row.adversarial).length;
  const repeats = rows.filter((row) => row.phase === 'TRAIN' && row.attempt === 'REPEAT').length;

  return (
    <div className="stack">
      <section>
        <h3>Discovered form</h3>
        <p>
          The API does not publish the discovered field names, types or mapping, in events or in the export.
          {discoverySummary === null
            ? ' No discovery decision has been recorded.'
            : ' The recorded Discovery decision is:'}
        </p>
        {discoverySummary === null ? null : <p className="quote">{discoverySummary}</p>}
      </section>

      <p>
        Seen by agents: {total('TRAIN')} training records, {adversarial} of them adversarial probes. Never seen by
        agents: {total('HOLDOUT')} holdout and {total('MANUAL')} manual records.
        {repeats > 0
          ? ` ${repeats} of the training records are repeat checks of earlier inputs, which agents are not shown again.`
          : ''}
      </p>
      <fieldset className="filters">
        <legend>Filter evidence</legend>
        {FILTERS.map(([value, label]) => (
          <label key={value} className="filter">
            <input
              type="radio"
              name="evidence-filter"
              value={value}
              checked={filter === value}
              onChange={() => {
                setFilter(value);
              }}
            />
            <span>
              {label} <span className="filter-count">{rows.filter((row) => matchesFilter(row, value)).length}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {exported ? null : (
        <p className="muted">Purpose and attempt kind come from the export, available once the run has finished.</p>
      )}

      {INDEPENDENT_FILTERS.has(filter) ? null : (
        <EvidenceTable
          key={`train-${filter}`}
          caption="Training evidence"
          description="Observations the agents saw and fitted models against."
          rows={training}
          exported={exported}
          onOpen={setOpenId}
        />
      )}
      {TRAINING_FILTERS.has(filter) ? null : (
        <EvidenceTable
          key={`independent-${filter}`}
          caption="Independent evidence"
          description="Holdout and manual submissions. They were never training data."
          rows={independent}
          exported={exported}
          onOpen={setOpenId}
        />
      )}
      {open ? (
        <RowDetail
          row={open}
          names={names}
          exported={exported}
          onClose={() => {
            setOpenId(null);
          }}
        />
      ) : null}
    </div>
  );
}
