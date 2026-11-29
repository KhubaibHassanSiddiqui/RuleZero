// Keyboard use, reduced motion and layout at the three widths and at 200% zoom. Zoom is reproduced
// by its effect on the layout: half the CSS pixels in each direction.
import type { Locator, Page } from '@playwright/test';
import { auditPage, CLEAN } from './audit';
import { expect, gated, openLanding, pasteAndStart, test, waitForOutcome } from './fixtures';

const SIZES = [
  { name: '390x844', width: 390, height: 844 },
  { name: '1024x768', width: 1_024, height: 768 },
  { name: '1440x900', width: 1_440, height: 900 },
  { name: '200% of 1440x900', width: 720, height: 450 },
  { name: '200% of 1024x768', width: 512, height: 384 },
] as const;

/** Presses Tab until the control has focus, as a keyboard user would reach it. */
async function tabTo(page: Page, control: Locator, limit = 80): Promise<void> {
  for (let index = 0; index < limit; index += 1) {
    if (await control.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`not reachable by Tab: ${String(control)}`);
}

const focusRing = (page: Page) =>
  page.evaluate(() => (document.activeElement ? getComputedStyle(document.activeElement).outlineStyle : 'none'));

test('start, cancel, tabs, export and compare work from the keyboard alone', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  reset({ scripts: held.scripts, watchIntervalMs: 200 });
  await openLanding(page, app);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  const startButton = page.getByRole('button', { name: 'Start Discovery', exact: true });
  await tabTo(page, startButton);
  expect(await focusRing(page)).toBe('solid');

  // The paste form, entirely by keyboard.
  const summary = page.getByText('Advanced: paste a challenge link');
  await tabTo(page, summary);
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByLabel('Challenge link'));
  await page.keyboard.insertText((await app.challenge()).url);
  await page.keyboard.press('Enter');
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');

  await tabTo(page, page.getByRole('button', { name: 'Cancel run' }));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Cancel this run?' });
  await expect(dialog.getByRole('button', { name: 'Keep it running' })).toBeFocused();
  // Enter on the focused, safe choice cancels nothing, and focus returns to where it was.
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(app.mutations().some((line) => line.endsWith('/cancel'))).toBe(false);

  held.release();
  await waitForOutcome(page, 'Complete');

  const overview = page.getByRole('tab', { name: 'Overview' });
  await tabTo(page, overview);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Evidence' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Evidence' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Compare' })).toBeFocused();
  await tabTo(page, page.getByLabel('Cart amount (whole USD, 1 to 500)'));
  await page.keyboard.type('250');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Latest comparison' })).toContainText('Exact match', {
    timeout: 60_000,
  });

  await page.getByRole('tab', { name: 'Compare' }).focus();
  await page.keyboard.press('Home');
  await expect(overview).toBeFocused();
  const download = page.waitForEvent('download');
  await tabTo(page, page.getByRole('button', { name: 'Download evidence (JSON)' }));
  await page.keyboard.press('Enter');
  await (await download).delete();
});

test('reduced motion removes smooth scrolling and no animation runs', async ({ page, app }) => {
  await openLanding(page, app);
  const motion = () =>
    page.evaluate(() => ({
      scroll: getComputedStyle(document.documentElement).scrollBehavior,
      running: document.getAnimations().length,
    }));
  expect((await motion()).running).toBe(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await motion()).toEqual({ scroll: 'auto', running: 0 });
});

test('the landing page, with every part open, fits each width', async ({ page, app }) => {
  await openLanding(page, app);
  await page.getByText('Advanced: paste a challenge link').click();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    expect(await auditPage(page), size.name).toEqual(CLEAN);
  }
});

test('the paused landing page fits each width', async ({ page, app, reset }) => {
  reset({ env: { RUNS_PAUSED: 'true' } });
  await openLanding(page, app, 'paused');
  for (const size of SIZES) {
    await page.setViewportSize(size);
    expect(await auditPage(page), size.name).toEqual(CLEAN);
  }
});

test('every view of a finished run fits each width, in the layout meant for it', async ({ page, app }) => {
  await openLanding(page, app);
  await pasteAndStart(page, (await app.challenge()).url);
  await waitForOutcome(page, 'Complete');
  await expect(page.getByRole('heading', { name: 'Effective limits of this run' })).toBeVisible();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const layout = size.width >= 1_200 ? 'wide' : size.width >= 768 ? 'medium' : 'narrow';
    await expect(page.locator('.workspace')).toHaveAttribute('data-layout', layout);
    const tabs = ['Overview', 'Evidence', 'Models', 'Verification', 'Generated code', 'Compare'];
    if (layout === 'narrow') tabs.push('Activity');
    else await expect(page.getByRole('complementary', { name: 'Agent activity' })).toBeVisible();
    for (const name of tabs) {
      await page.getByRole('tab', { name, exact: true }).click();
      expect(await auditPage(page), `${name} at ${size.name}`).toEqual(CLEAN);
    }
  }
  // The record drawer and the collapsible activity column.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Evidence', exact: true }).click();
  await page.getByRole('button', { name: /^Details of evidence/ }).first().click();
  expect(await auditPage(page), 'record drawer').toEqual(CLEAN);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1_024, height: 768 });
  await page.getByRole('button', { name: 'Hide activity' }).click();
  await expect(page.getByRole('region', { name: 'Execution trace' })).toHaveCount(0);
  expect(await auditPage(page), 'activity hidden').toEqual(CLEAN);
});

test('an active run and the cancel dialog fit a phone', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  reset({ scripts: held.scripts });
  await page.setViewportSize({ width: 390, height: 844 });
  await openLanding(page, app);
  await pasteAndStart(page, (await app.challenge()).url);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');
  expect(await auditPage(page), 'active').toEqual(CLEAN);
  await page.getByRole('button', { name: 'Cancel run' }).click();
  expect(await auditPage(page), 'dialog').toEqual(CLEAN);
  await page.keyboard.press('Escape');
  held.release();
  await waitForOutcome(page, 'Complete');
});

test('the layout audit reports planted defects, so its clean results mean something', async ({ page, app }) => {
  await openLanding(page, app);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const plant = (css: string, text: string, tag = 'div') => {
      const element = document.createElement(tag);
      element.style.cssText = css;
      element.textContent = text;
      document.querySelector('main')?.prepend(element);
    };
    plant('width:900px', 'too wide');
    plant('font-size:9px', 'tiny text');
    plant('color:#34465e', 'faint text');
    plant('width:40px;overflow:hidden;white-space:nowrap', 'clipped text that cannot be reached');
    plant('height:20px;min-height:0;padding:0', 'small', 'button');
  });
  const found = await auditPage(page);
  expect(found.pageOverflowPx).toBeGreaterThan(0);
  expect(found.smallText.join()).toContain('tiny text');
  expect(found.lowContrast.join()).toContain('faint text');
  expect(found.clipped.join()).toContain('clipped text');
  expect(found.smallTargets.join()).toContain('small');
});
