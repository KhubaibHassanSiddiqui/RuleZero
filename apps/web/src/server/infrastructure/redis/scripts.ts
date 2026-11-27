// Atomic admission and call reservation (Phase 0 prototype of docs/06 operations 2, 4 and part of 5).
// Every check happens before the first write because Redis does not roll back a script.
// Settlement, run-envelope reservation and state fencing are Phase 4.

// KEYS: active, budget, paused
// ARGV: leaseToken, ttlMs, phase, envelopeCalls, phaseCallCap, globalCallCap
export const ADMIT_SCRIPT = `
if redis.call('GET', KEYS[3]) == '1' then return 'PAUSED' end
if redis.call('EXISTS', KEYS[1]) == 1 then return 'BUSY' end
local total = tonumber(redis.call('HGET', KEYS[2], 'calls_total') or '0')
local phase = tonumber(redis.call('HGET', KEYS[2], 'calls_' .. ARGV[3]) or '0')
local envelope = tonumber(ARGV[4])
if phase + envelope > tonumber(ARGV[5]) then return 'PHASE_CAP' end
if total + envelope > tonumber(ARGV[6]) then return 'GLOBAL_CAP' end
redis.call('SET', KEYS[1], ARGV[1], 'PX', tonumber(ARGV[2]))
return 'OK'
`;

// KEYS: active, budget, runCalls, rate, paused
// ARGV: leaseToken, reservationId, phase, runCallCap, phaseCallCap, globalCallCap,
//       costMicroUsd, phaseCostCap, globalCostCap, rpmCap, runTtlSeconds, rateMember
export const RESERVE_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
if redis.call('GET', KEYS[5]) == '1' then return 'PAUSED' end
if redis.call('HEXISTS', KEYS[3], ARGV[2]) == 1 then return 'DUPLICATE' end
if redis.call('HLEN', KEYS[3]) >= tonumber(ARGV[4]) then return 'RUN_CAP' end
local function counter(field) return tonumber(redis.call('HGET', KEYS[2], field) or '0') end
if counter('calls_' .. ARGV[3]) + 1 > tonumber(ARGV[5]) then return 'PHASE_CAP' end
if counter('calls_total') + 1 > tonumber(ARGV[6]) then return 'GLOBAL_CAP' end
local cost = tonumber(ARGV[7])
if counter('cost_' .. ARGV[3]) + cost > tonumber(ARGV[8]) then return 'PHASE_COST_CAP' end
if counter('cost_total') + cost > tonumber(ARGV[9]) then return 'GLOBAL_COST_CAP' end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[4], 0, now - 60000)
if redis.call('ZCARD', KEYS[4]) >= tonumber(ARGV[10]) then return 'RATE_LIMIT' end
redis.call('HINCRBY', KEYS[2], 'calls_total', 1)
redis.call('HINCRBY', KEYS[2], 'calls_' .. ARGV[3], 1)
redis.call('HINCRBY', KEYS[2], 'cost_total', ARGV[7])
redis.call('HINCRBY', KEYS[2], 'cost_' .. ARGV[3], ARGV[7])
redis.call('HSET', KEYS[3], ARGV[2], ARGV[7])
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[11]))
redis.call('ZADD', KEYS[4], now, ARGV[12])
redis.call('PEXPIRE', KEYS[4], 60000)
return 'OK'
`;

// KEYS: active  ARGV: leaseToken. Only the current owner may release the lease.
export const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
redis.call('DEL', KEYS[1])
return 'OK'
`;
