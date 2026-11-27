'use client';

import { useState, useSyncExternalStore, type SubmitEvent } from 'react';

type Quote =
  | { state: 'empty' }
  | { state: 'ready'; finalPriceCents: number }
  | { state: 'error' };

const formatCents = (cents: number) => `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const subscribe = () => () => undefined;
/** False during server render and hydration, true once the browser can handle input. */
const useHydrated = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

function readPrice(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null || !('finalPriceCents' in body)) return undefined;
  const value = body.finalPriceCents;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function QuoteForm() {
  const hydrated = useHydrated();
  const [amount, setAmount] = useState('');
  const [pending, setPending] = useState(false);
  const [quote, setQuote] = useState<Quote>({ state: 'empty' });
  // Ordinary request completion counter, so identical consecutive prices are observable.
  const [sequence, setSequence] = useState(0);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    try {
      const response = await fetch('/api/spike/calculate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amountDollars: Number(amount) }),
        signal: AbortSignal.timeout(10_000),
      });
      const price = response.ok ? readPrice(await response.json()) : undefined;
      setQuote(price === undefined ? { state: 'error' } : { state: 'ready', finalPriceCents: price });
    } catch {
      setQuote({ state: 'error' });
    } finally {
      setSequence((value) => value + 1);
      setPending(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} aria-busy={pending}>
      <p>
        <label htmlFor="amount">Cart amount (USD)</label>{' '}
        <input
          id="amount"
          type="number"
          min={1}
          max={500}
          step={1}
          required
          disabled={!hydrated}
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
          }}
        />
      </p>
      <button type="submit" disabled={!hydrated || pending}>
        Calculate quote
      </button>
      <p>
        <span id="price-label">Final price</span>:{' '}
        <output aria-labelledby="price-label" data-result-sequence={sequence}>
          {quote.state === 'ready' ? formatCents(quote.finalPriceCents) : ''}
        </output>
      </p>
      {quote.state === 'error' ? <p role="alert">The quote could not be calculated.</p> : null}
    </form>
  );
}
