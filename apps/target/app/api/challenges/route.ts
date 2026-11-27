// Editor-only endpoint. The RuleZero browser allowlist must never include it.
import { handleCreateChallenge } from '@/src/server/challenge/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleCreateChallenge(request, process.env, Date.now());
}
