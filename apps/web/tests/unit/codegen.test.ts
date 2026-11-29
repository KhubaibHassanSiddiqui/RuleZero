// Source generation: identity, determinism, injection resistance, refusal of what cannot be
// translated, the ZIP download and the choice of model. That the code computes the right prices is
// shown by running it: apps/web/tests/parity.
import { describe, expect, it } from 'vitest';
import {
  accuracyText,
  bundleFilename,
  bundleReadme,
  createBundle,
  PARITY_INPUT_COUNT,
  PARITY_MODEL_COUNT,
  type ModelDescription,
} from '../../src/client/codegen/bundle';
import { browserModelHash, generateAll, generateSource, identifyModel } from '../../src/client/codegen/generate';
import { highlight } from '../../src/client/codegen/highlight';
import { dollars, MAX_PRICE_CENTS as GENERATED_MAX, percent } from '../../src/client/codegen/shared';
import { codeSubject } from '../../src/client/codegen/subject';
import { LANGUAGE_INFO, LANGUAGES, type GeneratedSource } from '../../src/client/codegen/types';
import { crc32, createZip } from '../../src/client/codegen/zip';
import type { RunExport } from '../../src/shared/contract/export';
import type { RunSnapshot } from '../../src/shared/contract/snapshot';
import { hashRuleModel } from '../../src/server/domain/pricing/canonical';
import { MAX_PRICE_CENTS } from '../../src/server/domain/pricing/evaluate';
import { enumerateInputDomain } from '../../src/server/domain/pricing/experiment-input';
import type { ValidRuleModel } from '../../src/server/domain/pricing/rule-model';
import { exampleModel, model, rule, surcharge, when } from '../fakes/rule-models';
import { parityModels } from '../parity/models';
import { readZip } from '../fakes/read-zip';

const identified = (subject: ValidRuleModel) => ({ model: subject, modelHash: hashRuleModel(subject) });

function files(subject: ValidRuleModel = exampleModel()): readonly GeneratedSource[] {
  const all = generateAll(identified(subject));
  if (!all.ok) throw new Error(all.code);
  return all.files;
}

const sources = (subject?: ValidRuleModel) => files(subject).map((file) => file.source);

/** Everything but comment lines and string literals. */
const codeOnly = (source: string, comment: '//' | '#') =>
  source
    .split('\n')
    .filter((line) => !line.trim().startsWith(comment))
    .join('\n')
    .replace(/"""[^]*?"""|"[^"\n]*"|'[^'\n]*'/g, '""');

describe('model identity', () => {
  it('the browser hash is the server hash, for every parity model', async () => {
    for (const { model: subject } of parityModels()) {
      expect(await browserModelHash(subject)).toBe(hashRuleModel(subject));
    }
  });

  it('accepts a model only under its own hash', async () => {
    const subject = exampleModel();
    expect(await identifyModel(subject, hashRuleModel(subject))).toMatchObject({ ok: true });
    expect(await identifyModel(subject, hashRuleModel(model({})))).toEqual({ ok: false, code: 'MODEL_IDENTITY_MISMATCH' });
    expect(await identifyModel(subject, 'not-a-hash')).toEqual({ ok: false, code: 'MODEL_IDENTITY_MISMATCH' });
  });

  it.each([
    ['nothing', null],
    ['text', 'gold gets 10% off'],
    ['an extra key', { ...exampleModel(), script: 'alert(1)' }],
    ['an unknown operator', { schemaVersion: 1, discountRules: [rule('a', [{ field: 'amountCents', op: 'ne', value: 100 }], 1)], surchargeRules: [], discountCapBps: null }],
    ['code as a value', { schemaVersion: 1, discountRules: [rule('a', [{ field: 'membership', op: 'eq', value: 'gold"); import os #' }], 1)], surchargeRules: [], discountCapBps: null }],
    ['text as a number', { schemaVersion: 1, discountRules: [rule('a', [], '1); drop()' as unknown as number)], surchargeRules: [], discountCapBps: null }],
    ['a fractional effect', { schemaVersion: 1, discountRules: [rule('a', [], 1.5)], surchargeRules: [], discountCapBps: null }],
    ['an unsupported version', { schemaVersion: 2, discountRules: [], surchargeRules: [], discountCapBps: null }],
    ['a hostile rule ID', { schemaVersion: 1, discountRules: [rule('*/alert(1)//\n', [], 1)], surchargeRules: [], discountCapBps: null }],
  ])('refuses %s', async (_label, candidate) => {
    expect(await identifyModel(candidate, 'a'.repeat(64))).toEqual({ ok: false, code: 'INVALID_MODEL' });
  });
});

describe('deterministic generation', () => {
  const original = model({
    discountRules: [rule('one', [when.gold, when.amount('gte', 15_000)], 500), rule('two', [when.weekend(true)], 800)],
    surchargeRules: [surcharge('three', [when.region('international')], 500), surcharge('four', [], 25)],
    discountCapBps: 2_000,
  });
  // The same model: rules and conditions in another order, under other IDs.
  const reordered = model({
    discountRules: [rule('System', [when.weekend(true)], 800), rule('exit', [when.amount('gte', 15_000), when.gold], 500)],
    surchargeRules: [surcharge('eval', [], 25), surcharge('import_os', [when.region('international')], 500)],
    discountCapBps: 2_000,
  });

  it('gives byte-identical files for one canonical model', () => {
    expect(hashRuleModel(reordered)).toBe(hashRuleModel(original));
    expect(sources(reordered)).toEqual(sources(original));
    expect(sources(original)).toEqual(sources(original));
  });

  it('gives different files for a different model', () => {
    const changed = model({ ...original, discountCapBps: 1_999 });
    for (const [index, source] of sources(changed).entries()) expect(source).not.toBe(sources(original)[index]);
  });

  it('never writes a rule ID, the model’s only free text', () => {
    const named = model({ discountRules: [rule('Zq9SecretRuleName', [when.gold], 100)] });
    for (const source of sources(named)) expect(source).not.toContain('Zq9SecretRuleName');
  });

  it('uses fixed filenames, the model hash and the generator version', () => {
    expect(files().map((file) => file.filename)).toEqual(['PricingRules.cs', 'pricing-rules.ts', 'pricing_rules.py', 'PricingRules.java']);
    for (const file of files()) {
      expect(file.source).toContain(hashRuleModel(exampleModel()));
      expect(file.source).toContain(`source generator ${file.generatorVersion}`);
      expect(file.source).toMatch(/Reconstructed from the observed behaviour/);
      expect(file.source).toMatch(/not the\n.*original application's source code/);
      expect(file.mimeType).toBe('text/plain;charset=utf-8');
    }
  });

  it('writes plain ASCII with no date, address or floating point', () => {
    for (const { model: subject } of parityModels()) {
      for (const file of files(subject)) {
        expect(file.source).toMatch(/^[\n\x20-\x7e]+$/);
        const body = codeOnly(file.source.replace(/\n(\/\/|#) Example\n.*\n/, '\n'), file.language === 'python' ? '#' : '//');
        expect(body, file.filename).not.toMatch(/\d\.\d|\b(float|double|decimal)\b/);
        expect(file.source.replaceAll(file.modelHash, '')).not.toMatch(/https?:|\b20\d\d-\d\d-\d\d\b/);
      }
    }
  });

  it('holds the price limit equal to the evaluator’s', () => {
    expect(GENERATED_MAX).toBe(MAX_PRICE_CENTS);
  });

  it('formats percentages and money in comments without floating point', () => {
    expect([0, 1, 10, 50, 100, 1_250, 9_999, 10_000].map(percent)).toEqual(['0%', '0.01%', '0.1%', '0.5%', '1%', '12.5%', '99.99%', '100%']);
    expect([0, 5, 99, 100, 100_000].map(dollars)).toEqual(['$0.00', '$0.05', '$0.99', '$1.00', '$1000.00']);
  });
});

describe('what cannot be translated', () => {
  // Past validation on purpose: this is what a future rule-language extension would look like.
  const forged = (patch: object, predicate?: object) =>
    ({
      schemaVersion: 1,
      discountRules: predicate ? [{ id: 'a', when: [predicate], discountBps: 1 }] : [],
      surchargeRules: [],
      discountCapBps: null,
      ...patch,
    }) as unknown as ValidRuleModel;

  it.each([
    ['a new field', forged({}, { field: 'loyaltyYears', op: 'eq', value: 3 })],
    ['a new operator', forged({}, { field: 'amountCents', op: 'between', value: 100 })],
    ['a new operator on a category', forged({}, { field: 'region', op: 'ne', value: 'domestic' })],
    ['a new category', forged({}, { field: 'membership', op: 'eq', value: 'platinum' })],
    ['injected text as a value', forged({}, { field: 'region', op: 'eq', value: 'domestic\'); process.exit(1); //' })],
    ['injected text as an amount', forged({}, { field: 'amountCents', op: 'gte', value: '100) {} evil(' })],
    ['injected text as an effect', forged({ surchargeRules: [{ id: 'a', when: [], surchargeCents: '1;evil()' }] })],
    ['injected text as a cap', forged({ discountCapBps: '0); evil((' })],
    ['an effect out of range', forged({ discountRules: [{ id: 'a', when: [], discountBps: 10_001 }] })],
    ['a new schema version', forged({ schemaVersion: 2 })],
  ])('returns a typed failure, and no source, for %s', (_label, subject) => {
    for (const language of LANGUAGES) {
      expect(generateSource({ model: subject, modelHash: 'a'.repeat(64) }, language)).toEqual({ ok: false, code: 'UNSUPPORTED_CONSTRUCT' });
    }
    expect(generateAll({ model: subject, modelHash: 'a'.repeat(64) })).toEqual({ ok: false, code: 'UNSUPPORTED_CONSTRUCT' });
  });

  it('refuses a hash that could break out of a comment', () => {
    const hostile = { model: exampleModel(), modelHash: `${'a'.repeat(64)}\nimport os` };
    for (const language of LANGUAGES) expect(generateSource(hostile, language)).toMatchObject({ ok: false });
  });
});

describe('highlighting', () => {
  it('only labels the text: the pieces joined are the file', () => {
    for (const file of files()) {
      const rebuilt = `${highlight(file.source, file.language)
        .map((tokens) => tokens.map((token) => token.text).join(''))
        .join('\n')}\n`;
      expect(rebuilt).toBe(file.source);
    }
  });

  it('keeps markup as text', () => {
    const [tokens] = highlight('x = "<script>alert(1)</script>"  # <b>', 'python');
    expect(tokens?.map((token) => token.kind)).toEqual(['plain', 'string', 'plain', 'comment']);
    expect(tokens?.map((token) => token.text).join('')).toContain('<script>');
  });
});

const description = (patch: Partial<ModelDescription> = {}): ModelDescription => ({
  modelHash: hashRuleModel(exampleModel()),
  kind: 'frozen',
  verdict: 'Agreement on the sampled inputs',
  verification: { passed: 29, valid: 30, attempted: 30, targetErrors: 0, accuracy: 29 / 30 },
  ...patch,
});

describe('the download of all four', () => {
  it('matches the CRC-32 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('holds exactly the four files and a README, with their exact text', () => {
    const entries = readZip(createBundle(description(), files()));
    expect(entries.map((entry) => entry.name)).toEqual([...LANGUAGES.map((l) => LANGUAGE_INFO[l].filename), 'README.md']);
    for (const [index, file] of files().entries()) expect(entries[index]?.text).toBe(file.source);
    expect(entries[4]?.text).toBe(bundleReadme(description(), files()));
  });

  it('is the same bytes for the same content, under a name from the hash', () => {
    expect(createBundle(description(), files())).toEqual(createBundle(description(), files()));
    expect(bundleFilename(description().modelHash)).toMatch(/^rulezero-pricing-rules-[a-f0-9]{12}\.zip$/);
  });

  it.each(['../up.txt', 'a/b.txt', 'a\\b.txt', '', '.hidden'])('refuses the entry name %j', (name) => {
    expect(() => createZip([{ name, text: '' }])).toThrow(/unsafe/);
  });

  it('states the figures as recorded and claims nothing more', () => {
    const readme = bundleReadme(description(), files());
    expect(readme).toContain('29 of 30 valid independent comparisons agreed exactly (96.6%)');
    expect(readme).toContain('not themselves been compiled or run');
    expect(readme).toContain('does not prove that the model equals the target');
    expect(readme).not.toMatch(/https?:|cost|token|session/i);
  });

  it('keeps unknown accuracy unknown, and marks a candidate', () => {
    const none = { passed: 0, valid: 0, attempted: 4, targetErrors: 4, accuracy: null };
    expect(accuracyText(none)).toBe('Accuracy not measured: there was no valid comparison.');
    expect(accuracyText(null)).toBe('Not independently verified.');
    expect(accuracyText({ passed: 2_999, valid: 3_000, attempted: 3_000, targetErrors: 0, accuracy: 0.9996 })).toContain('99.9%');
    expect(bundleReadme(description({ kind: 'candidate', verification: null }), files())).toContain('UNVERIFIED CANDIDATE');
  });

  it('states the size of the parity corpus the tests really use', () => {
    expect(PARITY_MODEL_COUNT).toBe(parityModels().length);
    expect(PARITY_INPUT_COUNT).toBe(enumerateInputDomain().length);
  });
});

describe('which model may be translated', () => {
  const frozen = exampleModel();
  const hash = hashRuleModel(frozen);
  const snapshot = (patch: object) => ({ status: 'COMPLETE', frozenModel: null, modelHash: null, ...patch }) as unknown as RunSnapshot;
  const report = (patch: object) => ({ frozen: null, candidates: [], ...patch }) as unknown as RunExport;
  const candidate = { candidateId: '00000000-0000-4000-8000-000000000001', model: model({}), modelHash: hashRuleModel(model({})) };

  it('offers nothing while the run is going, even with a frozen model', () => {
    expect(codeSubject(snapshot({ status: 'VERIFYING', frozenModel: frozen, modelHash: hash }), null, 'idle')).toEqual({ state: 'running' });
  });

  it('takes the frozen model, from the snapshot even without the export', () => {
    expect(codeSubject(snapshot({ frozenModel: frozen, modelHash: hash }), null, 'error')).toEqual({ state: 'frozen', model: frozen, modelHash: hash });
    const both = report({ frozen: { model: frozen, modelHash: hash }, candidates: [candidate] });
    expect(codeSubject(snapshot({}), both, 'ready')).toMatchObject({ state: 'frozen', modelHash: hash });
  });

  it('refuses a frozen model whose identity is missing or disputed, and substitutes nothing', () => {
    expect(codeSubject(snapshot({ frozenModel: frozen }), report({ candidates: [candidate] }), 'ready')).toEqual({ state: 'inconsistent' });
    const other = report({ frozen: { model: frozen, modelHash: candidate.modelHash }, candidates: [candidate] });
    expect(codeSubject(snapshot({ frozenModel: frozen, modelHash: hash }), other, 'ready')).toEqual({ state: 'inconsistent' });
  });

  it('keeps loading, unavailable, no model and candidates apart', () => {
    expect(codeSubject(snapshot({}), null, 'loading')).toEqual({ state: 'loading' });
    expect(codeSubject(snapshot({}), null, 'error')).toEqual({ state: 'unavailable' });
    expect(codeSubject(snapshot({ status: 'FAILED' }), report({}), 'ready')).toEqual({ state: 'no-model' });
    expect(codeSubject(snapshot({ status: 'CANCELLED' }), report({ candidates: [candidate] }), 'ready')).toEqual({ state: 'candidates', candidates: [candidate] });
  });
});
