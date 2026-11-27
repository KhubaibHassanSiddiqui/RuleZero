// Server-owned target catalog. An entry holds the network allowlist and the completion signal,
// never field meanings or a prepared field mapping: those are discovered at run time.
import 'server-only';
import { TargetRef, type TargetProfile } from '../infrastructure/browser/target';

export const LEGACYMART_PROFILE: TargetProfile = {
  pagePath: '/challenge/{token}',
  tokenPattern: /^[A-Za-z0-9_-]{1,256}$/,
  staticPathPrefix: '/_next/static/',
  submissionPath: '/api/challenges/{token}/calculate',
  completion: {
    kind: 'state-and-sequence',
    stateAttribute: 'data-result-state',
    sequenceAttribute: 'data-result-sequence',
    successState: 'success',
    errorState: 'error',
    restingStates: ['idle', 'success'],
  },
};

/** Binds a submitted challenge URL to the one configured target origin. */
export function bindLegacyMartTarget(challengeUrl: unknown, origin: string, hosted: boolean): TargetRef {
  return TargetRef.parse(challengeUrl, { profile: LEGACYMART_PROFILE, origin, hosted });
}
