// Owner-run: asks the gateway about THIS key and the two allowed models. GET requests to fixed
// information routes only; no completion or embedding request is ever sent.
// Raw responses can contain key material, account identifiers and provider settings, so only the
// allowlisted fields below are printed. The key travels only in the Authorization header.
import { ALIASES, gatewayConfig } from './common.mjs';

const { base, key } = gatewayConfig();
const root = base.replace(/\/v1$/, '');
const allowed = Object.values(ALIASES);
/** Token counts of each earlier smoke call, to cross-check reported rates against its cost header. */
const SMOKE_USAGE = { prompt: 25, completion: 16 };

async function get(url) {
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
      headers: { authorization: `Bearer ${key}` },
    });
    return { status: response.status, body: response.ok ? await response.json().catch(() => null) : null };
  } catch {
    return { status: 0, body: null };
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const date = (value) => (typeof value === 'string' && /^\d{4}-\d\d-\d\d[T ][0-9:.+Z-]{5,25}$/.test(value) ? value : undefined);
const shown = (value) => (value === undefined ? 'not reported' : String(value));

console.log('== this key (GET /key/info)');
const keyReply = await get(`${root}/key/info`);
const info = isObject(keyReply.body?.info) ? keyReply.body.info : undefined;
console.log(`status: ${keyReply.status}${info ? '' : '  (no key information available)'}`);
if (info) {
  console.log(`expires: ${info.expires === null ? 'no expiry set on the key' : shown(date(info.expires))}`);
  for (const field of ['rpm_limit', 'tpm_limit', 'max_parallel_requests']) {
    console.log(`${field}: ${info[field] === null ? 'none set on the key' : shown(number(info[field]))}`);
  }
  console.log(`budget_duration: ${/^\d{1,4}(s|m|h|d|mo)$/.test(info.budget_duration ?? '') ? info.budget_duration : 'none or not reported'}`);
  console.log(`budget_reset_at: ${shown(date(info.budget_reset_at))}`);
  const models = Array.isArray(info.models) ? allowed.filter((alias) => info.models.includes(alias)) : [];
  console.log(`allowed aliases listed on the key: ${models.join(', ') || 'none listed'}`);
  const spend = number(info.spend);
  const budget = number(info.max_budget);
  console.log(`PRIVATE spend (USD): ${shown(spend)}`);
  console.log(`PRIVATE max_budget (USD): ${shown(budget)}`);
  console.log(
    `PRIVATE remaining on this key (USD): ${spend !== undefined && budget !== undefined ? (budget - spend).toFixed(6) : 'unknown (a budget may be set at team or user level)'}`,
  );
}

/** Per-token USD to per-million USD, rounded UP to the six decimals the app's settings accept. */
const perMillion = (perToken) => (Math.ceil(perToken * 1e12 - 1e-3) / 1e6).toString();

function printPricing(entries, nameOf, pricingOf) {
  let found = 0;
  for (const entry of entries) {
    const alias = nameOf(entry);
    const pricing = pricingOf(entry);
    if (!allowed.includes(alias) || !isObject(pricing)) continue;
    // Only numeric fields whose names describe a cost or a token limit.
    const fields = Object.entries(pricing).filter(
      ([name, value]) => /^[a-z0-9_]{1,80}$/.test(name) && /cost|^max_(input_|output_)?tokens$/.test(name) && number(value) !== undefined,
    );
    if (fields.length === 0) continue;
    found += 1;
    console.log(`  ${alias}`);
    for (const [name, value] of fields) console.log(`    ${name}: ${value}`);
    const input = number(pricing.input_cost_per_token);
    const output = number(pricing.output_cost_per_token);
    if (input > 0 && output > 0) {
      console.log(`    => input USD per million: ${perMillion(input)}   output USD per million: ${perMillion(output)}`);
      console.log(
        `    => predicted cost of ${SMOKE_USAGE.prompt} input + ${SMOKE_USAGE.completion} output tokens (compare with your smoke header): ${(input * SMOKE_USAGE.prompt + output * SMOKE_USAGE.completion).toPrecision(6)}`,
      );
    } else {
      console.log('    => input/output token rates: not usable (missing or zero)');
    }
  }
  return found;
}

for (const [label, url, nameOf, pricingOf] of [
  ['GET /v1/model/info', `${base}/model/info`, (e) => e?.model_name, (e) => e?.model_info],
  ['GET /model/info', `${root}/model/info`, (e) => e?.model_name, (e) => e?.model_info],
  ['GET /model_group/info', `${root}/model_group/info`, (e) => e?.model_group, (e) => e],
]) {
  console.log(`\n== pricing (${label})`);
  const reply = await get(url);
  console.log(`status: ${reply.status}`);
  const entries = Array.isArray(reply.body?.data) ? reply.body.data : [];
  if (printPricing(entries, nameOf, pricingOf) === 0) console.log('  no pricing for the allowed aliases');
}

console.log('\nKeep lines marked PRIVATE to yourself. Do not commit any of this output.');
