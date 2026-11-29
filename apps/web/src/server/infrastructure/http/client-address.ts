// The network a request came from, for per-address limits (docs/08: platform-trusted metadata only,
// hashed and expiring). Only a Vercel deployment is trusted: there the platform sets these headers
// and replaces whatever the caller sent. Anywhere else a caller could write them, so there is no
// address and no per-address limit.
import { isIPv4, isIPv6 } from 'node:net';

/** Every hosted request without a readable address shares this one allowance. */
export const UNKNOWN_ADDRESS = 'unknown';

/** The first four groups of an IPv6 address. One subscriber usually holds a whole /64. */
function network64(address: string): string {
  const [head = '', tail] = address.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  // A trailing dotted quad stands for two groups.
  const width = (groups: string[]) => groups.reduce((sum, group) => sum + (group.includes('.') ? 2 : 1), 0);
  const missing = tail === undefined ? 0 : Math.max(0, 8 - width(left) - width(right));
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

function normalize(value: string): string | null {
  const text = value.trim();
  if (isIPv4(text)) return text;
  if (!isIPv6(text) || text.includes('%')) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(text)?.[1];
  return mapped !== undefined && isIPv4(mapped) ? mapped : network64(text);
}

/** Null when not hosted: nothing in the request can then be believed. */
export function clientAddress(headers: Headers, hosted: boolean): string | null {
  if (!hosted) return null;
  const forwarded = headers.get('x-real-ip') ?? headers.get('x-forwarded-for')?.split(',')[0];
  return (forwarded === undefined ? null : normalize(forwarded)) ?? UNKNOWN_ADDRESS;
}
