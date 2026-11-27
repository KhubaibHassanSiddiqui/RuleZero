// Test-only builders for rule models, inputs and observations.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Observation, ObservationPhase } from '../../src/server/domain/experiment/observation';
import type { ExperimentInput } from '../../src/server/domain/pricing/experiment-input';
import {
  parseRuleModel,
  type AmountPredicate,
  type Predicate,
  type ValidRuleModel,
} from '../../src/server/domain/pricing/rule-model';

export function model(parts: {
  discountRules?: unknown[];
  surchargeRules?: unknown[];
  discountCapBps?: number | null;
}): ValidRuleModel {
  const result = parseRuleModel({
    schemaVersion: 1,
    discountRules: parts.discountRules ?? [],
    surchargeRules: parts.surchargeRules ?? [],
    discountCapBps: parts.discountCapBps ?? null,
  });
  if (!result.ok) throw new Error(`invalid test model: ${JSON.stringify(result.issues)}`);
  return result.model;
}

export const rule = (id: string, when: unknown[], discountBps: number) => ({ id, when, discountBps });
export const surcharge = (id: string, when: unknown[], surchargeCents: number) => ({ id, when, surchargeCents });

export const when = {
  amount: (op: AmountPredicate['op'], value: number): Predicate => ({ field: 'amountCents', op, value }),
  gold: { field: 'membership', op: 'eq', value: 'gold' } satisfies Predicate,
  region: (value: 'domestic' | 'international'): Predicate => ({ field: 'region', op: 'eq', value }),
  weekend: (value: boolean): Predicate => ({ field: 'weekend', op: 'eq', value }),
};

export const exampleModel = (): ValidRuleModel => {
  const result = parseRuleModel(JSON.parse(readFileSync('fixtures/example-rule-model.json', 'utf8')) as unknown);
  if (!result.ok) throw new Error('example fixture is invalid');
  return result.model;
};

export const input = (patch: Partial<ExperimentInput> = {}): ExperimentInput => ({
  amountCents: 10_000,
  membership: 'standard',
  region: 'domestic',
  weekend: false,
  ...patch,
});

export const observed = (
  row: ExperimentInput,
  actualCents: number | null,
  phase: ObservationPhase = 'TRAIN',
): Observation => {
  const base = { id: randomUUID(), phase, input: row, durationMs: 5, timestamp: '2026-11-27T10:00:00.000Z' };
  return actualCents === null
    ? { ...base, status: 'ERROR', actualCents: null, errorCode: 'TARGET_TIMEOUT' }
    : { ...base, status: 'OK', actualCents, errorCode: null };
};
