import 'server-only';
import { Redis } from '@upstash/redis';
import type { StorageEnv } from '../../config/env';
import type { ScriptRunner } from '../../ports/script-runner';

export function createUpstash(env: StorageEnv) {
  const redis = new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
    // No client retries: an ambiguous reservation must not be replayed.
    retry: false,
    enableTelemetry: false,
    automaticDeserialization: false,
    signal: () => AbortSignal.timeout(5_000),
  });
  const runner: ScriptRunner = {
    run: (script, keys, args) => redis.eval(script, [...keys], [...args]),
  };
  return {
    runner,
    async ping(): Promise<boolean> {
      try {
        return (await redis.ping()) === 'PONG';
      } catch {
        return false;
      }
    },
  };
}
