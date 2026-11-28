// TEST ONLY. One local app per worker, reset for each test.
import { test as base, expect, type Page } from '@playwright/test';
import type { ApiHarness, ApiHarnessOptions } from '../../apps/web/tests/fakes/api-harness';
import { falsifyAndRevise, propose, ruleModel, type Scripts } from '../../apps/web/tests/fakes/scripted-agents';
import { startLocalApp, type LocalApp } from './local-app';

export { expect };

export const test = base.extend<
  { app: LocalApp; reset: (options?: ApiHarnessOptions) => ApiHarness },
  { localApp: LocalApp }
>({
  localApp: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const app = await startLocalApp();
      await use(app);
      await app.stop();
    },
    { scope: 'worker', timeout: 180_000 },
  ],
  app: async ({ localApp }, use) => {
    localApp.reset();
    await use(localApp);
  },
  reset: async ({ app }, use) => {
    await use((options) => app.reset(options));
  },
});

/** A model that knows nothing: against a gold discount it agrees with few sampled inputs. */
export const lowMatchScripts: Scripts = {
  ...falsifyAndRevise,
  hypothesis: ({ rows }) => propose([ruleModel(null, null)], rows.slice(0, 3).map((row) => row.id)),
};

/** Holds one role's reply until released, so that an active run can be looked at and cancelled. */
export function gated(role: keyof Scripts, scripts: Scripts = falsifyAndRevise) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const original = scripts[role];
  const held: Scripts = {
    ...scripts,
    [role]: async (request: Parameters<Scripts[typeof role]>[0]) => {
      await gate;
      return original(request);
    },
  };
  return {
    scripts: held,
    release: () => {
      release();
    },
  };
}

/** Opens the landing page and waits until its controls work and the status is known. */
export async function openLanding(page: Page, app: LocalApp, health = 'available'): Promise<void> {
  await page.goto(app.origin);
  await expect(page.locator(`.service[data-health="${health}"]`)).toBeVisible();
}

export async function pasteAndStart(page: Page, url: string): Promise<void> {
  await page.getByText('Advanced: paste a challenge link').click();
  await page.getByLabel('Challenge link').fill(url);
  await page.getByRole('button', { name: 'Start Discovery with this link' }).click();
}

export const metric = (page: Page, label: string) => page.locator(`[data-metric="${label}"] dd`).first();

export async function waitForOutcome(page: Page, outcome: string): Promise<void> {
  await expect(page.locator('.rail-outcome')).toContainText(`Outcome: ${outcome}`, { timeout: 90_000 });
}

export async function openTab(page: Page, name: string): Promise<void> {
  await page.getByRole('tab', { name, exact: true }).click();
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
}

/** Everything the page has stored, and its address. */
export const persisted = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const dump = (store: Storage) => JSON.stringify(Object.fromEntries(Object.entries(store)));
    const databases = (await indexedDB.databases()).map((entry) => entry.name).join();
    return [location.href, document.cookie, dump(localStorage), dump(sessionStorage), databases].join('\n');
  });
