import { parseWebEnv } from '@/src/server/config/env';
import { cachedStorageState, checkHealth } from '@/src/server/infrastructure/health';
import { readStorageState } from '@/src/server/infrastructure/redis/storage-state';
import { createUpstash } from '@/src/server/infrastructure/redis/upstash';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const storageState = cachedStorageState((config) => readStorageState(createUpstash(config).reader, config.CONTEST_NAMESPACE));

export async function GET(): Promise<Response> {
  const env = parseWebEnv(process.env);
  if (!env.ok) {
    // Variable names only; safe to log.
    console.warn(JSON.stringify({ event: 'health_config_invalid', variables: env.invalid }));
  }
  const { status, body } = await checkHealth(env, storageState);
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}
