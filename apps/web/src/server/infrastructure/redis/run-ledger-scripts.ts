// Lua for the paid run ledger. Redis does not roll a script back, so every refusal is decided
// before the first write. Scripts touch only the keys they are given, which is what lets a test
// namespace exercise them without reaching contest counters.
//
// Accounting: admission charges the whole run envelope to the contest counters. A reservation draws
// from that envelope. Only `finalize` by the live lease holder gives back the part that was never
// reserved, so a crash, an expired lease or a lost reply leaves the envelope charged.

// Admission is assembled from fragments, so that the API's admission (run-repository-scripts.ts)
// charges through exactly these lines and no second ledger exists.
//
// Common to both: KEYS: active, budget, paused, fence, run
// ARGV: runId, leaseToken, phase, ttlMs, durationMs, envCalls, envTokens, envCostMicroUsd,
//       phaseCallCap, globalCallCap, phaseCostCap, globalCostCap, recordTtlSeconds
export const ADMIT_PAUSE_CHECK = `
if redis.call('GET', KEYS[3]) == '1' then return 'PAUSED' end
`;

export const ADMIT_LEDGER_CHECKS = `
if redis.call('EXISTS', KEYS[5]) == 1 then return 'DUPLICATE' end
if redis.call('EXISTS', KEYS[1]) == 1 then return 'BUSY' end
local function counter(field) return tonumber(redis.call('HGET', KEYS[2], field) or '0') end
local calls = tonumber(ARGV[6])
local cost = tonumber(ARGV[8])
if counter('calls_' .. ARGV[3]) + calls > tonumber(ARGV[9]) then return 'PHASE_CAP' end
if counter('calls_total') + calls > tonumber(ARGV[10]) then return 'GLOBAL_CAP' end
if counter('cost_' .. ARGV[3]) + cost > tonumber(ARGV[11]) then return 'PHASE_COST_CAP' end
if counter('cost_total') + cost > tonumber(ARGV[12]) then return 'GLOBAL_COST_CAP' end
`;

export const ADMIT_LEDGER_WRITES = `
local fence = redis.call('INCR', KEYS[4])
local identity = string.format('%d|%s|%s', fence, ARGV[1], ARGV[2])
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('HINCRBY', KEYS[2], 'calls_total', ARGV[6])
redis.call('HINCRBY', KEYS[2], 'calls_' .. ARGV[3], ARGV[6])
redis.call('HINCRBY', KEYS[2], 'cost_total', ARGV[8])
redis.call('HINCRBY', KEYS[2], 'cost_' .. ARGV[3], ARGV[8])
redis.call('HSET', KEYS[5],
  'identity', identity, 'phase', ARGV[3], 'state', 'OPEN',
  'deadline_ms', string.format('%.0f', now + tonumber(ARGV[5])),
  'env_calls', ARGV[6], 'env_tokens', ARGV[7], 'env_cost', ARGV[8],
  'used_calls', '0', 'used_cost', '0', 'tokens', '0')
redis.call('EXPIRE', KEYS[5], tonumber(ARGV[13]))
redis.call('SET', KEYS[1], identity, 'PX', tonumber(ARGV[4]))
`;

// KEYS: active, budget, paused, fence, run, [claim: only for a one-time admission]
// The claim never expires, so it outlives the run record. Only a successful admission writes it:
// a refused one leaves the approval usable.
export const ADMIT_RUN_SCRIPT = [
  ADMIT_PAUSE_CHECK,
  `if KEYS[6] and redis.call('EXISTS', KEYS[6]) == 1 then return 'APPROVAL_USED' end`,
  ADMIT_LEDGER_CHECKS,
  ADMIT_LEDGER_WRITES,
  `if KEYS[6] then redis.call('SET', KEYS[6], identity) end
return 'OK:' .. string.format('%d', fence)`,
].join('\n');

// KEYS: active, budget, paused, run, calls, rate
// ARGV: identity, reservationId, costMicroUsd, tokenBound, rpmCap, phaseCallCap, globalCallCap,
//       phaseCostCap, globalCostCap, rateMember
// The phase and the run limits are read from the admitted record, never from the caller.
export const RESERVE_CALL_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
if redis.call('GET', KEYS[3]) == '1' then return 'PAUSED' end
local function field(name) return redis.call('HGET', KEYS[4], name) end
local function number(name) return tonumber(field(name) or '0') end
if field('identity') ~= ARGV[1] then return 'LEASE_LOST' end
if field('state') ~= 'OPEN' then return 'RUN_CLOSED' end
if field('cancelled') == '1' then return 'CANCELLED' end
if field('halted') == '1' then return 'RUN_HALTED' end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
if now >= number('deadline_ms') then return 'DEADLINE' end
if redis.call('HEXISTS', KEYS[5], ARGV[2] .. ':state') == 1 then return 'DUPLICATE' end
if number('used_calls') + 1 > number('env_calls') then return 'RUN_CAP' end
if number('tokens') + tonumber(ARGV[4]) > number('env_tokens') then return 'TOKEN_CAP' end
if number('used_cost') + tonumber(ARGV[3]) > number('env_cost') then return 'RUN_COST_CAP' end
local phase = field('phase')
local function counter(name) return tonumber(redis.call('HGET', KEYS[2], name) or '0') end
if counter('calls_' .. phase) > tonumber(ARGV[6]) then return 'PHASE_CAP' end
if counter('calls_total') > tonumber(ARGV[7]) then return 'GLOBAL_CAP' end
if counter('cost_' .. phase) > tonumber(ARGV[8]) then return 'PHASE_COST_CAP' end
if counter('cost_total') > tonumber(ARGV[9]) then return 'GLOBAL_COST_CAP' end
redis.call('ZREMRANGEBYSCORE', KEYS[6], 0, now - 60000)
if redis.call('ZCARD', KEYS[6]) >= tonumber(ARGV[5]) then return 'RATE_LIMIT' end
redis.call('HINCRBY', KEYS[4], 'used_calls', 1)
redis.call('HINCRBY', KEYS[4], 'used_cost', ARGV[3])
redis.call('HINCRBY', KEYS[4], 'tokens', ARGV[4])
redis.call('HSET', KEYS[5], ARGV[2] .. ':state', 'OPEN', ARGV[2] .. ':tokens', ARGV[4], ARGV[2] .. ':cost', ARGV[3])
local ttl = redis.call('TTL', KEYS[4])
if ttl > 0 then redis.call('EXPIRE', KEYS[5], ttl) end
redis.call('ZADD', KEYS[6], now, ARGV[10])
redis.call('PEXPIRE', KEYS[6], 60000)
return 'OK'
`;

// KEYS: run, calls, budget, paused
// ARGV: identity, reservationId, totalTokens or '', costMicroUsd or ''
// Does not require the live lease: it records what an already charged call used.
export const SETTLE_CALL_SCRIPT = `
if redis.call('HGET', KEYS[1], 'identity') ~= ARGV[1] then return 'LEASE_LOST' end
local state = redis.call('HGET', KEYS[2], ARGV[2] .. ':state')
if not state then return 'UNKNOWN_RESERVATION' end
if state ~= 'OPEN' then return 'DUPLICATE' end
local outcome = 'OK'
if ARGV[3] ~= '' then
  local delta = tonumber(ARGV[3]) - tonumber(redis.call('HGET', KEYS[2], ARGV[2] .. ':tokens'))
  redis.call('HINCRBY', KEYS[1], 'tokens', string.format('%.0f', delta))
  if delta > 0 then
    redis.call('HSET', KEYS[1], 'halted', '1')
    outcome = 'OVERAGE'
  end
end
if ARGV[4] ~= '' then
  local excess = tonumber(ARGV[4]) - tonumber(redis.call('HGET', KEYS[2], ARGV[2] .. ':cost'))
  if excess > 0 then
    local amount = string.format('%.0f', excess)
    local phase = redis.call('HGET', KEYS[1], 'phase')
    redis.call('HINCRBY', KEYS[1], 'used_cost', amount)
    redis.call('HINCRBY', KEYS[1], 'env_cost', amount)
    redis.call('HINCRBY', KEYS[3], 'cost_total', amount)
    redis.call('HINCRBY', KEYS[3], 'cost_' .. phase, amount)
    redis.call('HSET', KEYS[1], 'halted', '1')
    -- Above the reserved cost the accounting can no longer be trusted: stop every new call.
    redis.call('SET', KEYS[4], '1')
    outcome = 'OVERAGE'
  end
end
if ARGV[3] == '' then
  redis.call('HSET', KEYS[2], ARGV[2] .. ':state', 'UNKNOWN')
else
  redis.call('HSET', KEYS[2], ARGV[2] .. ':state', 'SETTLED')
end
return outcome
`;

// KEYS: run
export const CANCEL_RUN_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 'UNKNOWN_RUN' end
redis.call('HSET', KEYS[1], 'cancelled', '1')
return 'OK'
`;

// Common to both finalizations: KEYS[1..3]: active, run, budget  ARGV[1]: identity
export const FINALIZE_LEDGER_CHECKS = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
if redis.call('HGET', KEYS[2], 'identity') ~= ARGV[1] then return 'LEASE_LOST' end
if redis.call('HGET', KEYS[2], 'state') ~= 'OPEN' then return 'RUN_CLOSED' end
`;

export const FINALIZE_LEDGER_WRITES = `
local function number(name) return tonumber(redis.call('HGET', KEYS[2], name) or '0') end
local phase = redis.call('HGET', KEYS[2], 'phase')
local calls = number('env_calls') - number('used_calls')
if calls > 0 then
  local amount = string.format('%.0f', -calls)
  redis.call('HINCRBY', KEYS[3], 'calls_total', amount)
  redis.call('HINCRBY', KEYS[3], 'calls_' .. phase, amount)
end
local cost = number('env_cost') - number('used_cost')
if cost > 0 then
  local amount = string.format('%.0f', -cost)
  redis.call('HINCRBY', KEYS[3], 'cost_total', amount)
  redis.call('HINCRBY', KEYS[3], 'cost_' .. phase, amount)
end
redis.call('HSET', KEYS[2], 'state', 'CLOSED')
redis.call('DEL', KEYS[1])
`;

export const FINALIZE_RUN_SCRIPT = [FINALIZE_LEDGER_CHECKS, FINALIZE_LEDGER_WRITES, "return 'OK'"].join('\n');
