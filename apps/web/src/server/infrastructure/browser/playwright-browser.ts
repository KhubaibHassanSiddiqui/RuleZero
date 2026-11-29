// BrowserPort over Playwright. It operates the target only through its visible UI: it never calls
// the target's API itself or reads a response body.
import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Browser, Locator, Page } from 'playwright-core';
import { abortCode, BrowserFailure, type FailureCode } from '../../domain/experiment/failures';
import { MAX_DURATION_MS, observationSchema, type Observation, type ObservationPhase } from '../../domain/experiment/observation';
import { validateWorkflowMapping, type UiField, type UiSnapshot, type WorkflowMapping } from '../../domain/experiment/ui';
import { experimentInputSchema, type ExperimentInput } from '../../domain/pricing/experiment-input';
import { deepFreeze } from '../../domain/wire';
import type { BrowserPort } from '../../ports/browser';
import { completionStrategy, parseUsdCents, type Baseline, type Outcome } from './completion';
import { emptyCounters, openGuardedSession, type GuardedSession, type NetworkCounters } from './guarded-session';
import { inspectPage, isFormSettled, type Inspection } from './inspect-page';
import { launchBrowser } from './launch';
import type { TargetRef } from './target';

export interface BrowserTimeouts {
  navigationMs: number;
  /** One click, fill or read. */
  actionMs: number;
  /** From the click until the UI shows the outcome. */
  resultMs: number;
  /** One forwarded network request. */
  requestMs: number;
}

export const DEFAULT_TIMEOUTS: BrowserTimeouts = {
  navigationMs: 10_000,
  actionMs: 5_000,
  // Longer than LegacyMart's own 10 s request timeout, so its failure message is seen.
  resultMs: 12_000,
  requestMs: 12_000,
};

const POLL_MS = 25;

/** A run is finalized after its browsers close, so waiting for that must always end. */
export const CLOSE_TIMEOUT_MS = 5_000;
/** After an abort has closed the browser, how long the operation in progress may take to notice. */
export const ABORT_GRACE_MS = 2_000;

/** False when `work` has not settled in time. It is then left to settle, or not, by itself. */
export async function settledWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, ms);
  });
  // A rejection settles it too: closing an already-dead browser leaves nothing to clean up.
  const done = work.then(
    () => true,
    () => true,
  );
  try {
    return await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface PlaywrightBrowserOptions {
  target: TargetRef;
  phase: ObservationPhase;
  timeouts?: Partial<BrowserTimeouts>;
  /** Launch is bounded by its own timeout. Replaced only in tests. */
  launch?: () => Promise<Browser>;
  closeTimeoutMs?: number;
  abortGraceMs?: number;
  now?: () => number;
  newId?: () => string;
}

export interface BrowserDiagnostics extends NetworkCounters {
  launches: number;
  /** True while a browser process is connected. */
  browserOpen: boolean;
  /** Browsers whose close did not finish in time. */
  abandonedCloses: number;
  pagesOpened: number;
  pagesOpen: number;
}

interface ActiveSession extends GuardedSession {
  browser: Browser;
  inspection: Inspection;
}

/** Read through a function: the signal can change while an operation is awaited. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const isTimeout = (error: unknown): boolean => error instanceof Error && error.name === 'TimeoutError';

/** What a refused or failed request means, whatever the page chose to display. */
function statusFailure(status: number | null): FailureCode | null {
  if (status === 429) return 'TARGET_RATE_LIMITED';
  if (status === 401 || status === 403) return 'TARGET_BLOCKED';
  return null;
}

/** The dollar string for a number field, or null when the field cannot take this amount. */
function amountText(amountCents: number, field: UiField): string | null {
  const dollars = amountCents / 100;
  if (field.min !== null && dollars < field.min) return null;
  if (field.max !== null && dollars > field.max) return null;
  if (field.step !== null && field.step > 0) {
    const steps = (dollars - (field.min ?? 0)) / field.step;
    if (Math.abs(steps - Math.round(steps)) > 1e-6) return null;
  }
  return String(dollars);
}

export class PlaywrightBrowser implements BrowserPort {
  readonly #target: TargetRef;
  readonly #phase: ObservationPhase;
  readonly #timeouts: BrowserTimeouts;
  readonly #launch: () => Promise<Browser>;
  readonly #closeTimeoutMs: number;
  readonly #abortGraceMs: number;
  #abandonedCloses = 0;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #counters = emptyCounters();
  #launches = 0;
  /** Kept after closing, so cleanup can be checked on the pages themselves. */
  readonly #pages: Page[] = [];
  #session: ActiveSession | undefined;
  /** Every browser this instance started and has not finished closing. */
  readonly #browsers = new Set<Browser>();
  #pendingLaunch: Promise<Browser> | undefined;
  #closing: Promise<void> | undefined;
  #snapshot: UiSnapshot | undefined;
  #mapping: WorkflowMapping | undefined;
  /** Set after any failure: the next attempt starts from a freshly loaded form. */
  #dirty = false;
  #busy = false;

  constructor(options: PlaywrightBrowserOptions) {
    this.#target = options.target;
    this.#phase = options.phase;
    this.#timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts };
    this.#launch = options.launch ?? launchBrowser;
    this.#closeTimeoutMs = options.closeTimeoutMs ?? CLOSE_TIMEOUT_MS;
    this.#abortGraceMs = options.abortGraceMs ?? ABORT_GRACE_MS;
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
  }

  diagnostics(): BrowserDiagnostics {
    return {
      ...this.#counters,
      launches: this.#launches,
      abandonedCloses: this.#abandonedCloses,
      browserOpen: [...this.#browsers].some((browser) => browser.isConnected()),
      pagesOpened: this.#pages.length,
      pagesOpen: this.#pages.filter((page) => !page.isClosed()).length,
    };
  }

  inspect(signal: AbortSignal): Promise<UiSnapshot> {
    return this.#exclusive(signal, 'inspect', async () => {
      try {
        const { inspection } = await this.#readySession();
        this.#snapshot = inspection.snapshot;
        return structuredClone(inspection.snapshot);
      } catch (error) {
        this.#dirty = true;
        throw new BrowserFailure(this.#classify(error, signal), this.#stageOf(error, 'inspect'));
      }
    });
  }

  configure(mapping: WorkflowMapping): Promise<void> {
    if (!this.#snapshot) return Promise.reject(new BrowserFailure('NOT_CONFIGURED', 'configure'));
    const checked = validateWorkflowMapping(this.#snapshot, mapping);
    if (!checked.ok) return Promise.reject(new BrowserFailure('INVALID_MAPPING', 'configure'));
    this.#mapping = deepFreeze({ ...checked.mapping });
    return Promise.resolve();
  }

  execute(input: ExperimentInput, signal: AbortSignal): Promise<Observation> {
    const parsed = experimentInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new BrowserFailure('INVALID_INPUT', 'execute'));
    const mapping = this.#mapping;
    if (!mapping) return Promise.reject(new BrowserFailure('NOT_CONFIGURED', 'execute'));
    const values = parsed.data;
    return this.#exclusive(signal, 'execute', async () => {
      const startedAt = this.#now();
      const observe = (result: { actualCents: number } | { errorCode: FailureCode }): Observation =>
        deepFreeze(
          observationSchema.parse({
            id: this.#newId(),
            phase: this.#phase,
            input: values,
            durationMs: Math.min(MAX_DURATION_MS, Math.max(0, Math.round(this.#now() - startedAt))),
            timestamp: new Date(startedAt).toISOString(),
            ...('actualCents' in result
              ? { status: 'OK', actualCents: result.actualCents, errorCode: null }
              : { status: 'ERROR', actualCents: null, errorCode: result.errorCode }),
          }),
        );
      try {
        return observe({ actualCents: await this.#submit(values, mapping, signal) });
      } catch (error) {
        this.#dirty = true;
        const errorCode = this.#classify(error, signal);
        // Cleanup finishes before the cancelled attempt is reported.
        if (signal.aborted) await this.close();
        return observe({ errorCode });
      }
    });
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      // A launch that finishes late must not leave a browser behind.
      await this.#pendingLaunch?.catch(() => undefined);
      await this.#disposeBrowsers();
    })();
    return this.#closing;
  }

  async #disposeBrowsers(): Promise<void> {
    this.#session = undefined;
    for (const browser of [...this.#browsers]) {
      // Playwright gives no process handle for a launched browser, so one that does not close can
      // only be left behind: it is never searched for or killed by name. It ends with the instance.
      if (!(await settledWithin(browser.close(), this.#closeTimeoutMs))) {
        this.#abandonedCloses += 1;
        // A fixed line: no address and no error text.
        console.warn(JSON.stringify({ event: 'browser_close_timeout' }));
      }
      this.#browsers.delete(browser);
    }
  }

  /** One operation at a time, closed at once when its signal aborts. */
  async #exclusive<T>(signal: AbortSignal, stage: string, work: () => Promise<T>): Promise<T> {
    if (signal.aborted) {
      await this.close();
      throw new BrowserFailure(abortCode(signal), stage);
    }
    if (this.#closing) throw new BrowserFailure('BROWSER_CLOSED', stage);
    if (this.#busy) throw new BrowserFailure('NOT_CONFIGURED', 'concurrent-use');
    this.#busy = true;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let giveUp: (reason: BrowserFailure) => void = () => undefined;
    // Closing normally makes the operation fail by itself. A hung browser may never answer it.
    const abandoned = new Promise<never>((_resolve, reject) => {
      giveUp = reject;
    });
    const closeOnAbort = () => {
      void this.close().then(() => {
        graceTimer = setTimeout(() => {
          giveUp(new BrowserFailure(abortCode(signal), stage));
        }, this.#abortGraceMs);
      });
    };
    signal.addEventListener('abort', closeOnAbort, { once: true });
    try {
      return await Promise.race([work(), abandoned]);
    } finally {
      clearTimeout(graceTimer);
      signal.removeEventListener('abort', closeOnAbort);
      if (isAborted(signal)) await this.close();
      this.#busy = false;
    }
  }

  #assertOpen(): void {
    if (this.#closing) throw new BrowserFailure('BROWSER_CLOSED', 'closed');
  }

  async #startBrowser(): Promise<Browser> {
    this.#assertOpen();
    const pending = this.#launch().then((browser) => {
      this.#browsers.add(browser);
      return browser;
    });
    this.#pendingLaunch = pending;
    try {
      const browser = await pending;
      this.#launches += 1;
      this.#assertOpen();
      return browser;
    } catch (error) {
      if (error instanceof BrowserFailure) throw error;
      throw new BrowserFailure('LAUNCH_FAILED', 'launch');
    } finally {
      this.#pendingLaunch = undefined;
    }
  }

  /** A session whose form is freshly loaded or known to be usable. */
  async #readySession(): Promise<ActiveSession> {
    const current = this.#session;
    if (current && current.browser.isConnected() && !current.page.isClosed()) {
      if (!this.#dirty) return current;
      return this.#load(current.browser, current);
    }
    await this.#disposeBrowsers();
    // One browser per fresh session: serverless Chromium runs as a single process.
    const browser = await this.#startBrowser();
    const guarded = await openGuardedSession(browser, this.#target, {
      counters: this.#counters,
      requestTimeoutMs: this.#timeouts.requestMs,
      actionTimeoutMs: this.#timeouts.actionMs,
    });
    this.#pages.push(guarded.page);
    return this.#load(browser, guarded);
  }

  async #load(browser: Browser, { page, watch }: GuardedSession): Promise<ActiveSession> {
    this.#session = undefined;
    watch.reset();
    try {
      await page.goto(this.#target.pageUrl, { waitUntil: 'load', timeout: this.#timeouts.navigationMs });
    } catch (error) {
      if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'navigation');
      if (!browser.isConnected()) throw new BrowserFailure('BROWSER_CLOSED', 'navigation');
      const code = isTimeout(error) ? 'TARGET_TIMEOUT' : 'TARGET_NAVIGATION_FAILED';
      throw new BrowserFailure(statusFailure(watch.pageStatus) ?? code, 'navigation');
    }
    const status = watch.pageStatus;
    if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'navigation');
    if (status === null || status < 200 || status >= 300) {
      const fallback = status !== null && status < 500 ? 'TARGET_UNSUPPORTED' : 'TARGET_NAVIGATION_FAILED';
      throw new BrowserFailure(statusFailure(status) ?? fallback, 'navigation');
    }

    const deadline = this.#now() + this.#timeouts.actionMs;
    while (!(await isFormSettled(page))) {
      if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'page-ready');
      if (this.#now() >= deadline) throw new BrowserFailure('TARGET_UNSUPPORTED', 'page-ready');
      await sleep(POLL_MS);
    }
    const inspection = await inspectPage(page);
    // A mapping refers to one particular form. If the form differs, the mapping means nothing.
    if (this.#mapping && JSON.stringify(inspection.snapshot) !== JSON.stringify(this.#snapshot)) {
      throw new BrowserFailure('TARGET_UNSUPPORTED', 'form-changed');
    }
    if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'page-ready');
    this.#dirty = false;
    this.#session = { browser, page, watch, inspection };
    return this.#session;
  }

  async #submit(input: ExperimentInput, mapping: WorkflowMapping, signal: AbortSignal): Promise<number> {
    let session = await this.#readySession();
    const element = (current: ActiveSession, id: string): Locator => {
      const locator = current.inspection.locators.get(id);
      if (!locator) throw new BrowserFailure('TARGET_UNSUPPORTED', 'locator');
      return locator;
    };
    const strategy = completionStrategy(this.#target.profile.completion);

    let baseline = await this.#fill(session, element, input, mapping, strategy);
    if (!baseline.resting) {
      // Left over from an earlier submission: start again from a fresh form.
      this.#dirty = true;
      session = await this.#readySession();
      baseline = await this.#fill(session, element, input, mapping, strategy);
      if (!baseline.resting) throw new BrowserFailure('OUTPUT_AMBIGUOUS', 'baseline');
    }

    signal.throwIfAborted();
    const { watch } = session;
    if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'before-submit');
    watch.reset();
    await element(session, mapping.actionId).click();
    const outcome = await this.#awaitOutcome(session, element(session, mapping.outputId), baseline, signal);

    if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'result');
    const refused = statusFailure(watch.submissionStatus);
    if (refused) throw new BrowserFailure(refused, 'result');
    if (outcome.kind === 'error') {
      const status = watch.submissionStatus;
      const code = status !== null && status >= 400 && status < 500 ? 'TARGET_UNSUPPORTED' : 'TARGET_CALCULATION_FAILED';
      throw new BrowserFailure(code, 'result');
    }
    if (outcome.kind !== 'success') throw new BrowserFailure('OUTPUT_AMBIGUOUS', 'result');
    // A new result counts only if this click sent exactly one request and it succeeded.
    const status = watch.submissionStatus;
    if (watch.submissions !== 1 || status === null || status < 200 || status >= 300) {
      throw new BrowserFailure('OUTPUT_AMBIGUOUS', 'result');
    }
    const cents = parseUsdCents(outcome.text);
    if (cents === null) throw new BrowserFailure('OUTPUT_PARSE_FAILED', 'result');
    return cents;
  }

  async #fill(
    session: ActiveSession,
    element: (current: ActiveSession, id: string) => Locator,
    input: ExperimentInput,
    mapping: WorkflowMapping,
    strategy: ReturnType<typeof completionStrategy>,
  ): Promise<Baseline> {
    const field = session.inspection.snapshot.fields.find((entry) => entry.id === mapping.amountCents);
    const amount = field ? amountText(input.amountCents, field) : null;
    if (amount === null) throw new BrowserFailure('TARGET_UNSUPPORTED', 'amount-range');

    const amountBox = element(session, mapping.amountCents);
    const membership = element(session, mapping.membership);
    const region = element(session, mapping.region);
    const weekend = element(session, mapping.weekend);
    await amountBox.fill(amount);
    await membership.selectOption({ value: input.membership });
    await region.selectOption({ value: input.region });
    await weekend.setChecked(input.weekend);
    // The form must hold exactly what the observation will claim was submitted.
    if (
      (await amountBox.inputValue()) !== amount ||
      (await membership.inputValue()) !== input.membership ||
      (await region.inputValue()) !== input.region ||
      (await weekend.isChecked()) !== input.weekend
    ) {
      throw new BrowserFailure('TARGET_UNSUPPORTED', 'fill');
    }
    return strategy(element(session, mapping.outputId));
  }

  async #awaitOutcome(
    session: ActiveSession,
    output: Locator,
    baseline: Baseline,
    signal: AbortSignal,
  ): Promise<Outcome> {
    const deadline = this.#now() + this.#timeouts.resultMs;
    for (;;) {
      signal.throwIfAborted();
      const outcome = await baseline.check(output);
      if (outcome.kind !== 'pending') return outcome;
      if (session.watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'result');
      if (this.#now() >= deadline) {
        // An unchanged output, even one still showing an older price, is never accepted.
        throw new BrowserFailure(statusFailure(session.watch.submissionStatus) ?? 'TARGET_TIMEOUT', 'result');
      }
      await sleep(POLL_MS);
    }
  }

  /** Reduces any error to a code. Messages are discarded: they can contain the target URL. */
  #classify(error: unknown, signal: AbortSignal): FailureCode {
    if (signal.aborted) return abortCode(signal);
    if (this.#session?.watch.violated()) return 'TARGET_BLOCKED';
    if (error instanceof BrowserFailure) return error.code;
    if (this.#session && !this.#session.browser.isConnected()) return 'BROWSER_CLOSED';
    if (this.#session?.page.isClosed()) return 'BROWSER_CLOSED';
    if (isTimeout(error)) return 'TARGET_TIMEOUT';
    if (error instanceof Error && /has been closed|Target closed|crashed/i.test(error.message)) {
      return 'BROWSER_CLOSED';
    }
    return 'TARGET_UNSUPPORTED';
  }

  #stageOf(error: unknown, fallback: string): string {
    return error instanceof BrowserFailure ? error.stage : fallback;
  }
}
