// One manual comparison in a fresh browser. Its 90 s lease outlives this limit.
import { handleCompare } from '@/src/server/infrastructure/http/api';
import { productionDependencies } from '@/src/server/infrastructure/http/production';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  return handleCompare(process.env, productionDependencies)(request, id);
}
