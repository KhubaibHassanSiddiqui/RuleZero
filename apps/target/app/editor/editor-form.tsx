'use client';

// Deliberately generic: it knows no setting names, bounds or preset values. It serializes whatever
// named controls the server rendered, so none of them are compiled into a client bundle.
import { useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { useHydrated } from '../use-hydrated';

export interface PresetOption {
  label: string;
  values: Readonly<Record<string, number | boolean | null>>;
}

type Creation =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'success'; url: string; expiresAt: string; notes: string[] }
  | { state: 'error'; message: string };

const scaleOf = (input: HTMLInputElement) => Number(input.dataset['scale'] ?? '1');

const namedInputs = (form: HTMLFormElement) => Array.from(form.querySelectorAll<HTMLInputElement>('input[name]'));

/** An empty number input is sent as null; the server decides which settings may be empty. */
function serialize(form: HTMLFormElement): Record<string, number | boolean | null> {
  return Object.fromEntries(
    namedInputs(form).map((input): [string, number | boolean | null] => {
      if (input.type === 'checkbox') return [input.name, input.checked];
      return [input.name, input.value === '' ? null : Number(input.value) * scaleOf(input)];
    }),
  );
}

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function readCreated(body: unknown): Creation | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  if (!('challengeUrl' in body) || !('expiresAt' in body) || !('notes' in body)) return undefined;
  const { challengeUrl, expiresAt, notes } = body;
  if (typeof challengeUrl !== 'string' || typeof expiresAt !== 'string' || !isStringList(notes)) return undefined;
  return { state: 'success', url: challengeUrl, expiresAt, notes };
}

function readRejectedFields(body: unknown): string[] {
  if (typeof body !== 'object' || body === null || !('error' in body)) return [];
  const { error } = body;
  if (typeof error !== 'object' || error === null || !('fields' in error)) return [];
  return isStringList(error.fields) ? error.fields : [];
}

/** What the hand-off page sends back: the opaque link and its expiry, never a setting. */
export const HANDOFF_MESSAGE_TYPE = 'legacymart.challenge';

export function EditorForm({
  presets,
  children,
  handoffOrigin,
}: Readonly<{ presets: readonly PresetOption[]; children: ReactNode; handoffOrigin?: string }>) {
  const hydrated = useHydrated();
  const formRef = useRef<HTMLFormElement>(null);
  const [creation, setCreation] = useState<Creation>({ state: 'idle' });
  const [copyStatus, setCopyStatus] = useState('');
  const [handedOff, setHandedOff] = useState(false);
  const revision = useRef(0);
  const pending = creation.state === 'pending';

  /** A link always reflects the settings it was made from; editing them removes it from view. */
  function markEdited() {
    revision.current += 1;
    setCopyStatus('');
    setHandedOff(false);
    setCreation({ state: 'idle' });
    for (const input of formRef.current ? namedInputs(formRef.current) : []) input.removeAttribute('aria-invalid');
  }

  function applyPreset(preset: PresetOption) {
    const form = formRef.current;
    if (!form) return;
    for (const input of namedInputs(form)) {
      const value = preset.values[input.name];
      if (value === undefined) continue;
      if (input.type === 'checkbox') input.checked = value === true;
      else input.value = typeof value === 'number' ? String(value / scaleOf(input)) : '';
    }
    markEdited();
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const requested = JSON.stringify(serialize(form));
    markEdited();
    const submittedRevision = revision.current;
    setCreation({ state: 'pending' });

    let next: Creation = { state: 'error', message: 'The challenge could not be created. Try again.' };
    let rejected: string[] = [];
    try {
      const response = await fetch('/api/challenges', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: requested,
        signal: AbortSignal.timeout(15_000),
      });
      const body: unknown = await response.json();
      if (response.status === 201) next = readCreated(body) ?? next;
      else if (response.status === 400) {
        rejected = readRejectedFields(body);
        next = { state: 'error', message: 'Some settings are missing or outside their allowed range.' };
      }
    } catch {
      // Network failure or timeout: keep the generic message.
    }
    if (revision.current !== submittedRevision) return;
    const invalid = namedInputs(form).filter((input) => rejected.includes(input.name));
    for (const input of invalid) input.setAttribute('aria-invalid', 'true');
    invalid[0]?.focus();
    setCreation(next);
    if (next.state === 'success') handOff(next.url, next.expiresAt);
  }

  /**
   * Only to the window that opened this page, and only if it is on the one configured origin: the
   * browser does not deliver the message to any other.
   */
  function handOff(challengeUrl: string, expiresAt: string) {
    const opener = window.opener as Window | null;
    if (handoffOrigin === undefined || opener === null) return;
    opener.postMessage({ type: HANDOFF_MESSAGE_TYPE, version: 1, challengeUrl, expiresAt }, handoffOrigin);
    setHandedOff(true);
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus('Link copied.');
    } catch {
      setCopyStatus('Copying failed. Select the link and copy it yourself.');
    }
  }

  return (
    <>
      <form
        ref={formRef}
        className="panel"
        onSubmit={(event) => void submit(event)}
        onChange={markEdited}
        aria-busy={pending}
        aria-label="Challenge settings"
      >
        <fieldset disabled={!hydrated || pending}>
          <legend>Start from a preset (optional)</legend>
          <div className="buttons">
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="secondary"
                onClick={() => {
                  applyPreset(preset);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </fieldset>
        {children}
        <button type="submit" disabled={!hydrated || pending}>
          Create challenge
        </button>
        <p role="status">{pending ? 'Creating challenge…' : ''}</p>
        {creation.state === 'error' ? (
          <p role="alert" className="error">
            {creation.message}
          </p>
        ) : null}
      </form>

      {creation.state === 'success' ? (
        <section className="panel" aria-labelledby="created-heading">
          <h2 id="created-heading">Challenge created</h2>
          <p className="field">
            <label htmlFor="challenge-url">Challenge link</label>
            <input
              id="challenge-url"
              readOnly
              value={creation.url}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
          </p>
          <div className="buttons">
            <button type="button" onClick={() => void copy(creation.url)}>
              Copy link
            </button>
            <a href={creation.url}>Open challenge</a>
          </div>
          <p role="status">{copyStatus}</p>
          {handoffOrigin === undefined ? null : (
            <p role="status">
              {handedOff
                ? 'The link was sent to the window that opened this page. You can close this one.'
                : 'No opening window was found. Copy the link and paste it yourself.'}
            </p>
          )}
          <p>
            Expires <time dateTime={creation.expiresAt}>{new Date(creation.expiresAt).toUTCString()}</time>. The link
            cannot be changed; edited settings need a new challenge.
          </p>
          {creation.notes.length > 0 ? (
            <>
              <h3>Settings with no visible effect</h3>
              <ul>
                {creation.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
