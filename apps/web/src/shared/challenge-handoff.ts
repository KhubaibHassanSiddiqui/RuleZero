// The one check of a message from LegacyMart's hand-off page (section 18A), for the Phase 5 client.
// It accepts only the link and expiry, from the exact target origin and the window RuleZero itself
// opened. The server checks the link again when a run is created.
import { z } from 'zod';

export const HANDOFF_MESSAGE_TYPE = 'legacymart.challenge';

const messageSchema = z.strictObject({
  type: z.literal(HANDOFF_MESSAGE_TYPE),
  version: z.literal(1),
  challengeUrl: z.string().min(1).max(512),
  expiresAt: z.string().min(1).max(40),
});

export interface HandoffEvent {
  readonly origin: string;
  readonly source: unknown;
  readonly data: unknown;
}

export interface HandoffExpectation {
  /** The configured LegacyMart origin. */
  readonly targetOrigin: string;
  /** The window RuleZero opened. */
  readonly openedWindow: unknown;
}

/** Null for anything else. The caller must neither log nor store a rejected message. */
export function parseChallengeHandoff(
  event: HandoffEvent,
  expected: HandoffExpectation,
): { challengeUrl: string; expiresAt: string } | null {
  if (event.origin !== expected.targetOrigin) return null;
  if (!expected.openedWindow || event.source !== expected.openedWindow) return null;
  const parsed = messageSchema.safeParse(event.data);
  if (!parsed.success) return null;
  const { challengeUrl, expiresAt } = parsed.data;
  if (!challengeUrl.startsWith(`${expected.targetOrigin}/challenge/`)) return null;
  return { challengeUrl, expiresAt };
}
