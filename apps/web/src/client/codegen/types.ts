// Deterministic source generation from a validated RuleModelV1. No model call, no network, no
// execution: text is built from validated numbers and a fixed vocabulary.
import type { AmountPredicate } from '../../shared/contract/rule-model';

/** Part of every generated file. Change it whenever the output for any model changes. */
export const GENERATOR_VERSION = '1.0.0';

export const LANGUAGES = ['csharp', 'typescript', 'python', 'java'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface LanguageInfo {
  readonly label: string;
  /** Fixed: nothing about a model reaches a filename. */
  readonly filename: string;
  readonly mimeType: string;
  /** The oldest version the output is written for. What was tested is in docs/09. */
  readonly runtime: string;
  readonly entryPoint: string;
}

export const LANGUAGE_INFO: Readonly<Record<Language, LanguageInfo>> = {
  csharp: {
    label: 'C#',
    filename: 'PricingRules.cs',
    mimeType: 'text/plain;charset=utf-8',
    runtime: '.NET 8 or later (C# 12)',
    entryPoint: 'PricingRules.CalculatePrice',
  },
  typescript: {
    label: 'TypeScript',
    filename: 'pricing-rules.ts',
    mimeType: 'text/plain;charset=utf-8',
    runtime: 'TypeScript targeting ES2020 or later (BigInt)',
    entryPoint: 'calculatePrice',
  },
  python: {
    label: 'Python',
    filename: 'pricing_rules.py',
    mimeType: 'text/plain;charset=utf-8',
    runtime: 'Python 3.10 or later',
    entryPoint: 'calculate_price',
  },
  java: {
    label: 'Java',
    filename: 'PricingRules.java',
    mimeType: 'text/plain;charset=utf-8',
    runtime: 'Java 17 or later',
    entryPoint: 'PricingRules.calculatePrice',
  },
};

export type Condition =
  | { readonly field: 'amountCents'; readonly op: AmountPredicate['op']; readonly value: number }
  | { readonly field: 'membership'; readonly value: 'standard' | 'gold' }
  | { readonly field: 'region'; readonly value: 'domestic' | 'international' }
  | { readonly field: 'weekend'; readonly value: boolean };

export interface PlannedRule {
  /** All must hold; none means the rule always applies. */
  readonly conditions: readonly Condition[];
  readonly effect: number;
}

/** A model reduced to what an emitter may write: checked numbers and fixed words, no free text. */
export interface Plan {
  readonly modelHash: string;
  readonly discounts: readonly PlannedRule[];
  readonly surcharges: readonly PlannedRule[];
  /** The model's own cap, or null when it states none. */
  readonly capBps: number | null;
}

export interface GeneratedSource {
  readonly language: Language;
  readonly filename: string;
  readonly mimeType: string;
  readonly source: string;
  readonly modelHash: string;
  readonly generatorVersion: string;
}

export type CodegenErrorCode = 'INVALID_MODEL' | 'MODEL_IDENTITY_MISMATCH' | 'UNSUPPORTED_CONSTRUCT';

export interface CodegenFailure {
  readonly ok: false;
  readonly code: CodegenErrorCode;
}

export type GenerationResult = { readonly ok: true; readonly file: GeneratedSource } | CodegenFailure;
