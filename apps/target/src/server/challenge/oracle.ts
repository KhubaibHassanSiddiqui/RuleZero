// LegacyMart's own pricing implementation. It follows the calculation order of docs/05 but shares
// no code with any RuleZero rule engine, so verification stays independent. Integer cents only.
import type { ChallengeConfig } from './config';
import type { QuoteInput } from './quote-input';

const BPS_SCALE = 10_000n;

/** round-half-up(amountCents × (10000 − discountBps) / 10000), for non-negative integers. */
export function discountedCents(amountCents: number, discountBps: number): number {
  const scaled = BigInt(amountCents) * (BPS_SCALE - BigInt(discountBps));
  return Number((scaled + BPS_SCALE / 2n) / BPS_SCALE);
}

export function quoteCents(config: ChallengeConfig, input: QuoteInput): number {
  const gold = input.membership === 'gold';
  const international = input.region === 'international';

  let discountBps = 0;
  if (!(international && config.internationalExcludesDiscounts)) {
    if (gold) discountBps += config.goldDiscountBps;
    if (input.amountCents >= config.bulkThresholdCents) discountBps += config.bulkDiscountBps;
    if (gold && input.weekend) discountBps += config.weekendGoldBonusBps;
    if (config.discountCapBps !== null) discountBps = Math.min(discountBps, config.discountCapBps);
  }

  // The surcharge is applied after discounting and is never discounted.
  const surchargeCents = international ? config.internationalSurchargeCents : 0;
  return discountedCents(input.amountCents, discountBps) + surchargeCents;
}

function* allInputs(): Generator<QuoteInput> {
  for (let amountCents = 100; amountCents <= 50_000; amountCents += 100) {
    for (const membership of ['standard', 'gold'] as const) {
      for (const region of ['domestic', 'international'] as const) {
        for (const weekend of [false, true]) yield { amountCents, membership, region, weekend };
      }
    }
  }
}

/** True when the two settings give different quotes anywhere in the whole input domain. */
function observablyDifferent(left: ChallengeConfig, right: ChallengeConfig): boolean {
  for (const input of allInputs()) {
    if (quoteCents(left, input) !== quoteCents(right, input)) return true;
  }
  return false;
}

interface RuleCheck {
  name: string;
  active: boolean;
  without: Partial<ChallengeConfig>;
}

/** Tells the challenge creator which of their own settings can never affect a quote. */
export function explainRedundantSettings(config: ChallengeConfig): string[] {
  const rules: RuleCheck[] = [
    { name: 'Gold discount', active: config.goldDiscountBps > 0, without: { goldDiscountBps: 0 } },
    { name: 'Bulk discount', active: config.bulkDiscountBps > 0, without: { bulkDiscountBps: 0 } },
    { name: 'Weekend Gold bonus', active: config.weekendGoldBonusBps > 0, without: { weekendGoldBonusBps: 0 } },
    {
      name: 'International surcharge',
      active: config.internationalSurchargeCents > 0,
      without: { internationalSurchargeCents: 0 },
    },
    {
      name: 'International discount exclusion',
      active: config.internationalExcludesDiscounts,
      without: { internationalExcludesDiscounts: false },
    },
    { name: 'Discount cap', active: config.discountCapBps !== null, without: { discountCapBps: null } },
  ];

  const notes: string[] = [];
  if (config.bulkDiscountBps === 0) {
    notes.push('The bulk threshold has no effect because the bulk discount is 0%.');
  }
  for (const rule of rules) {
    if (rule.active && !observablyDifferent(config, { ...config, ...rule.without })) {
      notes.push(`${rule.name} never changes any quote with these settings.`);
    }
  }
  return notes;
}
