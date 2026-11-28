// Creates a challenge with settings generated here. The RuleZero browser allowlist must never
// include it. It takes no settings and returns none.
import { handleCreateRandomChallenge } from '@/src/server/challenge/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleCreateRandomChallenge(request, process.env, Date.now());
}
