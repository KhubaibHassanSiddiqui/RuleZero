// Runtime forms of contracts/ui-snapshot.schema.json and contracts/workflow-mapping.schema.json,
// plus the checks a mapping must pass against one particular snapshot.
import { z } from 'zod';
import { MEMBERSHIPS, REGIONS } from '../pricing/experiment-input';
import { boundedText, identifierSchema } from '../wire';

const labelSchema = boundedText(1, 100);
const limitSchema = z.number().nullable();

const fieldSchema = z.strictObject({
  id: identifierSchema,
  label: labelSchema,
  type: z.enum(['number', 'select', 'checkbox']),
  min: limitSchema,
  max: limitSchema,
  step: limitSchema,
  options: z.array(labelSchema).max(10),
});

const namedSchema = z.strictObject({ id: identifierSchema, label: labelSchema });

export const uiSnapshotSchema = z.strictObject({
  fields: z.array(fieldSchema).min(1).max(5),
  actions: z.array(namedSchema).min(1).max(8),
  outputs: z.array(namedSchema).min(1).max(8),
});

export type UiSnapshot = z.infer<typeof uiSnapshotSchema>;
export type UiField = UiSnapshot['fields'][number];

export const workflowMappingSchema = z.strictObject({
  amountCents: identifierSchema,
  membership: identifierSchema,
  region: identifierSchema,
  weekend: identifierSchema,
  actionId: identifierSchema,
  outputId: identifierSchema,
});

export type WorkflowMapping = Readonly<z.infer<typeof workflowMappingSchema>>;

export const INPUT_SLOTS = ['amountCents', 'membership', 'region', 'weekend'] as const;
export type InputSlot = (typeof INPUT_SLOTS)[number];

/** What a form control must look like to carry one slot of the pricing input domain. */
const SLOT_SHAPES: Record<InputSlot, { type: UiField['type']; options: readonly string[] }> = {
  amountCents: { type: 'number', options: [] },
  membership: { type: 'select', options: MEMBERSHIPS },
  region: { type: 'select', options: REGIONS },
  weekend: { type: 'checkbox', options: [] },
};

export type MappingIssueCode =
  | 'SCHEMA'
  | 'DUPLICATE_SNAPSHOT_ID'
  | 'REUSED_FIELD'
  | 'UNKNOWN_ID'
  | 'WRONG_FIELD_TYPE'
  | 'WRONG_OPTIONS';

export interface MappingIssue {
  code: MappingIssueCode;
  slot: InputSlot | 'actionId' | 'outputId' | 'mapping' | 'snapshot';
}

export type MappingResult = { ok: true; mapping: WorkflowMapping } | { ok: false; issues: MappingIssue[] };

const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && new Set(left).size === left.length && right.every((value) => left.includes(value));

/** A mapping may only select IDs that exist in the snapshot, with compatible control types. */
export function validateWorkflowMapping(snapshot: UiSnapshot, candidate: unknown): MappingResult {
  const parsed = workflowMappingSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, issues: [{ code: 'SCHEMA', slot: 'mapping' }] };
  const mapping = parsed.data;
  const issues: MappingIssue[] = [];
  const ids = [...snapshot.fields, ...snapshot.actions, ...snapshot.outputs].map((entry) => entry.id);
  if (new Set(ids).size !== ids.length) issues.push({ code: 'DUPLICATE_SNAPSHOT_ID', slot: 'snapshot' });

  const used = new Set<string>();
  for (const slot of INPUT_SLOTS) {
    const id = mapping[slot];
    if (used.has(id)) issues.push({ code: 'REUSED_FIELD', slot });
    used.add(id);
    const field = snapshot.fields.find((entry) => entry.id === id);
    const shape = SLOT_SHAPES[slot];
    if (!field) issues.push({ code: 'UNKNOWN_ID', slot });
    else if (field.type !== shape.type) issues.push({ code: 'WRONG_FIELD_TYPE', slot });
    else if (!sameSet(field.options, shape.options)) issues.push({ code: 'WRONG_OPTIONS', slot });
  }
  if (!snapshot.actions.some((entry) => entry.id === mapping.actionId)) {
    issues.push({ code: 'UNKNOWN_ID', slot: 'actionId' });
  }
  if (!snapshot.outputs.some((entry) => entry.id === mapping.outputId)) {
    issues.push({ code: 'UNKNOWN_ID', slot: 'outputId' });
  }
  return issues.length === 0 ? { ok: true, mapping } : { ok: false, issues };
}
