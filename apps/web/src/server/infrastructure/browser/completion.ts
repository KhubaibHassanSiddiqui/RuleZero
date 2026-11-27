// How a target's UI shows that one submission finished. Only the strategies that the supported
// targets need exist. Neither relies on the price text changing: the same price can repeat.
import 'server-only';
import type { Locator } from 'playwright-core';

export type CompletionConfig =
  /** The output carries a state attribute and a counter that advances on each success. */
  | {
      readonly kind: 'state-and-sequence';
      readonly stateAttribute: string;
      readonly sequenceAttribute: string;
      readonly successState: string;
      readonly errorState: string;
      /** States from which a new submission may start. */
      readonly restingStates: readonly string[];
    }
  /** The output is an append-only list: one new item per finished submission. A failed one holds an alert. */
  | { readonly kind: 'appended-entry' };

export type Outcome =
  | { kind: 'pending' }
  | { kind: 'success'; text: string }
  | { kind: 'error' }
  /** The output changed in a way that cannot be tied to exactly one submission. */
  | { kind: 'ambiguous' };

export interface Baseline {
  /** False when the output cannot show a new result unambiguously; the form must be reloaded. */
  readonly resting: boolean;
  /** Compares the current output with this baseline. */
  check(output: Locator): Promise<Outcome>;
}

export type CompletionStrategy = (output: Locator) => Promise<Baseline>;

const PENDING: Outcome = { kind: 'pending' };

function stateAndSequence(config: Extract<CompletionConfig, { kind: 'state-and-sequence' }>): CompletionStrategy {
  // One evaluation, so state, counter and text come from the same rendered moment.
  const read = (output: Locator) =>
    output.evaluate(
      (element, names) => ({
        state: element.getAttribute(names.state),
        sequence: element.getAttribute(names.sequence),
        text: element.textContent.slice(0, 200).trim(),
      }),
      { state: config.stateAttribute, sequence: config.sequenceAttribute },
    );
  const count = (value: string | null): number | null =>
    value !== null && /^\d{1,9}$/.test(value) ? Number(value) : null;

  return async (output) => {
    const before = await read(output);
    const start = count(before.sequence);
    return {
      resting: start !== null && before.state !== null && config.restingStates.includes(before.state),
      async check(current) {
        const now = await read(current);
        const sequence = count(now.sequence);
        if (start === null || sequence === null) return { kind: 'ambiguous' };
        const advanced = sequence - start;
        if (advanced === 0) return now.state === config.errorState ? { kind: 'error' } : PENDING;
        if (advanced !== 1) return { kind: 'ambiguous' };
        return now.state === config.successState ? { kind: 'success', text: now.text } : PENDING;
      },
    };
  };
}

function appendedEntry(): CompletionStrategy {
  const read = (output: Locator) =>
    output.evaluate((element) => {
      const entries = Array.from(element.querySelectorAll('li, [role="listitem"]'));
      const last = entries.at(-1);
      return {
        busy: element.getAttribute('aria-busy') === 'true',
        count: entries.length,
        failed: last !== undefined && (last.matches('[role="alert"]') || last.querySelector('[role="alert"]') !== null),
        text: last?.textContent.slice(0, 200).trim() ?? '',
      };
    });

  return async (output) => {
    const before = await read(output);
    return {
      resting: !before.busy,
      async check(current) {
        const now = await read(current);
        const added = now.count - before.count;
        if (now.busy || added === 0) return PENDING;
        if (added !== 1) return { kind: 'ambiguous' };
        return now.failed ? { kind: 'error' } : { kind: 'success', text: now.text };
      },
    };
  };
}

export const completionStrategy = (config: CompletionConfig): CompletionStrategy =>
  config.kind === 'state-and-sequence' ? stateAndSequence(config) : appendedEntry();

const MONEY = /^(?:(?:\$|USD )(\d{1,3}(?:,\d{3})+|\d{1,9})\.(\d{2})|(\d{1,3}(?:,\d{3})+|\d{1,9})\.(\d{2})(?: USD)?)$/;

/** Exact cents from a two-decimal US dollar amount; null for anything else or out of range. */
export function parseUsdCents(text: string): number | null {
  const match = MONEY.exec(text);
  if (!match) return null;
  const whole = (match[1] ?? match[3] ?? '').replaceAll(',', '');
  const cents = Number(whole) * 100 + Number(match[2] ?? match[4]);
  return cents <= 1_000_000 ? cents : null;
}
