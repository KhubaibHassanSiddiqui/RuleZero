// Creates a queued run. No inference happens here.
import { handleCreateRun } from '@/src/server/infrastructure/http/api';
import { productionDependencies } from '@/src/server/infrastructure/http/production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleCreateRun(process.env, productionDependencies)(request);
}
