'use client';

// The execution trace: persisted events in `seq` order. It shows what was done and the short summary
// an agent gave, never prompts, replies or reasoning.
import { memo, useLayoutEffect, useRef, useState } from 'react';
import type { RunEvent } from '../../../shared/contract/events';
import { formatShare, formatTime, shortId } from '../../format';
import { inputLine, moneyLike, priceText } from '../../run/presentation';
import { describeNote } from '../../run/notes';
import { STATUS_LABELS } from '../../run/status';
import type { CandidateView, Role, TimelineEntry } from '../../run/view-model';
import { Chip, Empty, Icon, type IconName } from '../common';

const ROLES: Readonly<Record<Role, string>> = {
  discovery: 'Discovery agent',
  experiment: 'Experiment agent',
  hypothesis: 'Hypothesis agent',
  adversarial: 'Adversarial agent',
};

type Result = Extract<RunEvent, { type: 'experiment_result' }>;

function ResultList({ results }: Readonly<{ results: readonly Result[] }>) {
  return (
    <ul className="trace-results">
      {results.map(({ seq, payload: { observation } }) => (
        <li key={seq}>
          <span className="mono">{inputLine(observation.input)}</span>{' '}
          {observation.status === 'OK' ? (
            <span className="mono">→ {priceText(observation.actualCents, observation.input)}</span>
          ) : (
            <span className="text-danger">
              <Icon name="cross" /> error <code>{observation.errorCode}</code>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function describe(
  event: RunEvent,
  names: ReadonlyMap<string, string>,
  money: (value: number) => string,
): { icon: IconName; tone: string; title: string; detail?: string } {
  const name = (id: string) => names.get(id) ?? `candidate ${shortId(id)}`;
  switch (event.type) {
    case 'run_started':
      return { icon: 'dot', tone: 'neutral', title: 'Run started', detail: `Mode: ${event.payload.mode.toUpperCase()}` };
    case 'stage_changed':
      return {
        icon: 'active',
        tone: 'neutral',
        title: `Stage: ${STATUS_LABELS[event.payload.status]}`,
        ...(event.payload.round > 0 ? { detail: `Round ${event.payload.round}` } : {}),
      };
    case 'candidate_scored':
      return {
        icon: 'dot',
        tone: 'info',
        title: `Scored ${name(event.payload.candidateId)}`,
        detail: `Training fit ${event.payload.matches} of ${event.payload.valid} · total residual ${money(event.payload.totalResidualCents)} · complexity ${event.payload.complexity}`,
      };
    case 'counterexample':
      return {
        icon: 'alert',
        tone: 'warning',
        title: `Counterexample to ${name(event.payload.candidateId)}`,
        detail: `Predicted ${money(event.payload.predictedCents)}, the target showed ${money(event.payload.actualCents)}`,
      };
    case 'model_frozen':
      return {
        icon: 'check',
        tone: 'neutral',
        title: 'Model frozen',
        detail: `Hash ${event.payload.modelHash.slice(0, 16)}…`,
      };
    case 'verification_progress': {
      const { summary } = event.payload;
      return {
        icon: 'dot',
        tone: 'neutral',
        title: 'Verification progress',
        detail:
          summary.accuracy === null
            ? `${summary.attempted} attempted, no valid comparison`
            : `${summary.passed} of ${summary.valid} exact (${formatShare(summary.passed, summary.valid)}), ${summary.targetErrors} target errors`,
      };
    }
    case 'run_ended':
      return {
        icon: event.payload.status === 'FAILED' ? 'cross' : 'dot',
        tone: event.payload.status === 'FAILED' ? 'danger' : event.payload.status === 'PARTIAL' ? 'warning' : 'neutral',
        title: `Run ended: ${STATUS_LABELS[event.payload.status]}`,
        ...(event.payload.errorCode ? { detail: `Code ${event.payload.errorCode}` } : {}),
      };
    case 'warning': {
      const note = describeNote(event.payload);
      return {
        icon: note.kind === 'warning' ? 'alert' : 'info',
        tone: note.kind === 'warning' ? 'warning' : note.kind === 'code-step' ? 'info' : 'neutral',
        title: note.title,
        detail: `${note.detail} (${note.code})`,
      };
    }
    default:
      return { icon: 'dot', tone: 'neutral', title: event.type };
  }
}

const Entry = memo(function Entry({
  entry,
  names,
  money,
}: Readonly<{ entry: TimelineEntry; names: ReadonlyMap<string, string>; money: (value: number) => string }>) {
  const time = (
    <time dateTime={entry.timestamp} className="trace-time">
      {formatTime(entry.timestamp)}
    </time>
  );
  if (entry.kind === 'decision') {
    const { decision, results } = entry;
    return (
      <li className="trace-entry tone-info" data-role={decision.role}>
        {time}
        <p className="trace-title">
          <Icon name="active" />
          <strong>{ROLES[decision.role]}</strong>
        </p>
        <p className="trace-alias">
          <code>{decision.modelAlias}</code> · <code>{decision.action}</code>
        </p>
        <p className="trace-summary">{decision.summary}</p>
        {results.length > 0 ? (
          <>
            <p className="muted">
              {results.length} tool {results.length === 1 ? 'result' : 'results'}
            </p>
            <ResultList results={results} />
          </>
        ) : null}
        <details className="trace-details">
          <summary>Details</summary>
          <dl>
            <dt>Correlation ID</dt>
            <dd className="mono wrap">{decision.correlationId}</dd>
            <dt>Event sequence</dt>
            <dd>{entry.seq}</dd>
          </dl>
        </details>
      </li>
    );
  }
  if (entry.kind === 'results') {
    const holdout = entry.results.every((result) => result.payload.observation.phase === 'HOLDOUT');
    // The only training submissions that no agent asked for.
    const repeats = entry.results.every((result) => result.payload.observation.phase === 'TRAIN');
    return (
      <li className="trace-entry tone-neutral">
        {time}
        <p className="trace-title">
          <Icon name="dot" />
          <strong>
            {holdout ? 'Independent verification submissions' : repeats ? 'Repeat checks of earlier inputs' : 'Tool results'}
          </strong>
        </p>
        <p className="muted">
          {entry.results.length} {entry.results.length === 1 ? 'submission' : 'submissions'}
          {holdout ? ' · no agent sees these' : ''}
        </p>
        <ResultList results={entry.results} />
      </li>
    );
  }
  const shown = describe(entry.event, names, money);
  return (
    <li className={`trace-entry tone-${shown.tone}`} data-type={entry.event.type}>
      {time}
      <p className="trace-title">
        <Icon name={shown.icon} />
        <strong>{shown.title}</strong>
      </p>
      {shown.detail ? <p className="trace-summary">{shown.detail}</p> : null}
    </li>
  );
});

const NEAR_BOTTOM_PX = 80;

export function Timeline({
  entries,
  candidates,
  finished,
  loading,
}: Readonly<{
  entries: readonly TimelineEntry[];
  candidates: readonly CandidateView[];
  finished: boolean;
  loading: boolean;
}>) {
  const [follow, setFollow] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  /** Whether the reader was at the end before the latest entries arrived. */
  const atEnd = useRef(true);
  const last = entries.at(-1);
  const size = last && last.kind !== 'event' ? `${entries.length}:${last.results.length}` : `${entries.length}`;

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && follow && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [size, follow]);

  const names = new Map(candidates.map((candidate) => [candidate.candidateId, candidate.name]));

  const sample = entries
    .flatMap((entry) => ('results' in entry ? entry.results : []))
    .at(0)?.payload.observation.input;
  const money = moneyLike(sample);

  return (
    <div className="timeline">
      <div className="timeline-head">
        <h2>Agent activity</h2>
        <button
          type="button"
          className="button quiet"
          aria-pressed={!follow}
          onClick={() => {
            atEnd.current = true;
            setFollow((value) => !value);
          }}
        >
          {follow ? 'Pause following' : 'Resume following'}
        </button>
      </div>
      <p className="muted">
        Each recorded step, in order. It holds no prompts, model replies or private reasoning.
      </p>
      {entries.length === 0 ? (
        <Empty title={loading ? 'Reading activity…' : finished ? 'No activity was recorded' : 'No activity yet'}>
          {!loading && !finished ? <p>Stages, agent decisions and tool results appear here once the run executes.</p> : null}
        </Empty>
      ) : (
        <div
          ref={scroller}
          className="timeline-scroll"
          role="region"
          aria-label="Execution trace"
          tabIndex={0}
          onScroll={(event) => {
            const element = event.currentTarget;
            atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
          }}
        >
          <ol>
            {entries.map((entry) => (
              <Entry key={entry.seq} entry={entry} names={names} money={money} />
            ))}
          </ol>
        </div>
      )}
      {finished && entries.length > 0 ? (
        <p>
          <Chip>End of trace</Chip>
        </p>
      ) : null}
    </div>
  );
}
