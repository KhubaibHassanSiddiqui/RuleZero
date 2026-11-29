// Cross-language parity for the general quote language: every generated file is compiled or run by
// its own toolchain and compared, in exact minor units, with the reference evaluator on every valid
// input of its synthetic domain. A missing toolchain fails, unless RZ_PARITY_ALLOW_MISSING=1.
import { beforeAll, describe, expect, it } from 'vitest';
import { QUOTE_PARITY_DOMAIN_COUNT, QUOTE_PARITY_MODEL_COUNT } from '../../src/client/codegen/bundle';
import { generateQuoteSource, identifyQuoteModel } from '../../src/client/codegen/quote/generate';
import { LANGUAGE_INFO, LANGUAGES, type Language } from '../../src/client/codegen/types';
import {
  enumerateQuoteInputs,
  hashQuoteModel,
  predictMinor,
  QuoteOutOfRangeError,
} from '../../src/server/domain/quote/quote';
import type { QuoteDomain, ValidQuoteModel } from '../../src/shared/contract/quote-model';
import { DOMAINS, PRINT, quoteMutationModel, quoteParityModels } from './quote-models';
import { NO_PRICE, QUOTE_PROBES, QUOTE_TOOLCHAINS, type QuoteModule } from './quote-toolchains';
import { replaceOnce, type BatchResult } from './toolchains';

const allowMissing = process.env['RZ_PARITY_ALLOW_MISSING'] === '1';
const models = quoteParityModels();
const inputs = new Map(DOMAINS.map(({ id, domain }) => [id, enumerateQuoteInputs(domain)]));
const idOf = (domain: QuoteDomain) => DOMAINS.find((entry) => entry.domain === domain)?.id ?? '';
const cases = new Map(
  DOMAINS.map(({ id, domain }) => [
    id,
    `${(inputs.get(id) ?? [])
      .map((input) =>
        domain.fields
          .map((field) => (field.kind === 'flag' ? (input[field.key] ? '1' : '0') : String(input[field.key])))
          .join('\t'),
      )
      .join('\n')}\n`,
  ]),
);

/** The reference price of every input, or null where the model gives none. */
const reference = (model: ValidQuoteModel, domain: QuoteDomain): (number | null)[] =>
  (inputs.get(idOf(domain)) ?? []).map((input) => {
    try {
      return predictMinor(model, domain, input);
    } catch (error) {
      if (error instanceof QuoteOutOfRangeError) return null;
      throw error;
    }
  });

const wantedFor = (language: Language, prices: readonly (number | null)[]) =>
  prices.map((price) => (price === null ? NO_PRICE[language] : String(price)));

async function sourceOf(model: ValidQuoteModel, domain: QuoteDomain, language: Language): Promise<string> {
  const identity = await identifyQuoteModel(model, domain, hashQuoteModel(model));
  if (!identity.ok) throw new Error(identity.code);
  const result = generateQuoteSource(identity, language);
  if (!result.ok) throw new Error(result.code);
  return result.file.source;
}

/** Deliberate faults. Each must be caught, or the comparison proves nothing. */
const MUTATIONS: Readonly<Record<Language, readonly (readonly [string, string, string])[]>> = {
  csharp: [
    ['rounding', '+ 5_000L) / 10_000L', '+ 0L) / 10_000L'],
    ['threshold', 'pages >= 120L', 'pages > 120L'],
    ['perunit', '(BigInteger)(7L) * pages', '(BigInteger)(7L)'],
    ['flag', 'if (bound)', 'if (!bound)'],
  ],
  java: [
    ['rounding', 'BigInteger.valueOf(5_000L))', 'BigInteger.valueOf(0L))'],
    ['threshold', 'pages >= 120L', 'pages > 120L'],
    ['perunit', 'BigInteger.valueOf(7L).multiply(BigInteger.valueOf(pages))', 'BigInteger.valueOf(7L)'],
    ['flag', 'if (bound)', 'if (!bound)'],
  ],
  typescript: [
    ['rounding', '+ BigInt(5_000))', '+ BigInt(0))'],
    ['threshold', 'pages >= 120', 'pages > 120'],
    ['perunit', 'BigInt(7) * BigInt(pages)', 'BigInt(7)'],
    ['flag', 'if (bound)', 'if (!bound)'],
  ],
  python: [
    ['rounding', '+ 5_000) // 10_000', '+ 0) // 10_000'],
    ['threshold', 'pages >= 120', 'pages > 120'],
    ['perunit', 'total += 7 * pages', 'total += 7'],
    ['flag', 'if bound:', 'if not bound:'],
  ],
};

describe('the general language parity corpus', () => {
  it('has the size the download states', () => {
    expect(models).toHaveLength(QUOTE_PARITY_MODEL_COUNT);
    expect(DOMAINS).toHaveLength(QUOTE_PARITY_DOMAIN_COUNT);
  });

  it('covers every operator, both rule kinds, per-unit charges and refused prices', () => {
    const rules = models.flatMap(({ model }) => [...model.charges, ...model.adjustments]);
    expect([...new Set(rules.flatMap((rule) => rule.when).map((p) => p.op))].sort()).toEqual([
      'eq', 'gt', 'gte', 'lt', 'lte',
    ]);
    expect(new Set(rules.map((rule) => rule.when.length))).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(models.some(({ model }) => model.charges.some((rule) => rule.perUnitOf !== null))).toBe(true);
    expect(models.some(({ model }) => model.adjustments.length === 4)).toBe(true);
    const refused = models.filter(({ model, domain }) => reference(model, domain).includes(null));
    expect(refused.length).toBeGreaterThanOrEqual(4);
    const large = models.find((entry) => entry.name === 'back-under-the-limit');
    // Huge sums that a large discount brings back under the limit: some inputs have a price, some none.
    const prices = large ? reference(large.model, large.domain) : [];
    expect(prices.some((price) => price !== null && price > 0)).toBe(true);
    expect(prices).toContain(null);
  });
});

describe.each(LANGUAGES)('general language parity of generated %s', (language) => {
  const toolchain = QUOTE_TOOLCHAINS[language]();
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
  const ids = models.map((_, index) => `q${String(index).padStart(3, '0')}`);

  beforeAll(async () => {
    const subject = await sourceOf(quoteMutationModel(), PRINT, language);
    // The probes and the standalone build use the first module: the print-shop subject.
    const modules: QuoteModule[] = [{ id: 'subject', domainId: 'print', domain: PRINT, source: subject }];
    for (const [name, from, to] of MUTATIONS[language]) {
      modules.push({ id: `mutant${name}`, domainId: 'print', domain: PRINT, source: replaceOnce(subject, from, to) });
    }
    for (const [index, { model, domain }] of models.entries()) {
      modules.push({ id: ids[index] ?? '', domainId: idOf(domain), domain, source: await sourceOf(model, domain, language) });
    }
    result = toolchain.run({ modules, cases });
  }, 600_000);

  it('returns the reference result for every model on every valid input', () => {
    const mismatches: string[] = [];
    let compared = 0;
    let refused = 0;
    for (const [index, { name, model, domain }] of models.entries()) {
      const actual = result.prices.get(ids[index] ?? '') ?? [];
      const wanted = wantedFor(language, reference(model, domain));
      expect(actual, `${name} output`).toHaveLength(wanted.length);
      compared += wanted.length;
      refused += wanted.filter((entry) => entry === NO_PRICE[language]).length;
      let shown = 0;
      wanted.forEach((value, at) => {
        if (actual[at] === value || shown >= 3) return;
        shown += 1;
        mismatches.push(`${name} on ${JSON.stringify(inputs.get(idOf(domain))?.[at])}: ${actual[at]}, reference ${value}`);
      });
    }
    expect(mismatches).toEqual([]);
    expect(result.prices.get('subject')).toEqual(wantedFor(language, reference(quoteMutationModel(), PRINT)));
    process.stdout.write(
      `general parity ${label}: ${toolchain.version}; ${models.length} models, ${compared} comparisons ` +
        `(${refused} with no price in both), ${mismatches.length} mismatches\n`,
    );
  });

  it.each(MUTATIONS[language].map(([name]) => name))('detects a deliberate fault in %s', (name) => {
    const wanted = wantedFor(language, reference(quoteMutationModel(), PRINT));
    const actual = result.prices.get(`mutant${name}`) ?? [];
    expect(actual).toHaveLength(wanted.length);
    expect(actual).not.toEqual(wanted);
  });

  it('rejects every invalid input with the documented error', () => {
    const wanted = new Map(QUOTE_PROBES[language].map(([name, , type]) => [name, `REJECT:${type}`]));
    expect(Object.fromEntries(result.probes)).toEqual(Object.fromEntries(wanted));
  });
});
