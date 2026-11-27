// TEMPORARY Phase 2 deployment checks of the real adapter. Remove before public release, with the
// route and the target's /api/diagnostics endpoints. No model calls. The only targets are two fixed
// diagnostic paths and a challenge page on the one configured target origin. Nothing returned or
// logged contains a challenge URL.
import 'server-only';
import { readdir, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Browser } from 'playwright-core';
import { z } from 'zod';
import { ExperimentRun } from '../../application/experiment-run';
import { ExperimentRunner } from '../../application/experiment-runner';
import { createExperimentTools } from '../../application/experiment-tools';
import { bindLegacyMartTarget } from '../../config/targets';
import { BrowserFailure } from '../../domain/experiment/failures';
import { workflowMappingSchema } from '../../domain/experiment/ui';
import { withBrowser } from '../../ports/browser';
import { isServerless, launchBrowser } from './launch';
import { PlaywrightBrowser, type PlaywrightBrowserOptions } from './playwright-browser';
import { TargetRef, type TargetProfile } from './target';

const INTERRUPT_AFTER_LAUNCH_MS = 3_000;
const SHORT_NAVIGATION_MS = 3_000;

const challengeUrl = z.string().min(1).max(512);

export const adapterDiagnosticSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('redirect'), probe: z.uuid() }),
  z.strictObject({ action: z.literal('timeout'), probe: z.uuid() }),
  z.strictObject({ action: z.literal('cancel'), probe: z.uuid() }),
  z.strictObject({ action: z.literal('inspect'), challengeUrl }),
  z.strictObject({
    action: z.literal('run'),
    challengeUrl,
    mapping: workflowMappingSchema,
    inputs: z.array(z.unknown()).min(1).max(12),
    candidates: z
      .array(z.strictObject({ model: z.unknown() }))
      .min(1)
      .max(3),
  }),
]);

export type AdapterDiagnostic = z.infer<typeof adapterDiagnosticSchema>;

/** The fixed diagnostic pages. They are not part of the production target catalog. */
const diagnosticProfile = (kind: 'redirect' | 'delay'): TargetProfile => ({
  pagePath: `/api/diagnostics/${kind}/{token}`,
  tokenPattern: /^[0-9a-f-]{36}$/,
  staticPathPrefix: null,
  submissionPath: '/api/diagnostics/none/{token}',
  completion: { kind: 'appended-entry' },
});

export interface ProcessTable {
  ids(): Promise<string[]>;
  commandLine(id: string): Promise<string>;
}

// Keep these paths literal. With a variable root, Next.js file tracing packed the whole web app,
// tests included, into the function; verify-serverless-trace.mjs now fails if that happens.
const linuxProcesses: ProcessTable = {
  ids: () => readdir('/proc'),
  commandLine: (id) => readFile(`/proc/${id}/cmdline`, 'utf8'),
};

/**
 * Chromium processes visible in this function instance, as an independent view of cleanup.
 * Reads command names only. Null where /proc does not exist (local Windows).
 */
export async function countChromiumProcesses(
  table: ProcessTable = linuxProcesses,
  platform: NodeJS.Platform = process.platform,
): Promise<number | null> {
  if (platform !== 'linux') return null;
  const ids = (await table.ids()).filter((name) => /^\d+$/.test(name));
  const names = await Promise.all(
    ids.map(async (id) => {
      // A process may exit between the listing and the read; an exited one is not running.
      const commandLine = await table.commandLine(id).catch(() => '');
      return basename(commandLine.split(/[\0 ]/)[0] ?? '');
    }),
  );
  return names.filter((name) => /chrom|headless[-_]shell/i.test(name)).length;
}

/** Waits briefly for exiting processes to disappear before reporting the count. */
async function countAfterClose(before: number | null): Promise<number | null> {
  let count = await countChromiumProcesses();
  for (let attempt = 0; attempt < 30 && count !== null && before !== null && count > before; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    count = await countChromiumProcesses();
  }
  return count;
}

/** A launcher that records what it started, so cleanup is checked on the browsers themselves. */
function watchedLaunch(onLaunched: () => void = () => undefined) {
  const browsers: Browser[] = [];
  const seen = { processesDuring: null as number | null, browserVersion: null as string | null };
  return {
    browsers,
    seen,
    async launch(): Promise<Browser> {
      const browser = await launchBrowser();
      browsers.push(browser);
      seen.browserVersion = browser.version();
      seen.processesDuring = await countChromiumProcesses();
      onLaunched();
      return browser;
    },
  };
}

async function canLaunchAgain(): Promise<boolean> {
  try {
    const browser = await launchBrowser();
    try {
      await (await browser.newPage()).goto('about:blank');
      return true;
    } finally {
      await browser.close();
    }
  } catch {
    // Reported as a failed check; the cause is classified by the launch itself.
    return false;
  }
}

const failureOf = (error: unknown): { code: string; stage: string } =>
  error instanceof BrowserFailure ? { code: error.code, stage: error.stage } : { code: 'INTERNAL', stage: 'unknown' };

interface Interruption {
  name: string;
  kind: 'redirect' | 'delay';
  timeouts?: PlaywrightBrowserOptions['timeouts'];
  /** Aborts this long after the browser launches, with this reason. */
  abortAs?: 'AbortError' | 'TimeoutError';
}

/** Loads one fixed diagnostic page that must fail, then reports what was left running. */
async function interrupted(scenario: Interruption, probe: string, origin: string, hosted: boolean, outer: AbortSignal) {
  const target = TargetRef.parse(`${origin}/api/diagnostics/${scenario.kind}/${probe}`, {
    profile: diagnosticProfile(scenario.kind),
    origin,
    hosted,
  });
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const watched = watchedLaunch(() => {
    const reason = scenario.abortAs;
    // Counted from launch, so a slow cold start cannot turn this into a cancelled launch.
    if (reason) {
      timer = setTimeout(() => {
        controller.abort(new DOMException('diagnostic interruption', reason));
      }, INTERRUPT_AFTER_LAUNCH_MS);
    }
  });
  const processesBefore = await countChromiumProcesses();
  const session = new PlaywrightBrowser({
    target,
    phase: 'MANUAL',
    launch: () => watched.launch(),
    ...(scenario.timeouts ? { timeouts: scenario.timeouts } : {}),
  });
  const startedAt = Date.now();
  let failure = { code: 'NONE', stage: 'none' };
  let closedByAdapter = false;
  try {
    await session.inspect(AbortSignal.any([outer, controller.signal]));
  } catch (error) {
    failure = failureOf(error);
    // Before this code closes anything: did the adapter already clean up by itself?
    closedByAdapter = !session.diagnostics().browserOpen;
  } finally {
    clearTimeout(timer);
    await session.close();
  }
  const elapsedMs = Date.now() - startedAt;
  const { redirectsDenied, pagesOpened, pagesOpen, browserOpen } = session.diagnostics();
  const processesAfter = await countAfterClose(processesBefore);
  return {
    name: scenario.name,
    ...failure,
    elapsedMs,
    redirectsDenied,
    browsersLaunched: watched.browsers.length,
    browsersConnected: watched.browsers.filter((browser) => browser.isConnected()).length,
    browserOpen,
    pagesOpened,
    pagesOpen,
    closedByAdapter,
    processes: { before: processesBefore, during: watched.seen.processesDuring, after: processesAfter },
    browserVersion: watched.seen.browserVersion,
    followUpLaunch: await canLaunchAgain(),
  };
}

const SCENARIOS: Record<'redirect' | 'timeout' | 'cancel', Interruption[]> = {
  redirect: [{ name: 'redirect', kind: 'redirect' }],
  timeout: [
    { name: 'navigation-timeout', kind: 'delay', timeouts: { navigationMs: SHORT_NAVIGATION_MS } },
    { name: 'deadline', kind: 'delay', abortAs: 'TimeoutError' },
  ],
  cancel: [{ name: 'cancellation', kind: 'delay', abortAs: 'AbortError' }],
};

/** Drives one synthetic challenge through the adapter. The caller supplies mapping and candidates. */
async function runChallenge(
  request: Extract<AdapterDiagnostic, { action: 'inspect' | 'run' }>,
  origin: string,
  hosted: boolean,
  signal: AbortSignal,
) {
  const target = bindLegacyMartTarget(request.challengeUrl, origin, hosted);
  const watched = watchedLaunch();
  const processesBefore = await countChromiumProcesses();
  const session = new PlaywrightBrowser({ target, phase: 'TRAIN', launch: () => watched.launch() });
  const run = new ExperimentRun();
  const startedAt = Date.now();

  const work = await withBrowser(session, async (browser) => {
    const tools = createExperimentTools(run, browser);
    const inspected = await tools.inspectUi(signal);
    if (!inspected.ok) return { ok: false as const, code: inspected.error.code };
    if (request.action === 'inspect') return { ok: true as const, snapshot: inspected.value };
    const mapped = await tools.selectMapping(request.mapping);
    if (!mapped.ok) return { ok: false as const, code: mapped.error.code };
    const batch = await tools.proposeBatch({ inputs: request.inputs, purpose: 'hosted adapter check' }, signal);
    if (!batch.ok) return { ok: false as const, code: batch.error.code };
    // The first input again, submitted and recorded separately.
    const repeat = await new ExperimentRunner({ run, browser, phase: 'TRAIN' }).repeat(
      { input: request.inputs[0], purpose: 'hosted repeat check' },
      signal,
    );
    const evidenceIds = run.evidence
      .observations('TRAIN')
      .filter((observation) => observation.status === 'OK')
      .map((observation) => observation.id);
    const ranking = tools.evaluateCandidates(
      request.candidates.map((candidate) => ({ model: candidate.model, evidenceIds })),
    );
    return { ok: true as const, batch: batch.value, repeat, ranking };
  });

  const totalMs = Date.now() - startedAt;
  return {
    ...work,
    totalMs,
    observations: run.evidence.observations(),
    diagnostics: session.diagnostics(),
    browsersConnected: watched.browsers.filter((browser) => browser.isConnected()).length,
    processes: {
      before: processesBefore,
      during: watched.seen.processesDuring,
      after: await countAfterClose(processesBefore),
    },
    browserVersion: watched.seen.browserVersion,
  };
}

let runsInThisInstance = 0;

export async function runAdapterDiagnostic(
  request: AdapterDiagnostic,
  origin: string,
  hosted: boolean,
  signal: AbortSignal,
) {
  runsInThisInstance += 1;
  const runtime = {
    serverless: isServerless(),
    nodeVersion: process.versions.node,
    platform: process.platform,
    instanceRun: runsInThisInstance,
  };
  if (request.action === 'inspect' || request.action === 'run') {
    return { runtime, action: request.action, result: await runChallenge(request, origin, hosted, signal) };
  }
  const cases = [];
  for (const scenario of SCENARIOS[request.action]) {
    cases.push(await interrupted(scenario, request.probe, origin, hosted, signal));
  }
  return { runtime, action: request.action, cases };
}
