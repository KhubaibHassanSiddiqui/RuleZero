// The adapter against the second, test-only form (T04): discovery, mapping, completion and
// failure handling with real local Chromium.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { observationSchema } from '../../src/server/domain/experiment/observation';
import { PlaywrightBrowser, type BrowserTimeouts } from '../../src/server/infrastructure/browser/playwright-browser';
import { FORM_CONTROLS, FORM_MAPPING, startFakeForm, type Behaviour, type FakeForm } from '../fakes/fake-form';
import { input } from '../fakes/rule-models';

let form: FakeForm;
const sessions: PlaywrightBrowser[] = [];

beforeAll(async () => {
  form = await startFakeForm();
});
beforeEach(() => {
  form.reset();
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
});
afterAll(() => form.close());

const signal = () => AbortSignal.timeout(40_000);

function open(behaviour: Partial<Behaviour> = {}, timeouts: Partial<BrowserTimeouts> = {}): PlaywrightBrowser {
  form.reset(behaviour);
  const session = new PlaywrightBrowser({ target: form.target(), phase: 'TRAIN', timeouts });
  sessions.push(session);
  return session;
}

async function ready(behaviour: Partial<Behaviour> = {}, timeouts: Partial<BrowserTimeouts> = {}) {
  const session = open(behaviour, timeouts);
  await session.inspect(signal());
  await session.configure(FORM_MAPPING);
  return session;
}

const quotes = () => form.requests.filter((entry) => entry.startsWith('POST ')).length;

describe('discovery on a form unlike LegacyMart', () => {
  it('describes only the visible accessible controls with server-assigned IDs', async () => {
    const snapshot = await open().inspect(signal());
    expect(snapshot).toEqual({
      fields: [
        {
          id: 'F1',
          label: 'Customer tier',
          type: 'select',
          min: null,
          max: null,
          step: null,
          options: ['standard', 'gold'],
        },
        { id: 'F2', label: 'Saturday or Sunday', type: 'checkbox', min: null, max: null, step: null, options: [] },
        { id: 'F3', label: 'Order total (dollars)', type: 'number', min: 1, max: 500, step: 1, options: [] },
        { id: 'F4', label: 'Ship to', type: 'select', min: null, max: null, step: null, options: ['domestic', 'international'] },
      ],
      actions: [{ id: 'A1', label: 'Get estimate' }],
      outputs: [{ id: 'O1', label: 'Estimates' }],
    });
  });

  it('leaves hidden content, page markup and the URL out of the snapshot', async () => {
    const hidden = `<input type="hidden" name="csrf" value="HIDDEN-VALUE">
      <div style="display:none"><label>Coupon<input value="HIDDEN-VALUE"></label></div>
      <div aria-hidden="true"><label>Ghost<input type="number"></label></div>
      <label style="visibility:hidden">Invisible<input type="checkbox"></label>
      <!-- HIDDEN-VALUE --><script>window.secretConfig = 'HIDDEN-VALUE';</script>`;
    const snapshot = await open({
      body: `${FORM_CONTROLS}<div role="log" aria-label="Estimates"></div>${hidden}`,
    }).inspect(signal());
    expect(snapshot.fields).toHaveLength(4);
    const text = JSON.stringify(snapshot);
    for (const forbidden of ['HIDDEN-VALUE', 'Coupon', 'Ghost', 'Invisible', '<', 'estimates/', form.origin]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('waits for controls that are enabled only after the page has started', async () => {
    const snapshot = await open({
      onLoad: `const b = form.querySelector('button'); b.disabled = true; setTimeout(() => (b.disabled = false), 400);`,
    }).inspect(signal());
    expect(snapshot.actions).toHaveLength(1);
  });

  const OUTPUT = '<div role="log" aria-label="Estimates"></div>';
  const withExtra = (extra: string) => `${FORM_CONTROLS}${OUTPUT}${extra}`;

  it.each([
    ['two fields with one label', withExtra('<label>Ship to<input type="number"></label>'), 'duplicate-label'],
    [
      'labels differing only in case',
      withExtra('<label>SHIP TO<input type="checkbox"></label>'),
      'duplicate-label',
    ],
    ['an unlabeled field', withExtra('<input type="number">'), 'unlabeled-control'],
    ['an unlabeled output', `${FORM_CONTROLS}<output></output>`, 'unlabeled-control'],
    ['a second button', withExtra('<button type="button">Delete account</button>'), 'action-count'],
    ['a second output', withExtra('<output aria-label="Tax"></output>'), 'output-count'],
    ['no output', FORM_CONTROLS, 'output-count'],
    [
      'six fields',
      withExtra('<label>A<input type="checkbox"></label><label>B<input type="checkbox"></label>'),
      'field-count',
    ],
    ['a free-text field', withExtra('<label>Notes<input type="text"></label>'), 'unsupported-control'],
    ['a text area', withExtra('<label>Notes<textarea></textarea></label>'), 'unsupported-control'],
    ['a custom widget', withExtra('<div role="slider" aria-label="Level" tabindex="0">x</div>'), 'unsupported-control'],
    ['a file upload', withExtra('<label>Upload<input type="file"></label>'), 'unsupported-control'],
    ['an embedded frame', withExtra('<iframe title="check" srcdoc="x"></iframe>'), 'unsupported-control'],
    [
      'a control that also hides a namesake',
      withExtra('<div role="button" aria-label="Get estimate" style="width:0;height:0;overflow:hidden"></div>'),
      'ambiguous-control',
    ],
  ])('rejects %s', async (_label, body, stage) => {
    const session = open({ body });
    await expect(session.inspect(signal())).rejects.toMatchObject({ code: 'TARGET_UNSUPPORTED', stage });
  });

  it('reports a page without any form as unsupported', async () => {
    const session = open({ body: '<p>nothing here</p>' }, { actionMs: 800 });
    await expect(session.inspect(signal())).rejects.toMatchObject({ code: 'TARGET_UNSUPPORTED', stage: 'page-ready' });
  });

  it('stops at a login wall without filling anything', async () => {
    const session = open({ body: '<label>User<input type="text"></label><label>Password<input type="password"></label>' });
    await expect(session.inspect(signal())).rejects.toMatchObject({ code: 'TARGET_BLOCKED', stage: 'login-wall' });
  });

  it.each([
    [429, 'TARGET_RATE_LIMITED'],
    [403, 'TARGET_BLOCKED'],
    [401, 'TARGET_BLOCKED'],
    [404, 'TARGET_UNSUPPORTED'],
    [503, 'TARGET_NAVIGATION_FAILED'],
  ])('classifies a %i page as %s', async (pageStatus, code) => {
    await expect(open({ pageStatus }).inspect(signal())).rejects.toMatchObject({ code });
  });
});

describe('workflow mapping', () => {
  it('requires an inspection first, and a mapping before executing', async () => {
    const session = open();
    await expect(session.configure(FORM_MAPPING)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(session.execute(input(), signal())).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(form.requests).toEqual([]);
  });

  it.each([
    ['an unknown ID', { amountCents: 'F9' }],
    ['a selector instead of an ID', { actionId: 'button[type=submit]' }],
    ['script instead of an ID', { outputId: 'javascript:alert(1)' }],
    ['the wrong control type', { amountCents: 'F2' }],
    ['one field for two slots', { region: 'F1' }],
    ['a select with other options', { membership: 'F4', region: 'F1' }],
    ['an action used as output', { outputId: 'A1' }],
    ['an extra property', { selector: '#tier' }],
  ])('rejects %s', async (_label, patch) => {
    const session = open();
    await session.inspect(signal());
    await expect(session.configure({ ...FORM_MAPPING, ...patch })).rejects.toMatchObject({ code: 'INVALID_MAPPING' });
  });

  it('rejects an invalid input before anything is typed or sent', async () => {
    const session = await ready();
    await expect(session.execute(input({ amountCents: 150 }), signal())).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(quotes()).toBe(0);
  });

  it('refuses an amount the discovered field cannot take', async () => {
    const session = await ready({
      body: `${FORM_CONTROLS.replace('max="500"', 'max="100"')}<div role="log" aria-label="Estimates"><ul></ul></div>`,
    });
    const observation = await session.execute(input({ amountCents: 20_000 }), signal());
    expect(observation).toMatchObject({ status: 'ERROR', errorCode: 'TARGET_UNSUPPORTED', actualCents: null });
    expect(quotes()).toBe(0);
  });
});

describe.each(['log', 'attributes'] as const)('results presented as %s', (presentation) => {
  const open2 = (patch: Partial<Behaviour> = {}, timeouts: Partial<BrowserTimeouts> = {}) =>
    ready({ presentation, ...patch }, timeouts);

  it('reads each result, including an identical price twice in a row', async () => {
    const session = await open2();
    const orders = [
      input({ amountCents: 2_500 }),
      input({ amountCents: 2_500 }),
      input({ amountCents: 20_000, membership: 'gold', region: 'international', weekend: true }),
      input({ amountCents: 18_500 }),
    ];
    const results = [];
    for (const order of orders) results.push(await session.execute(order, signal()));
    expect(results.map((entry) => entry.actualCents)).toEqual([2_500, 2_500, 18_500, 18_500]);
    for (const [index, observation] of results.entries()) {
      expect(observationSchema.safeParse(observation).success).toBe(true);
      expect(observation).toMatchObject({ status: 'OK', phase: 'TRAIN', input: orders[index], errorCode: null });
      expect(Object.isFrozen(observation) && Object.isFrozen(observation.input)).toBe(true);
    }
    expect(new Set(results.map((entry) => entry.id)).size).toBe(4);
    expect(form.submitted).toEqual([25, 25, 200, 185]);
    expect(session.diagnostics().launches).toBe(1);
  });

  it('waits for a delayed result', async () => {
    const session = await open2({ delayMs: 900 });
    const observation = await session.execute(input(), signal());
    expect(observation).toMatchObject({ status: 'OK', actualCents: 10_000 });
    expect(observation.durationMs).toBeGreaterThanOrEqual(850);
  });

  it('records a failed calculation, then succeeds again from a fresh form', async () => {
    const session = await open2();
    await session.execute(input(), signal());
    form.behaviour.failures = 1;
    expect(await session.execute(input({ amountCents: 300 }), signal())).toMatchObject({
      status: 'ERROR',
      errorCode: 'TARGET_CALCULATION_FAILED',
      actualCents: null,
    });
    const pagesBefore = form.requests.filter((entry) => entry.startsWith('GET /estimates')).length;
    expect(await session.execute(input({ amountCents: 400 }), signal())).toMatchObject({ actualCents: 400 });
    expect(form.requests.filter((entry) => entry.startsWith('GET /estimates')).length).toBe(pagesBefore + 1);
  });

  it.each([
    [429, 'TARGET_RATE_LIMITED'],
    [403, 'TARGET_BLOCKED'],
    [400, 'TARGET_UNSUPPORTED'],
  ])('classifies a %i quote as %s', async (failStatus, errorCode) => {
    const session = await open2({ failStatus, failures: 1 });
    expect(await session.execute(input(), signal())).toMatchObject({ status: 'ERROR', errorCode });
  });

  it('never accepts the previous price when the output does not update', async () => {
    const session = await open2({ client: 'show-only-first' }, { resultMs: 1_200 });
    expect(await session.execute(input({ amountCents: 700 }), signal())).toMatchObject({ actualCents: 700 });
    expect(await session.execute(input({ amountCents: 800 }), signal())).toMatchObject({
      status: 'ERROR',
      errorCode: 'TARGET_TIMEOUT',
      actualCents: null,
    });
    expect(quotes()).toBe(2);
  });

  it('rejects an output that advances twice for one click', async () => {
    const session = await open2({ client: 'append-twice' });
    expect(await session.execute(input(), signal())).toMatchObject({ errorCode: 'OUTPUT_AMBIGUOUS' });
  });

  it('rejects a result that appeared without any quote request', async () => {
    const session = await open2({ client: 'no-request' });
    expect(await session.execute(input(), signal())).toMatchObject({ errorCode: 'OUTPUT_AMBIGUOUS' });
  });

  it('rejects a click that sent two quote requests', async () => {
    const session = await open2({ client: 'send-twice' });
    expect(await session.execute(input(), signal())).toMatchObject({ errorCode: 'OUTPUT_AMBIGUOUS' });
  });

  it.each(['about ten dollars', 'USD 10', '$1,0.00', 'NaN', '-$5.00', 'USD 99999999.00', '$5.00 USD', '$5.00 or $6.00'])(
    'rejects the non-numeric output %j',
    async (display) => {
      const session = await open2({ display });
      expect(await session.execute(input(), signal())).toMatchObject({
        status: 'ERROR',
        errorCode: 'OUTPUT_PARSE_FAILED',
      });
    },
  );

  it('times out on a quote that never answers', async () => {
    const session = await open2({ hangQuote: true }, { resultMs: 1_000, requestMs: 8_000 });
    const started = Date.now();
    expect(await session.execute(input(), signal())).toMatchObject({ errorCode: 'TARGET_TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(6_000);
  });

  it('reports a changed form instead of reusing an old mapping', async () => {
    const session = await open2();
    form.behaviour.failures = 1;
    await session.execute(input(), signal());
    form.behaviour.body = `${FORM_CONTROLS.replace('Ship to', 'Destination')}<div role="log" aria-label="Estimates"></div>`;
    expect(await session.execute(input(), signal())).toMatchObject({ errorCode: 'TARGET_UNSUPPORTED' });
  });
});
