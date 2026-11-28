// Asks LegacyMart for a random challenge. Starts nothing.
import { handleCreateChallenge } from '@/src/server/infrastructure/http/api';
import { productionDependencies } from '@/src/server/infrastructure/http/production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleCreateChallenge(process.env, productionDependencies)(request);
}
