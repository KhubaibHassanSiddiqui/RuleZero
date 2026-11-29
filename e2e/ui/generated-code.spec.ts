// The Generated code view on local test doubles: real API handlers over emulated Redis, a scripted
// model and real local Chromium. Nothing here is evidence about a real model or a deployment.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { generateAll, identifyModel } from '../../apps/web/src/client/codegen/generate';
import type { GeneratedSource } from '../../apps/web/src/client/codegen/types';
import { runExportSchema, type RunExport } from '../../apps/web/src/shared/contract/export';
import { PlaywrightBrowser } from '../../apps/web/src/server/infrastructure/browser/playwright-browser';
import { readZip } from '../../apps/web/tests/fakes/read-zip';
import type { ApiHarness } from '../../apps/web/tests/fakes/api-harness';
import type { ScriptRunner } from '../../apps/web/src/server/ports/script-runner';
import { falsifyAndRevise } from '../../apps/web/tests/fakes/scripted-agents';
import { auditPage, CLEAN } from './audit';
import { expect, gated, lowMatchScripts, openLanding, openTab, pasteAndStart, test, waitForOutcome } from './fixtures';
import type { LocalApp } from './local-app';

const LABELS = ['C#', 'TypeScript', 'Python', 'Java'] as const;
const FILENAMES = ['PricingRules.cs', 'pricing-rules.ts', 'pricing_rules.py', 'PricingRules.java'] as const;

const panel = (page: Page) => page.getByRole('tabpanel', { name: 'Generated code' });
const viewer = (page: Page) => panel(page).locator('pre.source');
const shownSource = (page: Page) => viewer(page).evaluate((element) => element.textContent);
const language = (page: Page, label: string) => panel(page).getByRole('radio', { name: label, exact: true });
const choose = async (page: Page, label: string) => {
  await panel(page).locator('.languages label', { hasText: new RegExp(`^${label.replace('#', '\\#')}$`) }).click();
  await expect(language(page, label)).toBeChecked();
};

async function start(page: Page, app: LocalApp): Promise<void> {
  await openLanding(page, app);
  await pasteAndStart(page, (await app.challenge()).url);
  await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/);
}

async function download(page: Page, button: string): Promise<{ name: string; bytes: Buffer }> {
  const waiting = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: button, exact: true }).click();
  const saved = await waiting;
  const bytes = readFileSync(await saved.path());
  await saved.delete();
  return { name: saved.suggestedFilename(), bytes };
}

/** The run's own export, and the files the generator makes from its frozen model. */
async function expectedFrom(page: Page): Promise<{ report: RunExport; files: readonly GeneratedSource[] }> {
  const evidence = await download(page, 'Download evidence (JSON)');
  const report = runExportSchema.parse(JSON.parse(evidence.bytes.toString('utf8')));
  if (!report.frozen) throw new Error('the scripted run froze no model');
  const identity = await identifyModel(report.frozen.model, report.frozen.modelHash);
  if (!identity.ok) throw new Error(identity.code);
  const all = generateAll(identity);
  if (!all.ok) throw new Error(all.code);
  return { report, files: all.files };
}

/** Counts every script the handlers run against the store: all their reads and writes are scripts. */
function countedStore() {
  let operations = 0;
  return {
    storage: (runner: ScriptRunner): ScriptRunner => ({
      run: (script, keys, args) => {
        operations += 1;
        return runner.run(script, keys, args);
      },
    }),
    operations: () => operations,
  };
}

/**
 * Everything that could show that the server did something. The stored keys are compared only for
 * additions: keys with a lifetime, such as the 60 s rate window, disappear without any request.
 * Only this harness's keys are read, because the emulated stores of a process share their data.
 */
async function serverState(app: LocalApp, harness: ApiHarness, store: ReturnType<typeof countedStore>) {
  return {
    apiRequests: app.requests().length,
    modelCalls: harness.requests.length,
    storeOperations: store.operations(),
    keys: await harness.redis.keys(`${harness.prefix}*`),
  };
}

async function expectUntouched(
  before: Awaited<ReturnType<typeof serverState>>,
  app: LocalApp,
  harness: ApiHarness,
  store: ReturnType<typeof countedStore>,
): Promise<void> {
  const { keys, ...after } = await serverState(app, harness, store);
  const { keys: earlier, ...expected } = before;
  expect(after).toEqual(expected);
  expect(keys.filter((key) => !earlier.includes(key))).toEqual([]);
}

async function openFinished(page: Page, app: LocalApp): Promise<void> {
  await start(page, app);
  await waitForOutcome(page, 'Complete');
  // The page reads the export once when the run ends; wait for it before counting requests.
  await expect(page.getByRole('heading', { name: 'Effective limits of this run' })).toBeVisible();
  await openTab(page, 'Generated code');
  await expect(viewer(page)).toBeVisible();
}

test('the frozen model is shown, copied and downloaded in four languages without touching the server', async ({ page, app, reset, context }) => {
  const store = countedStore();
  const harness = reset({ storage: store.storage });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openFinished(page, app);
  const { report, files } = await expectedFrom(page);
  // The run itself used the store through the counter, so a count that stays still means something.
  expect(store.operations()).toBeGreaterThan(0);
  const verification = report.verification?.summary;
  const hash = report.frozen?.modelHash ?? '';

  await expect(panel(page).getByText('Frozen model', { exact: true })).toBeVisible();
  await expect(panel(page).getByText(hash, { exact: true })).toBeVisible();
  await expect(panel(page).locator('[data-verdict]')).toHaveAttribute('data-verdict', 'agreed-on-sample');
  await expect(panel(page)).toContainText(
    `${verification?.passed} of ${verification?.valid} valid independent comparisons agreed exactly`,
  );
  await expect(panel(page)).toContainText('This particular file has not been compiled or run.');
  await expect(panel(page)).toContainText('This tests the generator, not a particular file.');
  await expect(panel(page)).toContainText('Translation does not change accuracy.');
  await expect(panel(page).getByRole('heading', { name: 'Known limitations of this run' })).toBeVisible();

  const before = await serverState(app, harness, store);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('blob:')) sent.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  for (const [index, label] of LABELS.entries()) {
    await choose(page, label);
    const file = files[index];
    await expect(panel(page).locator('.source-file code')).toHaveText(FILENAMES[index] ?? '');
    expect(await shownSource(page), label).toBe(file?.source);
    await panel(page).getByRole('button', { name: `Copy ${label} source` }).click();
    await expect(panel(page).getByText('Copied', { exact: true })).toBeVisible();
    // The Windows clipboard stores line ends as CRLF. Downloads are compared exactly, below.
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replaceAll('\r\n', '\n')).toBe(file?.source);
    const single = await download(page, `Download ${FILENAMES[index]}`);
    expect(single.name).toBe(FILENAMES[index]);
    expect(single.bytes.toString('utf8')).toBe(file?.source);
    await expect(panel(page).getByText(`Download of ${FILENAMES[index]} started.`)).toBeVisible();
  }

  const archive = await download(page, 'Download all four (ZIP)');
  expect(archive.name).toBe(`rulezero-pricing-rules-${hash.slice(0, 12)}.zip`);
  const entries = readZip(new Uint8Array(archive.bytes));
  expect(entries.map((entry) => entry.name)).toEqual([...FILENAMES, 'README.md']);
  for (const [index, file] of files.entries()) expect(entries[index]?.text).toBe(file.source);
  const readme = entries[4]?.text ?? '';
  expect(readme).toContain(hash);
  expect(readme).toContain(`${verification?.passed} of ${verification?.valid} valid independent comparisons`);
  // No run, link or session detail is in anything downloaded.
  for (const entry of entries) {
    expect(entry.text).not.toContain(report.run.runId);
    expect(entry.text).not.toContain(app.target.origin);
  }

  expect(sent).toEqual([]);
  await expectUntouched(before, app, harness, store);

  // The evidence export still works from here, and only it asks the server.
  const again = await download(page, 'Download evidence (JSON)');
  expect(runExportSchema.parse(JSON.parse(again.bytes.toString('utf8'))).frozen?.modelHash).toBe(hash);
  expect(store.operations()).toBeGreaterThan(before.storeOperations);
});

test('a kept result generates while live runs are paused', async ({ page, app, reset }) => {
  const store = countedStore();
  const harness = reset({ storage: store.storage });
  await openFinished(page, app);
  harness.env['RUNS_PAUSED'] = 'true';
  await openTab(page, 'Overview');
  await openTab(page, 'Generated code');
  const before = await serverState(app, harness, store);
  await expect(viewer(page)).toContainText('public static class PricingRules');
  await choose(page, 'Python');
  await expect(viewer(page)).toContainText('def calculate_price(');
  expect((await download(page, 'Download all four (ZIP)')).bytes.length).toBeGreaterThan(1_000);
  await expectUntouched(before, app, harness, store);
});

test('copy and download failures are said, and the source stays selectable', async ({ page, app }) => {
  await openFinished(page, app);
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    URL.createObjectURL = () => {
      throw new Error('blocked');
    };
  });
  await panel(page).getByRole('button', { name: 'Copy C# source' }).click();
  await expect(panel(page).getByText('Copy failed: select the text instead')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Download PricingRules.cs' }).click();
  await expect(panel(page).getByText('The download of PricingRules.cs failed. Copy the source instead.')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Download all four (ZIP)' }).click();
  await expect(panel(page).getByText(/^The download of rulezero-pricing-rules-.*\.zip failed/)).toBeVisible();
  await expect(viewer(page)).toBeVisible();
});

test('a low match is labelled as one beside its code', async ({ page, app, reset }) => {
  reset({ scripts: lowMatchScripts, browser: (ref, phase) => new PlaywrightBrowser({ target: ref, phase }) });
  await start(page, app);
  await expect(page.locator('.rail-outcome')).toContainText('Outcome:', { timeout: 90_000 });
  await openTab(page, 'Generated code');
  await expect(panel(page).locator('[data-verdict]')).toHaveAttribute('data-verdict', 'low-match');
  await expect(panel(page)).toContainText('Low match: not a verified reconstruction');
  await expect(panel(page)).toContainText(/\d+ of \d+ valid independent comparisons agreed exactly/);
  await expect(viewer(page)).toContainText('The model states no discount cap');
});

test('nothing is generated while a run is going', async ({ page, app, reset }) => {
  const held = gated('adversarial');
  reset({ scripts: held.scripts });
  await start(page, app);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Challenge');
  await openTab(page, 'Generated code');
  await expect(panel(page).getByText('Source code is generated when the run has finished')).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
  await expect(panel(page).getByRole('radio')).toHaveCount(0);
  held.release();
  await waitForOutcome(page, 'Complete');
  await expect(viewer(page)).toBeVisible();
});

test('a run without any valid model offers no code', async ({ page, app }) => {
  await openLanding(page, app);
  await pasteAndStart(page, `${app.target.origin}/challenge/SYNTHETIC-not-a-real-token`);
  await waitForOutcome(page, 'Failed');
  await openTab(page, 'Generated code');
  await expect(panel(page).getByText('No valid model exists, so there is no code to generate')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: /Copy|Download .*\.(cs|ts|py|java|zip)|Download all/ })).toHaveCount(0);
});

test('a candidate is used only when nothing was frozen and the user chooses it', async ({ page, app, reset }) => {
  const held = gated('adversarial', falsifyAndRevise);
  reset({ scripts: held.scripts, watchIntervalMs: 200 });
  await start(page, app);
  await expect(page.locator('[data-metric="Candidate models"] dd').first()).toHaveText('1');
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await page.getByRole('button', { name: 'Yes, cancel the run' }).click();
  await expect(page.getByText('Cancel requested', { exact: true })).toBeVisible();
  held.release();
  await waitForOutcome(page, 'Cancelled');
  await openTab(page, 'Generated code');
  await expect(panel(page).getByRole('heading', { name: 'No model was frozen' })).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
  await panel(page).getByLabel('Candidate model').selectOption({ label: 'Model A (unverified)' });
  await expect(panel(page).getByText('Unverified candidate, never frozen')).toBeVisible();
  await expect(panel(page)).toContainText('Not independently verified.');
  await expect(panel(page).getByText('Frozen model', { exact: true })).toHaveCount(0);
  await expect(viewer(page)).toBeVisible();
  const readme = readZip(new Uint8Array((await download(page, 'Download all four (ZIP)')).bytes)).at(-1)?.text;
  expect(readme).toContain('UNVERIFIED CANDIDATE, never frozen');
  await expect(panel(page).locator('[data-verdict]')).toHaveCount(0);
});

test('a model that does not match its recorded hash is not translated', async ({ page, app }) => {
  // The page receives a snapshot and export whose hashes were changed on the way.
  await page.route(/\/api\/runs\/[0-9a-f-]{36}(\/export)?(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(/"modelHash":"([a-f0-9])/g, (_all, first: string) =>
      `"modelHash":"${first === '0' ? '1' : '0'}`,
    );
    await route.fulfill({ response, body });
  });
  await start(page, app);
  await waitForOutcome(page, 'Complete');
  await openTab(page, 'Generated code');
  await expect(panel(page).locator('[data-codegen-failure]')).toHaveAttribute('data-codegen-failure', 'MODEL_IDENTITY_MISMATCH');
  await expect(viewer(page)).toHaveCount(0);
});

test('an unreadable export still allows the frozen model, and says what is missing', async ({ page, app }) => {
  app.inject((entry) => entry.path.endsWith('/export'), { status: 503, body: { error: { code: 'NOT_READY', message: 'no', retryable: true, requestId: '00000000-0000-4000-8000-000000000000' } } }, 10);
  await start(page, app);
  await waitForOutcome(page, 'Complete');
  await expect(page.getByRole('button', { name: 'Read the export again' })).toBeVisible();
  await openTab(page, 'Generated code');
  await expect(viewer(page)).toContainText('public static class PricingRules');
  await expect(panel(page).locator('[data-verdict]')).toHaveAttribute('data-verdict', 'agreed-on-sample');
});

test('the language choice and the code work from the keyboard, with visible focus', async ({ page, app }) => {
  await openFinished(page, app);
  await language(page, 'C#').focus();
  await page.keyboard.press('ArrowRight');
  await expect(language(page, 'TypeScript')).toBeFocused();
  await expect(language(page, 'TypeScript')).toBeChecked();
  await expect(viewer(page)).toContainText('export function calculatePrice(');
  const ring = () => page.evaluate(() => {
    const active = document.activeElement;
    const shown = active?.matches('input[type="radio"]') ? active.nextElementSibling : active;
    return shown ? getComputedStyle(shown).outlineStyle : 'none';
  });
  expect(await ring()).toBe('solid');
  await page.keyboard.press('ArrowLeft');
  await expect(language(page, 'C#')).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(panel(page).getByRole('button', { name: 'Copy C# source' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel(page).getByRole('button', { name: 'Download PricingRules.cs' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(viewer(page)).toBeFocused();
  expect(await ring()).toBe('solid');
  await expect(viewer(page)).toHaveAccessibleName('C# source, PricingRules.cs');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('the generated code view fits every width, with long lines scrolling inside the code box', async ({ page, app }) => {
  await openFinished(page, app);
  for (const [width, height] of [[390, 844], [1_024, 768], [1_440, 900], [720, 450], [512, 384]] as const) {
    await page.setViewportSize({ width, height });
    await openTab(page, 'Generated code');
    for (const label of LABELS) {
      await choose(page, label);
      expect(await auditPage(page), `${label} at ${width}`).toEqual(CLEAN);
    }
    if (width === 390) {
      const box = await viewer(page).evaluate((element) => ({
        scrolls: element.scrollWidth > element.clientWidth,
        tall: element.scrollHeight > element.clientHeight,
      }));
      expect(box).toEqual({ scrolls: true, tall: true });
    }
  }
});
