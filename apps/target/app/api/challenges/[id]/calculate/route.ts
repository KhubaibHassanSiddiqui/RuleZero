import { handleCalculate } from '@/src/server/challenge/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  return handleCalculate(request, id, process.env, Date.now());
}
