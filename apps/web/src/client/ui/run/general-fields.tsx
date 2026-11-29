'use client';

// The comparison inputs of a registered application, made from its own domain.
import type { RefObject } from 'react';
import type { TargetListing } from '../../../shared/target-catalog';

export const GENERAL_INPUT_ERROR = 'Fill in every input with a value this application accepts.';

type Values = Readonly<Record<string, string | boolean>>;

/** What the fields hold, typed by the domain. Anything unfinished stays text and is then refused. */
export function generalInput(listing: TargetListing, values: Values): Record<string, number | string | boolean> {
  return Object.fromEntries(
    listing.domain.fields.map((field): [string, number | string | boolean] => {
      const held = values[field.key];
      if (field.kind === 'flag') return [field.key, held === true];
      const text = typeof held === 'string' ? held : '';
      if (field.kind === 'choice') return [field.key, text === '' ? (field.values[0] ?? '') : text];
      return [field.key, /^\d{1,7}$/.test(text) ? Number(text) : text];
    }),
  );
}

export function GeneralFields({
  listing,
  values,
  error,
  first,
  onChange,
}: Readonly<{
  listing: TargetListing;
  values: Values;
  error: string | null;
  /** The first field, which takes focus when the input is refused. */
  first: RefObject<HTMLInputElement | null>;
  onChange: (key: string, value: string | boolean) => void;
}>) {
  const firstKey = listing.domain.fields.find((field) => field.kind === 'integer')?.key;
  return (
    <>
      {listing.domain.fields.map((field) => {
        const id = `compare-${field.key}`;
        const label = listing.labels[field.key] ?? field.key;
        if (field.kind === 'flag') {
          return (
            <label key={field.key} className="checkbox">
              <input
                type="checkbox"
                checked={values[field.key] === true}
                onChange={(event) => {
                  onChange(field.key, event.target.checked);
                }}
              />
              {label}
            </label>
          );
        }
        const held = values[field.key];
        const text = typeof held === 'string' ? held : '';
        return (
          <div key={field.key} className="field">
            <label htmlFor={id}>
              {field.kind === 'integer' ? `${label} (whole number, ${field.min} to ${field.max})` : label}
            </label>
            {field.kind === 'choice' ? (
              <select
                id={id}
                value={text === '' ? field.values[0] : text}
                onChange={(event) => {
                  onChange(field.key, event.target.value);
                }}
              >
                {field.values.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                ref={field.key === firstKey ? first : undefined}
                inputMode="numeric"
                autoComplete="off"
                value={text}
                aria-invalid={error !== null}
                onChange={(event) => {
                  onChange(field.key, event.target.value.trim());
                }}
              />
            )}
          </div>
        );
      })}
      {error === null ? null : (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
