// Source generation for the general quote language: identity, determinism, injection resistance,
// refusal, the download and the choice of model. That the code computes the right prices is shown by
// running it: apps/web/tests/parity. Invented models only.
import { describe, expect, it } from 'vitest';
import {
  bundleReadme,
  parityStatement,
  QUOTE_PARITY_DOMAIN_COUNT,
  QUOTE_PARITY_MODEL_COUNT,
  type ModelDescription,
} from '../../src/client/codegen/bundle';
import {
  browserQuoteModelHash,
  generateAllQuote,
  generateQuoteSource,
  identifyQuoteModel,
} from '../../src/client/codegen/quote/generate';
import { codeSubject } from '../../src/client/codegen/subject';
import { LANGUAGES } from '../../src/client/codegen/types';
import { hashQuoteModel } from '../../src/server/domain/quote/quote';
import { defineDomain, type QuoteDomain, type ValidQuoteModel } from '../../src/shared/contract/quote-model';
import type { RunSnapshot } from '../../src/shared/contract/snapshot';
import { listingUrl, PACKAGE_CALCULATOR, TARGET_CATALOG } from '../../src/shared/target-catalog';
import { DOMAINS, PRINT, quoteMutationModel, quoteParityModels } from '../parity/quote-models';

const subject = quoteMutationModel();
const identified = (model: ValidQuoteModel = subject, domain: QuoteDomain = PRINT) => ({
  model,
  domain,
  modelHash: hashQuoteModel(model),
});

function sources(model?: ValidQuoteModel, domain?: QuoteDomain): string[] {
  const all = generateAllQuote(identified(model, domain));
  if (!all.ok) throw new Error(all.code);
  return all.files.map((file) => file.source);
}

describe('identity', () => {
  it('the browser hash is the server hash, for every corpus model', async () => {
    for (const { model } of quoteParityModels()) expect(await browserQuoteModelHash(model)).toBe(hashQuoteModel(model));
  });

  it('accepts a model only under its own hash and its own inputs', async () => {
    const hash = hashQuoteModel(subject);
    await expect(identifyQuoteModel(subject, PRINT, hash)).resolves.toMatchObject({ ok: true, modelHash: hash });
    await expect(identifyQuoteModel(subject, PRINT, '0'.repeat(64))).resolves.toEqual({
      ok: false,
      code: 'MODEL_IDENTITY_MISMATCH',
    });
    await expect(identifyQuoteModel(subject, PACKAGE_CALCULATOR.domain, hash)).resolves.toEqual({
      ok: false,
      code: 'INVALID_MODEL',
    });
  });
});

describe('determinism and injection resistance', () => {
  it('gives byte-identical files whatever the order and ids of the rules', () => {
    const shuffled = {
      ...subject,
      charges: [...subject.charges].reverse().map((rule, index) => ({ ...rule, id: `z${index}` })),
      adjustments: [...subject.adjustments].reverse(),
    } as ValidQuoteModel;
    expect(sources(shuffled)).toEqual(sources());
  });

  it('never writes a rule id, the model’s only free text, and writes plain ASCII', () => {
    const named = {
      ...subject,
      charges: subject.charges.map((rule, index) => ({ ...rule, id: `INJECTED${index}` })),
    } as ValidQuoteModel;
    for (const source of sources(named)) {
      expect(source).not.toContain('INJECTED');
      expect(source).toMatch(/^[\x20-\x7e\n]*$/);
    }
  });

  it.each([
    ['a choice value with a quote', { ...subject, charges: [{ id: 'a', when: [{ field: 'paper', op: 'eq', value: "x'); evil()//" }], amountMinor: 1, perUnitOf: null }] }],
    ['an unknown field', { ...subject, charges: [{ id: 'a', when: [], amountMinor: 1, perUnitOf: 'pages); evil(' }] }],
    ['a fraction', { ...subject, charges: [{ id: 'a', when: [], amountMinor: 1.5, perUnitOf: null }] }],
  ])('refuses %s', (_name, forged) => {
    const untrusted = { model: forged as ValidQuoteModel, domain: PRINT, modelHash: 'a'.repeat(64) };
    expect(generateQuoteSource(untrusted, 'typescript')).toEqual({ ok: false, code: 'UNSUPPORTED_CONSTRUCT' });
  });

  it('refuses a hash that could break out of a comment', () => {
    expect(generateQuoteSource({ ...identified(), modelHash: 'a\nevil()' }, 'python')).toMatchObject({ ok: false });
  });

  it.each(['class', 'int', 'total', 'price', 'default'])('refuses a field named "%s" rather than rename it', (key) => {
    const domain = defineDomain({ fields: [{ key, kind: 'flag' }] });
    const model = {
      schemaVersion: 2,
      charges: [{ id: 'a', when: [], amountMinor: 1, perUnitOf: null }],
      adjustments: [],
    } as unknown as ValidQuoteModel;
    for (const language of LANGUAGES) {
      expect(generateQuoteSource({ model, domain, modelHash: 'a'.repeat(64) }, language)).toEqual({
        ok: false,
        code: 'UNSUPPORTED_CONSTRUCT',
      });
    }
  });

  it('can name the inputs of every registered application and corpus domain', () => {
    const model = {
      schemaVersion: 2,
      charges: [{ id: 'a', when: [], amountMinor: 1, perUnitOf: null }],
      adjustments: [],
    } as unknown as ValidQuoteModel;
    for (const domain of [...TARGET_CATALOG.map((listing) => listing.domain), ...DOMAINS.map((entry) => entry.domain)]) {
      expect(generateAllQuote({ model, domain, modelHash: 'a'.repeat(64) }).ok).toBe(true);
    }
  });
});

describe('the download', () => {
  const description: ModelDescription = {
    modelHash: hashQuoteModel(subject),
    domain: PRINT,
    kind: 'frozen',
    verdict: 'Not verified',
    verification: null,
  };

  it('names this language’s inputs and its own parity evidence, never LegacyMart’s', () => {
    const all = generateAllQuote(identified());
    if (!all.ok) throw new Error(all.code);
    const readme = bundleReadme(description, all.files);
    expect(readme).toContain('- paper: plain, gloss, card');
    expect(readme).toContain('- pages: whole number, 4 to 200 in steps of 4');
    expect(readme).toContain(parityStatement(PRINT));
    expect(readme).toContain('minor units');
    expect(readme).not.toMatch(/Membership|Weekend order|whole cents/);
    expect(parityStatement(PRINT)).toContain(`${QUOTE_PARITY_MODEL_COUNT} synthetic test models`);
    expect(parityStatement(PRINT)).toContain(`${QUOTE_PARITY_DOMAIN_COUNT} synthetic input domains`);
    expect(parityStatement()).not.toBe(parityStatement(PRINT));
  });
});

describe('which general model may be translated', () => {
  const model = {
    schemaVersion: 2,
    charges: [{ id: 'a', when: [], amountMinor: 1, perUnitOf: 'weight' }],
    adjustments: [],
  } as unknown as ValidQuoteModel;
  const snapshot = (targetUrl: string) =>
    ({ status: 'COMPLETE', targetUrl, frozenModel: model, modelHash: 'a'.repeat(64) }) as unknown as RunSnapshot;

  it('takes the inputs from the registered application of the run', () => {
    expect(codeSubject(snapshot(listingUrl(PACKAGE_CALCULATOR)), null, 'ready')).toMatchObject({
      state: 'frozen',
      domain: PACKAGE_CALCULATOR.domain,
    });
  });

  it('generates nothing for an application it does not know', () => {
    expect(codeSubject(snapshot('https://unknown.example/'), null, 'ready')).toEqual({ state: 'unsupported-language' });
  });
});
