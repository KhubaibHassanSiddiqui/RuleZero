// For visual inspection only, and only when asked: set RZ_SCREENSHOT_DIR to a folder outside the
// repository. All data is synthetic and local. Challenge links are never on screen in these states.
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { PlaywrightBrowser } from '../../apps/web/src/server/infrastructure/browser/playwright-browser';
import { expect, gated, lowMatchScripts, openLanding, openTab, pasteAndStart, test, waitForOutcome } from './fixtures';

const directory = process.env['RZ_SCREENSHOT_DIR'];

const SIZES = [
  { name: 'wide', width: 1_440, height: 900 },
  { name: 'medium', width: 1_024, height: 768 },
  { name: 'phone', width: 390, height: 844 },
] as const;

test.skip(!directory, 'set RZ_SCREENSHOT_DIR to capture screenshots');

async function shoot(page: Page, name: string, size: string, fullPage = true): Promise<void> {
  await page.screenshot({ path: join(directory ?? '', `${size}-${name}.png`), fullPage });
}

for (const size of SIZES) {
  test(`landing, entry and paused at ${size.name}`, async ({ page, app, reset }) => {
    await page.setViewportSize(size);
    await openLanding(page, app);
    await shoot(page, '01-landing', size.name);
    await shoot(page, '02-landing-first-screen', size.name, false);
    reset({ env: { RUNS_PAUSED: 'true' } });
    await openLanding(page, app, 'paused');
    await page.getByText('Advanced: paste a challenge link').click();
    await page.locator('#start').screenshot({ path: join(directory ?? '', `${size.name}-03-paused-entry.png`) });
  });

  test(`workspace views at ${size.name}`, async ({ page, app, reset }) => {
    await page.setViewportSize(size);
    const held = gated('adversarial');
    reset({ scripts: held.scripts });
    await openLanding(page, app);
    await pasteAndStart(page, (await app.challenge()).url);
    await expect(page.locator('.rail li[data-state="active"]')).toContainText('Challenge');
    await expect(page.locator('[data-metric="Candidate models"] dd').first()).toHaveText('1');
    await shoot(page, '04-active', size.name);
    held.release();
    await waitForOutcome(page, 'Complete');
    await expect(page.getByRole('heading', { name: 'Effective limits of this run' })).toBeVisible();
    await shoot(page, '05-complete-overview', size.name);
    for (const [tab, name] of [
      ['Evidence', '06-evidence'],
      ['Models', '07-models'],
      ['Verification', '08-verification'],
    ] as const) {
      await openTab(page, tab);
      await shoot(page, name, size.name);
    }
    await openTab(page, 'Generated code');
    await expect(page.locator('pre.source')).toBeVisible();
    await shoot(page, '15-generated-code', size.name);
    await page.locator('#source-heading').scrollIntoViewIfNeeded();
    await shoot(page, '16-generated-source', size.name, false);
    await page.locator('.languages label', { hasText: 'Python' }).click();
    await page.locator('.panel:not([hidden])').screenshot({ path: join(directory ?? '', `${size.name}-17-python-panel.png`) });
    await openTab(page, 'Compare');
    await page.getByLabel('Cart amount (whole USD, 1 to 500)').fill('237');
    await page.getByLabel('Membership').selectOption('gold');
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Latest comparison' })).toBeVisible({ timeout: 60_000 });
    await shoot(page, '09-compare', size.name);
    if (size.name === 'phone') {
      await openTab(page, 'Activity');
      await shoot(page, '10-activity', size.name);
    }
    await openTab(page, 'Evidence');
    await page.getByRole('button', { name: /^Details of evidence/ }).first().click();
    await shoot(page, '11-record-drawer', size.name, false);
  });

  test(`low match, failure and comparison failure at ${size.name}`, async ({ page, app, reset }) => {
    await page.setViewportSize(size);
    reset({
      scripts: lowMatchScripts,
      browser: (ref, phase) => new PlaywrightBrowser({ target: ref, phase }),
    });
    await openLanding(page, app);
    await pasteAndStart(page, (await app.challenge()).url);
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'low-match', { timeout: 90_000 });
    await openTab(page, 'Verification');
    await expect(page.getByRole('region', { name: 'Differences table' })).toBeVisible();
    await shoot(page, '12-low-match', size.name);
    reset();
    await openLanding(page, app);
    await pasteAndStart(page, `${app.target.origin}/challenge/SYNTHETIC-not-a-real-token`);
    await waitForOutcome(page, 'Failed');
    await shoot(page, '13-failed', size.name);
    await page.goto(`${app.origin}/run/00000000-0000-4000-8000-000000000000`);
    await expect(page.getByRole('heading', { name: 'Run not available' })).toBeVisible();
    await shoot(page, '14-unavailable', size.name);
  });
}
