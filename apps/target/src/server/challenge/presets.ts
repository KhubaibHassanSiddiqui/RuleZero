// Illustrative synthetic presets (copied from fixtures/hidden-challenges.json; parity is tested).
// Rendered only into the editor page, never into a client bundle or a challenge page.
import type { ChallengeConfig } from './config';

export interface ChallengePreset {
  label: string;
  config: ChallengeConfig;
}

export const PRESETS: readonly ChallengePreset[] = [
  {
    label: 'Preset A: threshold and cap',
    config: {
      goldDiscountBps: 1_000,
      bulkThresholdCents: 15_000,
      bulkDiscountBps: 500,
      weekendGoldBonusBps: 800,
      internationalSurchargeCents: 500,
      internationalExcludesDiscounts: false,
      discountCapBps: 2_000,
    },
  },
  {
    label: 'Preset B: regional exception',
    config: {
      goldDiscountBps: 1_200,
      bulkThresholdCents: 23_000,
      bulkDiscountBps: 700,
      weekendGoldBonusBps: 300,
      internationalSurchargeCents: 1_200,
      internationalExcludesDiscounts: true,
      discountCapBps: null,
    },
  },
  {
    label: 'Preset C: different boundary',
    config: {
      goldDiscountBps: 500,
      bulkThresholdCents: 31_700,
      bulkDiscountBps: 1_100,
      weekendGoldBonusBps: 900,
      internationalSurchargeCents: 0,
      internationalExcludesDiscounts: false,
      discountCapBps: 1_800,
    },
  },
];
