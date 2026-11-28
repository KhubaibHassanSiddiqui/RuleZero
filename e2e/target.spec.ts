// LegacyMart against the real built target on localhost. Expected prices are worked out by hand.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

const TARGET = 'http://localhost:3001';

/** Names and text that only the editor page HTML or target server code may contain. */
const PRIVATE_STRINGS = [
  'goldDiscountBps',
  'bulkThresholdCents',
  'bulkDiscountBps',
  'weekendGoldBonusBps',
  'internationalSurchargeCents',
  'internationalExcludesDiscounts',
  'discountCapBps',
  'Preset A',
  'threshold and cap',
  'regional exception',
  'different boundary',
  'TARGET_CHALLENGE_KEY',
  'aes-256-gcm',
  'rulezero:legacymart',
];

interface Order {
  dollars: number;
  membership?: 'gold';
  region?: 'international';
  weekend?: true;
}

const output = (page: Page) => page.getByRole('status', { name: 'Final price' });

async function fillOrder(page: Page, order: Order): Promise<void> {
  await page.getByLabel('Cart amount (USD)').fill(String(order.dollars));
  await page.getByLabel('Membership').selectOption(order.membership ?? 'standard');
  await page.getByLabel('Region').selectOption(order.region ?? 'domestic');
  await page.getByLabel('Weekend order').setChecked(order.weekend ?? false);
}

async function expectQuote(page: Page, order: Order, price: string, sequence: number): Promise<void> {
  await fillOrder(page, order);
  await page.getByRole('button', { name: 'Calculate quote' }).click();
  await expect(output(page)).toHaveAttribute('data-result-sequence', String(sequence));
  await expect(output(page)).toHaveAttribute('data-result-state', 'success');
  await expect(output(page)).toHaveText(price);
}

async function createFromEditor(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Create challenge' }).click();
  const link = page.getByLabel('Challenge link');
  await expect(link).toHaveValue(/\/challenge\/[A-Za-z0-9_-]+$/);
  const url = await link.inputValue();
  expect(url.startsWith(`${TARGET}/challenge/`)).toBe(true);
  expect(url.length).toBeLessThanOrEqual(512);
  return url;
}

/** Opens a challenge like a private window: no state from the editor. Records everything received. */
async function openClean(browser: Browser, url: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const received: Promise<string>[] = [];
  const requested: string[] = [];
  const consoleText: string[] = [];
  page.on('console', (message) => consoleText.push(message.text()));
  page.on('request', (request) => requested.push(`${request.method()} ${new URL(request.url()).pathname}`));
  page.on('response', (response) => {
    received.push(
      response
        .text()
        .catch(() => '')
        .then((body) => `${JSON.stringify(response.headers())}\n${body}`),
    );
  });
  const response = await page.goto(url);
  return { context, page, response, received, requested, consoleText };
}

test('a preset challenge quotes correctly in a clean context and leaks no settings', async ({ page, browser }) => {
  await page.goto(`${TARGET}/editor`);
  // Positive control for the leak checks below: these strings are findable where they belong.
  for (const text of ['goldDiscountBps', 'Preset A', 'different boundary']) {
    expect(await page.content(), text).toContain(text);
  }
  await page.getByRole('button', { name: 'Preset A: threshold and cap' }).click();
  await expect(page.getByLabel('Gold discount (%)')).toHaveValue('10');
  await expect(page.getByLabel('Bulk threshold (USD)')).toHaveValue('150');
  await expect(page.getByLabel('Discount cap (%)')).toHaveValue('20');
  const url = await createFromEditor(page);

  const clean = await openClean(browser, url);
  expect(clean.response?.status()).toBe(200);
  expect(clean.response?.headers()['cache-control']).toContain('no-store');
  expect(clean.response?.headers()['referrer-policy']).toBe('no-referrer');
  expect(await clean.context.cookies()).toEqual([]);
  await expect(clean.page.getByRole('link')).toHaveCount(0);
  await expect(output(clean.page)).toHaveAttribute('data-result-sequence', '0');
  await expect(output(clean.page)).toHaveText('');

  const reply = clean.page.waitForResponse((response) => response.url().endsWith('/calculate'));
  await expectQuote(clean.page, { dollars: 200, membership: 'gold', weekend: true }, '$160.00', 1);
  expect(await (await reply).json()).toEqual({ finalPriceCents: 16_000 });
  // The same order again, then a different order with the same price.
  await clean.page.getByRole('button', { name: 'Calculate quote' }).click();
  await expect(output(clean.page)).toHaveAttribute('data-result-sequence', '2');
  await expect(output(clean.page)).toHaveText('$160.00');
  await expectQuote(clean.page, { dollars: 160 }, '$152.00', 3);
  await expectQuote(clean.page, { dollars: 160 }, '$152.00', 4);
  await expectQuote(clean.page, { dollars: 200, membership: 'gold', region: 'international', weekend: true }, '$165.00', 5);
  await expectQuote(clean.page, { dollars: 149 }, '$149.00', 6);
  await expectQuote(clean.page, { dollars: 150 }, '$142.50', 7);

  // Editing the form discards the price that belonged to the old values.
  await clean.page.getByLabel('Cart amount (USD)').fill('151');
  await expect(output(clean.page)).toHaveText('');
  await expect(output(clean.page)).toHaveAttribute('data-result-state', 'idle');

  const everything = [await clean.page.content(), ...(await Promise.all(clean.received)), ...clean.consoleText].join('\n');
  expect(clean.received.length).toBeGreaterThan(7);
  for (const text of PRIVATE_STRINGS) expect(everything, text).not.toContain(text);
  expect(clean.requested.filter((entry) => entry.includes('/editor'))).toEqual([]);
  expect(clean.requested).not.toContain('POST /api/challenges');
  await clean.context.close();
});

test('custom settings give their own prices and a new immutable link', async ({ page, browser }) => {
  await page.goto(`${TARGET}/editor`);
  await expect(page.getByLabel('Gold discount (%)')).toHaveValue('');
  await page.getByLabel('Gold discount (%)').fill('15');
  await page.getByLabel('Bulk threshold (USD)').fill('275');
  await page.getByLabel('Bulk discount (%)').fill('13');
  await page.getByLabel('Weekend Gold bonus (%)').fill('7');
  await page.getByLabel('International surcharge (USD)').fill('23');
  await page.getByLabel(/Exclude international orders/).check();
  await page.getByLabel('Discount cap (%)').fill('31');
  const first = await createFromEditor(page);

  // Editing removes the old link from view; creating again makes a different challenge.
  await page.getByLabel('Discount cap (%)').fill('');
  await expect(page.getByLabel('Challenge link')).toHaveCount(0);
  const uncapped = await createFromEditor(page);
  expect(uncapped).not.toBe(first);

  const capped = await openClean(browser, first);
  await expectQuote(capped.page, { dollars: 300, membership: 'gold', weekend: true }, '$207.00', 1);
  await expectQuote(capped.page, { dollars: 300, membership: 'gold', region: 'international', weekend: true }, '$323.00', 2);
  await expectQuote(capped.page, { dollars: 274 }, '$274.00', 3);
  await expectQuote(capped.page, { dollars: 275 }, '$239.25', 4);
  await capped.context.close();

  const second = await openClean(browser, uncapped);
  await expectQuote(second.page, { dollars: 300, membership: 'gold', weekend: true }, '$195.00', 1);
  await second.context.close();
});

test('the editor explains settings with no effect and rejects missing or invalid ones', async ({ page }) => {
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST') posts += 1;
  });
  await page.goto(`${TARGET}/editor`);

  // Native validation stops an empty or out-of-range form before any request.
  await page.getByRole('button', { name: 'Create challenge' }).click();
  await page.getByRole('button', { name: 'Preset A: threshold and cap' }).click();
  await page.getByLabel('Gold discount (%)').fill('21');
  await page.getByRole('button', { name: 'Create challenge' }).click();
  await expect(page.getByLabel('Challenge link')).toHaveCount(0);
  expect(posts).toBe(0);

  await page.getByLabel('Gold discount (%)').fill('20');
  await page.getByLabel('Discount cap (%)').fill('5');
  await createFromEditor(page);
  await expect(page.getByText('Weekend Gold bonus never changes any quote with these settings.')).toBeVisible();

  // A server rejection is shown and marks the field it names.
  await page.route('**/api/challenges', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'INVALID_INPUT', fields: ['bulkDiscountBps'] } }),
    }),
  );
  await page.getByLabel('Discount cap (%)').fill('10');
  await page.getByRole('button', { name: 'Create challenge' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'outside their allowed range' })).toBeVisible();
  await expect(page.getByLabel('Bulk discount (%)')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Bulk discount (%)')).toBeFocused();
});

test('pending and failed quotes are explicit and never show a stale price', async ({ page, browser }) => {
  await page.goto(`${TARGET}/editor`);
  await page.getByRole('button', { name: 'Preset A: threshold and cap' }).click();
  const url = await createFromEditor(page);
  const clean = await openClean(browser, url);
  const form = clean.page.getByRole('form', { name: 'Quote request' });
  const button = clean.page.getByRole('button', { name: 'Calculate quote' });
  await expectQuote(clean.page, { dollars: 100 }, '$100.00', 1);

  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await clean.page.route('**/calculate', async (route) => {
    await held;
    await route.continue();
  });
  await button.click();
  await expect(form).toHaveAttribute('aria-busy', 'true');
  await expect(button).toBeDisabled();
  await expect(output(clean.page)).toHaveText('');
  await expect(output(clean.page)).toHaveAttribute('data-result-state', 'pending');
  await expect(output(clean.page)).toHaveAttribute('data-result-sequence', '1');
  release();
  await expect(output(clean.page)).toHaveAttribute('data-result-sequence', '2');
  await expect(form).toHaveAttribute('aria-busy', 'false');
  await expect(button).toBeEnabled();

  await clean.page.unroute('**/calculate');
  await clean.page.route('**/calculate', (route) => route.fulfill({ status: 500, body: 'boom' }));
  await button.click();
  await expect(clean.page.getByRole('alert').filter({ hasText: 'could not be calculated' })).toBeVisible();
  await expect(output(clean.page)).toHaveText('');
  await expect(output(clean.page)).toHaveAttribute('data-result-state', 'error');
  await expect(output(clean.page)).toHaveAttribute('data-result-sequence', '2');
  await expect(button).toBeEnabled();
  await clean.context.close();
});

test('invalid, tampered and unknown challenge links get the same safe answer', async ({ page, request, browser }) => {
  await page.goto(`${TARGET}/editor`);
  await page.getByRole('button', { name: 'Preset B: regional exception' }).click();
  const url = await createFromEditor(page);
  const token = url.slice(`${TARGET}/challenge/`.length);
  const tampered = `${token.slice(0, 30)}${token[30] === 'A' ? 'B' : 'A'}${token.slice(31)}`;
  const order = { amountCents: 10_000, membership: 'standard', region: 'domestic', weekend: false };

  for (const bad of [tampered, 'unknown', 'a'.repeat(600)]) {
    const clean = await openClean(browser, `${TARGET}/challenge/${bad}`);
    expect(clean.response?.status()).toBe(404);
    await expect(clean.page.getByRole('heading', { name: 'Not available' })).toBeVisible();
    await expect(clean.page.getByRole('button')).toHaveCount(0);
    const everything = [await clean.page.content(), ...(await Promise.all(clean.received))].join('\n');
    for (const text of PRIVATE_STRINGS) expect(everything, text).not.toContain(text);
    await clean.context.close();

    const reply = await request.post(`${TARGET}/api/challenges/${bad}/calculate`, { data: order });
    expect(reply.status()).toBe(404);
    expect(await reply.json()).toMatchObject({
      error: { code: 'NOT_FOUND', message: 'This challenge is not available.' },
    });
  }

  const invalid = await request.post(`${TARGET}/api/challenges/${token}/calculate`, {
    data: { ...order, amountCents: 150 },
  });
  expect(invalid.status()).toBe(400);
  expect(await invalid.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  expect((await request.get(`${TARGET}/api/challenges/${token}/calculate`)).status()).toBe(405);
  expect((await request.get(`${TARGET}/api/challenges`)).status()).toBe(405);
});

test('the quote form works by keyboard and neither page overflows a phone screen', async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = (target: Page) =>
    target.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await page.goto(`${TARGET}/editor`);
  await page.getByRole('button', { name: 'Preset C: different boundary' }).click();
  const url = await createFromEditor(page);
  expect(await fits(page)).toBe(true);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(url);
  const amount = phone.getByLabel('Cart amount (USD)');
  await expect(amount).toBeEnabled();
  await phone.keyboard.press('Tab');
  await expect(amount).toBeFocused();
  await phone.keyboard.type('317');
  await phone.keyboard.press('Tab');
  await phone.keyboard.press('ArrowDown'); // Gold
  await phone.keyboard.press('Tab');
  await phone.keyboard.press('Tab');
  await phone.keyboard.press('Space'); // Weekend
  await phone.keyboard.press('Tab');
  const button = phone.getByRole('button', { name: 'Calculate quote' });
  await expect(button).toBeFocused();
  for (const sequence of ['1', '2']) {
    await phone.keyboard.press('Enter');
    await expect(output(phone)).toHaveAttribute('data-result-sequence', sequence);
    await expect(output(phone)).toHaveText('$259.94');
    await expect(button).toBeFocused();
  }
  expect(await fits(phone)).toBe(true);
  await context.close();
});

/**
 * Owner-approved (Phase 5): one name is both a LegacyMart setting and a field of the public rule
 * language, which the web app must name to check and show a rule model. It is allowed in the web
 * app only. It carries no value, and it stays forbidden in LegacyMart's own client files.
 */
const PUBLIC_RULE_FIELD = 'discountCapBps';

test('built client assets contain no settings, presets, key names or token code', () => {
  // The exception holds only while the name is a public field of the rule model contract.
  const contract = JSON.parse(readFileSync(join('contracts', 'rule-model.schema.json'), 'utf8')) as {
    properties: Record<string, unknown>;
  };
  expect(Object.keys(contract.properties)).toContain(PUBLIC_RULE_FIELD);
  expect(PRIVATE_STRINGS).toContain(PUBLIC_RULE_FIELD);

  for (const app of ['target', 'web']) {
    const root = join('apps', app, '.next', 'static');
    expect(existsSync(root)).toBe(true);
    const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(file.name.endsWith('.map'), file.name).toBe(false);
      const content = readFileSync(join(file.parentPath, file.name), 'utf8');
      for (const text of PRIVATE_STRINGS) {
        if (app === 'web' && text === PUBLIC_RULE_FIELD) continue;
        // The web app legitimately names its own server variables; none is the target key.
        expect(content.includes(text), `${app}/${file.name}: ${text}`).toBe(false);
      }
    }
  }
});

// Section 18A: the hand-off page sends only the finished link, only to the one configured origin.
test('the hand-off page returns only the link to the configured opener', async ({ page }) => {
  await page.goto('http://localhost:3000/');
  await page.evaluate(() => {
    const store = window as unknown as { received: { origin: string; data: unknown }[] };
    store.received = [];
    window.addEventListener('message', (event) => store.received.push({ origin: event.origin, data: event.data }));
  });
  const opening = page.waitForEvent('popup');
  await page.evaluate((url) => window.open(url, 'legacymart'), `${TARGET}/editor/handoff`);
  const popup = await opening;
  await popup.getByRole('button', { name: 'Preset A: threshold and cap' }).click();
  const url = await createFromEditor(popup);
  await expect(popup.getByText('The link was sent to the window that opened this page.')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { received: unknown[] }).received.length))
    .toBe(1);
  const [message] = await page.evaluate(() => (window as unknown as { received: unknown[] }).received);
  expect(message).toMatchObject({ origin: TARGET, data: { type: 'legacymart.challenge', version: 1, challengeUrl: url } });
  expect(Object.keys((message as { data: object }).data).sort()).toEqual(['challengeUrl', 'expiresAt', 'type', 'version']);
  const seen = JSON.stringify(message);
  for (const name of PRIVATE_STRINGS) expect(seen, name).not.toContain(name);
});

test('the hand-off page sends nothing to an opener on another origin', async ({ page }) => {
  // The target's own home page: a real opener that is not the configured RuleZero origin.
  await page.goto(`${TARGET}/`);
  await page.evaluate(() => {
    const store = window as unknown as { received: number };
    store.received = 0;
    window.addEventListener('message', () => (store.received += 1));
  });
  const opening = page.waitForEvent('popup');
  await page.evaluate(() => window.open('/editor/handoff', 'legacymart'));
  const popup = await opening;
  await popup.getByRole('button', { name: 'Preset A: threshold and cap' }).click();
  await createFromEditor(popup);
  await page.waitForFunction(() => document.readyState === 'complete');
  await popup.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await page.evaluate(() => (window as unknown as { received: number }).received)).toBe(0);
});
