// The general quote language's side of the generator interface: validate against the domain,
// confirm the identity, then translate.
import {
  canonicalizeQuoteModel,
  domainSchema,
  parseQuoteModel,
  type QuoteDomain,
  type ValidQuoteModel,
} from '../../../shared/contract/quote-model';
import { UnsupportedConstruct } from '../shared';
import {
  GENERATOR_VERSION,
  LANGUAGE_INFO,
  LANGUAGES,
  type CodegenFailure,
  type GeneratedSource,
  type GenerationResult,
  type Language,
} from '../types';
import { QUOTE_EMITTERS } from './emitters';
import { planQuoteModel } from './plan';

export interface IdentifiedQuoteModel {
  readonly model: ValidQuoteModel;
  readonly domain: QuoteDomain;
  readonly modelHash: string;
}

export type QuoteIdentityResult = ({ readonly ok: true } & IdentifiedQuoteModel) | CodegenFailure;

/** SHA-256 of the canonical form with Web Crypto: the same value the server records. */
export async function browserQuoteModelHash(model: ValidQuoteModel): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalizeQuoteModel(model));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Treats the model and the domain as untrusted: both are checked again, and the hash must match. */
export async function identifyQuoteModel(
  candidate: unknown,
  domain: QuoteDomain,
  claimedHash: string,
): Promise<QuoteIdentityResult> {
  const checked = domainSchema.safeParse(domain);
  const parsed = checked.success ? parseQuoteModel(candidate, checked.data) : null;
  if (!checked.success || !parsed?.ok) return { ok: false, code: 'INVALID_MODEL' };
  if ((await browserQuoteModelHash(parsed.model)) !== claimedHash) {
    return { ok: false, code: 'MODEL_IDENTITY_MISMATCH' };
  }
  return { ok: true, model: parsed.model, domain: checked.data, modelHash: claimedHash };
}

export function generateQuoteSource(
  { model, domain, modelHash }: IdentifiedQuoteModel,
  language: Language,
): GenerationResult {
  try {
    const info = LANGUAGE_INFO[language];
    return {
      ok: true,
      file: {
        language,
        filename: info.filename,
        mimeType: info.mimeType,
        source: QUOTE_EMITTERS[language](planQuoteModel(model, domain, modelHash)),
        modelHash,
        generatorVersion: GENERATOR_VERSION,
      },
    };
  } catch (error) {
    if (error instanceof UnsupportedConstruct) return { ok: false, code: 'UNSUPPORTED_CONSTRUCT' };
    throw error;
  }
}

/** All four, or the first failure. */
export function generateAllQuote(
  identified: IdentifiedQuoteModel,
): { readonly ok: true; readonly files: readonly GeneratedSource[] } | CodegenFailure {
  const files: GeneratedSource[] = [];
  for (const language of LANGUAGES) {
    const result = generateQuoteSource(identified, language);
    if (!result.ok) return result;
    files.push(result.file);
  }
  return { ok: true, files };
}
