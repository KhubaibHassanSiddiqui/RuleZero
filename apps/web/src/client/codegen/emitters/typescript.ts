// TypeScript targeting ES2020 or later: the multiplication and rounding use BigInt, as the reference
// evaluator does. Inputs are checked at run time, because JavaScript callers are not type-checked.
import {
  blocks,
  BPS_SCALE,
  capComment,
  digits,
  discountComment,
  DOMAIN,
  effectiveCapBps,
  headerLines,
  indent,
  MAX_PRICE_CENTS,
  slashComment,
  surchargeComment,
  unsupported,
} from '../shared';
import type { Condition, Plan, PlannedRule } from '../types';

const AMOUNT_OPERATORS = { eq: '===', gte: '>=', lte: '<=', gt: '>', lt: '<' } as const;
const MEMBERSHIP = { standard: "'standard'", gold: "'gold'" } as const;
const REGION = { domestic: "'domestic'", international: "'international'" } as const;

function render(entry: Condition): string {
  switch (entry.field) {
    case 'amountCents':
      return `amountCents ${AMOUNT_OPERATORS[entry.op]} ${digits(entry.value)}`;
    case 'membership':
      return `membership === ${MEMBERSHIP[entry.value]}`;
    case 'region':
      return `region === ${REGION[entry.value]}`;
    case 'weekend':
      return entry.value ? 'weekend' : '!weekend';
    default:
      return unsupported(entry);
  }
}

function ruleLines(rule: PlannedRule, comment: string, statement: string): string[] {
  return rule.conditions.length === 0
    ? [`// ${comment}`, statement]
    : [`// ${comment}`, `if (${rule.conditions.map(render).join(' && ')}) {`, `  ${statement}`, '}'];
}

export function emitTypeScript(plan: Plan): string {
  const discounts = plan.discounts.map((rule) =>
    ruleLines(rule, discountComment(rule), `discountBps += ${digits(rule.effect)};`),
  );
  const surcharges = plan.surcharges.map((rule) =>
    ruleLines(rule, surchargeComment(rule), `surchargeCents += ${digits(rule.effect)};`),
  );
  const body = blocks(
    [
      'if (',
      "  typeof amountCents !== 'number' ||",
      '  !Number.isInteger(amountCents) ||',
      `  amountCents < ${digits(DOMAIN.min)} ||`,
      `  amountCents > ${digits(DOMAIN.max)} ||`,
      `  amountCents % ${DOMAIN.step} !== 0`,
      ') {',
      "  throw new RangeError('the amount is outside the supported domain');",
      '}',
      "if (membership !== 'standard' && membership !== 'gold') {",
      "  throw new TypeError('unknown membership');",
      '}',
      "if (region !== 'domestic' && region !== 'international') {",
      "  throw new TypeError('unknown region');",
      '}',
      "if (typeof weekend !== 'boolean') {",
      "  throw new TypeError('weekend must be true or false');",
      '}',
    ],
    ['let discountBps = 0;'],
    ...discounts,
    [`// ${capComment(plan)}`, `discountBps = Math.min(discountBps, ${digits(effectiveCapBps(plan))});`],
    [
      '// Round half-up to the cent, once. BigInt division discards the remainder.',
      `const numerator = BigInt(amountCents) * BigInt(${digits(BPS_SCALE)} - discountBps) + BigInt(${digits(BPS_SCALE / 2)});`,
      `const discountedCents = Number(numerator / BigInt(${digits(BPS_SCALE)}));`,
    ],
    ['let surchargeCents = 0;'],
    ...surcharges,
    [
      'const priceCents = discountedCents + surchargeCents;',
      `if (priceCents < 0 || priceCents > ${digits(MAX_PRICE_CENTS)}) {`,
      "  throw new RangeError('the price is outside the supported range');",
      '}',
      'return priceCents;',
    ],
  );
  return [
    ...slashComment(headerLines(plan, "const cents = calculatePrice(20_000, 'gold', 'domestic', true);")),
    '',
    "export type Membership = 'standard' | 'gold';",
    '',
    "export type Region = 'domestic' | 'international';",
    '',
    'export function calculatePrice(',
    '  amountCents: number,',
    '  membership: Membership,',
    '  region: Region,',
    '  weekend: boolean,',
    '): number {',
    ...indent(body, 2),
    '}',
    '',
  ].join('\n');
}
