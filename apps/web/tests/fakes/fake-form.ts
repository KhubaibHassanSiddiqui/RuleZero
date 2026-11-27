// TEST ONLY. A second quote form that shares nothing with LegacyMart: other labels, control
// order, paths, attribute names and result presentation. It records every request it receives,
// so tests can prove that a forbidden request never arrived.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { TargetProfile } from '../../src/server/infrastructure/browser/target';
import { TargetRef } from '../../src/server/infrastructure/browser/target';
import type { WorkflowMapping } from '../../src/server/domain/experiment/ui';

export const FORM_ID = 'est-7c1f';

/** `log` appends one list item per result; `attributes` rewrites one output element. */
export type Presentation = 'log' | 'attributes';

export interface Behaviour {
  presentation: Presentation;
  /** Delay before the quote reply. */
  delayMs: number;
  /** Replies with this status for the next `failures` quote requests. */
  failStatus: number;
  failures: number;
  /** Never answers the quote request. */
  hangQuote: boolean;
  /** Never answers the page request. */
  hangPage: boolean;
  pageStatus: number;
  pageRedirect: string | null;
  quoteRedirect: string | null;
  /** Replaces the computed price text. */
  display: string | null;
  /** Extra cents added to the price of each successive request: a nondeterministic target. */
  drift: number;
  client: 'normal' | 'show-only-first' | 'append-twice' | 'no-request' | 'send-twice' | 'navigate-away';
  /** Script run when the page loads. */
  onLoad: string;
  /** Replaces the form markup. */
  body: string | null;
}

const DEFAULTS: Behaviour = {
  presentation: 'log',
  delayMs: 0,
  failStatus: 500,
  failures: 0,
  hangQuote: false,
  hangPage: false,
  pageStatus: 200,
  pageRedirect: null,
  quoteRedirect: null,
  display: null,
  drift: 0,
  client: 'normal',
  onLoad: '',
  body: null,
};

export const profileFor = (presentation: Presentation): TargetProfile => ({
  pagePath: '/estimates/{token}',
  tokenPattern: /^[A-Za-z0-9_-]{1,64}$/,
  staticPathPrefix: null,
  submissionPath: '/estimates/{token}/price',
  completion:
    presentation === 'log'
      ? { kind: 'appended-entry' }
      : {
          kind: 'state-and-sequence',
          stateAttribute: 'data-phase',
          sequenceAttribute: 'data-run',
          successState: 'done',
          errorState: 'broken',
          restingStates: ['empty', 'done'],
        },
});

/** The mapping a test supplies for this form; the DOM order differs from LegacyMart on purpose. */
export const FORM_MAPPING: WorkflowMapping = {
  membership: 'F1',
  weekend: 'F2',
  amountCents: 'F3',
  region: 'F4',
  actionId: 'A1',
  outputId: 'O1',
};

export const FORM_CONTROLS = `
<p><label for="tier">Customer tier</label>
<select id="tier"><option value="standard">Regular</option><option value="gold">Preferred</option></select></p>
<p><label><input id="offday" type="checkbox"> Saturday or Sunday</label></p>
<p><span id="total-name">Order total (dollars)</span>
<input id="order_total" type="number" min="1" max="500" step="1" aria-labelledby="total-name"></p>
<p><select id="dest" aria-label="Ship to"><option value="domestic">Home</option><option value="international">Abroad</option></select></p>
<p><button type="submit">Get estimate</button></p>`;

function page(behaviour: Behaviour): string {
  const output =
    behaviour.presentation === 'log'
      ? '<div role="log" aria-label="Estimates"><ul></ul></div>'
      : '<span id="sum-name">Estimate total</span> <output aria-labelledby="sum-name" data-phase="empty" data-run="0"></output>';
  const settings = JSON.stringify({ presentation: behaviour.presentation, client: behaviour.client });
  return `<!doctype html><title>Estimator</title><main><h1>Estimator</h1>
<form id="estimator">${behaviour.body ?? `${FORM_CONTROLS}${output}`}</form></main>
<script>
const settings = ${settings};
const form = document.getElementById('estimator');
const out = form.querySelector('output');
let run = 0;
let shown = 0;
function show(ok, text) {
  if (settings.presentation === 'log') {
    const item = document.createElement('li');
    if (ok) item.textContent = text;
    else item.innerHTML = '<span role="alert">Estimate failed</span>';
    const list = form.querySelector('[role="log"] ul');
    list.append(item);
    if (settings.client === 'append-twice') list.append(item.cloneNode(true));
    return;
  }
  if (ok) run += settings.client === 'append-twice' ? 2 : 1;
  out.dataset.run = String(run);
  out.dataset.phase = ok ? 'done' : 'broken';
  out.textContent = ok ? text : '';
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (settings.client === 'navigate-away') { location.href = '/editor'; return; }
  if (settings.client === 'no-request') { show(true, 'USD 1.00'); return; }
  if (out) out.dataset.phase = 'waiting';
  const send = () => fetch(location.pathname + '/price', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      total: Number(document.getElementById('order_total').value),
      tier: document.getElementById('tier').value,
      dest: document.getElementById('dest').value,
      offday: document.getElementById('offday').checked,
    }),
  });
  try {
    if (settings.client === 'send-twice') await send();
    const reply = await send();
    const data = reply.ok ? await reply.json() : null;
    // The old price stays on screen, marked finished, while the new reply is dropped.
    if (settings.client === 'show-only-first' && shown++ > 0) { if (out) out.dataset.phase = 'done'; return; }
    show(reply.ok, data ? data.display : '');
  } catch {
    show(false, '');
  }
});
${behaviour.onLoad}
</script>`;
}

export interface FakeForm {
  origin: string;
  pageUrl: string;
  behaviour: Behaviour;
  /** "METHOD /path" of every request that reached this server. */
  requests: string[];
  /** Submitted order totals, in dollars, in arrival order. */
  submitted: number[];
  upgrades: string[];
  target(): TargetRef;
  reset(patch?: Partial<Behaviour>): void;
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of request) body += String(chunk);
  return body;
}

export async function startFakeForm(patch: Partial<Behaviour> = {}): Promise<FakeForm> {
  const timers = new Set<NodeJS.Timeout>();
  let quotes = 0;

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const { behaviour } = fake;
    const path = request.url ?? '';
    fake.requests.push(`${request.method ?? ''} ${path}`);
    if (request.method === 'GET' && path === `/estimates/${FORM_ID}`) {
      if (behaviour.hangPage) return;
      if (behaviour.pageRedirect !== null) {
        response.writeHead(302, { location: behaviour.pageRedirect }).end();
        return;
      }
      response.writeHead(behaviour.pageStatus, { 'content-type': 'text/html; charset=utf-8' }).end(page(behaviour));
      return;
    }
    if (request.method === 'POST' && path === `/estimates/${FORM_ID}/price`) {
      const order = JSON.parse(await readBody(request)) as {
        total: number;
        tier: string;
        dest: string;
        offday: boolean;
      };
      fake.submitted.push(order.total);
      if (behaviour.hangQuote) return;
      if (behaviour.quoteRedirect !== null) {
        response.writeHead(307, { location: behaviour.quoteRedirect }).end();
        return;
      }
      const reply = () => {
        if (behaviour.failures > 0) {
          behaviour.failures -= 1;
          response.writeHead(behaviour.failStatus).end();
          return;
        }
        // Arbitrary arithmetic of this fake: 10% off for gold, 5.00 to ship abroad.
        const cents =
          order.total * (order.tier === 'gold' ? 90 : 100) +
          (order.dest === 'international' ? 500 : 0) +
          behaviour.drift * quotes++;
        const display =
          behaviour.display ?? `USD ${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ display }));
      };
      const timer = setTimeout(() => {
        timers.delete(timer);
        reply();
      }, behaviour.delayMs);
      timers.add(timer);
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><p>other page</p>');
  };

  const server: Server = createServer((request, response) => {
    void handle(request, response).catch(() => response.destroy());
  });
  server.on('upgrade', (request, socket) => {
    fake.upgrades.push(request.url ?? '');
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const origin = `http://localhost:${address.port}`;

  const fake: FakeForm = {
    origin,
    pageUrl: `${origin}/estimates/${FORM_ID}`,
    behaviour: { ...DEFAULTS, ...patch },
    requests: [],
    submitted: [],
    upgrades: [],
    target: () =>
      TargetRef.parse(fake.pageUrl, { profile: profileFor(fake.behaviour.presentation), origin, hosted: false }),
    reset(next = {}) {
      fake.behaviour = { ...DEFAULTS, ...next };
      fake.requests.length = 0;
      fake.submitted.length = 0;
      fake.upgrades.length = 0;
      quotes = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const timer of timers) clearTimeout(timer);
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
  return fake;
}
