// The one held invocation that executes a queued run (docs/14). The application deadline is 180 s
// and the lease 360 s; this limit must stay between them.
import { handleExecute } from '@/src/server/infrastructure/http/api';
import { productionDependencies } from '@/src/server/infrastructure/http/production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  return handleExecute(process.env, productionDependencies)(request, id);
}
