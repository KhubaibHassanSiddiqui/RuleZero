// The live test's "contest state unchanged" check, on controlled replies and on the in-memory
// emulation. This says nothing about the order Upstash returns fields in.
import { describe, expect, it } from 'vitest';
import type { ScriptRunner } from '../../src/server/ports/script-runner';
import { memoryRedis } from '../fakes/memory-redis';
import {
  compareContestState,
  ORDER_PROBE_READS,
  probeFieldOrder,
  READ_BUDGET,
  READ_FENCE,
  readContestState,
} from '../live/contest-state';

const KEYS = { budget: 'test:budget', fence: 'test:fence' };
const BUDGET = ['calls_total', '7', 'calls_development', '7', 'cost_total', '0'];
const REORDERED = ['cost_total', '0', 'calls_total', '7', 'calls_development', '7'];

/** Replies to the budget reads in turn, repeating the last, and records every command. */
function replies(budgets: readonly unknown[], fence: unknown = '3') {
  const commands: { script: string; keys: readonly string[]; args: readonly string[] }[] = [];
  let next = 0;
  const runner: ScriptRunner = {
    run: (script, keys, args) => {
      commands.push({ script, keys, args });
      if (script === READ_FENCE) return Promise.resolve(fence);
      return Promise.resolve(budgets[Math.min(next++, budgets.length - 1)]);
    },
  };
  return { runner, commands };
}

async function compared(after: unknown, fenceAfter: unknown = '3') {
  const before = await readContestState(replies([BUDGET]).runner, KEYS);
  return compareContestState(before, await readContestState(replies([after], fenceAfter).runner, KEYS));
}

describe('contest state comparison', () => {
  it('ignores the order Redis returns the fields in', async () => {
    expect(await compared(REORDERED)).toEqual({ budgetUnchanged: true, fenceUnchanged: true });
  });

  it.each([
    ['a changed value', ['calls_total', '8', 'calls_development', '7', 'cost_total', '0']],
    ['an added field', [...BUDGET, 'targets_total', '1']],
    ['a removed field', BUDGET.slice(0, 4)],
    ['a renamed field', ['calls_total', '7', 'calls_judging', '7', 'cost_total', '0']],
    ['values swapped between fields', ['calls_total', '0', 'calls_development', '7', 'cost_total', '7']],
    ['a value written differently', ['calls_total', '07', 'calls_development', '7', 'cost_total', '0']],
    ['an emptied budget', []],
  ])('reports %s, also when reordered', async (_name, after) => {
    const pairs = after.flatMap((_, index) => (index % 2 === 0 ? [after.slice(index, index + 2)] : []));
    for (const reply of [after, pairs.reverse().flat()]) {
      expect(await compared(reply)).toEqual({ budgetUnchanged: false, fenceUnchanged: true });
    }
  });

  it.each([
    ['advanced', '4'],
    ['removed', ''],
  ])('reports a fence that was %s', async (_name, fence) => {
    expect(await compared(REORDERED, fence)).toEqual({ budgetUnchanged: true, fenceUnchanged: false });
  });

  it.each([
    ['not a list', 'calls_total,7'],
    ['a field without a value', ['calls_total']],
    ['a value that is not text', ['calls_total', 7]],
    ['a repeated field', ['calls_total', '7', 'calls_total', '7']],
  ])('refuses a budget reply that is %s', async (_name, reply) => {
    await expect(readContestState(replies([reply]).runner, KEYS)).rejects.toThrow('unreadable contest budget reply');
  });

  it('refuses a fence reply that is not text', async () => {
    await expect(readContestState(replies([BUDGET], 3).runner, KEYS)).rejects.toThrow('unreadable contest fence reply');
  });

  it('reports whether the field order changed between reads', async () => {
    expect(await probeFieldOrder(replies([BUDGET]).runner, KEYS.budget)).toBe(false);
    const late = replies([...Array<string[]>(ORDER_PROBE_READS - 1).fill(BUDGET), REORDERED]);
    expect(await probeFieldOrder(late.runner, KEYS.budget)).toBe(true);
    expect(late.commands).toHaveLength(ORDER_PROBE_READS);
    // A value change alone is not a change of order.
    const changed = replies([BUDGET, ['calls_total', '8', 'calls_development', '7', 'cost_total', '0']]);
    expect(await probeFieldOrder(changed.runner, KEYS.budget)).toBe(false);
  });

  it('only ever reads the two contest keys', async () => {
    const { runner, commands } = replies([BUDGET]);
    await probeFieldOrder(runner, KEYS.budget);
    await readContestState(runner, KEYS);
    for (const command of commands) {
      expect(command.args).toEqual([]);
      expect([
        [READ_BUDGET, KEYS.budget],
        [READ_FENCE, KEYS.fence],
      ]).toContainEqual([command.script, ...command.keys]);
    }
    expect(READ_BUDGET).toBe("return redis.call('HGETALL', KEYS[1])");
    expect(READ_FENCE).toBe("return redis.call('GET', KEYS[1]) or ''");
  });

  it('reads real script replies on the emulation, present or absent', async () => {
    const { redis, runner } = memoryRedis();
    const keys = { budget: 'contest-state:budget', fence: 'contest-state:fence' };
    expect(await readContestState(runner, keys)).toEqual({ budget: [], fence: '' });
    await redis.hset(keys.budget, 'cost_total', '0', 'calls_total', '7');
    await redis.set(keys.fence, '3');
    const before = await readContestState(runner, keys);
    expect(before).toEqual({ budget: [['calls_total', '7'], ['cost_total', '0']], fence: '3' });
    await redis.hincrby(keys.budget, 'calls_total', 1);
    expect(compareContestState(before, await readContestState(runner, keys))).toEqual({
      budgetUnchanged: false,
      fenceUnchanged: true,
    });
  });
});
