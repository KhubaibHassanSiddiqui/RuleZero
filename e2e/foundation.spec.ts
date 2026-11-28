import { expect, test } from '@playwright/test';

const WEB = 'http://localhost:3000';
const TARGET = 'http://localhost:3001';

test('target health is ok with a configured key', async ({ request }) => {
  const response = await request.get(`${TARGET}/api/health`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('web health fails closed without storage and gateway config', async ({ request }) => {
  const response = await request.get(`${WEB}/api/health`);
  expect(response.status()).toBe(503);
  expect(await response.json()).toEqual({ status: 'unavailable' });
  expect(response.headers()['cache-control']).toBe('no-store');
});

test('diagnostic routes are invisible without the token', async ({ request }) => {
  for (const path of ['browser', 'redis', 'adapter']) {
    expect((await request.post(`${WEB}/api/spike/${path}`)).status()).toBe(404);
    const wrong = await request.post(`${WEB}/api/spike/${path}`, { headers: { authorization: 'Bearer wrong' } });
    expect(wrong.status()).toBe(404);
  }
});

// The built route loads and is closed by default: no owner values are set for these servers.
test('the temporary owner-run route is invisible by default', async ({ request }) => {
  for (const action of ['preflight', 'run', 'cancel']) {
    const response = await request.post(`${WEB}/api/owner-run`, {
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
      data: { action },
    });
    expect(response.status()).toBe(404);
    expect(await response.text()).toBe('');
  }
});

test('target form exposes completion even when the price repeats', async ({ page }) => {
  await page.goto(`${TARGET}/spike`);
  const output = page.getByRole('status', { name: 'Final price' });
  for (const sequence of [1, 2]) {
    await page.getByLabel('Cart amount (USD)').fill('25');
    await page.getByRole('button', { name: 'Calculate quote' }).click();
    await expect(output).toHaveAttribute('data-result-sequence', String(sequence));
    await expect(output).toHaveText('$25.00');
  }
});

test('server-side browser adapter drives the owned target through the web route', async ({ request }) => {
  const response = await request.post(`${WEB}/api/spike/browser`, {
    headers: { authorization: `Bearer ${process.env['RZ_E2E_SPIKE_TOKEN'] ?? ''}` },
    timeout: 100_000,
  });
  const report: unknown = await response.json();
  console.log('local browser spike report:', JSON.stringify(report));
  expect(report).toMatchObject({ ok: true, serverless: false, editorBlocked: true, freshContextClean: true });
  expect(report).toHaveProperty('submissions.4.displayed', '$500.00');
});
