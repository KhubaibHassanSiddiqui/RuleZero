// The decision envelope: parsing, authority and parity with contracts/agent-decision.schema.json.
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ALLOWED_ACTIONS,
  DECISION_SCHEMAS,
  describeReply,
  parseDecision,
  UNIMPLEMENTED_ACTIONS,
} from '../../src/server/agents/decision';
import type { AgentRole } from '../../src/server/config/models';

const schemas = readdirSync('contracts')
  .filter((name) => name.endsWith('.schema.json'))
  .map((name) => z.looseObject({ $id: z.string() }).parse(JSON.parse(readFileSync(`contracts/${name}`, 'utf8'))));
const ajv = new Ajv2020({ allErrors: true, strict: false });
formats(ajv);
ajv.addSchema(schemas);
const contract = ajv.getSchema('https://rulezero.example/contracts/agent-decision.schema.json');
if (!contract) throw new Error('missing contract');

const ID = '3f1c2a9e-8b47-4d16-a0c5-7e2f9b6d4a31';
const aliases = new Map([['E1', ID]]);

const input = { amountCents: 100, membership: 'gold', region: 'domestic', weekend: false };
const emptyModel = { schemaVersion: 1, discountRules: [], surchargeRules: [], discountCapBps: null };
const mapping = { amountCents: 'F1', membership: 'F2', region: 'F3', weekend: 'F4', actionId: 'A1', outputId: 'O1' };

const ARGS: Record<string, unknown> = {
  select_mapping: { mapping },
  propose_batch: { inputs: [input] },
  propose_models: { candidates: [{ model: emptyModel, evidenceIds: [ID], limitations: [] }] },
  unsupported: { reason: 'cannot' },
};

const envelope = (role: string, action: string, args: unknown = ARGS[action], purpose = 'why') => ({
  role,
  action,
  purpose,
  args,
});

const IMPLEMENTED = Object.entries(ALLOWED_ACTIONS).flatMap(([role, actions]) =>
  actions.map((action) => [role as AgentRole, action] as const),
);

describe('contract parity for every implemented action', () => {
  const variants = (role: AgentRole, action: string): unknown[] => {
    const good = envelope(role, action);
    const args = ARGS[action] as Record<string, unknown>;
    const key = Object.keys(args)[0] ?? '';
    return [
      good,
      { ...good, extra: 1 },
      { ...good, purpose: '' },
      { ...good, purpose: 'x'.repeat(160) },
      { ...good, purpose: 'x'.repeat(161) },
      { ...good, purpose: 5 },
      { role, action, args },
      { ...good, args: {} },
      { ...good, args: { ...args, extra: true } },
      { ...good, args: { [key]: null } },
      { ...good, args: { [key]: [] } },
      { ...good, args: { inputs: Array.from({ length: 13 }, () => input) } },
      { ...good, args: { inputs: Array.from({ length: 12 }, () => input) } },
      { ...good, args: { inputs: [{ ...input, amountCents: 150 }] } },
      { ...good, args: { candidates: Array.from({ length: 4 }, () => (args['candidates'] as unknown[] | undefined)?.[0]) } },
      { ...good, args: { candidates: [{ model: emptyModel, evidenceIds: [], limitations: [] }] } },
      { ...good, args: { candidates: [{ model: emptyModel, evidenceIds: ['E1'], limitations: [] }] } },
      { ...good, args: { candidates: [{ model: emptyModel, evidenceIds: [ID], limitations: ['x'.repeat(201)] }] } },
      { ...good, args: { candidates: [{ model: { ...emptyModel, code: 'x' }, evidenceIds: [ID], limitations: [] }] } },
      { ...good, args: { mapping: { ...mapping, amountCents: '#price' } } },
      { ...good, args: { reason: 'x'.repeat(201) } },
    ];
  };

  it.each(IMPLEMENTED)('%s %s agrees with the JSON schema', (role, action) => {
    const schema = (DECISION_SCHEMAS[role] as Record<string, z.ZodType>)[action];
    const verdicts = variants(role, action).map((value) => ({
      zod: schema?.safeParse(value).success,
      json: contract(value) === true,
      value,
    }));
    expect(verdicts.filter((verdict) => verdict.zod !== verdict.json)).toEqual([]);
    expect(verdicts[0]?.zod).toBe(true);
  });
});

describe('parseDecision', () => {
  const parse = (role: AgentRole, value: unknown) =>
    parseDecision(role, typeof value === 'string' ? value : JSON.stringify(value), aliases);

  it('maps evidence aliases to real IDs before the contract is checked', () => {
    const wire = envelope('hypothesis', 'propose_models', {
      candidates: [{ model: emptyModel, evidenceIds: ['E1'], limitations: [] }],
    });
    const result = parse('hypothesis', wire);
    expect(result).toMatchObject({ ok: true, decision: { args: { candidates: [{ evidenceIds: [ID] }] } } });
    if (result.ok) expect(contract(result.decision)).toBe(true);
  });

  it.each([[['E2']], [[ID]], [['e1']], [[1]], [['__proto__']]])('rejects the references %j', (evidenceIds) => {
    const wire = envelope('hypothesis', 'propose_models', {
      candidates: [{ model: emptyModel, evidenceIds, limitations: [] }],
    });
    expect(parse('hypothesis', wire)).toEqual({ ok: false, code: 'UNKNOWN_REFERENCE' });
  });

  it('accepts one object, bare or in one fence, and nothing around it', () => {
    const text = JSON.stringify(envelope('experiment', 'propose_batch'));
    expect(parse('experiment', ` ${text}\n`)).toMatchObject({ ok: true });
    expect(parse('experiment', `\`\`\`json\n${text}\n\`\`\``)).toMatchObject({ ok: true });
    for (const bad of [
      `Here it is: ${text}`,
      `${text} ${text}`,
      `\`\`\`json\n${text}\n\`\`\`\nDone.`,
      `\`\`\`\n${text}\n\`\`\`\n\`\`\`\n${text}\n\`\`\``,
      `[${text}]`,
      'null',
      '"text"',
      '',
    ]) {
      expect(parse('experiment', bad)).toEqual({ ok: false, code: 'NOT_JSON' });
    }
  });

  it.each(UNIMPLEMENTED_ACTIONS)('rejects the unimplemented action %s for every role', (action) => {
    for (const role of Object.keys(ALLOWED_ACTIONS) as AgentRole[]) {
      expect(parse(role, envelope(role, action, {}))).toEqual({ ok: false, code: 'ACTION_NOT_IMPLEMENTED' });
    }
  });

  it('keeps each role to its own actions', () => {
    const mine = (role: AgentRole, action: string) => parse(role, envelope(role, action));
    expect(mine('discovery', 'propose_batch')).toEqual({ ok: false, code: 'ACTION_NOT_PERMITTED' });
    expect(mine('experiment', 'propose_models')).toEqual({ ok: false, code: 'ACTION_NOT_PERMITTED' });
    expect(mine('adversarial', 'select_mapping')).toEqual({ ok: false, code: 'ACTION_NOT_PERMITTED' });
    expect(mine('hypothesis', 'shell')).toEqual({ ok: false, code: 'UNKNOWN_ACTION' });
    expect(parse('hypothesis', envelope('experiment', 'propose_batch'))).toEqual({ ok: false, code: 'WRONG_ROLE' });
    expect(parse('hypothesis', { action: 'propose_models' })).toEqual({ ok: false, code: 'WRONG_ROLE' });
  });

  it('describes a schema failure by known fields and codes only, never by the reply itself', () => {
    const inputs = [{ ...input, amountCents: 'SECRET-VALUE', 'SECRET-KEY': 'SECRET-VALUE' }];
    const result = parse('experiment', { ...envelope('experiment', 'propose_batch', { inputs }), 'SECRET-TOP': 1 });
    expect(result).toMatchObject({ ok: false, code: 'SCHEMA_INVALID' });
    expect(result.ok ? [] : result.issues).toEqual(
      expect.arrayContaining(['args.inputs.0.amountCents:invalid_type', 'args.inputs.0:unrecognized_keys']),
    );
    expect(JSON.stringify(result)).not.toContain('SECRET');
    const nested = parse('discovery', envelope('discovery', 'select_mapping', { mapping: { ...mapping, region: '#SECRET' } }));
    expect(nested).toMatchObject({ issues: ['args.mapping.region:invalid_format'] });
  });

  it('keeps only the length and opening of a rejected reply', () => {
    expect(describeReply('  {"SECRET":')).toEqual({
      chars: 12,
      opening: 'OBJECT',
      firstBraceAt: 2,
      endsWithBrace: false,
      issues: [],
    });
    expect(describeReply('SECRET {} ')).toMatchObject({ opening: 'OTHER', firstBraceAt: 7, endsWithBrace: true });
    expect(describeReply('SECRET')).toMatchObject({ firstBraceAt: null });
    expect(describeReply(['```json', 'SECRET'].join(String.fromCharCode(10)))).toMatchObject({ opening: 'FENCE' });
    expect(describeReply('Sure, SECRET')).toMatchObject({ opening: 'OTHER' });
    expect(describeReply('  ')).toMatchObject({ opening: 'EMPTY' });
  });

  it('does not treat inherited names as actions', () => {
    for (const action of ['constructor', 'toString', '__proto__']) {
      expect(parse('experiment', envelope('experiment', action, {}))).toEqual({ ok: false, code: 'UNKNOWN_ACTION' });
    }
  });
});
