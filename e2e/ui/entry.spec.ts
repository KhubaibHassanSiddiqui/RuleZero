// The three ways in, and everything that must not start a run: double clicks, remounts, lost replies,
// refusals, a paused service, and messages that are not the hand-off.
import type { Page } from '@playwright/test';
import { expect, gated, openLanding, pasteAndStart, persisted, test, waitForOutcome } from './fixtures';

const refusal = (code: string, message = 'refused') => ({
  error: { code, message, retryable: false, requestId: '00000000-0000-4000-8000-000000000000' },
});
const isCreate = (entry: { method: string; path: string }) => entry.method === 'POST' && entry.path === '/api/runs';
const isExecute = (entry: { path: string }) => entry.path.endsWith('/execute');
const START = 'Start Discovery';

const start = (page: Page) => page.getByRole('button', { name: START, exact: true });

test('the landing page explains the product and offers the three ways in', async ({ page, app }) => {
  await openLanding(page, app);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Discover what software actually does.');
  await expect(page.getByText('No source code. No documentation. Just working software.')).toBeVisible();
  await expect(start(page)).toBeEnabled();
  await expect(page.getByText('Starts one real run.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open LegacyMart challenge window' })).toBeEnabled();
  await expect(page.getByRole('link', { name: /Open LegacyMart’s editor/ })).toHaveAttribute(
    'href',
    `${app.target.origin}/editor`,
  );
  await expect(page.getByLabel('Challenge link')).toBeHidden();
  await expect(page.getByRole('link', { name: /Source repository/ })).toHaveAttribute(
    'href',
    'https://github.com/KhubaibHassanSiddiqui/RuleZero',
  );
  await page.getByRole('link', { name: 'How it works' }).click();
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeInViewport();
  for (const heading of ['What we can verify', 'Your data', 'Four agents, each with one job']) {
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }
  expect(app.requests().map((entry) => `${entry.method} ${entry.path}`)).toEqual(['GET /api/health']);
});

test('Instant Discovery makes one challenge, one run and one execute, even on a double click', async ({ page, app }) => {
  await openLanding(page, app);
  // Two clicks in one task: the second arrives before anything can re-render.
  await start(page).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/);
  // Whatever the random settings are, the run ends and says so.
  await expect(page.locator('.rail-outcome')).toContainText(/Outcome: (Complete|Partial)/, { timeout: 90_000 });
  expect(app.mutations()).toEqual(['POST /api/challenges', 'POST /api/runs', 'POST /api/runs/:id/execute']);

  // The judge never needs to see the link, and it is not shown as text or stored.
  const create = app.requests().find(isCreate);
  const token = (JSON.parse(create?.body ?? '{}') as { targetUrl: string }).targetUrl.split('/').at(-1) ?? '';
  expect(token.length).toBeGreaterThan(20);
  expect(await page.locator('body').innerText()).not.toContain(token);
  expect(await persisted(page)).not.toContain(token);
});

test('moving away and back during a run neither executes again nor loses the held request', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  reset({ scripts: held.scripts });
  const { url } = await app.challenge();
  await openLanding(page, app);
  await pasteAndStart(page, url);
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');
  await page.getByRole('link', { name: 'Start a new challenge' }).first().click();
  await expect(page.getByRole('heading', { name: 'Your recent runs' })).toBeVisible();
  await page.getByRole('link', { name: /^Run [0-9a-f]{8}$/ }).click();
  await expect(page.getByText('This tab holds the execution request open.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Execute run' })).toHaveCount(0);
  held.release();
  await waitForOutcome(page, 'Complete');
  expect(app.mutations()).toEqual(['POST /api/runs', 'POST /api/runs/:id/execute']);
});

test('a lost create reply is resent unchanged, with the same key, and gives one run', async ({ page, app, reset }) => {
  const harness = reset();
  const { url, token } = await app.challenge();
  await openLanding(page, app);
  app.inject(isCreate, 'lose-reply');
  await pasteAndStart(page, url);
  await expect(page.getByText('The reply to your last start was lost')).toBeVisible();
  await expect(start(page)).toBeDisabled();
  // Nothing is sent again by itself, and nothing was executed.
  expect(app.mutations()).toEqual(['POST /api/runs']);
  expect(await persisted(page)).not.toContain(token);

  await page.getByRole('button', { name: 'Resend the same request and start' }).click();
  await waitForOutcome(page, 'Complete');
  const [first, second] = app.requests().filter(isCreate);
  expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  expect(second?.body).toBe(first?.body);
  expect(await harness.redis.keys(`${harness.prefix}doc:*`)).toHaveLength(1);
  expect(app.requests().filter(isExecute)).toHaveLength(1);
});

test('after a reload a lost create is explained and nothing is started', async ({ page, app }) => {
  const { url } = await app.challenge();
  await openLanding(page, app);
  app.inject(isCreate, 'lose-reply');
  await pasteAndStart(page, url);
  await expect(page.getByText('The reply to your last start was lost')).toBeVisible();
  await page.reload();
  await expect(page.getByText('An earlier start got no reply before this page was reloaded')).toBeVisible();
  await expect(page.getByText('for up to 15 minutes')).toBeVisible();
  expect(app.mutations()).toEqual(['POST /api/runs']);
});

test('a refused create is explained and the unused challenge is reused', async ({ page, app }) => {
  await openLanding(page, app);
  app.inject(isCreate, { status: 429, body: refusal('BUSY') });
  await start(page).click();
  await expect(page.getByText('You already have a run waiting or running')).toBeVisible();
  await expect(page.locator('.support code').first()).toHaveText('BUSY');
  app.inject(isCreate, { status: 429, body: refusal('RATE_LIMIT') });
  await start(page).click();
  await expect(page.getByText('Run creation limit reached')).toBeVisible();
  await start(page).click();
  await expect(page).toHaveURL(/\/run\//);
  expect(app.mutations().filter((line) => line === 'POST /api/challenges')).toHaveLength(1);
});

test('while paused nothing that starts anything is sent', async ({ page, app, reset }) => {
  reset({ env: { RUNS_PAUSED: 'true' } });
  await openLanding(page, app, 'paused');
  await expect(page.getByText('Live discovery is temporarily unavailable')).toBeVisible();
  await expect(start(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Open LegacyMart challenge window' })).toBeDisabled();
  await page.getByText('Advanced: paste a challenge link').click();
  await expect(page.getByRole('button', { name: 'Start Discovery with this link' })).toBeDisabled();
  await page.getByLabel('Challenge link').press('Enter');
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.locator('.service[data-health="paused"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
  expect(app.mutations()).toEqual([]);
});

test('an unhealthy service and a pause that begins just before a click both start nothing', async ({ page, app, reset }) => {
  const harness = reset();
  await openLanding(page, app);
  // Paused after the page was loaded: the check made on the click sees it.
  harness.env['RUNS_PAUSED'] = 'true';
  await start(page).click();
  await expect(page.locator('.service[data-health="paused"]')).toBeVisible();
  await expect(start(page)).toBeDisabled();
  app.inject((entry) => entry.path === '/api/health', { status: 503, body: { status: 'unavailable' } });
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.locator('.service[data-health="unavailable"]')).toBeVisible();
  expect(app.mutations()).toEqual([]);
});

test('a run left queued by NOT_READY is read, not retried, until the person executes it', async ({ page, app }) => {
  const { url } = await app.challenge();
  await openLanding(page, app);
  app.inject(isExecute, { status: 503, body: refusal('NOT_READY') });
  await pasteAndStart(page, url);
  await expect(page.getByText('Execution is not available')).toBeVisible();
  await expect(page.getByText('This run is queued and has not started')).toBeVisible();
  await expect(page.locator('.rail-outcome')).toContainText('Queued');
  await expect(page.locator('[data-metric="Model calls"] dd').first()).toHaveText('Not started');
  expect(app.requests().filter(isExecute)).toHaveLength(1);

  // A reload reads the queued run and still executes nothing.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Execute run' })).toBeEnabled();
  expect(app.requests().filter(isExecute)).toHaveLength(1);
  await page.getByRole('button', { name: 'Execute run' }).click();
  await waitForOutcome(page, 'Complete');
  expect(app.requests().filter(isExecute)).toHaveLength(2);
});

test('a local check refuses unsupported links before any request', async ({ page, app }) => {
  await openLanding(page, app);
  await page.getByText('Advanced: paste a challenge link').click();
  const input = page.getByLabel('Challenge link');
  const submit = page.getByRole('button', { name: 'Start Discovery with this link' });
  for (const [value, message] of [
    ['', 'Paste a challenge link.'],
    ['not a link', 'This is not a complete web address.'],
    ['https://example.com/challenge/abc', 'Other websites are not.'],
    [`${app.target.origin}/editor`, 'followed by its code'],
    [`${app.target.origin}/challenge/abc?x=1`, 'no user name, query or fragment'],
  ] as const) {
    await input.fill(value);
    await submit.click();
    await expect(page.locator('#paste-error')).toContainText(message);
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
  }
  expect(app.mutations()).toEqual([]);
});

test('the pop-up hand-off holds the link in memory and starts only on a second click', async ({ page, app }) => {
  await openLanding(page, app);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open LegacyMart challenge window' }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(`${app.target.origin}/editor/handoff`);
  await popup.getByRole('button', { name: /^Preset A/ }).click();
  await popup.getByRole('button', { name: 'Create challenge' }).click();
  await expect(popup.getByText('The link was sent to the window that opened this page.')).toBeVisible();
  await expect(page.getByText('Challenge link received and held in memory')).toBeVisible();
  await expect(page.getByText(/It expires \d{4}-\d{2}-\d{2}/)).toBeVisible();
  expect(app.mutations()).toEqual([]);
  const link = await popup.getByLabel('Challenge link').inputValue();
  const token = link.split('/').at(-1) ?? '';
  await popup.close();
  expect(await persisted(page)).not.toContain(token);
  expect(await page.locator('body').innerText()).not.toContain(token);

  await page.getByRole('button', { name: 'Start Discovery on this challenge' }).click();
  await expect(page).toHaveURL(/\/run\//);
  await expect(page.locator('.rail-outcome')).toContainText(/Outcome: (Complete|Partial)/, { timeout: 90_000 });
  expect(app.mutations()).toEqual(['POST /api/runs', 'POST /api/runs/:id/execute']);
  expect(await persisted(page)).not.toContain(token);
});

test('messages from another origin, another window or with another shape are ignored', async ({ page, app }) => {
  await openLanding(page, app);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open LegacyMart challenge window' }).click();
  const popup = await popupPromise;
  await expect(popup.getByRole('heading', { name: 'Set a blind challenge' })).toBeVisible();

  const held = page.getByText('Challenge link received and held in memory');
  const message = {
    type: 'legacymart.challenge',
    version: 1,
    challengeUrl: `${app.target.origin}/challenge/SYNTHETIC-not-a-real-token`,
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  const arrivals = await page.evaluateHandle(() => {
    const count = { total: 0 };
    window.addEventListener('message', () => {
      count.total += 1;
    });
    return count;
  });
  const arrived = (total: number) => expect.poll(() => arrivals.evaluate((count) => count.total)).toBe(total);

  // Wrong source: RuleZero's own window.
  await page.evaluate((data) => {
    window.postMessage(data, window.location.origin);
  }, message);
  await arrived(1);
  // Right origin, wrong window: a second LegacyMart window that RuleZero did not open for this.
  const otherPromise = page.waitForEvent('popup');
  await page.evaluate((url) => {
    window.open(url, 'another');
  }, `${app.target.origin}/`);
  const other = await otherPromise;
  await other.waitForLoadState();
  const send = (from: Page, data: unknown) =>
    from.evaluate(
      ([value, to]) => {
        (window.opener as Window).postMessage(value, to);
      },
      [data, app.origin] as const,
    );
  await send(other, message);
  await arrived(2);
  // Right window, wrong shape.
  await send(popup, { ...message, version: 2 });
  await send(popup, { ...message, extra: true });
  await send(popup, { ...message, challengeUrl: 'https://example.com/challenge/abc' });
  await arrived(5);
  await expect(held).toHaveCount(0);

  // Right window, wrong origin.
  await popup.goto(`${app.origin}/`);
  await send(popup, message);
  await arrived(6);
  await expect(held).toHaveCount(0);

  // The listener is still there for the one message that is right: the checks above were not vacuous.
  await popup.goto(`${app.target.origin}/`);
  await send(popup, message);
  await expect(held).toBeVisible();
  expect(app.mutations()).toEqual([]);
  expect(await persisted(page)).not.toContain('SYNTHETIC-not-a-real-token');
});

test('a closed pop-up is reported and the manual way stays', async ({ page, app }) => {
  await openLanding(page, app);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open LegacyMart challenge window' }).click();
  await (await popupPromise).close();
  await expect(page.getByText('The window was closed before a link arrived')).toBeVisible();
  await page.getByRole('button', { name: 'Paste the link' }).click();
  await expect(page.getByLabel('Challenge link')).toBeFocused();
  expect(app.mutations()).toEqual([]);
});

test('a blocked pop-up is reported', async ({ page, app }) => {
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await openLanding(page, app);
  await page.getByRole('button', { name: 'Open LegacyMart challenge window' }).click();
  await expect(page.getByText('The window was blocked')).toBeVisible();
  await expect(page.getByRole('link', { name: /Open LegacyMart’s editor/ })).toBeVisible();
});
