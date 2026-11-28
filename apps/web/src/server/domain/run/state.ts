// The run state machine (docs/06). Only admission leaves QUEUED for work, and only finalization,
// cancellation of a queued run or reconciliation enters a terminal state.
import { RUN_STATUSES, type RunStatus, type TerminalStatus } from './events';

export const TERMINAL_STATUSES = ['COMPLETE', 'PARTIAL', 'FAILED', 'CANCELLED'] as const satisfies TerminalStatus[];
export const ACTIVE_STATUSES = ['DISCOVERING', 'COLLECTING', 'INFERRING', 'CHALLENGING', 'VERIFYING'] as const;

export const isTerminalStatus = (status: RunStatus): status is TerminalStatus =>
  (TERMINAL_STATUSES as readonly RunStatus[]).includes(status);

export const isActiveStatus = (status: RunStatus): boolean => (ACTIVE_STATUSES as readonly RunStatus[]).includes(status);

const ENDINGS = ['PARTIAL', 'FAILED', 'CANCELLED'] as const;

const TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  QUEUED: ['DISCOVERING', 'CANCELLED'],
  DISCOVERING: ['COLLECTING', ...ENDINGS],
  COLLECTING: ['INFERRING', 'VERIFYING', ...ENDINGS],
  INFERRING: ['CHALLENGING', 'VERIFYING', ...ENDINGS],
  CHALLENGING: ['COLLECTING', 'INFERRING', 'VERIFYING', ...ENDINGS],
  VERIFYING: ['COMPLETE', ...ENDINGS],
  COMPLETE: [],
  PARTIAL: [],
  FAILED: [],
  CANCELLED: [],
};

/** Staying in a state is not a transition and is allowed only while the run is not terminal. */
export const canTransition = (from: RunStatus, to: RunStatus): boolean =>
  from === to ? !isTerminalStatus(from) : TRANSITIONS[from].includes(to);

export const isRunStatus = (value: string): value is RunStatus => (RUN_STATUSES as readonly string[]).includes(value);
