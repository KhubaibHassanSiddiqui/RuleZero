// Friendly names for persisted statuses. A unit test keeps the sets equal to the server's.
import type { RunStatus } from '../../shared/contract/events';

export const TERMINAL: ReadonlySet<RunStatus> = new Set<RunStatus>(['COMPLETE', 'PARTIAL', 'FAILED', 'CANCELLED']);

export const isTerminal = (status: RunStatus): boolean => TERMINAL.has(status);

export const isActive = (status: RunStatus): boolean => status !== 'QUEUED' && !TERMINAL.has(status);

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const STATUS_LABELS: Readonly<Record<RunStatus, string>> = {
  QUEUED: 'Queued',
  DISCOVERING: 'Discovering the form',
  COLLECTING: 'Running experiments',
  INFERRING: 'Inferring rules',
  CHALLENGING: 'Challenging the model',
  VERIFYING: 'Verifying independently',
  COMPLETE: 'Complete',
  PARTIAL: 'Partial',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

/** `COMPLETE` means every stage ran, not that the model is right, so it is never styled as success. */
export const STATUS_TONES: Readonly<Record<RunStatus, Tone>> = {
  QUEUED: 'neutral',
  DISCOVERING: 'info',
  COLLECTING: 'info',
  INFERRING: 'info',
  CHALLENGING: 'info',
  VERIFYING: 'info',
  COMPLETE: 'neutral',
  PARTIAL: 'warning',
  FAILED: 'danger',
  CANCELLED: 'neutral',
};

export const STAGES = [
  { status: 'DISCOVERING', label: 'Discover' },
  { status: 'COLLECTING', label: 'Experiment' },
  { status: 'INFERRING', label: 'Infer' },
  { status: 'CHALLENGING', label: 'Challenge' },
  { status: 'VERIFYING', label: 'Verify' },
] as const satisfies readonly { status: RunStatus; label: string }[];
