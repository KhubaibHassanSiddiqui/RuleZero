/** Runs one server-side Lua script atomically. Implementations: Upstash REST, or an in-memory test double. */
export interface ScriptRunner {
  run(script: string, keys: readonly string[], args: readonly string[]): Promise<unknown>;
}
