import { spikeQuote } from '@/src/server/spike-quote';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const { status, body } = spikeQuote(await request.text());
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}
