// Anonymous owner session. No login and no account.
import { handleSession } from '@/src/server/infrastructure/http/api';
import { productionDependencies } from '@/src/server/infrastructure/http/production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleSession(process.env, productionDependencies)(request);
}
