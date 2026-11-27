// Owner-run PAID smoke: exactly one small completion per invocation, never retried.
// The durable ledger is not connected to this script: record the printed usage as imported
// development spend before any paid workflow (docs/13).
import { ALIASES, call, fail } from './common.mjs';

const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirmed = args.includes('--confirm-paid');
const model = args.find((arg) => arg === 'haiku' || arg === 'sonnet');
if (!confirmed || !model) fail('usage: pnpm smoke:gateway <haiku|sonnet> --confirm-paid   (this spends gateway budget)');

// Asks for more text than the cap allows, to observe whether max_tokens is enforced.
const MAX_TOKENS = 16;
const startedAt = Date.now();
const response = await call('/chat/completions', {
  method: 'POST',
  body: JSON.stringify({
    model: ALIASES[model],
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: 'Count from 1 to 100, separated by spaces.' }],
  }),
});
console.log(`status: ${response.status}  durationMs: ${Date.now() - startedAt}`);
// Numeric cost headers only, to check what the gateway actually reports.
for (const [name, value] of response.headers) {
  if (/cost|spend|ratelimit-remaining-requests/i.test(name) && /^[\d.eE+-]{1,32}$/.test(value)) console.log(`header ${name}: ${value}`);
}
if (!response.ok) fail('non-success response. The call may still be billed; check the gateway before retrying.');

const body = await response.json().catch(() => null);
const choice = body?.choices?.[0];
if (!choice) fail('unexpected response shape.');
console.log(`alias requested: ${ALIASES[model]}  model reported: ${String(body.model ?? 'unknown').slice(0, 100)}`);
console.log(`finish_reason: ${String(choice.finish_reason ?? 'unknown').slice(0, 40)}`);
console.log(`response characters: ${String(choice.message?.content ?? '').length}`);
const usage = body.usage;
console.log(`usage: ${usage ? JSON.stringify(usage, (key, value) => (typeof value === 'string' ? undefined : value)) : 'unknown'}`);
const completion = usage?.completion_tokens;
console.log(`max_tokens=${MAX_TOKENS} respected: ${typeof completion === 'number' ? completion <= MAX_TOKENS : 'unknown'}`);
