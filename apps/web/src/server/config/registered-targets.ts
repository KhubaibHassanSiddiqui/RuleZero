// Independently developed applications RuleZero may experiment on. An entry says how to operate one
// page and which inputs are legal there. It holds nothing about how that page prices anything: no
// formula, rate, threshold, example or expected result. Callers choose an entry by its ID only, and
// the browser's allowlist comes from this file alone.
import 'server-only';
import { PACKAGE_CALCULATOR, type TargetListing } from '../../shared/target-catalog';
import { TargetRef } from '../infrastructure/browser/target';

/** The public listing, plus how the server operates the page. */
export interface RegisteredTarget extends TargetListing {
  readonly controls: Readonly<Record<string, string>>;
  readonly action: string;
  readonly output: string;
  /** Captures the amount, in whole units of the currency, from the finished output's text. */
  readonly amountPattern: RegExp;
}

const packageCalculator: RegisteredTarget = {
  ...PACKAGE_CALCULATOR,
  controls: { weight: '#weight', destination: '#destination', express: '#delivery' },
  action: '#button',
  output: '#result',
  amountPattern: /N\s?(\d{1,3}(?:,\d{3})+|\d{1,9})\s*$/,
};

export const REGISTERED_TARGETS: readonly RegisteredTarget[] = Object.freeze([packageCalculator]);

export const registeredUrl = (entry: RegisteredTarget): string => `${entry.origin}${entry.path}`;

/** Only an entry's exact address selects it: nothing a caller sends can widen what is reachable. */
export const registeredTargetAt = (url: string): RegisteredTarget | undefined =>
  REGISTERED_TARGETS.find((target) => registeredUrl(target) === url);

export const registeredTarget = (id: string): RegisteredTarget | undefined =>
  REGISTERED_TARGETS.find((target) => target.id === id);

/** The guarded session's allowlist for one entry: its page, and static files under the page's path. */
export function registeredTargetRef(entry: RegisteredTarget, hosted: boolean): TargetRef {
  const segment = entry.path.slice(1, -1);
  return TargetRef.parse(`${entry.origin}${entry.path}`, {
    origin: entry.origin,
    hosted,
    profile: {
      pagePath: '/{token}/',
      tokenPattern: new RegExp(`^${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      staticPathPrefix: entry.path,
      // These pages calculate in the browser. No request is ever sent to this address.
      submissionPath: `${entry.path}__no-submission__`,
      completion: { kind: 'appended-entry' },
    },
  });
}
