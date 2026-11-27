// Expected prices are worked out by hand from docs/05, not produced by the oracle.
// Whole dollars with whole percents make most of them: dollars × (100 − percent) cents + surcharge.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { challengeConfigSchema, type ChallengeConfig } from '../../src/server/challenge/config';
import { discountedCents, explainRedundantSettings, quoteCents } from '../../src/server/challenge/oracle';
import { PRESETS } from '../../src/server/challenge/presets';
import type { QuoteInput } from '../../src/server/challenge/quote-input';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../../fixtures/${name}`, import.meta.url), 'utf8'));

function preset(index: number): ChallengeConfig {
  const found = PRESETS[index];
  if (!found) throw new Error('missing preset');
  return found.config;
}

/** Compact input: whole dollars, then flags g (gold), i (international), w (weekend). */
const order = (dollars: number, flags = ''): QuoteInput => ({
  amountCents: dollars * 100,
  membership: flags.includes('g') ? 'gold' : 'standard',
  region: flags.includes('i') ? 'international' : 'domestic',
  weekend: flags.includes('w'),
});

const NOTHING: ChallengeConfig = {
  goldDiscountBps: 0,
  bulkThresholdCents: 40_000,
  bulkDiscountBps: 0,
  weekendGoldBonusBps: 0,
  internationalSurchargeCents: 0,
  internationalExcludesDiscounts: false,
  discountCapBps: null,
};

describe('presets', () => {
  it('match the evaluator fixtures and the configured bounds', () => {
    const expected = fixture('hidden-challenges.json') as (ChallengeConfig & { name: string })[];
    expect(PRESETS.map((entry) => entry.config)).toEqual(
      expected.map((entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'name'))),
    );
    for (const entry of PRESETS) expect(challengeConfigSchema.parse(entry.config)).toEqual(entry.config);
  });
});

describe('arithmetic', () => {
  it.each([
    [10_000, 0, 10_000],
    [10_000, 10_000, 0],
    [1, 5_000, 1], // 0.5 rounds up
    [3, 5_000, 2], // 1.5 rounds up
    [1, 5_001, 0], // 0.4999 rounds down
    [1, 4_999, 1], // 0.5001 rounds up
    [333, 3_333, 222], // 222.0111
    [50_000, 1, 49_995],
  ])('rounds %i cents less %i bps to %i', (amount, bps, expected) => {
    expect(discountedCents(amount, bps)).toBe(expected);
  });

  // fixtures/rule-engine-cases.json was written for the same rules as preset A.
  it('matches every shared rule fixture case with preset A', () => {
    const cases = fixture('rule-engine-cases.json') as { input: QuoteInput; expectedCents: number }[];
    expect(cases.length).toBeGreaterThanOrEqual(8);
    for (const entry of cases) expect(quoteCents(preset(0), entry.input)).toBe(entry.expectedCents);
  });

  it.each([
    // Preset A: gold 10, bulk 5 from $150, weekend gold 8, cap 20, international +$5.
    [0, 149, '', 14_900],
    [0, 150, '', 14_250],
    [0, 151, '', 14_345],
    [0, 149, 'gw', 12_218], // 18%
    [0, 150, 'gw', 12_000], // 23% capped to 20
    [0, 150, 'w', 14_250], // the weekend bonus is for gold only
    [0, 100, 'i', 10_500],
    // Preset B: gold 12, bulk 7 from $230, weekend gold 3, no cap, international +$12 excludes discounts.
    [1, 229, '', 22_900],
    [1, 230, '', 21_390],
    [1, 231, '', 21_483],
    [1, 230, 'gw', 17_940], // 22%
    [1, 230, 'gwi', 24_200],
    [1, 500, 'g', 40_500], // 19%
    [1, 1, 'gw', 85],
    [1, 500, 'i', 51_200],
    // Preset C: gold 5, bulk 11 from $317, weekend gold 9, cap 18, no surcharge.
    [2, 316, '', 31_600],
    [2, 317, '', 28_213],
    [2, 318, '', 28_302],
    [2, 316, 'gw', 27_176], // 14%
    [2, 317, 'g', 26_628], // 16%
    [2, 317, 'gw', 25_994], // 25% capped to 18
    [2, 400, 'gwi', 32_800],
  ])('preset %i: $%i %s costs %i cents', (index, dollars, flags, expected) => {
    expect(quoteCents(preset(index), order(dollars, flags))).toBe(expected);
  });

  it('handles the threshold bounds and the largest settings', () => {
    const largest: ChallengeConfig = {
      goldDiscountBps: 2_000,
      bulkThresholdCents: 5_000,
      bulkDiscountBps: 1_500,
      weekendGoldBonusBps: 1_000,
      internationalSurchargeCents: 2_500,
      internationalExcludesDiscounts: false,
      discountCapBps: 4_000,
    };
    expect(quoteCents(largest, order(49, 'gw'))).toBe(3_430); // 30%
    expect(quoteCents(largest, order(50, 'gw'))).toBe(3_000); // 45% capped to 40
    expect(quoteCents(largest, order(500, 'gwi'))).toBe(32_500);
    expect(quoteCents({ ...largest, discountCapBps: 500 }, order(500, 'gw'))).toBe(47_500);
    expect(quoteCents(NOTHING, order(500, 'gw'))).toBe(50_000);
  });

  it('returns safe non-negative integers over the whole domain for every preset', () => {
    for (const { config } of PRESETS) {
      for (let dollars = 1; dollars <= 500; dollars += 1) {
        for (const flags of ['', 'g', 'i', 'w', 'gi', 'gw', 'iw', 'giw']) {
          const price = quoteCents(config, order(dollars, flags));
          expect(Number.isSafeInteger(price) && price >= 0 && price <= dollars * 100 + 2_500).toBe(true);
        }
      }
    }
  });
});

describe('redundant settings', () => {
  it('reports nothing for presets whose rules are all observable', () => {
    for (const { config } of PRESETS) expect(explainRedundantSettings(config)).toEqual([]);
  });

  it('explains a weekend bonus and a bulk discount hidden by the cap', () => {
    // Gold alone already reaches the cap, so the weekend bonus can never be seen.
    expect(explainRedundantSettings({ ...preset(0), goldDiscountBps: 2_000, discountCapBps: 500 })).toEqual([
      'Weekend Gold bonus never changes any quote with these settings.',
    ]);
    expect(
      explainRedundantSettings({ ...preset(0), bulkDiscountBps: 0, goldDiscountBps: 2_000, discountCapBps: 2_000 }),
    ).toEqual([
      'The bulk threshold has no effect because the bulk discount is 0%.',
      'Weekend Gold bonus never changes any quote with these settings.',
    ]);
  });

  it('explains an unreachable cap and an exclusion with nothing to exclude', () => {
    expect(explainRedundantSettings({ ...preset(0), discountCapBps: 4_000 })).toEqual([
      'Discount cap never changes any quote with these settings.',
    ]);
    expect(explainRedundantSettings({ ...NOTHING, internationalExcludesDiscounts: true })).toEqual([
      'The bulk threshold has no effect because the bulk discount is 0%.',
      'International discount exclusion never changes any quote with these settings.',
    ]);
  });
});
