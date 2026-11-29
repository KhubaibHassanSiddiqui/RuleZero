// C# for .NET 8 or later. All arithmetic is `long`; the largest intermediate is about 5 × 10^8.
import {
  blocks,
  braceRule,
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
  slashComment,
  surchargeComment,
  unsupported,
} from '../shared';
import type { Condition, Plan } from '../types';

const MEMBERSHIP = { standard: 'Membership.Standard', gold: 'Membership.Gold' } as const;
const REGION = { domestic: 'Region.Domestic', international: 'Region.International' } as const;

function render(entry: Condition): string {
  switch (entry.field) {
    case 'amountCents':
      return `amountCents ${OPERATORS[entry.op]} ${digits(entry.value)}L`;
    case 'membership':
      return `membership == ${MEMBERSHIP[entry.value]}`;
    case 'region':
      return `region == ${REGION[entry.value]}`;
    case 'weekend':
      return entry.value ? 'weekend' : '!weekend';
    default:
      return unsupported(entry);
  }
}

export function emitCSharp(plan: Plan): string {
  const discounts = plan.discounts.map((rule) =>
    braceRule(rule, discountComment(rule), `discountBps += ${digits(rule.effect)}L;`, render),
  );
  const surcharges = plan.surcharges.map((rule) =>
    braceRule(rule, surchargeComment(rule), `surchargeCents += ${digits(rule.effect)}L;`, render),
  );
  const body = blocks(
    [
      `if (amountCents < ${digits(DOMAIN.min)}L || amountCents > ${digits(DOMAIN.max)}L || amountCents % ${DOMAIN.step}L != 0L)`,
      '{',
      '    throw new ArgumentOutOfRangeException(nameof(amountCents), "the amount is outside the supported domain");',
      '}',
      'if (membership != Membership.Standard && membership != Membership.Gold)',
      '{',
      '    throw new ArgumentOutOfRangeException(nameof(membership), "unknown membership");',
      '}',
      'if (region != Region.Domestic && region != Region.International)',
      '{',
      '    throw new ArgumentOutOfRangeException(nameof(region), "unknown region");',
      '}',
    ],
    ['long discountBps = 0L;'],
    ...discounts,
    [`// ${capComment(plan)}`, `discountBps = Math.Min(discountBps, ${digits(effectiveCapBps(plan))}L);`],
    [
      '// Round half-up to the cent, once.',
      `long discountedCents = (amountCents * (${digits(BPS_SCALE)}L - discountBps) + ${digits(BPS_SCALE / 2)}L) / ${digits(BPS_SCALE)}L;`,
    ],
    ['long surchargeCents = 0L;'],
    ...surcharges,
    [
      'long priceCents = discountedCents + surchargeCents;',
      `if (priceCents < 0L || priceCents > ${digits(MAX_PRICE_CENTS)}L)`,
      '{',
      '    throw new InvalidOperationException("the price is outside the supported range");',
      '}',
      'return priceCents;',
    ],
  );
  return [
    ...slashComment(
      headerLines(
        plan,
        'long cents = PricingRules.CalculatePrice(20_000L, Membership.Gold, Region.Domestic, weekend: true);',
      ),
    ),
    '',
    'using System;',
    '',
    'namespace RuleZeroPricing;',
    '',
    'public enum Membership { Standard, Gold }',
    '',
    'public enum Region { Domestic, International }',
    '',
    'public static class PricingRules',
    '{',
    '    public static long CalculatePrice(long amountCents, Membership membership, Region region, bool weekend)',
    '    {',
    ...indent(body, 8),
    '    }',
    '}',
    '',
  ].join('\n');
}
