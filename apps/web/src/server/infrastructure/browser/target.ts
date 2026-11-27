// A target is described by its network allowlist and by how its UI signals completion. Nothing
// here says what any form field means.
import 'server-only';
import { isAllowedOrigin } from '../../config/env';
import { BrowserFailure } from '../../domain/experiment/failures';
import type { CompletionConfig } from './completion';

export const MAX_TARGET_URL_CHARS = 512;
const PLACEHOLDER = '{token}';

export interface TargetProfile {
  /** Exact path of the one page, with `{token}` for the instance identifier. */
  readonly pagePath: string;
  readonly tokenPattern: RegExp;
  /** Same-origin static asset prefix, or null when the page needs none. */
  readonly staticPathPrefix: string | null;
  /** The only POST the page may send, with `{token}` bound to this run's instance. */
  readonly submissionPath: string;
  readonly completion: CompletionConfig;
}

/**
 * One validated target instance. Its URLs hold the challenge token, so they live in private
 * fields: serialising, printing or inspecting this object reveals neither.
 */
export class TargetRef {
  readonly #pageUrl: string;
  readonly #submissionUrl: string;

  private constructor(
    readonly profile: TargetProfile,
    readonly origin: string,
    pageUrl: string,
    submissionUrl: string,
  ) {
    this.#pageUrl = pageUrl;
    this.#submissionUrl = submissionUrl;
  }

  /** For operating the browser only. Never log, store in evidence or return to a caller. */
  get pageUrl(): string {
    return this.#pageUrl;
  }

  get submissionUrl(): string {
    return this.#submissionUrl;
  }

  toString(): string {
    return '[target]';
  }

  toJSON(): string {
    return '[target]';
  }

  /**
   * Accepts a URL only when it is exactly `<configured origin><page path>`: HTTPS (plain HTTP
   * for localhost outside a hosted deployment), no credentials, query, fragment or any spelling
   * that URL parsing would rewrite. The error never contains the rejected value.
   */
  static parse(
    candidate: unknown,
    options: { profile: TargetProfile; origin: string; hosted: boolean },
  ): TargetRef {
    const { profile, origin, hosted } = options;
    const reject = (): never => {
      throw new BrowserFailure('INVALID_TARGET', 'target-url');
    };
    if (!isAllowedOrigin(origin, hosted)) return reject();
    if (typeof candidate !== 'string' || candidate.length > MAX_TARGET_URL_CHARS) return reject();
    if (/[\s?#\\]/.test(candidate)) return reject();
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      return reject();
    }
    if (url.href !== candidate || url.origin !== origin || url.username !== '' || url.password !== '') {
      return reject();
    }
    const [prefix = '', suffix = ''] = profile.pagePath.split(PLACEHOLDER);
    const path = url.pathname;
    if (!path.startsWith(prefix) || !path.endsWith(suffix)) return reject();
    const token = path.slice(prefix.length, path.length - suffix.length);
    if (!profile.tokenPattern.test(token)) return reject();
    return new TargetRef(profile, origin, candidate, `${origin}${profile.submissionPath.replace(PLACEHOLDER, token)}`);
  }
}
