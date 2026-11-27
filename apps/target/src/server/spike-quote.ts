// Phase 0 fixed spike: echoes the amount in integer cents. It holds no pricing rules;
// the Phase 1 oracle replaces it.
import { z } from 'zod';

export const MAX_BODY_BYTES = 1_024;

const inputSchema = z.strictObject({ amountDollars: z.number().int().min(1).max(500) });

export type SpikeQuoteResult =
  | { status: 200; body: { finalPriceCents: number } }
  | { status: 400; body: { error: 'INVALID_INPUT' } };

export function spikeQuote(rawBody: string): SpikeQuoteResult {
  const invalid: SpikeQuoteResult = { status: 400, body: { error: 'INVALID_INPUT' } };
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) return invalid;
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return invalid;
  }
  const parsed = inputSchema.safeParse(json);
  return parsed.success ? { status: 200, body: { finalPriceCents: parsed.data.amountDollars * 100 } } : invalid;
}
