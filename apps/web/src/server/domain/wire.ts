// Zod building blocks that match how the JSON Schema validator in contracts/ reads the same rules.
import { z } from 'zod';

export const identifierSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/);

/** JSON Schema measures string length in code points; `String.length` counts UTF-16 units. */
export const boundedText = (min: number, max: number) =>
  z.string().refine((value) => {
    const length = Array.from(value).length;
    return length >= min && length <= max;
  }, 'length out of range');

/** Same accepted spellings as the `uuid` format used by contract validation. */
export const uuidSchema = z.string().regex(/^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[tT ]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[zZ]|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)$/;

function isCalendarDateTime(value: string): boolean {
  const match = DATE_TIME.exec(value);
  if (!match) return false;
  const [, year = '', month = '', day = ''] = match;
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
}

/** RFC 3339 date-time with a time zone. Leap seconds, which this system never writes, are refused. */
export const dateTimeSchema = z.string().refine(isCalendarDateTime, 'not a date-time');

/** Recursively freezes plain data, so recorded values cannot be changed afterwards. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
