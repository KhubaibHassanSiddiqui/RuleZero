import type { ReactNode } from 'react';
import type { RunEvent } from '../../../shared/contract/events';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import type { RunExport } from '../../../shared/contract/export';
import { DOCUMENTED_LIMITS } from '../../limits';
import { formatCount, formatShare } from '../../format';
import { ruleCount } from '../../run/rules-text';
import { isTerminal } from '../../run/status';
import { eventsOfType } from '../../run/view-model';
import { Elapsed } from './elapsed';

interface Metric {
  readonly label: string;
  readonly value: ReactNode;
  /** A word instead of a number: shown smaller, and never as zero. */
  readonly word?: boolean;
  readonly note?: string;
}

const count = (label: string, value: number, note?: string): Metric => ({
  label,
  value: formatCount(value),
  ...(note === undefined ? {} : { note }),
});
const word = (label: string, value: string, note?: string): Metric => ({
  label,
  value,
  word: true,
  ...(note === undefined ? {} : { note }),
});

export function Metrics({
  snapshot,
  report,
  events,
  adversarialProbes,
  eventsKnown,
}: Readonly<{
  snapshot: RunSnapshot;
  report: RunExport | null;
  events: readonly RunEvent[];
  adversarialProbes: number;
  /** Whether the events needed for counts that only they carry have been read. */
  eventsKnown: 'yes' | 'loading' | 'failed';
}>) {
  const { status, usage, verification } = snapshot;
  const ended = isTerminal(status);
  const startRecorded = eventsOfType(events, 'run_started').length > 0;
  /** A run that is queued, or was cancelled while queued, has started nothing. */
  const neverRan =
    status === 'QUEUED' || (ended && !startRecorded && usage.calls === 0 && snapshot.targetAttempts === 0);
  const limits = report?.limits ?? DOCUMENTED_LIMITS;
  const limitSource = report ? 'effective limit' : 'documented limit';
  const started = (metric: Metric): Metric => (neverRan ? word(metric.label, 'Not started') : metric);

  const probes: Metric =
    eventsKnown === 'yes'
      ? count('Adversarial probes', adversarialProbes, 'target submissions')
      : word('Adversarial probes', eventsKnown === 'loading' ? 'Loading' : 'Unavailable');

  let comparisons: Metric;
  let accuracy: Metric;
  if (!verification) {
    const text = ended ? 'None' : status === 'VERIFYING' ? 'Waiting' : 'Not started';
    comparisons = word('Holdout comparisons', text);
    accuracy = word('Exact-match accuracy', 'Not measured');
  } else {
    comparisons = {
      label: 'Holdout comparisons',
      value: `${verification.valid}`,
      note: `valid of ${verification.attempted} attempted`,
    };
    accuracy =
      verification.accuracy === null
        ? word('Exact-match accuracy', 'Not measured', 'no valid comparison')
        : {
            label: 'Exact-match accuracy',
            value: formatShare(verification.passed, verification.valid),
            note: `${verification.passed} of ${verification.valid} sampled${ended ? '' : ' so far'}`,
          };
  }

  const metrics: Metric[] = [
    startRecorded
      ? { label: 'Elapsed', value: <Elapsed snapshot={snapshot} events={events} unknown="Unknown" /> }
      : word('Elapsed', neverRan ? 'Not started' : 'Unknown'),
    started(count('Model calls', usage.calls, `${limitSource} ${limits.modelCalls}`)),
    started(
      usage.totalTokens === null
        ? word('Reported tokens', 'Unknown', 'a call reported no usage')
        : count('Reported tokens', usage.totalTokens, `${limitSource} ${formatCount(limits.reportedTokens)}`),
    ),
    started(count('Target attempts', snapshot.targetAttempts, `${limitSource} ${limits.targetAttempts}`)),
    started(count('Training observations', snapshot.validTrainingObservations, 'valid')),
    started(probes),
    started(count('Candidate models', snapshot.candidateCount)),
    snapshot.frozenModel
      ? count('Rules in frozen model', ruleCount(snapshot.frozenModel))
      : word('Rules in frozen model', 'No frozen model'),
    started(count('Counterexamples', snapshot.counterexampleCount)),
    started({ label: 'Round', value: `${snapshot.round}`, note: `${limitSource} ${limits.refinementRounds}` }),
    comparisons,
    accuracy,
    word('Cost', 'Not published'),
  ];

  return (
    <dl className="metrics" aria-label="Run metrics">
      {metrics.map((metric) => (
        <div key={metric.label} className="metric" data-metric={metric.label}>
          <dt>{metric.label}</dt>
          <dd className={metric.word ? 'metric-word' : 'metric-value'}>{metric.value}</dd>
          {metric.note ? <dd className="metric-note">{metric.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
