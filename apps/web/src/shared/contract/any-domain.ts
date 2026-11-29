// Saved and transmitted data of a run is in one of two rule languages: LegacyMart's (version 1) or
// the general one (version 2). Each shape stays exactly as strict as its own schema. Code that
// understands only one of them narrows explicitly, and refuses the other.
import { z } from 'zod';
import { experimentInputSchema, type ExperimentInput } from './experiment-input';
import { MAX_FIELDS, quoteModelSchema, type QuoteInput, type QuoteModel } from './quote-model';
import { ruleModelSchema, type RuleModel } from './rule-model';

const RESERVED: ReadonlySet<string> = new Set(Object.keys(experimentInputSchema.shape));
const choiceSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/);

/** The shape of a general input. Whether its values are legal is decided against its domain. */
export const quoteInputWireSchema = z
  .record(
    z.string().regex(/^[a-z][A-Za-z0-9]{0,23}$/),
    z.union([z.number().int().min(0).max(1_000_000), choiceSchema, z.boolean()]),
  )
  .refine((input) => {
    const keys = Object.keys(input);
    // LegacyMart's own keys are never read as a general input, so a damaged one stays refused.
    return keys.length >= 1 && keys.length <= MAX_FIELDS && !keys.some((key) => RESERVED.has(key));
  }, 'not a general input');

export const anyInputSchema = z.union([experimentInputSchema, quoteInputWireSchema]);
export type AnyInput = ExperimentInput | QuoteInput;

export const anyModelSchema = z.discriminatedUnion('schemaVersion', [ruleModelSchema, quoteModelSchema]);
export type AnyModel = RuleModel | QuoteModel;

export const isPricingInput = (input: AnyInput): input is ExperimentInput =>
  experimentInputSchema.safeParse(input).success;

export const isQuoteModel = (model: Readonly<AnyModel>): model is QuoteModel => model.schemaVersion === 2;

/** For code of the first rule language. Reaching it with anything else is a defect. */
export function pricingInput(input: AnyInput): ExperimentInput {
  if (!isPricingInput(input)) throw new Error('not a pricing input');
  return input;
}
