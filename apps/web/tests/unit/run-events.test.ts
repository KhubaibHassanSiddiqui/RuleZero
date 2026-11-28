// Event and verification-summary parity with their JSON schemas, and the bounded event log.
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createEventRecorder, MAX_EVENTS } from '../../src/server/application/run-events';
import { runEventSchema } from '../../src/server/domain/run/events';
import { verificationSummarySchema } from '../../src/server/domain/run/verification';

const schemas = readdirSync('contracts')
  .filter((name) => name.endsWith('.schema.json'))
  .map((name) => z.looseObject({ $id: z.string() }).parse(JSON.parse(readFileSync(`contracts/${name}`, 'utf8'))));
const ajv = new Ajv2020({ allErrors: true, strict: false });
formats(ajv);
ajv.addSchema(schemas);

function jsonValidator(name: string) {
  const validate = ajv.getSchema(`https://rulezero.example/contracts/${name}.schema.json`);
  if (!validate) throw new Error(name);
  return (value: unknown) => validate(value) === true;
}

const ID = '3f1c2a9e-8b47-4d16-a0c5-7e2f9b6d4a31';
const emptyModel = { schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null };
const summary = {
  attempted: 2,
  valid: 1,
  passed: 1,
  failed: 0,
  targetErrors: 1,
  accuracy: 1,
  maeCents: 0,
  maxErrorCents: 0,
  coverage: { categoryCombinations: 1, minAmountCents: 100, maxAmountCents: 100 },
  sufficientEvidence: false,
};
const observation = {
  id: ID,
  phase: 'TRAIN',
  input: { amountCents: 100, membership: 'gold', region: 'domestic', weekend: false },
  status: 'OK',
  actualCents: 90,
  errorCode: null,
  durationMs: 1,
  timestamp: '2026-11-28T10:00:00.000Z',
};

const PAYLOADS: Record<string, object> = {
  run_started: { mode: 'ui' },
  stage_changed: { status: 'COLLECTING', round: 1 },
  agent_decision: {
    role: 'discovery',
    action: 'select_mapping',
    summary: 's',
    correlationId: ID,
    modelAlias: 'claude-haiku',
  },
  experiment_result: { observation, correlationId: null },
  candidate_scored: {
    candidateId: ID,
    model: emptyModel,
    matches: 1,
    valid: 1,
    totalResidualCents: 0,
    complexity: 0,
    evidenceIds: [ID],
  },
  counterexample: { candidateId: ID, observationId: ID, predictedCents: 1, actualCents: 2 },
  model_frozen: { modelHash: 'a'.repeat(64), model: emptyModel },
  verification_progress: { summary },
  usage_updated: {
    calls: 1,
    inputTokens: null,
    outputTokens: 2,
    totalTokens: 3,
    costMicrousd: null,
    costSource: 'unknown',
  },
  run_ended: { status: 'PARTIAL', errorCode: 'X' },
  warning: { code: 'C', message: 'm' },
};

const REPLACEMENTS: unknown[] = [
  null,
  true,
  -1,
  0,
  1,
  1.5,
  3,
  4,
  8,
  9,
  15,
  16,
  30,
  31,
  70,
  100,
  101,
  1_000,
  1_001,
  1_000_000,
  1_000_001,
  100_000_001,
  1_000_000_001,
  1e300,
  '',
  'x',
  'x'.repeat(80),
  'x'.repeat(81),
  'x'.repeat(200),
  'x'.repeat(201),
  'x'.repeat(241),
  'a'.repeat(63),
  'COMPLETE',
  'RUNNING',
  ID,
  [],
  {},
];

/** The sample itself, then every single replacement, removal and extra key at every position. */
function mutants(value: unknown): unknown[] {
  const found: unknown[] = [];
  const walk = (node: unknown, rebuild: (next: unknown) => unknown) => {
    for (const replacement of REPLACEMENTS) found.push(rebuild(replacement));
    if (Array.isArray(node)) {
      node.forEach((child, index) => {
        walk(child, (next) => rebuild(node.map((item, i) => (i === index ? next : (item as unknown)))));
      });
    } else if (typeof node === 'object' && node !== null) {
      found.push(rebuild({ ...node, surprise: 1 }));
      for (const [key, child] of Object.entries(node)) {
        found.push(rebuild(Object.fromEntries(Object.entries(node).filter(([name]) => name !== key))));
        walk(child, (next) => rebuild({ ...node, [key]: next }));
      }
    }
  };
  walk(value, (next) => next);
  return [value, ...found];
}

function disagreements(value: unknown, zod: z.ZodType, json: (candidate: unknown) => boolean): unknown[] {
  return mutants(value).filter((candidate) => zod.safeParse(candidate).success !== json(candidate));
}

describe('contract parity', () => {
  it.each(Object.keys(PAYLOADS))('the %s event', (type) => {
    const event = { runId: ID, seq: 1, timestamp: '2026-11-28T10:00:00.000Z', type, payload: PAYLOADS[type] };
    expect(jsonValidator('run-event')(event)).toBe(true);
    expect(disagreements(event, runEventSchema, jsonValidator('run-event')).slice(0, 3)).toEqual([]);
  }, 30_000);

  it('the verification summary', () => {
    expect(disagreements(summary, verificationSummarySchema, jsonValidator('verification-summary'))).toEqual([]);
  });
});

describe('event recorder', () => {
  const recorder = (limit?: number) =>
    createEventRecorder({ runId: ID, now: () => 0, ...(limit === undefined ? {} : { limit }) });

  it('numbers events in order and freezes them', () => {
    const events = recorder();
    events.emit('run_started', { mode: 'ui' });
    events.emit('warning', { code: 'A', message: 'b' });
    expect(events.events().map((event) => event.seq)).toEqual([1, 2]);
    expect(Object.isFrozen(events.events()[0]?.payload)).toBe(true);
  });

  it('is bounded, and keeps room for how the run ended', () => {
    const events = recorder(10_000);
    for (let i = 0; i < 600; i += 1) events.emit('warning', { code: 'A', message: 'b' });
    expect(events.events()).toHaveLength(MAX_EVENTS - 10);
    events.emit('run_ended', { status: 'PARTIAL', errorCode: null });
    expect(events.events().at(-1)?.type).toBe('run_ended');
    expect(events.dropped).toBe(110);
  });

  it('refuses an event that breaks the contract', () => {
    expect(() => {
      recorder().emit('warning', { code: '', message: 'x' });
    }).toThrow();
  });
});
