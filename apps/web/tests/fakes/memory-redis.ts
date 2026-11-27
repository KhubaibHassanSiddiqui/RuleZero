// Test double: runs the real Lua scripts against an in-memory Redis emulation.
// It does not prove atomicity on Upstash; `pnpm test:redis:live` does that.
import RedisMock from 'ioredis-mock';
import type { ScriptRunner } from '../../src/server/ports/script-runner';

export function memoryRedis() {
  const redis = new RedisMock();
  const runner: ScriptRunner = {
    run: (script, keys, args) => redis.eval(script, keys.length, ...keys, ...args),
  };
  return { redis, runner };
}
