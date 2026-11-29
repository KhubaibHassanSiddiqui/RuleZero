// The one interface to source generation. A model is first validated and its identity confirmed;
// only then can it be translated.
import { canonicalizeRuleModel } from '../../shared/contract/canonical';
import { parseRuleModel, type ValidRuleModel } from '../../shared/contract/rule-model';
import { emitCSharp } from './emitters/csharp';
import { emitJava } from './emitters/java';
import { emitPython } from './emitters/python';
import { emitTypeScript } from './emitters/typescript';
import { planModel, UnsupportedConstruct } from './shared';
import {
  GENERATOR_VERSION,
  LANGUAGE_INFO,
  LANGUAGES,
  type CodegenFailure,
  type GeneratedSource,
  type GenerationResult,
  type Language,
  type Plan,
} from './types';

const EMITTERS: Readonly<Record<Language, (plan: Plan) => string>> = {
  csharp: emitCSharp,
  typescript: emitTypeScript,
  python: emitPython,
  java: emitJava,
};

/** A model that passed validation and whose canonical hash was confirmed. */
export interface IdentifiedModel {
  readonly model: ValidRuleModel;
  readonly modelHash: string;
}

export type IdentityResult = ({ readonly ok: true } & IdentifiedModel) | CodegenFailure;

/** SHA-256 of the canonical form with Web Crypto: the same value the server records. */
export async function browserModelHash(model: ValidRuleModel): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalizeRuleModel(model)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Treats the model as untrusted: it is validated again, and must hash to the identity recorded. */
export async function identifyModel(candidate: unknown, claimedHash: string): Promise<IdentityResult> {
  const parsed = parseRuleModel(candidate);
  if (!parsed.ok) return { ok: false, code: 'INVALID_MODEL' };
  if ((await browserModelHash(parsed.model)) !== claimedHash) return { ok: false, code: 'MODEL_IDENTITY_MISMATCH' };
  return { ok: true, model: parsed.model, modelHash: claimedHash };
}

/** The same canonical model, language and generator version give the same bytes. */
export function generateSource({ model, modelHash }: IdentifiedModel, language: Language): GenerationResult {
  try {
    const info = LANGUAGE_INFO[language];
    return {
      ok: true,
      file: {
        language,
        filename: info.filename,
        mimeType: info.mimeType,
        source: EMITTERS[language](planModel(model, modelHash)),
        modelHash,
        generatorVersion: GENERATOR_VERSION,
      },
    };
  } catch (error) {
    if (error instanceof UnsupportedConstruct) return { ok: false, code: 'UNSUPPORTED_CONSTRUCT' };
    throw error;
  }
}

/** All four, or the first failure: a download of everything never holds only some. */
export function generateAll(
  identified: IdentifiedModel,
): { readonly ok: true; readonly files: readonly GeneratedSource[] } | CodegenFailure {
  const files: GeneratedSource[] = [];
  for (const language of LANGUAGES) {
    const result = generateSource(identified, language);
    if (!result.ok) return result;
    files.push(result.file);
  }
  return { ok: true, files };
}
