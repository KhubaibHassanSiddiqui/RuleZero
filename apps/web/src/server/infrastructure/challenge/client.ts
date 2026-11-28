// Instant Discovery (section 18A): asks the one configured LegacyMart origin for a challenge whose
// settings it generates itself. Only the opaque link and its expiry come back. This is not part of
// the discovery browser, whose allowlist has no route to this endpoint, and no agent can call it.
import 'server-only';
import { z } from 'zod';
import { dateTimeSchema } from '../../domain/wire';
import { bindLegacyMartTarget } from '../../config/targets';

export const RANDOM_CHALLENGE_PATH = '/api/challenges/random';
const TIMEOUT_MS = 10_000;
const MAX_REPLY_BYTES = 2_048;

const replySchema = z.strictObject({ challengeUrl: z.string().max(512), expiresAt: dateTimeSchema });

export type NewChallenge = z.infer<typeof replySchema>;

async function boundedText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return Buffer.concat(chunks).toString('utf8');
    size += chunk.value.byteLength;
    if (size > MAX_REPLY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
}

/** Null for any failure: an error, a redirect, an oversized or unexpected reply, or a foreign link. */
export async function requestRandomChallenge(
  target: { origin: string; hosted: boolean },
  fetchImpl: typeof globalThis.fetch,
): Promise<NewChallenge | null> {
  try {
    const response = await fetchImpl(`${target.origin}${RANDOM_CHALLENGE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status !== 201) return null;
    const text = await boundedText(response);
    if (text === null) return null;
    const parsed = replySchema.safeParse(JSON.parse(text) as unknown);
    if (!parsed.success) return null;
    // The same exact-origin and path check as for a link a person supplies; throws when it fails.
    bindLegacyMartTarget(parsed.data.challengeUrl, target.origin, target.hosted);
    return parsed.data;
  } catch {
    // The reason is not reported: an error message could contain the link.
    return null;
  }
}
