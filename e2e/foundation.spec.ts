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

// Phase 0-3 temporary entry points were removed in Phase 4 and must stay absent.
test('removed temporary routes do not exist', async ({ request }) => {
  for (const path of ['spike/browser', 'spike/redis', 'spike/adapter', 'owner-run']) {
    expect((await request.post(`${WEB}/api/${path}`, { data: {} })).status()).toBe(404);
  }
  expect((await request.post(`${TARGET}/api/spike/calculate`, { data: {} })).status()).toBe(404);
  expect((await request.get(`${TARGET}/spike`)).status()).toBe(404);
  expect((await request.get(`${TARGET}/api/diagnostics/sink/00000000-0000-4000-8000-000000000000`)).status()).toBe(404);
});

// These servers have no secrets: every API route must fail closed, uncached and without CORS.
test('the API routes fail closed without configuration', async ({ request }) => {
  const run = `${WEB}/api/runs/00000000-0000-4000-8000-000000000000`;
  const posts = [`${WEB}/api/session`, `${WEB}/api/challenges`, `${WEB}/api/runs`].concat(
    ['execute', 'cancel', 'compare'].map((action) => `${run}/${action}`),
  );
  const replies = await Promise.all([
    ...posts.map((url) => request.post(url, { data: {} })),
    ...[run, `${run}/events`, `${run}/export`].map((url) => request.get(url)),
  ]);
  for (const response of replies) {
    expect(response.status(), response.url()).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_READY' } });
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(response.headers()['access-control-allow-origin']).toBeUndefined();
    expect(response.headers()['set-cookie']).toBeUndefined();
  }
});

test('the built web app without configuration shows live discovery as unavailable', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') posts.push(request.url());
  });
  await page.goto(WEB);
  await expect(page.locator('.service[data-health="unavailable"]')).toBeVisible();
  await expect(page.getByText('Live discovery is temporarily unavailable')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Discovery', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Open LegacyMart challenge window' })).toBeDisabled();
  // The origin is read when the page is rendered, from the server's environment.
  await expect(page.getByRole('link', { name: /Open LegacyMart’s editor/ })).toHaveAttribute('href', `${TARGET}/editor`);
  await expect(page.getByRole('heading', { name: 'What we can verify' })).toBeVisible();
  await page.goto(`${WEB}/run/00000000-0000-4000-8000-000000000000`);
  await expect(page.getByText('Reading the run…')).toBeVisible();
  // Only the session is ever asked for; nothing that starts or changes a run.
  expect(posts.every((url) => url === `${WEB}/api/session`)).toBe(true);
});
