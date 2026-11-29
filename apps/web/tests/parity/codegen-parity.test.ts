// Cross-language parity: every generated file is compiled or run by its own toolchain and compared,
// in exact cents, with the reference evaluator on every one of the 4,000 valid inputs.
//
// All four languages are required. A missing toolchain fails the run. For work on a machine without
// one, RZ_PARITY_ALLOW_MISSING=1 skips that language and says so: it is then PENDING, not passed.
import { beforeAll, describe, expect, it } from 'vitest';
import { createBundle } from '../../src/client/codegen/bundle';
import { generateAll, generateSource, identifyModel, type IdentifiedModel } from '../../src/client/codegen/generate';
import { LANGUAGE_INFO, LANGUAGES, type Language } from '../../src/client/codegen/types';
import { hashRuleModel } from '../../src/server/domain/pricing/canonical';
import { predictCents } from '../../src/server/domain/pricing/evaluate';
import {
  enumerateInputDomain,
  experimentInputSchema,
} from '../../src/server/domain/pricing/experiment-input';
import type { ValidRuleModel } from '../../src/server/domain/pricing/rule-model';
import { mutationModel, parityModels } from './models';
import { PROBES, replaceOnce, TOOLCHAINS, unzipWithPython, type BatchResult, type Module } from './toolchains';

const allowMissing = process.env['RZ_PARITY_ALLOW_MISSING'] === '1';
const inputs = enumerateInputDomain();
const cases = `${inputs.map((i) => `${i.amountCents} ${i.membership} ${i.region} ${i.weekend ? 1 : 0}`).join('\n')}\n`;
const models = parityModels();

async function identified(model: ValidRuleModel): Promise<IdentifiedModel> {
  const result = await identifyModel(model, hashRuleModel(model));
  if (!result.ok) throw new Error(result.code);
  return result;
}

function sourceOf(model: IdentifiedModel, language: Language): string {
  const result = generateSource(model, language);
  if (!result.ok) throw new Error(result.code);
  return result.file.source;
}

/** Deliberate faults. Each must be caught, or the comparison proves nothing. */
const MUTATIONS: Readonly<Record<Language, readonly (readonly [string, string, string])[]>> = {
  csharp: [
    ['rounding', '+ 5_000L) / 10_000L', '+ 0L) / 10_000L'],
    ['threshold', 'amountCents >= 15_000L', 'amountCents > 15_000L'],
    ['cap', 'Math.Min(discountBps, 2_000L)', 'Math.Min(discountBps, 10_000L)'],
    ['predicate', 'membership == Membership.Gold && weekend', 'membership == Membership.Gold || weekend'],
  ],
  java: [
    ['rounding', '+ 5_000L) / 10_000L', '+ 0L) / 10_000L'],
    ['threshold', 'amountCents >= 15_000L', 'amountCents > 15_000L'],
    ['cap', 'Math.min(discountBps, 2_000L)', 'Math.min(discountBps, 10_000L)'],
    ['predicate', 'membership == Membership.GOLD && weekend', 'membership == Membership.GOLD || weekend'],
  ],
  typescript: [
    ['rounding', '+ BigInt(5_000);', '+ BigInt(0);'],
    ['threshold', 'amountCents >= 15_000', 'amountCents > 15_000'],
    ['cap', 'Math.min(discountBps, 2_000)', 'Math.min(discountBps, 10_000)'],
    ['predicate', "membership === 'gold' && weekend", "membership === 'gold' || weekend"],
  ],
  python: [
    ['rounding', '+ 5_000) // 10_000', '+ 0) // 10_000'],
    ['threshold', 'amount_cents >= 15_000', 'amount_cents > 15_000'],
    ['cap', 'min(discount_bps, 2_000)', 'min(discount_bps, 10_000)'],
    ['predicate', 'membership == "gold" and weekend', 'membership == "gold" or weekend'],
  ],
};

const expected: string[][] = [];
let expectedMutation: string[] = [];

beforeAll(() => {
  for (const { model } of models) expected.push(inputs.map((input) => String(predictCents(model, input))));
  expectedMutation = inputs.map((input) => String(predictCents(mutationModel(), input)));
});

const differences = (actual: readonly string[], wanted: readonly string[]) =>
  wanted.flatMap((cents, index) => (actual[index] === cents ? [] : [index]));

describe('the parity corpus', () => {
  it('covers every operator, value and size limit of the rule language', () => {
    const rules = models.flatMap(({ model }) => [...model.discountRules, ...model.surchargeRules]);
    const predicates = new Set(
      rules.flatMap((r) => r.when).map((p) => (p.field === 'amountCents' ? `amount ${p.op}` : `${p.field} ${p.value}`)),
    );
    expect([...predicates].sort()).toEqual([
      'amount eq', 'amount gt', 'amount gte', 'amount lt', 'amount lte',
      'membership gold', 'membership standard', 'region domestic', 'region international',
      'weekend false', 'weekend true',
    ]);
    expect(new Set(rules.map((r) => r.when.length))).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(Math.max(...models.map((m) => m.model.discountRules.length))).toBe(8);
    expect(Math.max(...models.map((m) => m.model.surchargeRules.length))).toBe(4);
    for (const cap of [null, 0, 10_000]) expect(models.some((m) => m.model.discountCapBps === cap)).toBe(true);
    expect(inputs).toHaveLength(4_000);
  });

  it('reaches exact half cents, the largest numerator and the largest price', () => {
    // $1.00 less 0.5% is 99.5 cents.
    const half = models.find((m) => m.name === 'half-up-every-odd-dollar');
    expect(half && predictCents(half.model, { amountCents: 100, membership: 'gold', region: 'domestic', weekend: true })).toBe(100);
    const highest = expected.reduce((top, rows) => rows.reduce((max, cents) => Math.max(max, Number(cents)), top), 0);
    expect(highest).toBe(450_000);
  });

  it('gives each model a distinct identity, apart from true duplicates', () => {
    expect(new Set(models.map((m) => hashRuleModel(m.model))).size).toBeGreaterThanOrEqual(models.length - 5);
  });
});

describe.each(LANGUAGES)('parity of generated %s', (language) => {
  const toolchain = TOOLCHAINS[language]();
  const label = LANGUAGE_INFO[language].label;

  if (toolchain === null) {
    if (allowMissing) {
      it.skip(`PENDING: no ${label} toolchain on this machine, so nothing was compiled or run`, () => undefined);
    } else {
      it(`needs a ${label} toolchain`, () => {
        throw new Error(`No ${label} toolchain (${LANGUAGE_INFO[language].runtime}) was found. Parity is not shown.`);
      });
    }
    return;
  }

  let result: BatchResult;
  const ids = models.map((_, index) => `m${String(index).padStart(3, '0')}`);

  beforeAll(async () => {
    const modules: Module[] = [];
    for (const [index, { model }] of models.entries()) {
      modules.push({ id: ids[index] ?? '', source: sourceOf(await identified(model), language) });
    }
    const subject = sourceOf(await identified(mutationModel()), language);
    modules.push({ id: 'subject', source: subject });
    for (const [name, from, to] of MUTATIONS[language]) {
      modules.push({ id: `mutant${name}`, source: replaceOnce(subject, from, to) });
    }
    result = toolchain.run({ modules, cases });
  }, 600_000);

  it('returns the reference cents for every model on every valid input', () => {
    const mismatches: string[] = [];
    let compared = 0;
    for (const [index, id] of ids.entries()) {
      const actual = result.prices.get(id) ?? [];
      expect(actual, `${models[index]?.name} output`).toHaveLength(inputs.length);
      const wanted = expected[index] ?? [];
      compared += wanted.length;
      for (const at of differences(actual, wanted).slice(0, 3)) {
        mismatches.push(`${models[index]?.name} on ${JSON.stringify(inputs[at])}: ${actual[at]}, reference ${wanted[at]}`);
      }
    }
    expect(mismatches).toEqual([]);
    expect(compared).toBe(models.length * inputs.length);
    expect(result.prices.get('subject')).toEqual(expectedMutation);
    process.stdout.write(
      `parity ${label}: ${toolchain.version}; ${models.length} models, ${inputs.length} inputs each, ` +
        `${compared} comparisons, ${compared - mismatches.length} exact, ${mismatches.length} mismatches\n`,
    );
  });

  it.each(MUTATIONS[language].map(([name]) => name))('detects a deliberate fault in %s', (name) => {
    const actual = result.prices.get(`mutant${name}`) ?? [];
    expect(actual).toHaveLength(inputs.length);
    expect(differences(actual, expectedMutation).length).toBeGreaterThan(0);
  });

  it('rejects every invalid input with the documented error', () => {
    const wanted = new Map(PROBES[language].map(([name, , type]) => [name, `REJECT:${type}`]));
    expect(Object.fromEntries(result.probes)).toEqual(Object.fromEntries(wanted));
    process.stdout.write(`parity ${label}: ${wanted.size} invalid-input probes rejected\n`);
  });
});

describe('the reference domain', () => {
  const valid = { amountCents: 100, membership: 'gold', region: 'domestic', weekend: true };
  it.each([
    { amountCents: 0 }, { amountCents: 99 }, { amountCents: 50_100 }, { amountCents: 150 }, { amountCents: 100.5 },
    { amountCents: -100 }, { amountCents: 4_294_967_396 }, { amountCents: Number.NaN },
    { amountCents: Number.POSITIVE_INFINITY }, { amountCents: '100' }, { amountCents: true }, { amountCents: null },
    { membership: 'Gold' }, { membership: '' }, { membership: 'vip' }, { membership: null }, { region: 'overseas' },
    { region: null }, { weekend: 'false' }, { weekend: 0 }, { weekend: null },
  ])('also refuses %o', (patch) => {
    expect(experimentInputSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe('the download of all four, opened by another tool', () => {
  const python = TOOLCHAINS.python()?.command;
  it.skipIf(python === undefined && allowMissing)('opens with Python zipfile and holds the exact files', async () => {
    if (python === undefined) throw new Error('No Python toolchain was found.');
    const all = generateAll(await identified(mutationModel()));
    if (!all.ok) throw new Error(all.code);
    const description = { modelHash: hashRuleModel(mutationModel()), kind: 'candidate', verdict: 'Not verified', verification: null } as const;
    const opened = unzipWithPython(python, createBundle(description, all.files));
    expect(Object.keys(opened)).toEqual([...all.files.map((file) => file.filename), 'README.md']);
    for (const file of all.files) expect(opened[file.filename]).toBe(file.source);
  });
});
