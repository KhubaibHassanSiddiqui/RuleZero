// Read-only view of the contest budget and fence, used by the live test to show that a verification
// left them alone. Redis does not guarantee HGETALL field order, so the budget is compared as
// field/value pairs sorted by field name. Nothing read here is ever printed.
import type { ScriptRunner } from '../../src/server/ports/script-runner';

export const READ_BUDGET = `return redis.call('HGETALL', KEYS[1])`;
export const READ_FENCE = `return redis.call('GET', KEYS[1]) or ''`;
export const ORDER_PROBE_READS = 20;

export interface ContestKeys {
  readonly budget: string;
  readonly fence: string;
}

export interface ContestState {
  /** Every budget field with its value, sorted by field name. */
  readonly budget: readonly (readonly [string, string])[];
  /** Empty when the key does not exist; a stored fence is always a number. */
  readonly fence: string;
}

/** The pairs in the order Redis sent them. A reply of any other shape fails the check. */
async function readPairs(runner: ScriptRunner, key: string): Promise<[string, string][]> {
  const reply = await runner.run(READ_BUDGET, [key], []);
  const unreadable = new Error('unreadable contest budget reply');
  if (!Array.isArray(reply) || reply.length % 2 !== 0) throw unreadable;
  const items: unknown[] = reply;
  const pairs: [string, string][] = [];
  for (let index = 0; index < items.length; index += 2) {
    const field = items[index];
    const value = items[index + 1];
    if (typeof field !== 'string' || typeof value !== 'string') throw unreadable;
    pairs.push([field, value]);
  }
  if (new Set(pairs.map(([field]) => field)).size !== pairs.length) throw unreadable;
  return pairs;
}

export async function readContestState(runner: ScriptRunner, keys: ContestKeys): Promise<ContestState> {
  const budget = (await readPairs(runner, keys.budget)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const fence = await runner.run(READ_FENCE, [keys.fence], []);
  if (typeof fence !== 'string') throw new Error('unreadable contest fence reply');
  return { budget, fence };
}

export function compareContestState(before: ContestState, after: ContestState) {
  return {
    budgetUnchanged: JSON.stringify(before.budget) === JSON.stringify(after.budget),
    fenceUnchanged: before.fence === after.fence,
  };
}

/**
 * Whether the order of the budget fields differed between consecutive reads with no test running.
 * False does not show that the order is stable.
 */
export async function probeFieldOrder(runner: ScriptRunner, budgetKey: string): Promise<boolean> {
  const orders = new Set<string>();
  for (let read = 0; read < ORDER_PROBE_READS; read += 1) {
    orders.add(JSON.stringify((await readPairs(runner, budgetKey)).map(([field]) => field)));
  }
  return orders.size > 1;
}
