// The JSON schemas in contracts/ are authoritative. For each implemented type, the Zod schema and
// the JSON Schema validator must reach the same verdict on every sample, valid or not.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { anyObservationSchema as observationSchema } from '../../src/shared/contract/observation';
import { uiSnapshotSchema, workflowMappingSchema } from '../../src/server/domain/experiment/ui';
import { experimentInputSchema } from '../../src/server/domain/pricing/experiment-input';
import { ruleModelSchema } from '../../src/server/domain/pricing/rule-model';
import { runExportSchema } from '../../src/server/domain/run/export';
import { runSnapshotSchema } from '../../src/server/domain/run/snapshot';
import { createApiHarness, signedIn } from '../fakes/api-harness';
import { order } from '../fakes/scripted-agents';

const schemas = readdirSync('contracts')
  .filter((name) => name.endsWith('.schema.json'))
  .map((name) => z.looseObject({ $id: z.string() }).parse(JSON.parse(readFileSync(`contracts/${name}`, 'utf8'))));
const ajv = new Ajv2020({ allErrors: true, strict: false });
formats(ajv);
ajv.addSchema(schemas);

function jsonValidator(name: string) {
  const validate = ajv.getSchema(`https://rulezero.example/contracts/${name}.schema.json`);
  if (!validate) throw new Error(`missing schema ${name}`);
  return (value: unknown): boolean => validate(value) === true;
}

type Path = (string | number)[];

/** Wrong types, edges of every numeric and length limit, and look-alike spellings. */
const REPLACEMENTS: unknown[] = [
  null,
  true,
  false,
  -1,
  0,
  1,
  1.5,
  99,
  100,
  101,
  150,
  200,
  5_000,
  10_000,
  10_001,
  50_000,
  50_001,
  50_100,
  100_000,
  100_001,
  180_000,
  180_001,
  1_000_000,
  1_000_001,
  1e300,
  '',
  ' ',
  '100',
  'true',
  'x',
  '1bad',
  'ok_id-1',
  'a'.repeat(32),
  'a'.repeat(33),
  'a'.repeat(80),
  'a'.repeat(81),
  'a'.repeat(100),
  'a'.repeat(101),
  // 60 code points but 120 UTF-16 units.
  '😀'.repeat(60),
  '😀'.repeat(101),
  'gold',
  'standard',
  'domestic',
  'international',
  'Gold',
  'eq',
  'gte',
  'neq',
  'OK',
  'ERROR',
  'TRAIN',
  'HOLDOUT',
  'amountCents',
  'number',
  'select',
  'text',
  '00000000-0000-0000-0000-000000000000',
  'urn:uuid:6f1c2a52-9d0e-4c6b-8a3f-2b7d0f4c9a11',
  '6F1C2A52-9D0E-4C6B-8A3F-2B7D0F4C9A11',
  '6f1c2a52-9d0e-4c6b-8a3f-2b7d0f4c9a1',
  '2026-11-27T10:00:00Z',
  '2026-11-27t10:00:00.123+05:00',
  '2026-11-27 10:00:00Z',
  '2026-11-27T10:00:00',
  '2026-11-27',
  '2026-02-29T10:00:00Z',
  '2028-02-29T10:00:00Z',
  '2026-13-01T10:00:00Z',
  '2026-11-27T24:00:00Z',
  '2026-11-27T10:60:00Z',
  [],
  [1],
  ['gold', 'standard'],
  Array.from({ length: 11 }, () => 'x'),
  {},
];

const at = (value: unknown, path: Path): unknown =>
  path.reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], value);

function paths(value: unknown, prefix: Path = []): Path[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  const entries = Array.isArray(value) ? value.map((child, i) => [i, child] as const) : Object.entries(value);
  return [prefix, ...entries.flatMap(([key, child]) => paths(child, [...prefix, key]))];
}

function edit(sample: unknown, path: Path, change: (parent: Record<string | number, unknown>, key: string | number) => void) {
  const copy: unknown = structuredClone(sample);
  const key = path.at(-1);
  if (key === undefined) return copy;
  change(at(copy, path.slice(0, -1)) as Record<string | number, unknown>, key);
  return copy;
}

/** Every single replacement, removal, extra property and array growth, at every depth. */
function* mutations(sample: unknown): Generator {
  yield sample;
  yield* REPLACEMENTS;
  for (const path of paths(sample)) {
    if (path.length > 0) {
      for (const replacement of REPLACEMENTS) {
        yield edit(sample, path, (parent, key) => (parent[key] = structuredClone(replacement)));
      }
      yield edit(sample, path, (parent, key) => {
        if (Array.isArray(parent)) parent.splice(Number(key), 1);
        else Reflect.deleteProperty(parent, key);
      });
    }
    const node = at(sample, path);
    const items: readonly unknown[] = Array.isArray(node) ? node : [];
    if (items.length > 0) {
      for (const size of [0, 2, 4, 5, 8, 9, 10, 11]) {
        const grown: unknown[] = Array.from({ length: size }, () => structuredClone(items[0]));
        if (path.length === 0) yield grown;
        else yield edit(sample, path, (parent, key) => (parent[key] = grown));
      }
    } else if (typeof node === 'object' && node !== null) {
      const extra = { ...structuredClone(node), unexpected: 1 };
      if (path.length === 0) yield extra;
      else yield edit(sample, path, (parent, key) => (parent[key] = extra));
    }
  }
}

const input = { amountCents: 20_000, membership: 'gold', region: 'domestic', weekend: true };
const observation = {
  id: randomUUID(),
  phase: 'TRAIN',
  input,
  status: 'OK',
  actualCents: 16_000,
  durationMs: 12,
  timestamp: '2026-11-27T10:00:00.000Z',
  errorCode: null,
};
const field = { id: 'F1', label: 'Amount', type: 'number', min: 1, max: 500, step: 1, options: [] as string[] };

/** A real export, with one comparison, cut to one entry per list so that mutating it stays quick. */
async function realExport(): Promise<Record<string, unknown>> {
  const client = await signedIn(createApiHarness());
  const id = await client.queued();
  await client.execute(id);
  await client.compare(id, order(10));
  const document = (await client.export(id)).json;
  const first = (list: unknown) => (list as unknown[]).slice(0, 1);
  const verification = document['verification'] as Record<string, unknown>;
  const difference = {
    observationId: randomUUID(),
    input: { amountCents: 100, membership: 'gold', region: 'domestic', weekend: false },
    predictedCents: 90,
    actualCents: 100,
    differenceCents: -10,
  };
  return {
    ...document,
    candidates: first(document['candidates']),
    rankings: first(document['rankings']),
    challenges: first(document['challenges']),
    counterexamples: first(document['counterexamples']),
    revisions: first(document['revisions']),
    observations: first(document['observations']),
    manualComparisons: first(document['manualComparisons']),
    calls: first(document['calls']),
    verification: { ...verification, differences: [difference], errorsByCode: { TARGET_TIMEOUT: 1 } },
  };
}

const exported = await realExport();

const CONTRACTS = [
  { name: 'run-snapshot', schema: runSnapshotSchema, samples: [exported['run']] },
  { name: 'run-export', schema: runExportSchema, samples: [exported] },
  { name: 'experiment-input', schema: experimentInputSchema, samples: [input] },
  {
    name: 'observation',
    schema: observationSchema,
    samples: [observation, { ...observation, status: 'ERROR', actualCents: null, errorCode: 'TARGET_TIMEOUT' }],
  },
  {
    name: 'ui-snapshot',
    schema: uiSnapshotSchema,
    samples: [
      {
        fields: [field, { ...field, id: 'F2', type: 'select', min: null, max: null, step: null, options: ['gold'] }],
        actions: [{ id: 'A1', label: 'Calculate' }],
        outputs: [{ id: 'O1', label: 'Price' }],
      },
    ],
  },
  {
    name: 'workflow-mapping',
    schema: workflowMappingSchema,
    samples: [{ amountCents: 'F1', membership: 'F2', region: 'F3', weekend: 'F4', actionId: 'A1', outputId: 'O1' }],
  },
  {
    name: 'rule-model',
    schema: ruleModelSchema,
    samples: [
      JSON.parse(readFileSync('fixtures/example-rule-model.json', 'utf8')) as unknown,
      { schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null },
    ],
  },
];

describe.each(CONTRACTS)('$name: JSON Schema and Zod parity', ({ name, schema, samples }) => {
  const json = jsonValidator(name);

  it('accepts the valid samples in both', () => {
    for (const sample of samples) {
      expect(json(sample)).toBe(true);
      expect(schema.safeParse(sample).success).toBe(true);
    }
  });

  it('agrees on every mutated sample', () => {
    const disagreements: string[] = [];
    let accepted = 0;
    let rejected = 0;
    for (const sample of samples) {
      for (const candidate of mutations(sample)) {
        const expected = json(candidate);
        if (expected) accepted += 1;
        else rejected += 1;
        if (schema.safeParse(candidate).success !== expected && disagreements.length < 10) {
          disagreements.push(`json=${String(expected)} ${JSON.stringify(candidate).slice(0, 300)}`);
        }
      }
    }
    expect(disagreements).toEqual([]);
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(50);
    // The export sample is large: many thousands of mutations.
  }, 120_000);
});
