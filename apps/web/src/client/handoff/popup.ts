// "Custom Blind Challenge" (docs/17): the only cross-window channel. RuleZero opens LegacyMart's
// hand-off page and accepts one message, checked by `parseChallengeHandoff`, from that window and that
// origin. Settings are typed on LegacyMart and never reach this page. A rejected message is ignored,
// and neither logged nor stored.
import { parseChallengeHandoff } from '../../shared/challenge-handoff';

export const HANDOFF_PATH = '/editor/handoff';
export const CLOSED_CHECK_MS = 500;

export interface HandoffWindow {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  /** Called without `noopener`, which would sever the window this must answer to. */
  open(url: string, target: string, features: string): { readonly closed: boolean } | null;
  setInterval(handler: () => void, ms: number): number;
  clearInterval(handle: number): void;
}

export interface HandoffCallbacks {
  onChallenge(challenge: { challengeUrl: string; expiresAt: string }): void;
  /** The popup was closed before it sent a link. */
  onClosed(): void;
}

export type HandoffAttempt =
  | { readonly ok: false; readonly reason: 'blocked' }
  | { readonly ok: true; readonly dispose: () => void };

/** Must be called directly from a click, or the browser blocks the popup. */
export function openHandoff(host: HandoffWindow, targetOrigin: string, callbacks: HandoffCallbacks): HandoffAttempt {
  let opened: { readonly closed: boolean } | null = null;
  let timer: number | undefined;

  const listener = (event: MessageEvent) => {
    const accepted = parseChallengeHandoff(event, { targetOrigin, openedWindow: opened });
    if (!accepted) return;
    dispose();
    callbacks.onChallenge(accepted);
  };
  const dispose = () => {
    host.removeEventListener('message', listener);
    if (timer !== undefined) host.clearInterval(timer);
    timer = undefined;
    opened = null;
  };

  host.addEventListener('message', listener);
  opened = host.open(`${targetOrigin}${HANDOFF_PATH}`, 'legacymart-handoff', 'popup,width=520,height=760');
  if (!opened) {
    dispose();
    return { ok: false, reason: 'blocked' };
  }
  timer = host.setInterval(() => {
    if (!opened?.closed) return;
    dispose();
    callbacks.onClosed();
  }, CLOSED_CHECK_MS);
  return { ok: true, dispose };
}
