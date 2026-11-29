// Turns one untrusted reply into a typed decision, or a rejection code. This is the strict JSON
// envelope of docs/04; the result goes to the same typed tools a native tool call would. A reply
// can select IDs and domain values only: nothing in it is ever executed or used as an address.
import { z } from 'zod';
import type { AgentRole } from '../config/models';
import { workflowMappingSchema } from '../domain/experiment/ui';
import { experimentInputSchema } from '../domain/pricing/experiment-input';
import { ruleModelSchema } from '../domain/pricing/rule-model';
import { outlineReply, type ReplyOutline } from '../domain/reply-shape';
import { boundedText, uuidSchema } from '../domain/wire';

/** Only actions that have an implementation. The contract lists more; those are refused. */
export const ALLOWED_ACTIONS = {
  discovery: ['select_mapping', 'unsupported'],
  experiment: ['propose_batch', 'unsupported'],
  hypothesis: ['propose_models', 'unsupported'],
  adversarial: ['propose_batch', 'unsupported'],
} as const satisfies Record<AgentRole, readonly string[]>;

export const UNIMPLEMENTED_ACTIONS: readonly string[] = [
  'boundary_search',
  'interaction_sweep',
  'candidate_disagreement',
  'request_experiment',
  'fit_formula',
];

const purpose = boundedText(1, 160);

const decision = <R extends AgentRole, A extends string, S extends z.ZodType>(role: R, action: A, args: S) =>
  z.strictObject({ role: z.literal(role), action: z.literal(action), purpose, args });

const unsupported = <R extends AgentRole>(role: R) =>
  decision(role, 'unsupported', z.strictObject({ reason: boundedText(1, 200) }));

const batchArgs = z.strictObject({ inputs: z.array(experimentInputSchema).min(1).max(12) });

const modelArgs = z.strictObject({
  candidates: z
    .array(
      z.strictObject({
        model: ruleModelSchema,
        evidenceIds: z.array(uuidSchema).min(1).max(70),
        limitations: z.array(boundedText(1, 200)).max(8),
      }),
    )
    .min(1)
    .max(3),
});

export const DECISION_SCHEMAS = {
  discovery: {
    select_mapping: decision('discovery', 'select_mapping', z.strictObject({ mapping: workflowMappingSchema })),
    unsupported: unsupported('discovery'),
  },
  experiment: {
    propose_batch: decision('experiment', 'propose_batch', batchArgs),
    unsupported: unsupported('experiment'),
  },
  hypothesis: {
    propose_models: decision('hypothesis', 'propose_models', modelArgs),
    unsupported: unsupported('hypothesis'),
  },
  adversarial: {
    propose_batch: decision('adversarial', 'propose_batch', batchArgs),
    unsupported: unsupported('adversarial'),
  },
} as const;

type SchemasFor<R extends AgentRole> = (typeof DECISION_SCHEMAS)[R];
export type Decision<R extends AgentRole> = {
  [A in keyof SchemasFor<R>]: SchemasFor<R>[A] extends z.ZodType ? z.output<SchemasFor<R>[A]> : never;
}[keyof SchemasFor<R>];
export type AnyDecision = Decision<'discovery'> | Decision<'experiment'> | Decision<'hypothesis'> | Decision<'adversarial'>;

export type DecisionRejection =
  | 'NOT_JSON'
  | 'WRONG_ROLE'
  | 'UNKNOWN_ACTION'
  | 'ACTION_NOT_PERMITTED'
  | 'ACTION_NOT_IMPLEMENTED'
  | 'SCHEMA_INVALID'
  | 'UNKNOWN_REFERENCE';

export type ParsedDecision<R extends AgentRole> =
  | { ok: true; decision: Decision<R> }
  /** `issues` (schema rejections only) name known fields and fixed codes, never reply text. */
  | { ok: false; code: DecisionRejection; issues?: readonly string[] };

/** Every property name the contract defines. Any other path segment is a model's own text. */
const KNOWN_NAMES: ReadonlySet<string> = new Set(
  (
    'role action purpose args mapping amountCents membership region weekend actionId outputId inputs ' +
    'candidates model evidenceIds limitations reason schemaVersion discountRules surchargeRules ' +
    'discountCapBps id when field op value discountBps surchargeCents charges adjustments amountMinor perUnitOf bps'
  ).split(' '),
);
const MAX_ISSUES = 8;

function safeIssues(error: z.ZodError): string[] {
  const segment = (part: PropertyKey): string =>
    typeof part === 'number' ? String(part) : KNOWN_NAMES.has(String(part)) ? String(part) : '?';
  // Only the path and Zod's own code: messages and unrecognised key lists can quote the reply.
  return [...new Set(error.issues.map((issue) => `${issue.path.map(segment).join('.')}:${issue.code}`))].slice(
    0,
    MAX_ISSUES,
  );
}

/** Enough of a rejected reply's shape to reproduce a parsing failure, and none of its content. */
export interface ReplyShape extends ReplyOutline {
  readonly issues: readonly string[];
}

export const describeReply = (text: string, issues: readonly string[] = []): ReplyShape => ({
  ...outlineReply(text),
  issues: [...issues],
});

/** Mistakes of form may be repaired once. Asking for something unauthorised may not. */
const REPAIRABLE: ReadonlySet<string> = new Set(['NOT_JSON', 'SCHEMA_INVALID', 'UNKNOWN_REFERENCE']);
export const isRepairable = (code: DecisionRejection): boolean => REPAIRABLE.has(code);

const FENCED = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/;

/** The whole reply must be one object, optionally inside one code fence. Nothing is extracted. */
function readObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const body = FENCED.exec(trimmed)?.[1] ?? trimmed;
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Replaces the short evidence aliases a model was shown with the real IDs, before the contract is
 * checked. Anything else, including a real ID, is a reference the model was never given.
 */
function resolveEvidence(value: Record<string, unknown>, aliases: ReadonlyMap<string, string>): boolean {
  const args = value['args'];
  if (!isRecord(args) || !Array.isArray(args['candidates'])) return true;
  for (const candidate of args['candidates'] as unknown[]) {
    if (!isRecord(candidate) || !Array.isArray(candidate['evidenceIds'])) continue;
    const resolved: string[] = [];
    for (const reference of candidate['evidenceIds'] as unknown[]) {
      const id = typeof reference === 'string' ? aliases.get(reference) : undefined;
      if (id === undefined) return false;
      resolved.push(id);
    }
    candidate['evidenceIds'] = resolved;
  }
  return true;
}

export function parseDecision<R extends AgentRole>(
  role: R,
  text: string,
  aliases: ReadonlyMap<string, string>,
  /** Another rule language's reply schemas. The envelope, roles and actions stay these. */
  replySchemas: Readonly<Record<AgentRole, Readonly<Record<string, z.ZodType>>>> = DECISION_SCHEMAS,
): ParsedDecision<R> {
  const reject = (code: DecisionRejection): ParsedDecision<R> => ({ ok: false, code });
  const value = readObject(text);
  if (!value) return reject('NOT_JSON');
  if (value['role'] !== role) return reject('WRONG_ROLE');
  const action = value['action'];
  if (typeof action !== 'string') return reject('SCHEMA_INVALID');
  if (UNIMPLEMENTED_ACTIONS.includes(action)) return reject('ACTION_NOT_IMPLEMENTED');
  const allowed: readonly string[] = ALLOWED_ACTIONS[role];
  if (!allowed.includes(action)) {
    const elsewhere = Object.values(ALLOWED_ACTIONS).some((list) => (list as readonly string[]).includes(action));
    return reject(elsewhere ? 'ACTION_NOT_PERMITTED' : 'UNKNOWN_ACTION');
  }
  if (action === 'propose_models' && !resolveEvidence(value, aliases)) return reject('UNKNOWN_REFERENCE');
  const schemas = replySchemas[role];
  const parsed = schemas[action]?.safeParse(value);
  if (parsed?.success) return { ok: true, decision: parsed.data as Decision<R> };
  return { ok: false, code: 'SCHEMA_INVALID', issues: parsed ? safeIssues(parsed.error) : [] };
}
