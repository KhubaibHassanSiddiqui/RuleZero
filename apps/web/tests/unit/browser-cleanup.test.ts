// A browser that stops answering must not keep a run from being finalized. The "browser" here is a
// stub: this shows that waiting ends, not how any real Chromium hangs.
import type { Browser } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';
import { bindLegacyMartTarget } from '../../src/server/config/targets';
import { PlaywrightBrowser } from '../../src/server/infrastructure/browser/playwright-browser';

const target = bindLegacyMartTarget('http://localhost:3001/challenge/abc', 'http://localhost:3001', false);
/** Never settles. */
const never = (): Promise<never> => new Promise(() => undefined);

/** Launches, then answers nothing: neither a new context nor, if asked to, its own close. */
function hungBrowser(close: () => Promise<void>) {
  const closed = vi.fn(close);
  const newContext = vi.fn(never);
  const browser = { close: closed, newContext, isConnected: () => true } as unknown as Browser;
  return { browser, closed, newContext };
}

const sessionOver = (browser: Browser) =>
  new PlaywrightBrowser({
    target,
    phase: 'TRAIN',
    launch: () => Promise.resolve(browser),
    closeTimeoutMs: 50,
    abortGraceMs: 50,
  });

describe('browser cleanup', () => {
  it.each([
    ['closes', () => Promise.resolve(), 0],
    ['refuses to close', () => Promise.reject(new Error('already gone')), 0],
    ['never answers the close', () => never(), 1],
  ])('ends an aborted operation when the browser %s', async (_name, close, abandoned) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hung = hungBrowser(close);
    const session = sessionOver(hung.browser);
    const controller = new AbortController();
    const inspected = expect(session.inspect(controller.signal)).rejects.toMatchObject({ code: 'CANCELLED' });
    await vi.waitFor(() => {
      expect(hung.newContext).toHaveBeenCalled();
    });
    controller.abort();
    await inspected;
    await session.close();
    expect(hung.closed).toHaveBeenCalledTimes(1);
    expect(session.diagnostics().abandonedCloses).toBe(abandoned);
    expect(warn.mock.calls).toEqual(abandoned ? [['{"event":"browser_close_timeout"}']] : []);
    warn.mockRestore();
  });

  it('refuses further work once closed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = sessionOver(hungBrowser(() => never()).browser);
    await session.close();
    await expect(session.inspect(new AbortController().signal)).rejects.toMatchObject({ code: 'BROWSER_CLOSED' });
    warn.mockRestore();
  });
});
