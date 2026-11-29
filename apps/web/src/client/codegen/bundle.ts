// What a download of all four languages holds, and what is said about how far to trust it. The three
// statements are kept apart on purpose: how the generator is tested, what this file is, and how well
// the model matched the target.
import type { QuoteDomain } from '../../shared/contract/quote-model';
import { inputLines, MAX_PRICE_MINOR } from './quote/plan';
import { MAX_PRICE_CENTS, digits, DOMAIN } from './shared';
import { GENERATOR_VERSION, LANGUAGE_INFO, type GeneratedSource } from './types';
import { createZip } from './zip';

/** The size of the parity corpus. A test holds it equal to the corpus. */
export const PARITY_MODEL_COUNT = 102;
export const PARITY_INPUT_COUNT = 4_000;

export const GENERATOR_PARITY_STATEMENT =
  `The project's parity tests compare each of the four generators with RuleZero's reference evaluator, in exact ` +
  `cents, on all ${PARITY_INPUT_COUNT.toLocaleString('en-US')} valid inputs of ${PARITY_MODEL_COUNT} synthetic test ` +
  `models. This tests the generator, not a particular file.`;

/** The size of the general language's parity corpus. A test holds these equal to the corpus. */
export const QUOTE_PARITY_MODEL_COUNT = 63;
export const QUOTE_PARITY_DOMAIN_COUNT = 3;

export const QUOTE_PARITY_STATEMENT =
  `The project's parity tests compare each of the four generators for the general rule language with RuleZero's ` +
  `reference evaluator, in exact minor units, on every valid input of ${QUOTE_PARITY_DOMAIN_COUNT} synthetic input ` +
  `domains, over ${QUOTE_PARITY_MODEL_COUNT} synthetic test models. This tests the generator, not a particular file.`;

/** A model with a domain is in the general rule language. */
export const parityStatement = (domain?: QuoteDomain): string =>
  domain ? QUOTE_PARITY_STATEMENT : GENERATOR_PARITY_STATEMENT;

export const ARTIFACT_STATEMENT =
  'Generated in your browser from the model identified here, with no AI call. This particular file has not been compiled or run.';

export const ACCURACY_STATEMENT =
  'Translation does not change accuracy. The code reproduces this inferred model, including anything the model gets wrong about the target.';

export interface ModelDescription {
  readonly modelHash: string;
  /** The inputs of a model in the general rule language; absent for the first language. */
  readonly domain?: QuoteDomain;
  readonly kind: 'frozen' | 'candidate';
  /** The verdict in words, as the Verification view gives it. */
  readonly verdict: string;
  /** Null when no independent verification applies to this model. */
  readonly verification: {
    readonly passed: number;
    readonly valid: number;
    readonly attempted: number;
    readonly targetErrors: number;
    /** Null when there was no valid comparison: unknown, not zero. */
    readonly accuracy: number | null;
  } | null;
}

export function accuracyText(verification: ModelDescription['verification']): string {
  if (verification === null) return 'Not independently verified.';
  if (verification.accuracy === null) return 'Accuracy not measured: there was no valid comparison.';
  const share = Math.floor((verification.passed * 1_000) / verification.valid) / 10;
  return `${verification.passed} of ${verification.valid} valid independent comparisons agreed exactly (${share}%).`;
}

const FIRST_LANGUAGE_INPUTS: readonly string[] = [
  `- Amount: whole dollars as cents, ${digits(DOMAIN.min)} to ${digits(DOMAIN.max)} in steps of ${DOMAIN.step}`,
  '- Membership: standard or gold',
  '- Region: domestic or international',
  '- Weekend order: true or false',
];

export function bundleReadme(model: ModelDescription, files: readonly GeneratedSource[]): string {
  const counts = model.verification;
  return [
    '# Pricing rules reconstructed by RuleZero',
    '',
    'These files were reconstructed from the observed behaviour of a running pricing form. They are not the',
    "original application's source code.",
    '',
    '## Model',
    '',
    `- SHA-256 (canonical form): \`${model.modelHash}\``,
    `- Status: ${model.kind === 'frozen' ? 'frozen model' : 'UNVERIFIED CANDIDATE, never frozen'}`,
    `- Source generator: ${GENERATOR_VERSION}`,
    '',
    '## How far to trust it',
    '',
    `- Reconstruction accuracy: ${accuracyText(counts)}`,
    ...(counts === null
      ? []
      : [`- Comparisons attempted: ${counts.attempted}; failed at the target: ${counts.targetErrors}`]),
    `- Verdict: ${model.verdict}`,
    '- Agreement on sampled inputs does not prove that the model equals the target.',
    `- ${ACCURACY_STATEMENT}`,
    `- ${parityStatement(model.domain)}`,
    '- The files in this archive have not themselves been compiled or run.',
    '- The recorded limitations of the run are in its JSON evidence export.',
    '',
    '## Supported inputs',
    '',
    ...(model.domain ? inputLines(model.domain.fields).map((line) => `- ${line}`) : FIRST_LANGUAGE_INPUTS),
    '',
    model.domain
      ? `The result is a price in whole minor units of the application's currency, at most ${digits(MAX_PRICE_MINOR)}. Other inputs`
      : `The result is a price in whole cents, at most ${digits(MAX_PRICE_CENTS)}. Other inputs are rejected with an`,
    model.domain ? "are rejected with an error of the language's usual kind." : "error of the language's usual kind.",
    '',
    '## Files and integration',
    '',
    'Each file stands alone: no package, network access or configuration. Copy the one you need into your',
    'project and call its function.',
    '',
    '| File | Requires | Call |',
    '|---|---|---|',
    ...files.map((file) => {
      const info = LANGUAGE_INFO[file.language];
      return `| \`${file.filename}\` | ${info.runtime} | \`${info.entryPoint}(...)\` |`;
    }),
    '',
    'Each file starts with an example call. Test it against your own acceptance cases before relying on it.',
    '',
  ].join('\n');
}

export const bundleFilename = (modelHash: string): string => `rulezero-pricing-rules-${modelHash.slice(0, 12)}.zip`;

export const createBundle = (model: ModelDescription, files: readonly GeneratedSource[]): Uint8Array<ArrayBuffer> =>
  createZip([
    ...files.map((file) => ({ name: file.filename, text: file.source })),
    { name: 'README.md', text: bundleReadme(model, files) },
  ]);
