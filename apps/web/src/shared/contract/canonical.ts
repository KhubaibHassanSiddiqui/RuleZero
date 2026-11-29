// The canonical form of a model: the one definition of model identity, hashed with SHA-256. Rules are
// additive and predicates are ANDed, so their order and the rule IDs do not change what a model
// computes; neither affects the form. No other algebraic simplification is attempted: equal hashes
// mean equal rules, but different hashes do not prove different behaviour.
import { predicateKey, type Predicate, type ValidRuleModel } from './rule-model';

/** One rule as it appears in the canonical form: its predicates, ordered, and its effect. */
export const canonicalRule = (when: readonly Predicate[], effect: number): string =>
  JSON.stringify([when.map(predicateKey).sort(), effect]);

export function canonicalizeRuleModel(model: ValidRuleModel): string {
  return JSON.stringify({
    schemaVersion: model.schemaVersion,
    discountRules: model.discountRules.map((rule) => canonicalRule(rule.when, rule.discountBps)).sort(),
    surchargeRules: model.surchargeRules.map((rule) => canonicalRule(rule.when, rule.surchargeCents)).sort(),
    discountCapBps: model.discountCapBps,
  });
}
