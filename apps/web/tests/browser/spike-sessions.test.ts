// The whole spike against a minimal stand-in form, with real local Chromium. Also run with the
// process flags that @sparticuz/chromium uses on Vercel. Local Windows Chromium is only an
// approximation of the serverless binary.
import { createServer, type Server } from 'node:http';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { launchBrowser } from '../../src/server/infrastructure/browser/launch';
import { runBrowserSpike } from '../../src/server/infrastructure/browser/spike';

vi.mock('../../src/server/infrastructure/browser/launch', () => ({
  isServerless: () => false,
  launchBrowser: vi.fn(),
}));

const PAGE = `<!doctype html>
<form><label for="a">Cart amount (USD)</label><input id="a" type="number">
<button>Calculate quote</button></form>
<span id="l">Final price</span><output aria-labelledby="l" data-result-sequence="0"></output>
<script>
  let n = 0;
  document.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const output = document.querySelector('output');
    output.textContent = '$' + document.getElementById('a').value + '.00';
    output.dataset.resultSequence = String(++n);
  });
</script>`;

let server: Server;
let origin = '';
let seen: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push(request.url ?? '');
    response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  origin = `http://localhost:${address.port}`;
});

beforeEach(() => {
  seen = [];
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe.each([
  ['default flags', [] as string[]],
  ['serverless process flags', ['--single-process', '--no-zygote']],
])('browser spike sessions with %s', (_label, args) => {
  it('completes with a fresh second browser and blocks the editor by policy', async () => {
    vi.mocked(launchBrowser).mockReset();
    vi.mocked(launchBrowser).mockImplementation(() => chromium.launch({ headless: true, args }));

    const report = await runBrowserSpike(origin, AbortSignal.timeout(45_000));

    expect(report).toMatchObject({ ok: true, editorBlocked: true, freshContextClean: true });
    expect(report).toHaveProperty('relaunchMs', expect.any(Number));
    expect(launchBrowser).toHaveBeenCalledTimes(2);
    // The editor request must never reach the server.
    expect(seen).toEqual(['/spike', '/spike']);
  });
});

describe('browser spike when the browser disappears', () => {
  it('reports BROWSER_CLOSED rather than blaming the target', async () => {
    vi.mocked(launchBrowser).mockReset();
    vi.mocked(launchBrowser).mockImplementation(async () => {
      const browser = await chromium.launch({ headless: true });
      await browser.close();
      return browser;
    });
    expect(await runBrowserSpike(origin, AbortSignal.timeout(30_000))).toMatchObject({
      ok: false,
      code: 'BROWSER_CLOSED',
      stage: 'open',
    });
  });
});
