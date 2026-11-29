// The stable hash of a model. The canonical form itself is shared with the browser, which checks a
// model's identity before generating code from it.
import { createHash } from 'node:crypto';
import { canonicalizeRuleModel } from '../../../shared/contract/canonical';
import type { ValidRuleModel } from './rule-model';

export { canonicalizeRuleModel };

/** SHA-256 of the canonical form, as 64 hex characters. */
export const hashRuleModel = (model: ValidRuleModel): string =>
  createHash('sha256').update(canonicalizeRuleModel(model), 'utf8').digest('hex');

/** docs/05: rules plus predicates, plus one for an explicit cap. */
export function modelComplexity(model: ValidRuleModel): number {
  const rules = [...model.discountRules, ...model.surchargeRules];
  const predicates = rules.reduce((total, rule) => total + rule.when.length, 0);
  return rules.length + predicates + (model.discountCapBps === null ? 0 : 1);
}
