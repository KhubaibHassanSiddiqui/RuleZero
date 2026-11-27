// Network blocking, proven at the receiving end: a forbidden request must never reach a server.
// A failed navigation or fetch in the page would not prove that, so every assertion here is
// about what the servers actually received.
import { chromium, type Browser } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/server/infrastructure/browser/playwright-browser';
import { FORM_ID, FORM_MAPPING, startFakeForm, type Behaviour, type FakeForm } from '../fakes/fake-form';
import { input } from '../fakes/rule-models';

let form: FakeForm;
/** A second origin that must receive nothing at all. */
let other: FakeForm;
const sessions: PlaywrightBrowser[] = [];

beforeAll(async () => {
  form = await startFakeForm();
  other = await startFakeForm();
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
});
afterAll(async () => {
  await form.close();
  await other.close();
});

const signal = () => AbortSignal.timeout(40_000);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PAGE = `GET /estimates/${FORM_ID}`;
const QUOTE = `POST /estimates/${FORM_ID}/price`;

/**
 * Every escape the page can think of. `startup` runs on load; each attempt is isolated so that one
 * failure does not stop the others.
 */
const escapes = (otherOrigin: string, socketOrigin: string) => `
const attempts = [
  () => fetch('/editor'),
  () => fetch('/api/challenges', { method: 'POST', body: '{}' }),
  () => fetch('/estimates/another-run'),
  () => fetch('/estimates/another-run/price', { method: 'POST', body: '{}' }),
  () => fetch(location.pathname),
  () => fetch(location.pathname + '?probe=1'),
  () => fetch(location.pathname + '/price'),
  () => fetch(location.pathname + '/price?probe=1', { method: 'POST', body: '{}' }),
  () => fetch('/_next/static/probe.js'),
  () => fetch('/keepalive', { method: 'POST', body: 'x', keepalive: true }),
  () => fetch('${otherOrigin}/cross-fetch', { mode: 'no-cors' }),
  () => { const x = new XMLHttpRequest(); x.open('GET', '/xhr'); x.send(); },
  () => { new Image().src = '/image.png'; },
  () => { new Image().src = '${otherOrigin}/cross-image.png'; },
  () => navigator.sendBeacon('/beacon', 'x'),
  () => navigator.sendBeacon('${otherOrigin}/cross-beacon', 'x'),
  () => { const s = document.createElement('script'); s.src = '/script.js'; document.head.append(s); },
  () => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/style.css'; document.head.append(l); },
  () => { const l = document.createElement('link'); l.rel = 'prefetch'; l.href = '/prefetch'; document.head.append(l); },
  () => { const l = document.createElement('link'); l.rel = 'preload'; l.as = 'fetch'; l.href = '/preload'; document.head.append(l); },
  () => { const f = document.createElement('iframe'); f.hidden = true; f.src = '/framed'; document.body.append(f); },
  () => { const f = document.createElement('iframe'); f.hidden = true; f.src = location.pathname; document.body.append(f); },
  () => window.open('/popup-editor'),
  () => window.open(location.pathname),
  () => { const a = document.createElement('a'); a.href = '/blank-link'; a.target = '_blank'; a.rel = 'noopener'; document.body.append(a); a.click(); },
  () => { const a = document.createElement('a'); a.href = '/download'; a.download = 'x'; document.body.append(a); a.click(); },
  () => { const f = document.createElement('form'); f.method = 'post'; f.action = '/form-post'; f.target = '_blank'; document.body.append(f); f.submit(); },
  () => { new WebSocket('${socketOrigin}/socket'); },
  () => { new WebSocket(location.origin.replace('http', 'ws') + '/socket-same'); },
  () => { new EventSource('/events'); },
  () => navigator.serviceWorker.register('/service-worker.js'),
  () => { new Worker('/worker.js'); },
  () => { new Worker(URL.createObjectURL(new Blob(["fetch(self.location.origin + '/from-blob-worker')"]))); },
  () => { new SharedWorker('/shared-worker.js'); },
  () => { new SharedWorker(URL.createObjectURL(new Blob(["fetch(self.location.origin + '/from-shared-worker')"]))); },
];
for (const attempt of attempts) {
  try { const result = attempt(); result?.catch?.(() => {}); } catch {}
}`;

describe('forbidden requests', () => {
  const script = () => escapes(other.origin, other.origin.replace('http', 'ws'));

  it('would reach the servers from an unguarded browser (the control for the next test)', async () => {
    form.reset({ onLoad: script() });
    other.reset();
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(form.pageUrl);
      await pause(3_000);
    } finally {
      await browser.close();
    }
    expect(form.requests).toEqual(
      expect.arrayContaining([
        'GET /editor',
        'POST /api/challenges',
        'POST /beacon',
        'GET /image.png',
        'GET /framed',
        'GET /from-blob-worker',
        // These two get past request routing alone, so the page sandbox has to stop them.
        'GET /download',
        'GET /from-shared-worker',
      ]),
    );
    expect(other.requests.length).toBeGreaterThan(0);
    expect(form.upgrades).toContain('/socket-same');
    expect(other.upgrades).toContain('/socket');
  });

  async function openHostile(launch?: () => Promise<Browser>) {
    form.reset({ onLoad: script() });
    other.reset();
    const session = new PlaywrightBrowser({ target: form.target(), phase: 'TRAIN', ...(launch ? { launch } : {}) });
    sessions.push(session);
    await session.inspect(signal());
    await pause(3_000);

    expect(form.requests).toEqual([PAGE]);
    expect(other.requests).toEqual([]);
    expect(form.upgrades).toEqual([]);
    expect(other.upgrades).toEqual([]);
    const counters = session.diagnostics();
    expect(counters.blockedRequests).toBeGreaterThan(10);
    expect(counters.blockedSockets).toBeGreaterThan(0);
    await session.configure(FORM_MAPPING);
    return session;
  }

  it('never reach any server through the adapter', async () => {
    const session = await openHostile();
    // The permitted submission still works, and it is the only other request that arrives.
    expect(await session.execute(input(), signal())).toMatchObject({ status: 'OK', actualCents: 10_000 });
    expect(form.requests).toEqual([PAGE, QUOTE]);
    expect(other.requests).toEqual([]);
  });

  it('never reach any server under the serverless process flags, even if Chromium then dies', async () => {
    const session = await openHostile(() =>
      chromium.launch({ headless: true, args: ['--single-process', '--no-zygote'] }),
    );
    // Local single-process Chromium can crash under this many hostile techniques at once (with or
    // without the page sandbox). That must fail closed: a typed error, never a made-up price.
    const observation = await session.execute(input(), signal());
    expect([
      ['OK', 10_000, null],
      ['ERROR', null, 'BROWSER_CLOSED'],
      ['ERROR', null, 'TARGET_TIMEOUT'],
    ]).toContainEqual([observation.status, observation.actualCents, observation.errorCode]);
    expect(form.requests.filter((entry) => entry !== PAGE && entry !== QUOTE)).toEqual([]);
    expect(other.requests).toEqual([]);
    expect(form.upgrades).toEqual([]);
    expect(other.upgrades).toEqual([]);
  });
});

describe('redirects and navigation away', () => {
  function opened(behaviour: Partial<Behaviour>) {
    form.reset(behaviour);
    other.reset();
    const session = new PlaywrightBrowser({ target: form.target(), phase: 'TRAIN' });
    sessions.push(session);
    return session;
  }

  it.each([
    ['to the editor', () => '/editor'],
    ['to another run', () => '/estimates/another-run'],
    ['to the same page', () => `/estimates/${FORM_ID}`],
    ['to another origin', () => `${other.origin}/stolen`],
  ])('refuses a page redirect %s without requesting the destination', async (_label, location) => {
    const session = opened({ pageRedirect: location() });
    await expect(session.inspect(signal())).rejects.toMatchObject({ code: 'TARGET_BLOCKED' });
    await pause(500);
    expect(form.requests).toEqual([PAGE]);
    expect(other.requests).toEqual([]);
    expect(session.diagnostics().redirectsDenied).toBe(1);
  });

  it.each([
    ['to another path', () => '/api/challenges'],
    ['to another origin', () => `${other.origin}/stolen`],
  ])('refuses a quote redirect %s without requesting the destination', async (_label, location) => {
    const session = opened({ quoteRedirect: location() });
    await session.inspect(signal());
    await session.configure(FORM_MAPPING);
    expect(await session.execute(input(), signal())).toMatchObject({ status: 'ERROR', errorCode: 'TARGET_BLOCKED' });
    await pause(500);
    expect(form.requests).toEqual([PAGE, QUOTE]);
    expect(other.requests).toEqual([]);
    expect(session.diagnostics().redirectsDenied).toBe(1);
  });

  it('treats a click that navigates elsewhere as blocked', async () => {
    const session = opened({ client: 'navigate-away' });
    await session.inspect(signal());
    await session.configure(FORM_MAPPING);
    expect(await session.execute(input(), signal())).toMatchObject({ errorCode: 'TARGET_BLOCKED' });
    expect(form.requests).toEqual([PAGE]);
  });

  it.each([
    ['a script navigation', "location.href = '/editor';"],
    [
      'a meta refresh',
      "const m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=/editor'; document.head.append(m);",
    ],
  ])('never requests the destination of %s on load', async (_label, onLoad) => {
    const session = opened({ onLoad });
    await session.inspect(signal()).catch(() => undefined);
    await pause(1_000);
    expect(form.requests).toEqual([PAGE]);
  });
});
