// TEMPORARY Phase 2 deployment check. Remove before public release.
import { handleDiagnostic } from '@/src/server/diagnostics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(_request: Request, context: { params: Promise<{ probe: string }> }): Promise<Response> {
  const { probe } = await context.params;
  return handleDiagnostic('delay', probe, process.env);
}
