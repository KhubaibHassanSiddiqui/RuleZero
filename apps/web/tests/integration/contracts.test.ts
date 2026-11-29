// Local JSON Schema validation of the wire contracts. No network resolution.
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const files = readdirSync('contracts').filter((name) => name.endsWith('.schema.json'));
const schemaSchema = z.looseObject({ $id: z.string() });
const schemas = files.map((name) => schemaSchema.parse(read(`contracts/${name}`)));

function validatorFor(id: string) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  formats(ajv);
  ajv.addSchema(schemas);
  return ajv.getSchema(id);
}

const idOf = (file: string) => schemas[files.indexOf(file)]?.$id ?? 'missing';

describe('contracts', () => {
  it('compiles all sixteen schemas with local references only', () => {
    expect(schemas).toHaveLength(16);
    for (const schema of schemas) expect(validatorFor(schema.$id)).toBeTypeOf('function');
  });

  it('accepts the example rule model and rejects an extra property', () => {
    const validate = validatorFor(idOf('rule-model.schema.json'));
    const example = z.looseObject({}).parse(read('fixtures/example-rule-model.json'));
    expect(validate?.(example)).toBe(true);
    expect(validate?.({ ...example, unexpected: true })).toBe(false);
  });
});
