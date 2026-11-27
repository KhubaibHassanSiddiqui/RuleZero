// Phase 0 feasibility spike: fixed owned page, fixed inputs, no model calls.
// The Phase 2 BrowserPort replaces this.
import 'server-only';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { isServerless, launchBrowser } from './launch';
import { isAllowedRequest, SPIKE_PAGE_PATH } from './policy';

/** Includes a consecutive repeat, so result readiness cannot depend on the text changing. */
const AMOUNTS = [10, 25, 25, 1, 500] as const;
const STEP_TIMEOUT_MS = 10_000;

export type SpikeFailure =
  | 'LAUNCH_FAILED'
  | 'BROWSER_CLOSED'
  | 'TARGET_BLOCKED'
  | 'TARGET_TIMEOUT'
  | 'TARGET_UNSUPPORTED'
  | 'CANCELLED';

export interface SpikeSubmission {
  amountDollars: number;
  displayed: string;
  sequence: number;
  durationMs: number;
}

/** Runtime facts for the hosted gate. `instanceRun` 1 means first spike in this instance (cold). */
export interface SpikeRuntime {
  serverless: boolean;
  nodeVersion: string;
  instanceRun: number;
}

let runsInThisInstance = 0;

const ERROR_NAME = /^[A-Za-z]{1,40}$/;

/** Only the error class name: messages can carry paths or launch arguments. */
const errorName = (error: unknown): string =>
  error instanceof Error && ERROR_NAME.test(error.name) ? error.name : 'Unknown';

export type SpikeReport = SpikeRuntime &
  (
  | {
      ok: true;
      browserVersion: string;
      launchMs: number;
      /** Launch time of the second browser, used for the fresh session. */
      relaunchMs: number;
      totalMs: number;
      submissions: SpikeSubmission[];
      editorBlocked: boolean;
      freshContextClean: boolean;
    }
  | {
      ok: false;
      code: SpikeFailure;
      stage: string;
      /** null when the browser never launched. */
      launchMs: number | null;
      errorName: string | null;
      totalMs: number;
    }
  );

async function guardedContext(browser: Browser, origin: string): Promise<BrowserContext> {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  context.setDefaultTimeout(STEP_TIMEOUT_MS);
  await context.route('**/*', async (route) => {
    const request = route.request();
    try {
      if (!isAllowedRequest(request.method(), request.url(), origin)) {
        await route.abort('blockedbyclient');
        return;
      }
      // Fetch without following redirects; the owned target must never redirect.
      const response = await route.fetch({ maxRedirects: 0, timeout: STEP_TIMEOUT_MS });
      if (response.status() >= 300 && response.status() < 400) {
        await route.abort('blockedbyclient');
        return;
      }
      await route.fulfill({ response });
    } catch {
      // Page or context closed mid-request; abort is best effort and the step itself fails.
      await route.abort('failed').catch(() => undefined);
    }
  });
  await context.routeWebSocket(/.*/, (socket) => socket.close());
  return context;
}

async function openSpikePage(context: BrowserContext, origin: string): Promise<Page> {
  const page = await context.newPage();
  // Only windows the page itself opens; must not close pages that this code creates.
  page.on('popup', (popup) => void popup.close().catch(() => undefined));
  const response = await page.goto(`${origin}${SPIKE_PAGE_PATH}`, { waitUntil: 'load' });
  if (!response?.ok()) throw new Error('spike page unavailable');
  return page;
}

export async function runBrowserSpike(targetOrigin: string, signal: AbortSignal): Promise<SpikeReport> {
  const startedAt = Date.now();
  runsInThisInstance += 1;
  const runtime: SpikeRuntime = {
    serverless: isServerless(),
    nodeVersion: process.versions.node,
    instanceRun: runsInThisInstance,
  };
  let launchMs: number | null = null;
  let stage = 'launch';
  let browser: Browser | undefined;
  const closeOnAbort = () => void browser?.close().catch(() => undefined);
  const failed = (code: SpikeFailure, error?: unknown): SpikeReport => ({
    ...runtime,
    ok: false,
    code,
    stage,
    launchMs,
    errorName: error === undefined ? null : errorName(error),
    totalMs: Date.now() - startedAt,
  });

  try {
    signal.throwIfAborted();
    browser = await launchBrowser();
    signal.addEventListener('abort', closeOnAbort, { once: true });
    signal.throwIfAborted();
    launchMs = Date.now() - startedAt;

    stage = 'open';
    const context = await guardedContext(browser, targetOrigin);
    const page = await openSpikePage(context, targetOrigin);

    stage = 'submit';
    const output = page.getByRole('status', { name: 'Final price' });
    const submissions: SpikeSubmission[] = [];
    for (const [index, amountDollars] of AMOUNTS.entries()) {
      signal.throwIfAborted();
      const sequence = index + 1;
      const submittedAt = Date.now();
      await page.getByLabel('Cart amount (USD)').fill(String(amountDollars));
      await page.getByRole('button', { name: 'Calculate quote' }).click();
      await page.locator(`output[data-result-sequence="${sequence}"]`).waitFor();
      const displayed = (await output.innerText()).trim();
      if (displayed !== `$${amountDollars}.00`) return failed('TARGET_UNSUPPORTED');
      submissions.push({ amountDollars, displayed, sequence, durationMs: Date.now() - submittedAt });
    }

    stage = 'block-editor';
    // Only the policy's own abort counts; any other navigation failure is not proof of blocking.
    const editorBlocked = await page.goto(`${targetOrigin}/editor`).then(
      () => false,
      (error: unknown) => error instanceof Error && error.message.includes('ERR_BLOCKED_BY_CLIENT'),
    );
    const browserVersion = browser.version();

    // A separate browser per fresh session: with the serverless single-process flag, a second
    // context in the same browser failed.
    stage = 'relaunch';
    await browser.close();
    signal.throwIfAborted();
    const relaunchStartedAt = Date.now();
    browser = await launchBrowser();
    signal.throwIfAborted();
    const relaunchMs = Date.now() - relaunchStartedAt;

    stage = 'fresh-context';
    const fresh = await guardedContext(browser, targetOrigin);
    const freshPage = await openSpikePage(fresh, targetOrigin);
    const freshContextClean = (await freshPage.locator('output[data-result-sequence="0"]').count()) === 1;

    if (!editorBlocked || !freshContextClean) return failed('TARGET_UNSUPPORTED');
    return {
      ...runtime,
      ok: true,
      browserVersion,
      launchMs,
      relaunchMs,
      totalMs: Date.now() - startedAt,
      submissions,
      editorBlocked,
      freshContextClean,
    };
  } catch (error) {
    if (signal.aborted) return failed('CANCELLED', error);
    if (stage === 'launch' || stage === 'relaunch') return failed('LAUNCH_FAILED', error);
    if (browser && !browser.isConnected()) return failed('BROWSER_CLOSED', error);
    return failed(errorName(error) === 'TimeoutError' ? 'TARGET_TIMEOUT' : 'TARGET_BLOCKED', error);
  } finally {
    signal.removeEventListener('abort', closeOnAbort);
    await browser?.close().catch(() => undefined);
  }
}
