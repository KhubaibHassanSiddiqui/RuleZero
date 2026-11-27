// TEMPORARY Phase 2 deployment checks. 404 unless SPIKE_TOKEN is set and runs are paused.
// Zero model calls. Remove before public release.
import { parseSpikeEnv } from '@/src/server/config/env';
import { BrowserFailure } from '@/src/server/domain/experiment/failures';
import { adapterDiagnosticSchema, runAdapterDiagnostic } from '@/src/server/infrastructure/browser/spike-adapter';
import { isAuthorizedSpike } from '@/src/server/infrastructure/spike-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const DEADLINE_MS = 90_000;
const MAX_BODY_CHARS = 16_384;
const HEADERS = { 'cache-control': 'no-store' };

const reply = (body: unknown, status: number): Response => Response.json(body, { status, headers: HEADERS });

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Malformed JSON is simply invalid input.
    return undefined;
  }
}

export async function POST(request: Request): Promise<Response> {
  const spike = parseSpikeEnv(process.env);
  if (!spike || !isAuthorizedSpike(request.headers.get('authorization'), spike.token)) {
    return new Response(null, { status: 404 });
  }
  const parsed = adapterDiagnosticSchema.safeParse(await readBody(request));
  if (!parsed.success) return reply({ code: 'INVALID_INPUT' }, 400);

  const startedAt = Date.now();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(DEADLINE_MS)]);
  const log = (outcome: string) => {
    // Action, outcome code and duration only: the request body holds a challenge URL.
    console.log(
      JSON.stringify({
        event: 'adapter_spike',
        action: parsed.data.action,
        outcome,
        totalMs: Date.now() - startedAt,
      }),
    );
  };
  try {
    const report = await runAdapterDiagnostic(
      parsed.data,
      spike.targetOrigin,
      Boolean(process.env['VERCEL_ENV']),
      signal,
    );
    log('completed');
    return reply(report, 200);
  } catch (error) {
    // Only typed codes leave: other error messages can contain the challenge URL.
    const code = error instanceof BrowserFailure ? error.code : 'INTERNAL';
    log(code);
    return reply({ code }, code === 'INVALID_TARGET' ? 400 : 502);
  }
}
