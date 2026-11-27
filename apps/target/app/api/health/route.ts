import { parseTargetEnv } from '@/src/server/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(): Response {
  const env = parseTargetEnv(process.env);
  if (!env.ok) console.warn(JSON.stringify({ event: 'health_config_invalid', variables: env.invalid }));
  return Response.json(
    { status: env.ok ? 'ok' : 'unavailable' },
    { status: env.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
