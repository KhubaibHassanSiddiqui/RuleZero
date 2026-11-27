// TEMPORARY Phase 0 deployment smoke. 404 unless SPIKE_TOKEN is set and runs are paused.
// Zero model calls, fixed owned target only. Remove before public release.
import { parseSpikeEnv } from '@/src/server/config/env';
import { runBrowserSpike } from '@/src/server/infrastructure/browser/spike';
import { isAuthorizedSpike } from '@/src/server/infrastructure/spike-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const SPIKE_DEADLINE_MS = 90_000;

export async function POST(request: Request): Promise<Response> {
  const spike = parseSpikeEnv(process.env);
  if (!spike || !isAuthorizedSpike(request.headers.get('authorization'), spike.token)) {
    return new Response(null, { status: 404 });
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(SPIKE_DEADLINE_MS)]);
  const report = await runBrowserSpike(spike.targetOrigin, signal);
  console.log(
    JSON.stringify({
      event: 'browser_spike',
      ok: report.ok,
      nodeVersion: report.nodeVersion,
      instanceRun: report.instanceRun,
      launchMs: report.launchMs,
      totalMs: report.totalMs,
      ...(report.ok ? {} : { code: report.code, stage: report.stage, errorName: report.errorName }),
    }),
  );
  return Response.json(report, { status: report.ok ? 200 : 502, headers: { 'cache-control': 'no-store' } });
}
