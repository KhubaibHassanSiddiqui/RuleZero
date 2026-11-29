// Recovery and every way a run can end or fail to be read, on local test doubles.
import type { Page } from '@playwright/test';
import { PlaywrightBrowser } from '../../apps/web/src/server/infrastructure/browser/playwright-browser';
import { BrowserFailure } from '../../apps/web/src/server/domain/experiment/failures';
import { falsifyAndRevise } from '../../apps/web/tests/fakes/scripted-agents';
import {
  expect,
  gated,
  lowMatchScripts,
  metric,
  openLanding,
  openTab,
  pasteAndStart,
  test,
  waitForOutcome,
} from './fixtures';
import type { LocalApp } from './local-app';

const refusal = (code: string, message = 'refused') => ({
  error: { code, message, retryable: true, requestId: '00000000-0000-4000-8000-000000000000' },
});
const isRead = (entry: { method: string }) => entry.method === 'GET';
const isSnapshot = (entry: { method: string; path: string }) =>
  entry.method === 'GET' && /^\/api\/runs\/[0-9a-f-]{36}$/.test(entry.path);
const executes = (app: LocalApp) => app.requests().filter((entry) => entry.path.endsWith('/execute')).length;

async function startRun(page: Page, app: LocalApp, url?: string): Promise<string> {
  await openLanding(page, app);
  await pasteAndStart(page, url ?? (await app.challenge()).url);
  await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/);
  return page.url().split('/').at(-1) ?? '';
}

const traceSequence = (page: Page) =>
  page.getByRole('region', { name: 'Execution trace' }).locator('li.trace-entry strong').allInnerTexts();

test('a reload during a run resumes the events without gaps or repeats and never executes again', async ({ page, app, reset }) => {
  const held = gated('adversarial');
  reset({ scripts: held.scripts });
  await startRun(page, app);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Challenge');
  await page.reload();
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Challenge');
  // This page no longer holds the link or the request.
  await expect(page.getByText('This tab holds the execution request open.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Execute run' })).toHaveCount(0);
  held.release();
  await waitForOutcome(page, 'Complete');
  const titles = await traceSequence(page);
  expect(titles.filter((title) => title === 'Run started')).toHaveLength(1);
  expect(titles.filter((title) => title === 'Model frozen')).toHaveLength(1);
  expect(titles.filter((title) => title === 'Run ended: Complete')).toHaveLength(1);
  expect(executes(app)).toBe(1);
});

test('a broken execute request is shown as reconnecting and only reads follow', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  reset({ scripts: held.scripts });
  await openLanding(page, app);
  app.inject((entry) => entry.path.endsWith('/execute'), 'detach');
  await pasteAndStart(page, (await app.challenge()).url);
  await expect(page.getByText('The connection to the execution broke: reconnecting')).toBeVisible();
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');
  held.release();
  await waitForOutcome(page, 'Complete');
  expect(app.mutations()).toEqual(['POST /api/runs', 'POST /api/runs/:id/execute']);
});

test('failed and limited reads are explained, cancel stays available, and the real outcome is shown', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  const harness = reset({ scripts: held.scripts, watchIntervalMs: 200 });
  await startRun(page, app);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');

  app.inject(isRead, 'drop', 2);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel run' })).toBeEnabled();
  await expect(metric(page, 'Training observations')).toHaveText('8');
  await expect(page.getByText('Reconnecting', { exact: true })).toHaveCount(0, { timeout: 30_000 });

  app.inject(isRead, { status: 429, body: refusal('RATE_LIMIT') }, 1);
  await expect(page.getByText('Reading too often')).toBeVisible();

  // Keeping the run sends nothing.
  await page.getByRole('button', { name: 'Cancel run' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel this run?' });
  await expect(dialog.getByRole('button', { name: 'Keep it running' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(app.mutations().some((line) => line.endsWith('/cancel'))).toBe(false);

  await page.getByRole('button', { name: 'Cancel run' }).click();
  await page.getByRole('button', { name: 'Yes, cancel the run' }).click();
  await waitForOutcome(page, 'Cancelled');
  await expect(page.locator('.rail li[data-state="stopped"]')).toContainText('Infer');
  await expect(page.locator('.rail li[data-state="unstarted"]').filter({ hasText: 'Verify' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'none');
  await expect(metric(page, 'Exact-match accuracy')).toHaveText('Not measured');
  await expect(page.getByRole('button', { name: 'Download evidence (JSON)' })).toBeEnabled();
  expect(await harness.redis.exists(`${harness.prefix}active`)).toBe(0);
  expect(executes(app)).toBe(1);
});

test('an accepted cancel reads as requested until the run says what happened, and exports', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  // The execution looks for the cancel only when it next records something.
  reset({ scripts: held.scripts, watchIntervalMs: 600_000 });
  await startRun(page, app);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await page.getByRole('button', { name: 'Yes, cancel the run' }).click();
  await expect(page.getByText('Cancel requested', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel run' })).toBeDisabled();
  await expect(page.locator('.rail-outcome')).toContainText('Now: Inferring rules');
  held.release();
  await waitForOutcome(page, 'Cancelled');
  await expect(page.getByText('Cancel requested', { exact: true })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download evidence (JSON)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^rulezero-run-[0-9a-f-]{36}.json$/);
  await file.delete();
});

test('an execution whose lease is gone ends as interrupted and is not resumed', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  // The dead invocation must not notice by itself within this test.
  const harness = reset({ scripts: held.scripts, watchIntervalMs: 600_000 });
  await startRun(page, app);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');
  await harness.redis.del(`${harness.prefix}active`);
  await waitForOutcome(page, 'Partial');
  await expect(page.getByText('Execution interrupted')).toBeVisible();
  await expect(page.locator('.support code').first()).toHaveText('INTERRUPTED');
  await expect(page.getByText('This run ended without writing its report.')).toBeVisible();
  await openTab(page, 'Models');
  await expect(page.getByText('revision records are not available')).toBeVisible();
  held.release();
  expect(executes(app)).toBe(1);
});

test('a challenge that is not usable fails with its code and a way to start again', async ({ page, app }) => {
  await startRun(page, app, `${app.target.origin}/challenge/SYNTHETIC-not-a-real-token`);
  await waitForOutcome(page, 'Failed');
  await expect(page.locator('.support code').first()).toHaveText(/TARGET_/);
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'none');
  await expect(page.getByRole('link', { name: 'Start a new challenge' }).first()).toBeVisible();
  await openTab(page, 'Compare');
  await expect(page.getByText('This run has no frozen model')).toBeVisible();
});

test('a run that could not challenge its model is partial, with its warnings', async ({ page, app, reset }) => {
  reset({ scripts: { ...falsifyAndRevise, adversarial: () => 'this is not a decision' } });
  await startRun(page, app);
  await waitForOutcome(page, 'Partial');
  // A real warning is in view at once; refused replies stay in the closed run notes.
  await expect(page.getByText(/This run has (a warning|warnings)/)).toBeVisible();
  await expect(page.getByText('The rules were not fully challenged').first()).toBeVisible();
  await expect(page.getByText(/^Run notes: .*rejected/)).toBeVisible();
  await expect(page.locator('[data-verdict]')).not.toHaveAttribute('data-verdict', 'agreed-on-sample');
});

test('a low match is not presented as a verified reconstruction', async ({ page, app, reset }) => {
  reset({ scripts: lowMatchScripts });
  await startRun(page, app);
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'low-match', { timeout: 90_000 });
  await expect(page.getByText('Low match: not a verified reconstruction')).toBeVisible();
  await expect(page.locator('.notice.tone-success')).toHaveCount(0);
  await openTab(page, 'Verification');
  await expect(page.getByRole('region', { name: 'Differences table' }).locator('tbody tr').first()).toBeVisible();
});

test('a missing run, an invalid ID and another session’s run all read the same', async ({ page, app, browser }) => {
  const runId = await startRun(page, app);
  await waitForOutcome(page, 'Complete');
  const other = await browser.newPage();
  for (const id of [runId, '00000000-0000-4000-8000-000000000000', 'not-a-run']) {
    await other.goto(`${app.origin}/run/${id}`);
    await expect(other.getByRole('heading', { name: 'Run not available' })).toBeVisible();
    await expect(other.getByText('These cases cannot be told apart.')).toBeVisible();
  }
  await other.close();
});

test('another session is told the service is busy and its run stays queued', async ({ page, app, reset, browser }) => {
  const held = gated('hypothesis');
  reset({ scripts: held.scripts });
  await startRun(page, app);
  await expect(page.locator('.rail li[data-state="active"]')).toBeVisible();
  const other = await browser.newPage();
  await startRun(other, app);
  await expect(other.getByText('Another run is executing')).toBeVisible();
  await expect(other.locator('.rail-outcome')).toContainText('Queued');
  held.release();
  await waitForOutcome(page, 'Complete');
  await other.close();
});

test('a failed comparison uses one, shows no price and is not retried', async ({ page, app, reset }) => {
  const harness = reset({
    browser: (ref, phase) => {
      const session = new PlaywrightBrowser({ target: ref, phase });
      if (phase !== 'MANUAL') return session;
      return {
        inspect: () => Promise.reject(new BrowserFailure('TARGET_UNSUPPORTED', 'test')),
        configure: (mapping) => session.configure(mapping),
        execute: (input, signal) => session.execute(input, signal),
        close: () => session.close(),
      };
    },
  });
  await startRun(page, app);
  await waitForOutcome(page, 'Complete');
  await openTab(page, 'Compare');
  const compare = page.getByRole('button', { name: 'Compare', exact: true });
  await page.getByLabel('Cart amount (whole USD, 1 to 500)').fill('100');
  await compare.click();
  await expect(page.getByText('Target not usable')).toBeVisible();
  await expect(page.getByText('One comparison was used.')).toBeVisible();
  await expect(page.getByTestId('quota')).toContainText('4');
  await expect(page.getByRole('region', { name: 'Latest comparison' })).toHaveCount(0);
  const rows = page.getByRole('region', { name: 'Manual comparisons table' }).locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('no price');
  const sent = () => app.mutations().filter((line) => line.endsWith('/compare')).length;
  expect(sent()).toBe(1);

  app.inject((entry) => entry.path.endsWith('/compare'), { status: 409, body: refusal('BUSY') });
  await compare.click();
  await expect(page.getByText('Browser busy')).toBeVisible();
  app.inject((entry) => entry.path.endsWith('/compare'), 'drop');
  await compare.click();
  await expect(page.getByText('Whether a comparison was used is unknown.')).toBeVisible();
  expect(sent()).toBe(3);

  // Paused after the run finished: nothing more is sent, and the run stays readable.
  harness.env['RUNS_PAUSED'] = 'true';
  await compare.click();
  await expect(page.getByText('Comparisons are temporarily unavailable')).toBeVisible();
  await expect(compare).toBeDisabled();
  expect(sent()).toBe(3);
  await openTab(page, 'Verification');
  await expect(page.getByText('30 of 30 valid comparisons', { exact: false })).toBeVisible();
});

test('the last comparison closes the form, with the quota as the server states it', async ({ page, app, reset }) => {
  reset({ env: { MAX_MANUAL_COMPARES: '1' } });
  await startRun(page, app);
  await waitForOutcome(page, 'Complete');
  await openTab(page, 'Compare');
  await expect(page.getByTestId('quota')).toContainText('1');
  await page.getByLabel('Cart amount (whole USD, 1 to 500)').fill('100');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Latest comparison' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('quota')).toContainText('0');
  await expect(page.getByText('No manual comparison is left for this run.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeDisabled();
  expect(app.mutations().filter((line) => line.endsWith('/compare'))).toHaveLength(1);
});

test('an unavailable export is explained and can be read again', async ({ page, app }) => {
  app.inject((entry) => entry.path.endsWith('/export'), { status: 503, body: refusal('STORAGE_UNAVAILABLE') });
  await startRun(page, app);
  await waitForOutcome(page, 'Complete');
  await expect(page.getByRole('button', { name: 'Read the export again' })).toBeVisible();
  await openTab(page, 'Models');
  await expect(page.getByText('Revision records come from the export')).toBeVisible();
  await page.getByRole('button', { name: 'Read the export again' }).click();
  await expect(page.getByRole('region', { name: 'Revision table' })).toBeVisible();
  await openTab(page, 'Overview');
  app.inject((entry) => entry.path.endsWith('/export'), { status: 500, body: refusal('INTERNAL') });
  await page.getByRole('button', { name: 'Download evidence (JSON)' }).click();
  await expect(page.getByText('Export failed')).toBeVisible();
});

test('a finished run is read once: polling stops and the export is fetched once', async ({ page, app }) => {
  await startRun(page, app);
  await waitForOutcome(page, 'Complete');
  await expect(page.getByRole('heading', { name: 'Effective limits of this run' })).toBeVisible();
  await openTab(page, 'Verification');
  await openTab(page, 'Evidence');
  const reads = () => app.requests().filter(isRead).length;
  const settled = reads();
  // Longer than the active interval: a poller that had not stopped would have read again.
  await page.waitForTimeout(4_500);
  expect(reads()).toBe(settled);
  expect(app.requests().filter((entry) => entry.path.endsWith('/export'))).toHaveLength(1);
  expect(app.requests().filter(isSnapshot).length).toBeGreaterThan(0);
});
