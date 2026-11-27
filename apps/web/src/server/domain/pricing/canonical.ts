// Canonical form and stable hash. Rules are additive and predicates are ANDed, so their order
// and the rule IDs do not change what a model computes; neither affects the hash. No other
// algebraic simplification is attempted: equal hashes mean equal rules, but different hashes do
// not prove different behaviour.
import { createHash } from 'node:crypto';
import { predicateKey, type Predicate, type ValidRuleModel } from './rule-model';

const canonicalRule = (when: readonly Predicate[], effect: number): string =>
  JSON.stringify([when.map(predicateKey).sort(), effect]);

export function canonicalizeRuleModel(model: ValidRuleModel): string {
  return JSON.stringify({
    schemaVersion: model.schemaVersion,
    discountRules: model.discountRules.map((rule) => canonicalRule(rule.when, rule.discountBps)).sort(),
    surchargeRules: model.surchargeRules.map((rule) => canonicalRule(rule.when, rule.surchargeCents)).sort(),
    discountCapBps: model.discountCapBps,
  });
}

/** SHA-256 of the canonical form, as 64 hex characters. */
export const hashRuleModel = (model: ValidRuleModel): string =>
  createHash('sha256').update(canonicalizeRuleModel(model), 'utf8').digest('hex');

/** docs/05: rules plus predicates, plus one for an explicit cap. */
export function modelComplexity(model: ValidRuleModel): number {
  const rules = [...model.discountRules, ...model.surchargeRules];
  const predicates = rules.reduce((total, rule) => total + rule.when.length, 0);
  return rules.length + predicates + (model.discountCapBps === null ? 0 : 1);
}
