// The limits docs/17 documents. The snapshot does not carry them, so during a run they are shown as
// documented values; only the export states the limits that were in force.
export const DOCUMENTED_LIMITS = {
  modelCalls: 12,
  reportedTokens: 40_000,
  targetAttempts: 100,
  holdoutAttempts: 30,
  refinementRounds: 3,
  durationMs: 180_000,
  manualComparisons: 5,
} as const;

export const REPOSITORY_URL = 'https://github.com/KhubaibHassanSiddiqui/RuleZero';
