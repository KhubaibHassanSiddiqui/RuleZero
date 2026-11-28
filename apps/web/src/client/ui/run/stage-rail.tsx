import type { RunSnapshot } from '../../../shared/contract/snapshot';
import { STATUS_LABELS, STATUS_TONES, isTerminal } from '../../run/status';
import type { RailStage } from '../../run/view-model';
import { Chip, Icon, type IconName } from '../common';

const STATE_TEXT = {
  unstarted: 'Not started',
  active: 'In progress',
  completed: 'Done',
  stopped: 'Run ended here',
} as const;

const STATE_ICONS: Readonly<Record<RailStage['state'], IconName>> = {
  unstarted: 'circle',
  active: 'active',
  completed: 'check',
  stopped: 'alert',
};

const roundsText = (stage: RailStage): string | null => {
  const rounds = stage.rounds.filter((round) => round > 0);
  if (rounds.length === 0) return null;
  const list = `${rounds.length === 1 ? 'Round' : 'Rounds'} ${rounds.join(', ')}`;
  return stage.visits > 1 ? `${list} · entered ${stage.visits} times` : list;
};

/** Only what was persisted: stages repeat, and nothing is shown as a share of the way there. */
export function StageRail({ stages, snapshot }: Readonly<{ stages: readonly RailStage[]; snapshot: RunSnapshot }>) {
  const { status } = snapshot;
  return (
    <nav className="rail" aria-label="Run stages">
      <ol>
        <li className="rail-end" data-state={status === 'QUEUED' ? 'active' : 'completed'}>
          <Icon name={status === 'QUEUED' ? 'active' : 'check'} />
          <span className="rail-label">Queued</span>
          <span className="rail-state">{status === 'QUEUED' ? 'Waiting to execute' : 'Left the queue'}</span>
        </li>
        {stages.map((stage) => {
          // A queued run that was cancelled never started any stage.
          const rounds = roundsText(stage);
          return (
            <li
              key={stage.status}
              data-state={stage.state}
              aria-current={stage.state === 'active' ? 'step' : undefined}
            >
              <Icon name={STATE_ICONS[stage.state]} />
              <span className="rail-label">{stage.label}</span>
              <span className="rail-state">
                {STATE_TEXT[stage.state]}
                {rounds ? ` · ${rounds}` : ''}
              </span>
              {stage.visits > 1 ? (
                <span className="rail-revisit">
                  <Icon name="repeat" />
                  <span className="visually-hidden">Revisited</span>
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <p className="rail-outcome">
        {isTerminal(status) ? 'Outcome: ' : 'Now: '}
        <Chip tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Chip>
      </p>
    </nav>
  );
}
