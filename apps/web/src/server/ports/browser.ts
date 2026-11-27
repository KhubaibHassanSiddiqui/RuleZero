// docs/02 BrowserPort. One instance is one isolated browser session for one observation phase.
import type { Observation } from '../domain/experiment/observation';
import type { UiSnapshot, WorkflowMapping } from '../domain/experiment/ui';
import type { ExperimentInput } from '../domain/pricing/experiment-input';

export interface BrowserPort {
  /** Opens the target if needed and describes its visible, accessible controls. */
  inspect(signal: AbortSignal): Promise<UiSnapshot>;
  /** Accepts only IDs from the latest snapshot. Never accepts selectors or script. */
  configure(mapping: WorkflowMapping): Promise<void>;
  /**
   * Submits one input through the visible UI. Once a submission is attempted this resolves with an
   * observation, successful or not. It rejects, without attempting anything, when the input is
   * invalid, no mapping is configured, or the session is closed or already aborted.
   */
  execute(input: ExperimentInput, signal: AbortSignal): Promise<Observation>;
  /** Idempotent. Resolves once the browser is gone. */
  close(): Promise<void>;
}

/** Runs `work` and always closes the session, whatever the outcome. */
export async function withBrowser<S extends BrowserPort, T>(session: S, work: (session: S) => Promise<T>): Promise<T> {
  try {
    return await work(session);
  } finally {
    await session.close();
  }
}
