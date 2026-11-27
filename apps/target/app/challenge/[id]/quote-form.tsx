'use client';

import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useHydrated } from '../../use-hydrated';

type Result =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'success'; finalPriceCents: number }
  | { state: 'error'; message: string };

const REQUEST_TIMEOUT_MS = 10_000;

const formatCents = (cents: number) => `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

function readPrice(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null || !('finalPriceCents' in body)) return undefined;
  const value = body.finalPriceCents;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function errorMessage(status: number): string {
  if (status === 404) return 'This challenge is no longer available.';
  if (status === 400) return 'Check the entered values and try again.';
  return 'The quote could not be calculated. Try again.';
}

export function QuoteForm({ calculatePath }: Readonly<{ calculatePath: string }>) {
  const hydrated = useHydrated();
  const [result, setResult] = useState<Result>({ state: 'idle' });
  // Ordinary completion counter: it makes two identical consecutive prices distinguishable.
  const [sequence, setSequence] = useState(0);
  const inFlight = useRef<AbortController | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const pending = result.state === 'pending';

  useEffect(() => () => inFlight.current?.abort(), []);

  // Disabling the focused button drops keyboard focus; give it back afterwards.
  useEffect(() => {
    if (!pending && refocus.current) {
      refocus.current = false;
      if (document.activeElement === document.body) button.current?.focus();
    }
  }, [pending]);

  /** A shown or pending price belongs to the previous values, so changing them discards it. */
  function discardResult() {
    inFlight.current?.abort();
    inFlight.current = null;
    setResult({ state: 'idle' });
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const controller = new AbortController();
    inFlight.current?.abort();
    inFlight.current = controller;
    refocus.current = document.activeElement === button.current;
    setResult({ state: 'pending' });

    let next: Result;
    try {
      const response = await fetch(calculatePath, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amountCents: Number(form.get('amount')) * 100,
          membership: form.get('membership'),
          region: form.get('region'),
          weekend: form.get('weekend') === 'on',
        }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
      const price = response.ok ? readPrice(await response.json()) : undefined;
      next =
        price === undefined
          ? { state: 'error', message: errorMessage(response.status) }
          : { state: 'success', finalPriceCents: price };
    } catch {
      next = { state: 'error', message: errorMessage(0) };
    }
    // A superseded request must not overwrite the form's current state.
    if (inFlight.current !== controller) return;
    inFlight.current = null;
    if (next.state === 'success') setSequence((value) => value + 1);
    setResult(next);
  }

  return (
    <form
      className="panel"
      onSubmit={(event) => void submit(event)}
      onChange={discardResult}
      aria-busy={pending}
      aria-label="Quote request"
    >
      <p className="field">
        <label htmlFor="amount">Cart amount (USD)</label>
        <input
          id="amount"
          name="amount"
          type="number"
          inputMode="numeric"
          min={1}
          max={500}
          step={1}
          required
          disabled={!hydrated}
          aria-describedby="amount-hint"
        />
        <span id="amount-hint" className="hint">
          Whole dollars from 1 to 500.
        </span>
      </p>
      <p className="field">
        <label htmlFor="membership">Membership</label>
        <select id="membership" name="membership" disabled={!hydrated}>
          <option value="standard">Standard</option>
          <option value="gold">Gold</option>
        </select>
      </p>
      <p className="field">
        <label htmlFor="region">Region</label>
        <select id="region" name="region" disabled={!hydrated}>
          <option value="domestic">Domestic</option>
          <option value="international">International</option>
        </select>
      </p>
      <p className="check">
        <label>
          <input name="weekend" type="checkbox" disabled={!hydrated} /> Weekend order
        </label>
      </p>
      <button ref={button} type="submit" disabled={!hydrated || pending}>
        Calculate quote
      </button>
      <p className="result">
        <span id="price-label">Final price</span>:{' '}
        <output aria-labelledby="price-label" data-result-state={result.state} data-result-sequence={sequence}>
          {result.state === 'success' ? formatCents(result.finalPriceCents) : ''}
        </output>
        {pending ? <span className="hint"> Calculating…</span> : null}
      </p>
      {result.state === 'error' ? (
        <p role="alert" className="error">
          {result.message}
        </p>
      ) : null}
    </form>
  );
}
