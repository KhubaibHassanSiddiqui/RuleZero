// Java 17 or later. All arithmetic is `long`; the largest intermediate is about 5 × 10^8.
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

const MEMBERSHIP = { standard: 'Membership.STANDARD', gold: 'Membership.GOLD' } as const;
const REGION = { domestic: 'Region.DOMESTIC', international: 'Region.INTERNATIONAL' } as const;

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

export function emitJava(plan: Plan): string {
  const discounts = plan.discounts.map((rule) =>
    braceRule(rule, discountComment(rule), `discountBps += ${digits(rule.effect)}L;`, render),
  );
  const surcharges = plan.surcharges.map((rule) =>
    braceRule(rule, surchargeComment(rule), `surchargeCents += ${digits(rule.effect)}L;`, render),
  );
  const body = blocks(
    [
      `if (amountCents < ${digits(DOMAIN.min)}L || amountCents > ${digits(DOMAIN.max)}L || amountCents % ${DOMAIN.step}L != 0L) {`,
      '    throw new IllegalArgumentException("the amount is outside the supported domain");',
      '}',
      'if (membership == null) {',
      '    throw new IllegalArgumentException("membership is required");',
      '}',
      'if (region == null) {',
      '    throw new IllegalArgumentException("region is required");',
      '}',
    ],
    ['long discountBps = 0L;'],
    ...discounts,
    [`// ${capComment(plan)}`, `discountBps = Math.min(discountBps, ${digits(effectiveCapBps(plan))}L);`],
    [
      '// Round half-up to the cent, once.',
      `long discountedCents = (amountCents * (${digits(BPS_SCALE)}L - discountBps) + ${digits(BPS_SCALE / 2)}L) / ${digits(BPS_SCALE)}L;`,
    ],
    ['long surchargeCents = 0L;'],
    ...surcharges,
    [
      'long priceCents = discountedCents + surchargeCents;',
      `if (priceCents < 0L || priceCents > ${digits(MAX_PRICE_CENTS)}L) {`,
      '    throw new IllegalStateException("the price is outside the supported range");',
      '}',
      'return priceCents;',
    ],
  );
  return [
    ...slashComment(
      headerLines(
        plan,
        'long cents = PricingRules.calculatePrice(20_000L, PricingRules.Membership.GOLD, PricingRules.Region.DOMESTIC, true);',
      ),
    ),
    '',
    'public final class PricingRules {',
    '    public enum Membership { STANDARD, GOLD }',
    '',
    '    public enum Region { DOMESTIC, INTERNATIONAL }',
    '',
    '    private PricingRules() {',
    '    }',
    '',
    '    public static long calculatePrice(long amountCents, Membership membership, Region region, boolean weekend) {',
    ...indent(openBraces(body), 8),
    '    }',
    '}',
    '',
  ].join('\n');
}

/** Java style puts a rule's opening brace on its `if` line. */
function openBraces(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const previous = out.at(-1);
    if (line === '{' && previous?.startsWith('if (')) out[out.length - 1] = `${previous} {`;
    else out.push(line);
  }
  return out;
}
