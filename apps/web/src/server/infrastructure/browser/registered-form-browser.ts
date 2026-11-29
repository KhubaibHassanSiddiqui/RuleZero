// A browser session over one registered application. Every submission starts from a freshly loaded
// page, so that nothing carries over from an earlier one, and goes through the visible form. The
// same guarded session as LegacyMart's blocks every request but the page and its own static files.
import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Browser, Page } from 'playwright-core';
import { inputSchemaFor, type QuoteInput } from '../../../shared/contract/quote-model';
import type { RegisteredTarget } from '../../config/registered-targets';
import { abortCode, BrowserFailure, type FailureCode } from '../../domain/experiment/failures';
import { MAX_DURATION_MS, type ObservationPhase } from '../../domain/experiment/observation';
import { emptyCounters, openGuardedSession, type GuardedSession, type NetworkCounters } from './guarded-session';
import { launchBrowser } from './launch';
import { ABORT_GRACE_MS, CLOSE_TIMEOUT_MS, settledWithin } from './playwright-browser';
import type { TargetRef } from './target';

const NAVIGATION_TIMEOUT_MS = 10_000;
const ACTION_TIMEOUT_MS = 5_000;
const RESULT_TIMEOUT_MS = 6_000;
const REQUEST_TIMEOUT_MS = 10_000;
const POLL_MS = 25;
/** The output must read the same twice, this far apart, before it counts as finished. */
const SETTLE_MS = 100;
export const MAX_AMOUNT = 1_000_000;

export interface QuoteAttempt {
  readonly id: string;
  readonly phase: ObservationPhase;
  readonly input: QuoteInput;
  readonly durationMs: number;
  readonly timestamp: string;
  readonly status: 'OK' | 'ERROR';
  /** Whole units of the target's currency, or null for a failed attempt. */
  readonly amount: number | null;
  readonly errorCode: FailureCode | null;
}

/** The amount an output text states, or null when it does not state exactly one readable amount. */
export function readAmount(pattern: RegExp, text: string): number | null {
  const found = pattern.exec(text.trim())?.[1];
  if (found === undefined) return null;
  const amount = Number(found.replaceAll(',', ''));
  return Number.isSafeInteger(amount) && amount <= MAX_AMOUNT ? amount : null;
}

/** Read through a function: the signal can change while an operation is awaited. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface RegisteredFormBrowserOptions {
  readonly entry: RegisteredTarget;
  readonly ref: TargetRef;
  readonly phase: ObservationPhase;
  readonly launch?: () => Promise<Browser>;
  readonly now?: () => number;
  /** After an abort has closed the browser, how long the operation in progress may take to notice. */
  readonly abortGraceMs?: number;
}

export class RegisteredFormBrowser {
  readonly #options: RegisteredFormBrowserOptions;
  readonly #counters = emptyCounters();
  readonly #now: () => number;
  #browser: Browser | undefined;
  #session: GuardedSession | undefined;
  #pending: Promise<unknown> | undefined;
  #closing: Promise<void> | undefined;
  /** An aborted session starts no browser again, even one whose launch was already under way. */
  #aborted = false;

  constructor(options: RegisteredFormBrowserOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  counters(): NetworkCounters {
    return { ...this.#counters };
  }

  /** Loads the page and confirms that its form is still the one the registry describes. */
  async inspect(signal: AbortSignal): Promise<void> {
    await this.#guarded(signal, 'inspect', async () => {
      await this.#freshForm();
    });
  }

  /** Resolves with an observation once a submission is attempted, successful or not. */
  async execute(input: QuoteInput, signal: AbortSignal): Promise<QuoteAttempt> {
    const parsed = inputSchemaFor(this.#options.entry.domain).safeParse(input);
    if (!parsed.success) throw new BrowserFailure('INVALID_INPUT', 'execute');
    if (signal.aborted) throw new BrowserFailure(abortCode(signal), 'execute');
    if (this.#closing) throw new BrowserFailure('BROWSER_CLOSED', 'execute');
    const startedAt = this.#now();
    const base = {
      id: randomUUID(),
      phase: this.#options.phase,
      input: parsed.data,
      timestamp: new Date(startedAt).toISOString(),
    };
    const durationMs = () => Math.min(MAX_DURATION_MS, Math.max(0, Math.round(this.#now() - startedAt)));
    try {
      const amount = await this.#guarded(signal, 'execute', () => this.#submit(parsed.data, signal));
      return { ...base, durationMs: durationMs(), status: 'OK', amount, errorCode: null };
    } catch (error) {
      if (!(error instanceof BrowserFailure)) throw error;
      return { ...base, durationMs: durationMs(), status: 'ERROR', amount: null, errorCode: error.code };
    }
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      await this.#pending?.catch(() => undefined);
      await this.#dispose();
    })();
    return this.#closing;
  }

  async #dispose(): Promise<void> {
    const browser = this.#browser;
    this.#browser = undefined;
    this.#session = undefined;
    if (browser && !(await settledWithin(browser.close(), CLOSE_TIMEOUT_MS))) {
      console.warn(JSON.stringify({ event: 'browser_close_timeout' }));
    }
  }

  /** Reduces every error to a code, and closes the browser as soon as the signal aborts. */
  async #guarded<T>(signal: AbortSignal, stage: string, work: () => Promise<T>): Promise<T> {
    if (signal.aborted) throw new BrowserFailure(abortCode(signal), stage);
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let giveUp: (reason: BrowserFailure) => void = () => undefined;
    // Closing normally makes the operation fail by itself. A hung browser may never answer it.
    const abandoned = new Promise<never>((_resolve, reject) => {
      giveUp = reject;
    });
    const abort = () => {
      this.#aborted = true;
      void this.#dispose().then(() => {
        graceTimer = setTimeout(() => {
          giveUp(new BrowserFailure(abortCode(signal), stage));
        }, this.#options.abortGraceMs ?? ABORT_GRACE_MS);
      });
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      const running = work();
      // Abandoned work may still fail later; that failure is already accounted for.
      running.catch(() => undefined);
      return await Promise.race([running, abandoned]);
    } catch (error) {
      if (isAborted(signal)) throw new BrowserFailure(abortCode(signal), stage);
      if (this.#session?.watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', stage);
      if (error instanceof BrowserFailure) throw error;
      if (this.#browser && !this.#browser.isConnected()) throw new BrowserFailure('BROWSER_CLOSED', stage);
      if (error instanceof Error && error.name === 'TimeoutError') throw new BrowserFailure('TARGET_TIMEOUT', stage);
      throw new BrowserFailure('TARGET_UNSUPPORTED', stage);
    } finally {
      clearTimeout(graceTimer);
      signal.removeEventListener('abort', abort);
    }
  }

  async #ready(): Promise<GuardedSession> {
    if (this.#session && this.#browser?.isConnected() && !this.#session.page.isClosed()) return this.#session;
    await this.#dispose();
    const launching = (this.#options.launch ?? launchBrowser)();
    this.#pending = launching;
    let browser: Browser;
    try {
      browser = await launching;
    } catch {
      throw new BrowserFailure('LAUNCH_FAILED', 'launch');
    } finally {
      this.#pending = undefined;
    }
    if (this.#aborted) {
      await settledWithin(browser.close(), CLOSE_TIMEOUT_MS);
      throw new BrowserFailure('BROWSER_CLOSED', 'launch');
    }
    this.#browser = browser;
    this.#session = await openGuardedSession(browser, this.#options.ref, {
      counters: this.#counters,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      actionTimeoutMs: ACTION_TIMEOUT_MS,
    });
    return this.#session;
  }

  async #freshForm(): Promise<Page> {
    const { page, watch } = await this.#ready();
    watch.reset();
    try {
      await page.goto(this.#options.ref.pageUrl, { waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS });
    } catch {
      throw new BrowserFailure(watch.violated() ? 'TARGET_BLOCKED' : 'TARGET_NAVIGATION_FAILED', 'navigation');
    }
    const status = watch.pageStatus;
    if (watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'navigation');
    if (status === 429) throw new BrowserFailure('TARGET_RATE_LIMITED', 'navigation');
    if (status === null || status < 200 || status >= 300) {
      throw new BrowserFailure('TARGET_NAVIGATION_FAILED', 'navigation');
    }
    await this.#verifyForm(page);
    return page;
  }

  /** Exactly one visible control for each input, of the right kind, with exactly the legal choices. */
  async #verifyForm(page: Page): Promise<void> {
    const { entry } = this.#options;
    const unsupported = () => new BrowserFailure('TARGET_UNSUPPORTED', 'form-changed');
    if ((await page.locator('input[type="password"]:visible').count()) > 0) {
      throw new BrowserFailure('TARGET_BLOCKED', 'login-wall');
    }
    for (const selector of [...Object.values(entry.controls), entry.action]) {
      const locator = page.locator(selector);
      if ((await locator.count()) !== 1 || !(await locator.isVisible())) throw unsupported();
    }
    if ((await page.locator(entry.output).count()) !== 1) throw unsupported();
    for (const field of entry.domain.fields) {
      const locator = page.locator(entry.controls[field.key] ?? '');
      const shape = await locator.evaluate((element) => ({
        tag: element.tagName.toLowerCase(),
        type: element.getAttribute('type'),
        values: element instanceof HTMLSelectElement ? [...element.options].map((option) => option.value) : [],
      }));
      const fits =
        field.kind === 'integer'
          ? shape.tag === 'input' && shape.type === 'number'
          : field.kind === 'flag'
            ? shape.tag === 'input' && shape.type === 'checkbox'
            : shape.tag === 'select' && field.values.every((value) => shape.values.includes(value));
      if (!fits) throw unsupported();
    }
  }

  async #submit(input: QuoteInput, signal: AbortSignal): Promise<number> {
    const { entry } = this.#options;
    const page = await this.#freshForm();
    for (const field of entry.domain.fields) {
      const locator = page.locator(entry.controls[field.key] ?? '');
      const value = input[field.key];
      let held: unknown;
      if (field.kind === 'flag') {
        await locator.setChecked(value === true);
        held = await locator.isChecked();
      } else if (field.kind === 'choice') {
        await locator.selectOption({ value: String(value) });
        held = await locator.inputValue();
      } else {
        await locator.fill(String(value));
        held = Number(await locator.inputValue());
      }
      // The form must hold exactly what the observation will claim was submitted.
      if (held !== value) throw new BrowserFailure('TARGET_UNSUPPORTED', 'fill');
    }
    const output = page.locator(entry.output);
    const read = async () => ((await output.textContent()) ?? '').slice(0, 300).trim();
    // On a fresh page an output that already holds something could not be told from a new result.
    if ((await read()) !== '') throw new BrowserFailure('OUTPUT_AMBIGUOUS', 'baseline');
    signal.throwIfAborted();
    await page.locator(entry.action).click();

    const deadline = this.#now() + RESULT_TIMEOUT_MS;
    let previous = '';
    for (;;) {
      signal.throwIfAborted();
      const text = await read();
      if (text !== '' && text === previous) break;
      previous = text;
      if (this.#now() >= deadline) throw new BrowserFailure('TARGET_TIMEOUT', 'result');
      await sleep(text === '' ? POLL_MS : SETTLE_MS);
    }
    if (this.#session?.watch.violated()) throw new BrowserFailure('TARGET_BLOCKED', 'result');
    const amount = readAmount(entry.amountPattern, previous);
    if (amount === null) throw new BrowserFailure('OUTPUT_PARSE_FAILED', 'result');
    return amount;
  }
}
