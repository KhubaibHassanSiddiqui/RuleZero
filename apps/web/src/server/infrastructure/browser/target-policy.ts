// Deny-by-default network policy for one target instance (docs/03, docs/08).
import 'server-only';
import type { TargetRef } from './target';

export interface RequestFacts {
  method: string;
  url: string;
  resourceType: string;
  isNavigation: boolean;
  /** False for popups, iframes and anything whose frame cannot be established. */
  fromMainFrame: boolean;
}

export type AllowedKind = 'page' | 'static' | 'submission';

const STATIC_TYPES: ReadonlySet<string> = new Set(['script', 'stylesheet', 'font', 'image']);
const SUBMISSION_TYPES: ReadonlySet<string> = new Set(['fetch', 'xhr']);
/** Encoded separators and dots could be decoded into a path outside the static prefix. */
const ENCODED_TRAVERSAL = /%(2e|2f|5c|00)|\.\./i;

/** The kind of an allowed request, or null: everything not matched here is refused. */
export function classifyRequest(target: TargetRef, request: RequestFacts): AllowedKind | null {
  if (!request.fromMainFrame) return null;
  if (request.isNavigation) {
    return request.method === 'GET' && request.url === target.pageUrl ? 'page' : null;
  }
  if (request.method === 'POST') {
    return request.url === target.submissionUrl && SUBMISSION_TYPES.has(request.resourceType) ? 'submission' : null;
  }
  const prefix = target.profile.staticPathPrefix;
  if (request.method !== 'GET' || prefix === null || !STATIC_TYPES.has(request.resourceType)) return null;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.origin !== target.origin || url.username !== '' || url.password !== '') return null;
  // Hosted builds may append a deployment query to static asset URLs.
  return url.pathname.startsWith(prefix) && !ENCODED_TRAVERSAL.test(url.pathname) ? 'static' : null;
}
