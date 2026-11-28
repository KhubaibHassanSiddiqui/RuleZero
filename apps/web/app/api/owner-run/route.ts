// TEMPORARY owner-only route for the one approved live run. 404 unless OWNER_RUN_ID and
// OWNER_RUN_TOKEN are set, runs are paused and the token is presented. Remove before release.
import { handleOwnerRun } from '@/src/server/infrastructure/owner-run/handler';
import { productionDependencies } from '@/src/server/infrastructure/owner-run/production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export function POST(request: Request): Promise<Response> {
  return handleOwnerRun(request, process.env, productionDependencies);
}
