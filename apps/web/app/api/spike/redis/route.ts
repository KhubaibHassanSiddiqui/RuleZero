// TEMPORARY Phase 0 deployment smoke for atomic admission. Same gate as the browser spike.
// Uses isolated `rz:spike:` keys with a TTL. Remove before public release.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { parseSpikeEnv, parseStorageEnv } from '@/src/server/config/env';
import { contendForLease, runLimitsProbe } from '@/src/server/infrastructure/redis/limits-probe';
import { readProbeCalls, runConcurrencyProbe } from '@/src/server/infrastructure/redis/probe';
import { createUpstash } from '@/src/server/infrastructure/redis/upstash';
import { isAuthorizedSpike } from '@/src/server/infrastructure/spike-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const bodySchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('probe') }),
  z.strictObject({ action: z.literal('limits') }),
  z.strictObject({ action: z.literal('contend'), probeId: z.uuid() }),
  z.strictObject({ action: z.literal('read'), probeId: z.uuid() }),
]);

/** Identifies the function instance, to show whether contenders ran on different ones. */
const instanceId = randomUUID();

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(request: Request): Promise<Response> {
  const spike = parseSpikeEnv(process.env);
  if (!spike || !isAuthorizedSpike(request.headers.get('authorization'), spike.token)) {
    return new Response(null, { status: 404 });
  }
  const storage = parseStorageEnv(process.env);
  if (!storage.ok) return json({ error: 'NOT_READY' }, 503);
  const text = await request.text();
  if (text.length > 1_024) return json({ error: 'INVALID_INPUT' }, 400);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: 'INVALID_INPUT' }, 400);
  }
  const body = bodySchema.safeParse(raw);
  if (!body.success) return json({ error: 'INVALID_INPUT' }, 400);

  const { runner } = createUpstash(storage.config);
  const command = body.data;
  try {
    switch (command.action) {
      case 'read':
        return json({ probeId: command.probeId, persistedCalls: await readProbeCalls(runner, command.probeId) });
      case 'contend':
        return json({ outcome: await contendForLease(runner, command.probeId, randomUUID()), instanceId });
      case 'limits': {
        const report = await runLimitsProbe(runner, randomUUID());
        return json({ report }, report.passed ? 200 : 502);
      }
      case 'probe': {
        const probeId = randomUUID();
        const report = await runConcurrencyProbe(runner, probeId);
        return json({ probeId, report }, report.passed ? 200 : 502);
      }
    }
  } catch {
    return json({ error: 'STORAGE_UNAVAILABLE' }, 503);
  }
}
