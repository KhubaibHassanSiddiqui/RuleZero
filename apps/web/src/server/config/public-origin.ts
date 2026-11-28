// The one setting a page passes to the browser: LegacyMart's public origin, needed to open the
// hand-off window and to check its message. It is read when a page is rendered, never at build time,
// and only after the same exact-origin check the API applies.
import 'server-only';
import { isAllowedOrigin, type EnvSource } from './env';

export function publicTargetOrigin(source: EnvSource): string | null {
  const value = source['TARGET_PUBLIC_ORIGIN'];
  return value !== undefined && isAllowedOrigin(value, Boolean(source['VERCEL_ENV'])) ? value : null;
}
