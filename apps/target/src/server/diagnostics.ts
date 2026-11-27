// TEMPORARY Phase 2 deployment checks. Remove before public release.
// Fixed redirect, delay and sink behaviour for proving what the RuleZero browser does and does not
// request. Answers 404 unless TARGET_DIAGNOSTICS is exactly "enabled". No input chooses a
// destination or a duration. Each handled request logs its kind and probe ID, nothing else.
import type { EnvSource } from './env';

export const DIAGNOSTIC_DELAY_MS = 20_000;

export type DiagnosticKind = 'redirect' | 'delay' | 'sink';

const PROBE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEADERS = { 'cache-control': 'no-store' };

const page = (text: string): Response =>
  new Response(`<!doctype html><title>Diagnostic</title><p>${text}</p>`, {
    status: 200,
    headers: { ...HEADERS, 'content-type': 'text/html; charset=utf-8' },
  });

export async function handleDiagnostic(
  kind: DiagnosticKind,
  probe: string,
  env: EnvSource,
  delayMs: number = DIAGNOSTIC_DELAY_MS,
): Promise<Response> {
  if (env['TARGET_DIAGNOSTICS'] !== 'enabled' || !PROBE.test(probe)) {
    return new Response(null, { status: 404, headers: HEADERS });
  }
  console.log(JSON.stringify({ event: `target_diag_${kind}`, probe }));
  if (kind === 'redirect') {
    return new Response(null, { status: 302, headers: { ...HEADERS, location: `/api/diagnostics/sink/${probe}` } });
  }
  if (kind === 'delay') await new Promise((resolve) => setTimeout(resolve, delayMs));
  // "sink" must never be requested by the redirect check; reaching it is the failure.
  return page(kind);
}
