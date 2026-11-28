// Pure presentation logic of the web client: money and shares, rule sentences against the DSL
// semantics of docs/05, error explanations, link checks, browser storage and status names.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { explainFailure, explainRunError } from '../../src/client/api/errors';
import {
  formatBps,
  formatCents,
  formatDifference,
  formatElapsed,
  formatMeanCents,
  formatShare,
} from '../../src/client/format';
import { conditionText, describeModel, EVALUATION_ORDER, predicateText, sameModel } from '../../src/client/run/rules-text';
import { isActive, isTerminal, STATUS_TONES } from '../../src/client/run/status';
import { createRunMemory, MAX_RECENT_RUNS, type KeyValueStore } from '../../src/client/storage';
import { checkChallengeLink } from '../../src/client/target-link';
import { amountCentsOf } from '../../src/client/ui/run/compare';
import { evaluateRuleModel } from '../../src/server/domain/pricing/evaluate';
import { parseRuleModel, type Predicate, type RuleModel } from '../../src/server/domain/pricing/rule-model';
import { FAILURE_CODES } from '../../src/server/domain/experiment/failures';
import { RUN_STATUSES } from '../../src/server/domain/run/events';
import { isActiveStatus, isTerminalStatus } from '../../src/server/domain/run/state';

describe('money and numbers', () => {
  it('formats integer cents exactly, without floating-point division', () => {
    expect([0, 5, 10, 100, 12_345, 1_000_000].map(formatCents)).toEqual([
      '$0.00',
      '$0.05',
      '$0.10',
      '$1.00',
      '$123.45',
      '$10,000.00',
    ]);
    expect(formatCents(-205)).toBe('-$2.05');
    expect(formatCents(1.5)).toBe('invalid amount');
    expect([formatDifference(5), formatDifference(-5), formatDifference(0)]).toEqual(['+$0.05', '-$0.05', '$0.00']);
    for (let cents = 0; cents <= 2_000; cents += 1) {
      expect(Number(formatCents(cents).replace(/[$,.]/g, ''))).toBe(cents);
    }
  });

  it('never shows a share short of everything as 100%', () => {
    expect(formatShare(30, 30)).toBe('100%');
    expect(formatShare(9_999, 10_000)).toBe('99.9%');
    expect(formatShare(2, 3)).toBe('66.6%');
    expect(formatShare(0, 30)).toBe('0%');
    expect(formatShare(0, 0)).toBe('not measured');
  });

  it('formats basis points, elapsed time and a mean error', () => {
    expect([0, 1, 10, 100, 1_000, 1_234, 10_000].map(formatBps)).toEqual([
      '0%',
      '0.01%',
      '0.1%',
      '1%',
      '10%',
      '12.34%',
      '100%',
    ]);
    expect([0, 999, 61_000, 180_000].map(formatElapsed)).toEqual(['0:00', '0:00', '1:01', '3:00']);
    expect(formatMeanCents(1_255)).toBe('$12.55');
    expect(formatMeanCents(12.5)).toBe('12.50 cents');
  });

  it('reads a comparison amount as whole dollars from 1 to 500', () => {
    expect([amountCentsOf('1'), amountCentsOf('237'), amountCentsOf('500')]).toEqual([100, 23_700, 50_000]);
    for (const text of ['', '0', '501', '1.5', '-1', '1e2', ' 5', '05', '1000']) expect(amountCentsOf(text)).toBeNull();
  });
});

describe('rule sentences follow the DSL', () => {
  const base = { amountCents: 20_000, membership: 'gold', region: 'domestic', weekend: false } as const;
  /** Whether the evaluator applies a rule with exactly this predicate to this input. */
  const applies = (predicate: Predicate, input: typeof base | Record<string, unknown>) => {
    const parsed = parseRuleModel({
      schemaVersion: 1,
      discountRules: [{ id: 'r', when: [predicate], discountBps: 1_000 }],
      surchargeRules: [],
      discountCapBps: null,
    });
    if (!parsed.ok) throw new Error('invalid test model');
    return evaluateRuleModel(parsed.model, input as typeof base).matchedRuleIds.includes('r');
  };

  it.each([
    ['eq', 'is exactly', [false, true, false]],
    ['gte', 'is at least', [false, true, true]],
    ['lte', 'is at most', [true, true, false]],
    ['gt', 'is more than', [false, false, true]],
    ['lt', 'is less than', [true, false, false]],
  ] as const)('words the amount operator %s as the evaluator applies it', (op, words, expected) => {
    const predicate: Predicate = { field: 'amountCents', op, value: 20_000 };
    expect(predicateText(predicate)).toBe(`the amount ${words} $200.00`);
    expect([19_900, 20_000, 20_100].map((amountCents) => applies(predicate, { ...base, amountCents }))).toEqual(
      expected,
    );
  });

  it('words every other predicate, an empty condition and a conjunction', () => {
    expect(predicateText({ field: 'membership', op: 'eq', value: 'gold' })).toBe('membership is gold');
    expect(predicateText({ field: 'region', op: 'eq', value: 'international' })).toBe('region is international');
    expect(predicateText({ field: 'weekend', op: 'eq', value: true })).toBe('the order is on a weekend');
    expect(predicateText({ field: 'weekend', op: 'eq', value: false })).toBe('the order is not on a weekend');
    expect(applies({ field: 'weekend', op: 'eq', value: false }, base)).toBe(true);
    expect(conditionText([])).toBe('Always');
    expect(
      conditionText([
        { field: 'membership', op: 'eq', value: 'gold' },
        { field: 'weekend', op: 'eq', value: true },
      ]),
    ).toBe('When membership is gold and the order is on a weekend');
  });

  it('describes every rule of the example model, deterministically', () => {
    const model = JSON.parse(readFileSync('fixtures/example-rule-model.json', 'utf8')) as RuleModel;
    const described = describeModel(model);
    expect(described.discounts).toHaveLength(model.discountRules.length);
    expect(described.surcharges).toHaveLength(model.surchargeRules.length);
    expect(describeModel(structuredClone(model))).toEqual(described);
    expect(
      describeModel({ schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: 2_000 }).cap,
    ).toBe('The summed discount is capped at 20%.');
    expect(described.cap.length).toBeGreaterThan(0);
  });

  it('states the order of evaluation: cap, round half up once, then surcharges', () => {
    const parsed = parseRuleModel({
      schemaVersion: 1,
      discountRules: [
        { id: 'a', when: [], discountBps: 3_000 },
        { id: 'b', when: [], discountBps: 2_500 },
      ],
      surchargeRules: [{ id: 's', when: [], surchargeCents: 500 }],
      discountCapBps: 5_000,
    });
    if (!parsed.ok) throw new Error('invalid test model');
    // Capped to 50% and applied once, with the surcharge added afterwards and not discounted.
    expect(evaluateRuleModel(parsed.model, { ...base, amountCents: 100 }).finalCents).toBe(550);
    expect(EVALUATION_ORDER.join(' ')).toMatch(/capped.*rounded half-up.*surcharge is added after the discount/);
  });

  it('compares stored models exactly, whatever their key order', () => {
    const model: RuleModel = { schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null };
    const reordered = { discountCapBps: null, surchargeRules: [], discountRules: [], schemaVersion: 1 } as const;
    expect(sameModel(model, reordered as unknown as RuleModel)).toBe(true);
    expect(sameModel(model, { ...model, discountCapBps: 0 })).toBe(false);
  });
});

describe('explanations of errors', () => {
  const api = (code: string, status: number, message = 'm') =>
    ({ kind: 'api', code, status, message, requestId: 'r-1', retryable: false }) as const;

  it('keeps the code and tells the same BUSY apart by what was asked', () => {
    const titles = (['create', 'execute', 'compare'] as const).map(
      (context) => explainFailure(api('BUSY', context === 'compare' ? 409 : 429), context).title,
    );
    expect(new Set(titles).size).toBe(3);
    expect(explainFailure(api('BUSY', 429), 'create')).toMatchObject({ code: 'BUSY', requestId: 'r-1' });
  });

  it('claims no cause for a 404 and states no allowance or retry time', () => {
    expect(explainFailure(api('NOT_FOUND', 404), 'read').detail).toMatch(/may not exist, have expired, or not belong/);
    for (const code of ['RATE_LIMIT', 'BUDGET_EXCEEDED', 'BUSY']) {
      for (const context of ['create', 'execute', 'compare', 'read'] as const) {
        expect(explainFailure(api(code, 429), context).detail).not.toMatch(/\d+ (seconds|left|remaining)/);
      }
    }
  });

  it('says that a lost or malformed reply leaves the outcome unknown', () => {
    expect(explainFailure({ kind: 'network' }, 'create')).toMatchObject({ code: 'NETWORK', recovery: 'retry' });
    expect(explainFailure({ kind: 'invalid', status: 502 }, 'read').code).toBe('HTTP_502');
  });

  it('explains every browser failure code and the run codes, and survives an unknown one', () => {
    const runCodes = [
      ...FAILURE_CODES,
      'INTERRUPTED',
      'INSUFFICIENT_EVIDENCE',
      'NO_VALID_MODEL',
      'CHALLENGE_NOT_COMPLETED',
      'INFERENCE_TIME_EXHAUSTED',
      'STORAGE_UNAVAILABLE',
      'INTERNAL',
      'MODEL_AUTH',
      'MODEL_RATE_LIMIT',
      'MODEL_TIMEOUT',
      'MODEL_UPSTREAM',
      'MODEL_INVALID_OUTPUT',
      'MODEL_TRUNCATED',
    ];
    for (const code of runCodes) expect(explainRunError(code).title, code).not.toBe('Run ended with an error');
    expect(explainRunError('SOMETHING_NEW')).toMatchObject({ code: 'SOMETHING_NEW', title: 'Run ended with an error' });
    expect(explainFailure(api('TARGET_UNSUPPORTED', 502), 'compare').detail).toMatch(/may have expired/);
  });
});

describe('local challenge link check', () => {
  const origin = 'https://target.example';
  it('accepts only an exact challenge address of the configured target', () => {
    expect(checkChallengeLink(`  ${origin}/challenge/abc_DEF-1  `, origin)).toEqual({
      ok: true,
      url: `${origin}/challenge/abc_DEF-1`,
    });
    for (const text of [
      '',
      'abc',
      'https://other.example/challenge/abc',
      'http://target.example/challenge/abc',
      'https://user@target.example/challenge/abc',
      `${origin}/challenge/abc?a=1`,
      `${origin}/challenge/abc#a`,
      `${origin}/challenge/`,
      `${origin}/challenge/a/b`,
      `${origin}/editor`,
      `${origin}/challenge/${'a'.repeat(600)}`,
    ]) {
      expect(checkChallengeLink(text, origin).ok, text).toBe(false);
    }
  });
});

describe('what the browser keeps', () => {
  const fake = () => {
    const values = new Map<string, string>();
    const store: KeyValueStore = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
      removeItem: (key) => void values.delete(key),
    };
    return { values, store };
  };
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('keeps only recent run IDs and times, bounded and expiring', () => {
    const local = fake();
    const session = fake();
    let now = 1_000_000;
    const memory = createRunMemory(() => ({ local: local.store, session: session.store }), () => now);
    for (let n = 1; n <= 7; n += 1) memory.rememberRun(id(n));
    memory.rememberRun(id(5));
    expect(memory.recentRuns().map((run) => run.runId)).toEqual([id(5), id(7), id(6), id(4), id(3)]);
    expect(memory.recentRuns()).toHaveLength(MAX_RECENT_RUNS);
    for (const entry of JSON.parse([...local.values.values()][0] ?? '[]') as object[]) {
      expect(Object.keys(entry).sort()).toEqual(['runId', 'savedAt']);
    }
    memory.forgetRun(id(5));
    expect(memory.recentRuns().map((run) => run.runId)).not.toContain(id(5));
    now += 24 * 60 * 60 * 1_000;
    expect(memory.recentRuns()).toEqual([]);
  });

  it('marks an unanswered create with a time only, for 15 minutes', () => {
    const session = fake();
    let now = 5_000;
    const memory = createRunMemory(() => ({ local: fake().store, session: session.store }), () => now);
    memory.markCreateSent();
    expect([...session.values.values()]).toEqual(['5000']);
    expect(memory.unansweredCreateAt()).toBe(5_000);
    now += 15 * 60 * 1_000;
    expect(memory.unansweredCreateAt()).toBeNull();
    memory.markCreateSent();
    memory.clearCreateSent();
    expect(memory.unansweredCreateAt()).toBeNull();
  });

  it('does nothing, and does not fail, without usable or well-formed storage', () => {
    const broken = createRunMemory(() => {
      throw new Error('denied');
    });
    broken.rememberRun(id(1));
    broken.markCreateSent();
    expect([broken.recentRuns(), broken.unansweredCreateAt()]).toEqual([[], null]);
    const local = fake();
    local.values.set('rulezero.recentRuns', '[{"runId":"x","link":"y"}]');
    expect(createRunMemory(() => ({ local: local.store, session: fake().store })).recentRuns()).toEqual([]);
  });
});

describe('status names', () => {
  it('agree with the server about which statuses are terminal and active', () => {
    for (const status of RUN_STATUSES) {
      expect(isTerminal(status), status).toBe(isTerminalStatus(status));
      expect(isActive(status), status).toBe(isActiveStatus(status));
    }
  });
  it('never styles a status as success, because COMPLETE does not mean correct', () => {
    expect(Object.values(STATUS_TONES)).not.toContain('success');
  });
});

describe('design tokens', () => {
  const css = readFileSync('apps/web/app/globals.css', 'utf8');
  const token = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)?.[1] ?? '';
  const luminance = (hex: string) => {
    const channel = (at: number) => {
      const unit = parseInt(hex.slice(at, at + 2), 16) / 255;
      return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  };
  const contrast = (a: string, b: string) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (high + 0.05) / (low + 0.05);
  };

  it('are the docs/07 values', () => {
    expect(
      ['canvas', 'panel', 'raised', 'text', 'muted', 'border', 'primary', 'focus', 'warning', 'danger', 'info'].map(
        token,
      ),
    ).toEqual([
      '#0b1220',
      '#111c2d',
      '#17263a',
      '#f1f5f9',
      '#a9b8cb',
      '#34465e',
      '#2dd4bf',
      '#67e8f9',
      '#fbbf24',
      '#fda4af',
      '#93c5fd',
    ]);
    expect(css.match(/#[0-9a-f]{3,8}\b/gi)).toHaveLength(11);
  });

  it('meet WCAG AA for text on every surface, and for the focus ring', () => {
    for (const surface of ['canvas', 'panel', 'raised']) {
      for (const color of ['text', 'muted', 'primary', 'warning', 'danger', 'info']) {
        expect(contrast(token(color), token(surface)), `${color} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(token('focus'), token(surface))).toBeGreaterThanOrEqual(3);
    }
    // Dark text on the teal fill, never white.
    expect(contrast(token('canvas'), token('primary'))).toBeGreaterThanOrEqual(4.5);
  });
});
