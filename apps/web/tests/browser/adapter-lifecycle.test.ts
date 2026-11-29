// Isolation, timeouts, cancellation, cleanup and sanitized failures with real local Chromium.
import { inspect } from 'node:util';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserFailure } from '../../src/server/domain/experiment/failures';
import { launchBrowser } from '../../src/server/infrastructure/browser/launch';
import {
  PlaywrightBrowser,
  type PlaywrightBrowserOptions,
} from '../../src/server/infrastructure/browser/playwright-browser';
import { withBrowser } from '../../src/server/ports/browser';
import { FORM_ID, FORM_MAPPING, startFakeForm, type Behaviour, type FakeForm } from '../fakes/fake-form';
import { input } from '../fakes/rule-models';

let form: FakeForm;
const sessions: PlaywrightBrowser[] = [];
/** Every browser any session started, so cleanup is checked on the browser itself. */
const started: Browser[] = [];

const tracked = (launch: () => Promise<Browser> = launchBrowser) => async () => {
  const browser = await launch();
  started.push(browser);
  return browser;
};

beforeAll(async () => {
  form = await startFakeForm();
});
beforeEach(() => {
  form.reset();
  started.length = 0;
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
});
afterAll(() => form.close());

const live = () => AbortSignal.timeout(40_000);
const stillOpen = () => started.filter((browser) => browser.isConnected()).length;

function open(behaviour: Partial<Behaviour> = {}, options: Partial<PlaywrightBrowserOptions> = {}) {
  form.reset(behaviour);
  const session = new PlaywrightBrowser({ target: form.target(), phase: 'TRAIN', launch: tracked(), ...options });
  sessions.push(session);
  return session;
}

async function ready(behaviour: Partial<Behaviour> = {}, options: Partial<PlaywrightBrowserOptions> = {}) {
  const session = open(behaviour, options);
  await session.inspect(live());
  await session.configure(FORM_MAPPING);
  return session;
}

function abortAfter(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => {
    controller.abort();
  }, ms);
  return controller.signal;
}

describe('session isolation', () => {
  // The page marks itself on first use and says so if it ever finds the mark again.
  const marker = `
    if (localStorage.getItem('seen') || document.cookie.includes('seen')) {
      form.querySelector('button').textContent = 'Carried over';
    }
    localStorage.setItem('seen', '1');
    document.cookie = 'seen=1; path=/';`;

  it('gives each session its own browser with no cookies or storage from another', async () => {
    const first = await ready({ onLoad: marker });
    // Control: within one session the mark survives a reload, so the next check can fail.
    form.behaviour.failures = 1;
    await first.execute(input(), live());
    expect(await first.execute(input(), live())).toMatchObject({ errorCode: 'TARGET_UNSUPPORTED' });

    const second = new PlaywrightBrowser({ target: form.target(), phase: 'HOLDOUT', launch: tracked() });
    sessions.push(second);
    const snapshot = await second.inspect(live());
    expect(snapshot.actions[0]?.label).toBe('Get estimate');
    expect(new Set(started).size).toBe(2);
  });
});

describe.each([
  ['default launch', [] as string[]],
  ['serverless process flags', ['--single-process', '--no-zygote']],
])('a whole session with %s', (_label, args) => {
  it('submits, recovers from a failure, and leaves no browser behind', async () => {
    const launch = tracked(() => chromium.launch({ headless: true, args }));
    const browserSession = new PlaywrightBrowser({ target: form.target(), phase: 'TRAIN', launch });
    // Shown only when an assertion fails. This sequence has failed intermittently with BROWSER_CLOSED.
    const trace: string[] = [];
    const outcomes = await withBrowser(browserSession, async (session) => {
      await session.inspect(live());
      await session.configure(FORM_MAPPING);
      let submitted = 0;
      const submit = async (values: ReturnType<typeof input>) => {
        const outcome = await session.execute(values, live());
        const { launches, browserOpen, pagesOpened, pagesOpen } = browserSession.diagnostics();
        submitted += 1;
        trace.push(
          `submission ${submitted} was ${outcome.errorCode ?? outcome.status} after ${outcome.durationMs} ms; ` +
            `launches=${launches} browserOpen=${browserOpen} pagesOpen=${pagesOpen} pagesOpened=${pagesOpened}`,
        );
        if (outcome.errorCode === 'BROWSER_CLOSED') {
          // A browser on its way down can still read as connected at once, so look again before the
          // next submission replaces it. Still connected then suggests that only the page was lost.
          await new Promise((resolve) => setTimeout(resolve, 500));
          trace.push(`  500 ms later: browser connected=${started.at(-1)?.isConnected()}`);
        }
        return outcome;
      };
      const seen = [];
      for (const dollars of [10, 25, 25]) seen.push(await submit(input({ amountCents: dollars * 100 })));
      form.behaviour.failures = 1;
      seen.push(await submit(input()));
      seen.push(await submit(input({ amountCents: 50_000 })));
      return seen;
    });
    const report = [...trace, `browsers launched: ${started.length}`].join('\n');
    expect(outcomes.map((o) => o.actualCents), report).toEqual([1_000, 2_500, 2_500, null, 50_000]);
    expect(started, report).toHaveLength(1);
    expect(stillOpen(), report).toBe(0);
  });
});

// Training and holdout use two browsers in one invocation; the serverless flags once broke that.
describe('two sessions in sequence with serverless process flags', () => {
  it('starts a second browser after the first is closed', async () => {
    const launch = tracked(() => chromium.launch({ headless: true, args: ['--single-process', '--no-zygote'] }));
    for (const phase of ['TRAIN', 'HOLDOUT'] as const) {
      await withBrowser(new PlaywrightBrowser({ target: form.target(), phase, launch }), async (session) => {
        await session.inspect(live());
        await session.configure(FORM_MAPPING);
        expect(await session.execute(input(), live())).toMatchObject({ status: 'OK', phase });
      });
    }
    expect(new Set(started).size).toBe(2);
    expect(stillOpen()).toBe(0);
  });
});

describe('cleanup', () => {
  it('closes after success, may be closed twice, and refuses later use', async () => {
    const session = await ready();
    expect(session.diagnostics()).toMatchObject({ launches: 1, browserOpen: true });
    await Promise.all([session.close(), session.close()]);
    expect(session.diagnostics().browserOpen).toBe(false);
    expect(stillOpen()).toBe(0);
    await expect(session.execute(input(), live())).rejects.toMatchObject({ code: 'BROWSER_CLOSED' });
    await expect(session.inspect(live())).rejects.toMatchObject({ code: 'BROWSER_CLOSED' });
    expect(started).toHaveLength(1);
  });

  it('closes after a failure raised inside the work', async () => {
    await expect(
      withBrowser(open({ pageStatus: 403 }), async (session) => {
        await session.inspect(live());
      }),
    ).rejects.toMatchObject({ code: 'TARGET_BLOCKED' });
    expect(started).toHaveLength(1);
    expect(stillOpen()).toBe(0);
  });

  it('relaunches once the browser dies and reports it as closed', async () => {
    const session = await ready({ delayMs: 1_500 });
    const pending = session.execute(input(), live());
    await new Promise((resolve) => setTimeout(resolve, 400));
    await started[0]?.close();
    expect(await pending).toMatchObject({ status: 'ERROR', errorCode: 'BROWSER_CLOSED' });
    expect(await session.execute(input(), live())).toMatchObject({ status: 'OK' });
    expect(session.diagnostics().launches).toBe(2);
    await session.close();
    expect(stillOpen()).toBe(0);
  });
});

describe('timeouts, cancellation and deadlines', () => {
  it('bounds a page that never loads', async () => {
    const session = open({ hangPage: true }, { timeouts: { navigationMs: 1_500, requestMs: 8_000 } });
    const began = Date.now();
    await expect(session.inspect(live())).rejects.toMatchObject({ code: 'TARGET_TIMEOUT', stage: 'navigation' });
    expect(Date.now() - began).toBeLessThan(6_000);
    await session.close();
    expect(stillOpen()).toBe(0);
  });

  it.each([
    ['cancellation', () => abortAfter(1_500), 'CANCELLED'],
    ['a deadline', () => AbortSignal.timeout(1_500), 'DEADLINE_EXCEEDED'],
  ])('stops a hung page on %s with the browser already closed', async (_label, signal, code) => {
    const session = open({ hangPage: true });
    const began = Date.now();
    await expect(session.inspect(signal())).rejects.toMatchObject({ code });
    expect(Date.now() - began).toBeLessThan(6_000);
    expect(session.diagnostics().browserOpen).toBe(false);
    expect(started).toHaveLength(1);
    expect(stillOpen()).toBe(0);
  });

  it.each([
    ['cancellation', () => abortAfter(900), 'CANCELLED'],
    ['a deadline', () => AbortSignal.timeout(900), 'DEADLINE_EXCEEDED'],
  ])('records an attempt interrupted by %s, with cleanup finished first', async (_label, signal, errorCode) => {
    const session = await ready({ hangQuote: true });
    const began = Date.now();
    const observation = await session.execute(input(), signal());
    expect(observation).toMatchObject({ status: 'ERROR', errorCode });
    expect(Date.now() - began).toBeLessThan(5_000);
    expect(session.diagnostics().browserOpen).toBe(false);
    expect(stillOpen()).toBe(0);
  });

  it('closes a browser that finishes launching after cancellation', async () => {
    const slow = tracked(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      return launchBrowser();
    });
    const session = open({}, { launch: slow });
    await expect(session.inspect(abortAfter(100))).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(started).toHaveLength(1);
    expect(stillOpen()).toBe(0);
    expect(form.requests).toEqual([]);
  });

  it('starts nothing when the signal is already aborted', async () => {
    const session = open();
    await expect(session.inspect(AbortSignal.abort())).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(started).toHaveLength(0);
  });
});

describe('sanitized failures', () => {
  it('keeps the challenge URL out of errors, observations, diagnostics and logs', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...values: unknown[]) => logged.push(...values)),
    );
    try {
      const failures: unknown[] = [];
      // A refused connection makes Playwright put the full URL in its own error message.
      const gone = await startFakeForm();
      const unreachable = new PlaywrightBrowser({ target: gone.target(), phase: 'TRAIN' });
      sessions.push(unreachable);
      await gone.close();
      failures.push(await unreachable.inspect(live()).catch((error: unknown) => error));
      failures.push(
        await open({ pageRedirect: '/editor' })
          .inspect(live())
          .catch((error: unknown) => error),
      );
      failures.push(
        await open({}, { launch: () => Promise.reject(new Error(`cannot open ${form.pageUrl}`)) })
          .inspect(live())
          .catch((error: unknown) => error),
      );
      const session = await ready({ hangQuote: true }, { timeouts: { resultMs: 800 } });
      const observation = await session.execute(input(), live());

      expect(failures.every((failure) => failure instanceof BrowserFailure)).toBe(true);
      expect(failures[2]).toMatchObject({ code: 'LAUNCH_FAILED' });
      const reported = [
        ...failures.map((failure) => inspect(failure, { depth: 5, showHidden: true })),
        ...failures.map((failure) => JSON.stringify(failure)),
        JSON.stringify([observation, session.diagnostics()]),
        ...logged.map((value) => inspect(value)),
      ].join(String.fromCharCode(10));
      // Nothing reported may name the instance, its path or even the server it was on.
      for (const part of [FORM_ID, '/estimates/', form.origin, gone.origin]) {
        expect(reported, part).not.toContain(part);
      }
      // The target object may show its origin, which is public, but never the instance.
      const target = form.target();
      const printed = [JSON.stringify({ target }), inspect(target, { depth: 5, showHidden: true }), String(target)];
      for (const part of [FORM_ID, form.pageUrl]) expect(printed.join(' '), part).not.toContain(part);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
