// Context and reply limits. Byte counts here are exact. Token counts are ESTIMATES from byte
// length: no tokenizer was used and no real model was contacted.
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildDiscoveryContext,
  buildEvidenceContext,
  createEvidenceAliases,
  prioritizeEvidence,
  type EvidenceContext,
} from '../../src/server/agents/context';
import { systemPrompt } from '../../src/server/agents/prompts';
import { completionParams, MAX_REQUEST_BYTES, MODEL_ROUTES, requestBytes, type AgentRole } from '../../src/server/config/models';
import type { SuccessfulObservation } from '../../src/server/domain/experiment/observation';
import type { UiSnapshot } from '../../src/server/domain/experiment/ui';
import type { ExperimentInput } from '../../src/server/domain/pricing/experiment-input';
import { rankCandidates } from '../../src/server/domain/pricing/scoring';

/** docs/13 planning figure for input. An assumption. */
const INPUT_BYTES_PER_TOKEN = 4;
const INPUT_TOKEN_TARGET = 2_500;
/** Assumed for compact JSON replies. An assumption, to be checked against real usage. */
const REPLY_BYTES_PER_TOKEN = 3;

const ROLES: AgentRole[] = ['discovery', 'experiment', 'hypothesis', 'adversarial'];

const size = (role: AgentRole, messages: Parameters<typeof completionParams>[1]) =>
  requestBytes(completionParams(role, messages));

const observation = (patch: Partial<ExperimentInput>, actualCents: number): SuccessfulObservation => ({
  id: randomUUID(),
  phase: 'TRAIN',
  input: { amountCents: 100, membership: 'standard', region: 'domestic', weekend: false, ...patch },
  status: 'OK',
  actualCents,
  errorCode: null,
  durationMs: 1,
  timestamp: '2026-11-28T10:00:00.000Z',
});

/** Seventy training rows, the most exploration allows, each as wide as a row can be. */
const SEVENTY = Array.from({ length: 70 }, (_, i) =>
  observation(
    { amountCents: 50_000 - i * 100, membership: 'standard', region: 'international', weekend: i % 2 === 0 },
    1_000_000 - i,
  ),
);

/** The widest rule model the grammar allows, with the longest values. */
function widestModel(offset: number) {
  const when = (n: number) => [
    { field: 'amountCents', op: 'gte', value: 10_000 + offset + n },
    { field: 'amountCents', op: 'lte', value: 49_000 - n },
    { field: 'membership', op: 'eq', value: 'standard' },
    { field: 'region', op: 'eq', value: 'international' },
  ];
  return {
    schemaVersion: 1,
    discountRules: Array.from({ length: 8 }, (_, i) => ({ id: `d${i}`, when: when(i), discountBps: 1_000 + i })),
    surchargeRules: Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, when: when(i), surchargeCents: 10_000 + i })),
    discountCapBps: 10_000,
  };
}

function worstContext(role: EvidenceContext['role'], repair = true): EvidenceContext {
  const ids = SEVENTY.map((row) => row.id);
  const ranking = rankCandidates(
    [widestModel(0), widestModel(1), widestModel(2)].map((model) => ({ model, evidenceIds: ids })),
    SEVENTY,
  );
  return {
    role,
    objective: 'revise the model so that it also explains every counterexample',
    budget: { callsLeft: 12, targetAttemptsLeft: 70, batchMax: 12 },
    evidence: SEVENTY,
    failedAttempts: 70,
    candidates: ranking.ranked,
    counterexamples: ranking.ranked[0]?.score.mismatches ?? [],
    alias: createEvidenceAliases(),
    ...(repair ? { repair: 'UNKNOWN_REFERENCE' } : {}),
  };
}

describe('worst-case contexts fit the request limit', () => {
  it.each(['experiment', 'hypothesis', 'adversarial'] as const)('%s', (role) => {
    const built = buildEvidenceContext(worstContext(role));
    expect(built).not.toBeNull();
    const bytes = size(role, built?.messages ?? []);
    expect(bytes).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    expect(Math.ceil(bytes / INPUT_BYTES_PER_TOKEN)).toBeLessThanOrEqual(INPUT_TOKEN_TARGET);
    expect(built?.rowsShown).toBeGreaterThanOrEqual(4);
    expect((built?.rowsShown ?? 0) + (built?.rowsLeftOut ?? 0)).toBe(70);
    expect(built?.messages[1]?.content).toContain('C1 ');
    // Only what is shown can be cited.
    expect(built?.aliases.size).toBe(built?.rowsShown);
  });

  it('keeps all seventy rows when the candidates are of ordinary size', () => {
    const ids = SEVENTY.map((row) => row.id);
    const ordinary = rankCandidates(
      [{ model: { schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null }, evidenceIds: ids }],
      SEVENTY,
    ).ranked;
    const context = { ...worstContext('hypothesis'), candidates: ordinary, counterexamples: [] };
    const built = buildEvidenceContext(context);
    expect(built?.rowsShown).toBe(70);
    expect(size('hypothesis', built?.messages ?? [])).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
  });

  it('is deterministic, and keeps counterexamples when it has to leave rows out', () => {
    const context = worstContext('hypothesis');
    const latest = context.counterexamples.at(-1);
    const first = buildEvidenceContext(context);
    expect(buildEvidenceContext(context)).toEqual(first);
    expect(first?.rowsLeftOut).toBeGreaterThan(0);
    expect([...(first?.aliases.values() ?? [])]).toContain(latest?.observationId);
  });

  const hostile = (character: string, actions: number): UiSnapshot => ({
    fields: Array.from({ length: 5 }, (_, i) => ({
      id: `F${i}`,
      label: character.repeat(100),
      type: 'select',
      min: -1.7976931348623157e308,
      max: 1.7976931348623157e308,
      step: 0.000001,
      options: Array.from({ length: 10 }, () => character.repeat(100)),
    })),
    actions: Array.from({ length: actions }, (_, i) => ({ id: `A${i}`, label: character.repeat(100) })),
    outputs: Array.from({ length: actions }, (_, i) => ({ id: `O${i}`, label: character.repeat(100) })),
  });

  it.each([
    ['four-byte characters', '\u{1F600}'],
    ['quotes, which are escaped twice', '"'],
    ['backslashes', '\\'],
  ])('discovery, with every label and option full of %s', (_label, character) => {
    // One action and one output is the most the browser adapter returns.
    const built = buildDiscoveryContext(hostile(character, 1), 'SCHEMA_INVALID');
    expect(built).not.toBeNull();
    expect(size('discovery', built?.messages ?? [])).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
  });

  it('reports a context that cannot fit instead of raising the limit', () => {
    expect(buildDiscoveryContext(hostile('\u{1F600}', 8))).toBeNull();
  });

  it('removes control and formatting characters from interface text', () => {
    const snapshot = hostile('x', 1);
    const field = snapshot.fields[0];
    if (field) field.label = 'a\u0000b\nc‮d e';
    const text = buildDiscoveryContext(snapshot)?.messages[1]?.content ?? '';
    expect(text).toContain('"label":"a b c d e"');
    expect(text.split('\n')).toHaveLength(3);
  });
});

describe('worst-case replies fit the output caps (estimated)', () => {
  const estimate = (value: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(value), 'utf8') / REPLY_BYTES_PER_TOKEN);
  const purpose = 'p'.repeat(100);
  const envelope = (role: AgentRole, action: string, args: unknown) => ({ role, action, purpose, args });

  it('a mapping with the longest IDs', () => {
    const long = `F${'x'.repeat(31)}`;
    const mapping = { amountCents: long, membership: long, region: long, weekend: long, actionId: long, outputId: long };
    expect(estimate(envelope('discovery', 'select_mapping', { mapping }))).toBeLessThanOrEqual(
      MODEL_ROUTES.discovery.maxOutputTokens,
    );
  });

  it.each(['experiment', 'adversarial'] as const)('a full batch of twelve from %s', (role) => {
    const inputs = Array.from({ length: 12 }, () => ({
      amountCents: 50_000,
      membership: 'standard',
      region: 'international',
      weekend: false,
    }));
    expect(estimate(envelope(role, 'propose_batch', { inputs }))).toBeLessThanOrEqual(MODEL_ROUTES[role].maxOutputTokens);
  });

  const candidate = (offset: number) => ({
    model: widestModel(offset),
    evidenceIds: Array.from({ length: 10 }, () => 'E70'),
    limitations: ['l'.repeat(100), 'l'.repeat(100)],
  });

  it('one widest candidate fits, with little room to spare', () => {
    const tokens = estimate(envelope('hypothesis', 'propose_models', { candidates: [candidate(0)] }));
    expect(tokens).toBeLessThanOrEqual(MODEL_ROUTES.hypothesis.maxOutputTokens);
    expect(tokens).toBeGreaterThan(MODEL_ROUTES.hypothesis.maxOutputTokens * 0.8);
  });

  it('three widest candidates do not fit, which is why one complete candidate is asked for', () => {
    const candidates = [candidate(0), candidate(1), candidate(2)];
    expect(estimate(envelope('hypothesis', 'propose_models', { candidates }))).toBeGreaterThan(
      MODEL_ROUTES.hypothesis.maxOutputTokens,
    );
    expect(systemPrompt('hypothesis')).toContain('Prefer ONE complete candidate');
  });
});

describe('what a model is told', () => {
  it('gives no number that could act as a hint, only grammar and reply limits', () => {
    const allowed = new Set([0, 1, 2, 4, 8, 10, 100, 150, 10_000, 100_000]);
    for (const role of ROLES) {
      const numbers = [...systemPrompt(role).matchAll(/\d+/g)].map((match) => Number(match[0]));
      expect(numbers.filter((value) => !allowed.has(value))).toEqual([]);
    }
  });

  const SOURCE_ROOT = 'apps/web/src/server';
  const sources = (directory: string): string[] =>
    readdirSync(`${SOURCE_ROOT}/${directory}`, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts'))
      .map((name) => `${SOURCE_ROOT}/${directory}/${name}`);

  it('keeps target names, labels and fields out of agent and orchestration code', () => {
    for (const file of [...sources('agents'), ...sources('application')]) {
      expect(readFileSync(file, 'utf8')).not.toMatch(
        /legacymart|cart amount|calculate quote|final price|weekend order|\/challenge|data-result|goldDiscountBps|bulkThreshold|fixtures\//i,
      );
    }
  });

  it('gives production code no way to select a test double', () => {
    for (const file of sources('.')) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/from ['"][^'"]*(tests|fakes|ioredis-mock)|FAKE_|MOCK_/);
    }
  });
});

describe('evidence priority', () => {
  it('puts counterexamples first, then both sides of a rate change, then every category', () => {
    const rows = [
      observation({ amountCents: 1_000 }, 1_000),
      observation({ amountCents: 2_000 }, 2_000),
      observation({ amountCents: 30_000 }, 30_000),
      observation({ amountCents: 31_000 }, 27_900),
      observation({ amountCents: 1_000, membership: 'gold' }, 900),
      observation({ amountCents: 4_000 }, 4_000),
    ];
    const ordered = prioritizeEvidence(rows, [rows[5]?.id ?? '']);
    const position = (index: number) => ordered.indexOf(rows[index] as SuccessfulObservation);
    expect(position(5)).toBe(0);
    expect([position(2), position(3)].sort()).toEqual([1, 2]);
    expect(position(4)).toBeLessThan(position(1));
    expect(ordered).toHaveLength(rows.length);
  });
});
