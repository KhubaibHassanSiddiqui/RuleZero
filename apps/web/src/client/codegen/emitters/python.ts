// Python 3.10 or later. Python integers do not overflow; `//` on non-negative integers truncates.
// `bool` is a subclass of `int`, so the amount check rejects it by name.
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
  OPERATORS,
  surchargeComment,
  unsupported,
} from '../shared';
import type { Condition, Plan, PlannedRule } from '../types';

const MEMBERSHIP = { standard: '"standard"', gold: '"gold"' } as const;
const REGION = { domestic: '"domestic"', international: '"international"' } as const;

function render(entry: Condition): string {
  switch (entry.field) {
    case 'amountCents':
      return `amount_cents ${OPERATORS[entry.op]} ${digits(entry.value)}`;
    case 'membership':
      return `membership == ${MEMBERSHIP[entry.value]}`;
    case 'region':
      return `region == ${REGION[entry.value]}`;
    case 'weekend':
      return entry.value ? 'weekend' : 'not weekend';
    default:
      return unsupported(entry);
  }
}

function ruleLines(rule: PlannedRule, comment: string, statement: string): string[] {
  return rule.conditions.length === 0
    ? [`# ${comment}`, statement]
    : [`# ${comment}`, `if ${rule.conditions.map(render).join(' and ')}:`, `    ${statement}`];
}

export function emitPython(plan: Plan): string {
  const discounts = plan.discounts.map((rule) =>
    ruleLines(rule, discountComment(rule), `discount_bps += ${digits(rule.effect)}`),
  );
  const surcharges = plan.surcharges.map((rule) =>
    ruleLines(rule, surchargeComment(rule), `surcharge_cents += ${digits(rule.effect)}`),
  );
  const body = blocks(
    [
      'if isinstance(amount_cents, bool) or not isinstance(amount_cents, int):',
      '    raise TypeError("amount_cents must be an int")',
      `if amount_cents < ${digits(DOMAIN.min)} or amount_cents > ${digits(DOMAIN.max)} or amount_cents % ${DOMAIN.step} != 0:`,
      '    raise ValueError("the amount is outside the supported domain")',
      'if not isinstance(membership, str) or membership not in ("standard", "gold"):',
      '    raise ValueError("unknown membership")',
      'if not isinstance(region, str) or region not in ("domestic", "international"):',
      '    raise ValueError("unknown region")',
      'if not isinstance(weekend, bool):',
      '    raise TypeError("weekend must be True or False")',
    ],
    ['discount_bps = 0'],
    ...discounts,
    [`# ${capComment(plan)}`, `discount_bps = min(discount_bps, ${digits(effectiveCapBps(plan))})`],
    [
      '# Round half-up to the cent, once.',
      `discounted_cents = (amount_cents * (${digits(BPS_SCALE)} - discount_bps) + ${digits(BPS_SCALE / 2)}) // ${digits(BPS_SCALE)}`,
    ],
    ['surcharge_cents = 0'],
    ...surcharges,
    [
      'price_cents = discounted_cents + surcharge_cents',
      `if price_cents < 0 or price_cents > ${digits(MAX_PRICE_CENTS)}:`,
      '    raise ValueError("the price is outside the supported range")',
      'return price_cents',
    ],
  );
  return [
    ...headerLines(plan, 'cents = calculate_price(20_000, "gold", "domestic", True)').map((line) =>
      line === '' ? '#' : `# ${line}`,
    ),
    '',
    'from typing import Literal',
    '',
    'Membership = Literal["standard", "gold"]',
    'Region = Literal["domestic", "international"]',
    '',
    '',
    'def calculate_price(amount_cents: int, membership: Membership, region: Region, weekend: bool) -> int:',
    '    """Return the price in whole cents."""',
    ...indent(body, 4),
    '',
  ].join('\n');
}
