// Runtime form of contracts/experiment-input.schema.json (parity is tested).
import { z } from 'zod';

export const quoteInputSchema = z.strictObject({
  amountCents: z.number().int().min(100).max(50_000).multipleOf(100),
  membership: z.enum(['standard', 'gold']),
  region: z.enum(['domestic', 'international']),
  weekend: z.boolean(),
});

export type QuoteInput = Readonly<z.infer<typeof quoteInputSchema>>;
