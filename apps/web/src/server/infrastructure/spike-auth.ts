import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

export function isAuthorizedSpike(authorization: string | null, token: string): boolean {
  return authorization !== null && timingSafeEqual(digest(authorization), digest(`Bearer ${token}`));
}
