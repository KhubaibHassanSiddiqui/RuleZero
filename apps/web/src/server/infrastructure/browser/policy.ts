// Deny-by-default network policy for the Phase 0 spike page on the owned synthetic target.
export const SPIKE_PAGE_PATH = '/spike';
export const SPIKE_CALCULATE_PATH = '/api/spike/calculate';
const STATIC_PREFIX = '/_next/static/';

export function isAllowedRequest(method: string, rawUrl: string, targetOrigin: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.origin !== targetOrigin || url.username !== '' || url.password !== '') return false;
  // Hosted builds may append a deployment query to static asset URLs only.
  if (method === 'GET' && url.pathname.startsWith(STATIC_PREFIX)) return true;
  if (url.search !== '' || url.hash !== '') return false;
  if (method === 'GET') return url.pathname === SPIKE_PAGE_PATH;
  return method === 'POST' && url.pathname === SPIKE_CALCULATE_PATH;
}
