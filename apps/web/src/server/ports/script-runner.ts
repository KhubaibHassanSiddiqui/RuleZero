/** Runs one server-side Lua script atomically. Implementations: Upstash REST, or an in-memory test double. */
export interface ScriptRunner {
  run(script: string, keys: readonly string[], args: readonly string[]): Promise<unknown>;
}

/** Single read commands, for a readiness check that must change nothing. */
export interface StorageReader {
  get(key: string): Promise<unknown>;
  hget(key: string, field: string): Promise<unknown>;
  exists(key: string): Promise<boolean>;
}
