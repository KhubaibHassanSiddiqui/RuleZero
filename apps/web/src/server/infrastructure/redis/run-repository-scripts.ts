// Lua for the durable run state (docs/06). As in the ledger, every refusal is decided before the
// first write, and a script touches only the keys it is given. Admission and finalization are
// built from the ledger's own fragments, so money and calls are accounted in one place.
// No cjson: records are stored as the strings the server sent. Every field a script reads with
// HMGET is written when the run is created (or checked against a string), because a missing one is
// `false` on Redis but not in every emulation.
import {
  ADMIT_LEDGER_CHECKS,
  ADMIT_LEDGER_WRITES,
  ADMIT_PAUSE_CHECK,
  FINALIZE_LEDGER_CHECKS,
  FINALIZE_LEDGER_WRITES,
} from './run-ledger-scripts';

const NEWLINE = '\n';
const script = (...parts: string[]) => parts.join(NEWLINE);

const IS_ACTIVE = `
local function active(status)
  return status == 'DISCOVERING' or status == 'COLLECTING' or status == 'INFERRING'
    or status == 'CHALLENGING' or status == 'VERIFYING'
end
`;

const IS_TERMINAL = `
local function terminal(status)
  return status == 'COMPLETE' or status == 'PARTIAL' or status == 'FAILED' or status == 'CANCELLED'
end
`;

// Expects locals ownerKey, globalKey and the numbers ownerLimit, globalLimit, window.
// Returns before any write when either limit is reached.
const RATE_BODY = `
if tonumber(redis.call('GET', ownerKey) or '0') >= ownerLimit then return RATE_REPLY end
if tonumber(redis.call('GET', globalKey) or '0') >= globalLimit then return RATE_REPLY end
if redis.call('INCR', ownerKey) == 1 then redis.call('EXPIRE', ownerKey, window) end
if redis.call('INCR', globalKey) == 1 then redis.call('EXPIRE', globalKey, window) end
`;

const rateBlock = (reply: string) => RATE_BODY.replaceAll('RATE_REPLY', reply);

// KEYS: rateOwner, rateGlobal  ARGV: ownerLimit, globalLimit, windowSeconds
export const RATE_SCRIPT = script(
  `local ownerKey, globalKey = KEYS[1], KEYS[2]
local ownerLimit, globalLimit, window = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])`,
  rateBlock("'RATE_LIMIT'"),
  "return 'OK'",
);

// Reads one counter and writes nothing: whether it still has room.
// KEYS: rateOwner  ARGV: ownerLimit
export const RATE_AVAILABLE_SCRIPT = `
if tonumber(redis.call('GET', KEYS[1]) or '0') >= tonumber(ARGV[1]) then return 'RATE_LIMIT' end
return 'OK'
`;

// KEYS: idem, queue, doc, rateOwner, rateGlobal
// ARGV: runId, requestHash, ttlSeconds, ownerLimit, globalLimit, windowSeconds, then doc field pairs
export const CREATE_SCRIPT = script(
  `local previous = redis.call('GET', KEYS[1])
if previous then
  local split = string.find(previous, '|', 1, true)
  if string.sub(previous, 1, split - 1) == ARGV[2] then return 'REPLAY:' .. string.sub(previous, split + 1) end
  return 'CONFLICT'
end
local queued = redis.call('GET', KEYS[2])
if queued then return 'OWNER_BUSY:' .. queued end
if redis.call('EXISTS', KEYS[3]) == 1 then return 'CONFLICT' end
local ownerKey, globalKey = KEYS[4], KEYS[5]
local ownerLimit, globalLimit, window = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6])`,
  rateBlock("'RATE_LIMIT'"),
  `local time = redis.call('TIME')
local fields = {'createdMs', string.format('%.0f', tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000))}
for i = 7, #ARGV do fields[#fields + 1] = ARGV[i] end
redis.call('HSET', KEYS[3], unpack(fields))
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[3]))
redis.call('SET', KEYS[1], ARGV[2] .. '|' .. ARGV[1], 'EX', tonumber(ARGV[3]))
redis.call('SET', KEYS[2], ARGV[1], 'EX', tonumber(ARGV[3]))
return 'CREATED'`,
);

// KEYS: the five ledger admission keys, then doc, idem, queue
// ARGV: the thirteen ledger admission values, then ownerHash, targetAttemptCap, runTargetAttempts,
//       nowIso, retentionSeconds, minSecondsAfterAdmission, limitsJson
export const ADMIT_EXECUTION_SCRIPT = script(
  ADMIT_PAUSE_CHECK,
  // Ownership and state come first, so that a repeated execute is never reported as merely busy.
  `local doc = redis.call('HMGET', KEYS[6], 'owner', 'status', 'createdMs')
if doc[1] ~= ARGV[14] then return 'NOT_FOUND' end
if doc[2] ~= 'QUEUED' then return 'NOT_QUEUED' end`,
  ADMIT_LEDGER_CHECKS,
  `if counter('targets_total') + tonumber(ARGV[16]) > tonumber(ARGV[15]) then return 'TARGET_CAP' end`,
  ADMIT_LEDGER_WRITES,
  `redis.call('HSET', KEYS[6], 'status', 'DISCOVERING', 'identity', identity, 'phase', ARGV[3],
  'updatedAt', ARGV[17], 'limits', ARGV[20])
local keep = math.floor((tonumber(doc[3]) + tonumber(ARGV[18]) * 1000 - now) / 1000)
if keep < tonumber(ARGV[19]) then keep = tonumber(ARGV[19]) end
redis.call('EXPIRE', KEYS[6], keep)
redis.call('EXPIRE', KEYS[7], keep)
redis.call('EXPIRE', KEYS[8], keep)
return 'OK:' .. string.format('%d', fence)`,
);

// KEYS: active, doc, events, attempts, candidates, calls
// ARGV: identity, expectedRev, freezeHash or '', freezeModel or '', maxEvents, maxEventBytes,
//       maxAttempts, maxCandidates, firstSeq, addedBytes, nEvents, nAttempts, nCandidates,
//       nPatch, nPrivate, then events, attempts, candidates, doc field pairs, private cost pairs
export const APPEND_SCRIPT = script(
  IS_ACTIVE,
  `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
local doc = redis.call('HMGET', KEYS[2], 'identity', 'status', 'rev', 'latestSeq', 'eventBytes', 'cancel', 'modelHash')
if doc[1] ~= ARGV[1] then return 'LEASE_LOST' end
if not active(doc[2]) then return 'RUN_CLOSED' end
local cancel = '0'
if doc[6] == '1' then cancel = '1' end
local rev = tonumber(doc[3] or '0')
local expected = tonumber(ARGV[2])
-- Only the lease holder writes, so this is its own batch, resent after a lost reply.
if rev == expected + 1 then return 'OK:' .. cancel end
if rev ~= expected then return 'CONFLICT' end
if ARGV[3] ~= '' and doc[7] ~= '' then return 'ALREADY_FROZEN' end
local seq = tonumber(doc[4] or '0')
local bytes = tonumber(doc[5] or '0')
local nEvents, nAttempts, nCandidates = tonumber(ARGV[11]), tonumber(ARGV[12]), tonumber(ARGV[13])
local nPatch, nPrivate = tonumber(ARGV[14]), tonumber(ARGV[15])
if nEvents > 0 and tonumber(ARGV[9]) ~= seq + 1 then return 'CONFLICT' end
if seq + nEvents > tonumber(ARGV[5]) or bytes + tonumber(ARGV[10]) > tonumber(ARGV[6]) then return 'TOO_LARGE' end
if nAttempts > 0 and redis.call('LLEN', KEYS[4]) + nAttempts > tonumber(ARGV[7]) then return 'TOO_LARGE' end
if nCandidates > 0 and redis.call('LLEN', KEYS[5]) + nCandidates > tonumber(ARGV[8]) then return 'TOO_LARGE' end
local cursor = 16
local ttl = redis.call('TTL', KEYS[2])
local function push(key, count)
  if count == 0 then return end
  local values = {}
  for i = 1, count do values[i] = ARGV[cursor + i - 1] end
  cursor = cursor + count
  if redis.call('RPUSH', key, unpack(values)) == count and ttl > 0 then redis.call('EXPIRE', key, ttl) end
end
push(KEYS[3], nEvents)
push(KEYS[4], nAttempts)
push(KEYS[5], nCandidates)
local fields = {'rev', string.format('%d', rev + 1), 'latestSeq', string.format('%d', seq + nEvents),
  'eventBytes', string.format('%.0f', bytes + tonumber(ARGV[10]))}
for i = 1, nPatch do fields[#fields + 1] = ARGV[cursor + i - 1] end
cursor = cursor + nPatch
if ARGV[3] ~= '' then
  fields[#fields + 1] = 'modelHash'
  fields[#fields + 1] = ARGV[3]
  fields[#fields + 1] = 'model'
  fields[#fields + 1] = ARGV[4]
end
redis.call('HSET', KEYS[2], unpack(fields))
if nPrivate > 0 and redis.call('EXISTS', KEYS[6]) == 1 then
  local private = {}
  for i = 1, nPrivate do private[i] = ARGV[cursor + i - 1] end
  redis.call('HSET', KEYS[6], unpack(private))
end
return 'OK:' .. cancel`,
);

// KEYS: active, paused, doc, run, budget
// ARGV: identity, budgetPhase, runAttemptCap, globalAttemptCap
export const CHARGE_TARGET_SCRIPT = script(
  IS_ACTIVE,
  `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
if redis.call('GET', KEYS[2]) == '1' then return 'PAUSED' end
local doc = redis.call('HMGET', KEYS[3], 'identity', 'status', 'cancel', 'targetAttempts')
if doc[1] ~= ARGV[1] then return 'LEASE_LOST' end
if not active(doc[2]) then return 'RUN_CLOSED' end
if doc[3] == '1' then return 'CANCELLED' end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
if now >= tonumber(redis.call('HGET', KEYS[4], 'deadline_ms') or '0') then return 'DEADLINE' end
if tonumber(doc[4] or '0') + 1 > tonumber(ARGV[3]) then return 'RUN_CAP' end
if tonumber(redis.call('HGET', KEYS[5], 'targets_total') or '0') + 1 > tonumber(ARGV[4]) then return 'TARGET_CAP' end
redis.call('HINCRBY', KEYS[3], 'targetAttempts', 1)
redis.call('HINCRBY', KEYS[5], 'targets_total', 1)
redis.call('HINCRBY', KEYS[5], 'targets_' .. ARGV[2], 1)
return 'OK'`,
);

// KEYS: active, doc  ARGV: identity
export const CONTROL_SCRIPT = `
local cancel = redis.call('HGET', KEYS[2], 'cancel')
local held = redis.call('GET', KEYS[1]) == ARGV[1]
return (cancel == '1' and '1' or '0') .. ':' .. (held and '1' or '0')
`;

// KEYS: doc, run, events, queue
// ARGV: ownerHash, runId, nowIso, then the two events that end a run which never started
export const CANCEL_EXECUTION_SCRIPT = script(
  IS_TERMINAL,
  `local doc = redis.call('HMGET', KEYS[1], 'owner', 'status')
if doc[1] ~= ARGV[1] then return 'NOT_FOUND' end
if terminal(doc[2]) then return 'TERMINAL:' .. doc[2] end
if doc[2] == 'QUEUED' then
  redis.call('HSET', KEYS[1], 'status', 'CANCELLED', 'cancel', '1', 'errorCode', 'CANCELLED',
    'endedAt', ARGV[3], 'updatedAt', ARGV[3], 'latestSeq', '2')
  redis.call('RPUSH', KEYS[3], ARGV[4], ARGV[5])
  local ttl = redis.call('TTL', KEYS[1])
  if ttl > 0 then redis.call('EXPIRE', KEYS[3], ttl) end
  if redis.call('GET', KEYS[4]) == ARGV[2] then redis.call('DEL', KEYS[4]) end
  return 'ENDED:CANCELLED'
end
redis.call('HSET', KEYS[1], 'cancel', '1', 'updatedAt', ARGV[3])
-- The ledger's own flag, which refuses every later paid reservation.
if redis.call('EXISTS', KEYS[2]) == 1 then redis.call('HSET', KEYS[2], 'cancelled', '1') end
return 'REQUESTED:' .. doc[2]`,
);

// KEYS: active, run, budget, doc, events, report, queue
// ARGV: identity, nowIso, runId, firstSeq, report, computedStatus, computedError, cancelledError,
//       computedEvent1, computedEvent2, cancelledEvent1, cancelledEvent2, then doc field pairs
export const FINALIZE_EXECUTION_SCRIPT = script(
  IS_ACTIVE,
  FINALIZE_LEDGER_CHECKS,
  `local doc = redis.call('HMGET', KEYS[4], 'identity', 'status', 'latestSeq', 'cancel')
if doc[1] ~= ARGV[1] then return 'LEASE_LOST' end
if not active(doc[2]) then return 'RUN_CLOSED' end
local seq = tonumber(doc[3] or '0')
if tonumber(ARGV[4]) ~= seq + 1 then return 'SEQUENCE:' .. string.format('%d', seq) end
local status, errorCode, first, second = ARGV[6], ARGV[7], ARGV[9], ARGV[10]
-- A cancel accepted before this point decides how the run ends.
if doc[4] == '1' then status, errorCode, first, second = 'CANCELLED', ARGV[8], ARGV[11], ARGV[12] end
if status == 'COMPLETE' and doc[2] ~= 'VERIFYING' then return 'BAD_TRANSITION' end`,
  FINALIZE_LEDGER_WRITES,
  `local fields = {'status', status, 'errorCode', errorCode, 'endedAt', ARGV[2], 'updatedAt', ARGV[2],
  'latestSeq', string.format('%d', seq + 2)}
for i = 13, #ARGV do fields[#fields + 1] = ARGV[i] end
redis.call('HSET', KEYS[4], unpack(fields))
local ttl = redis.call('TTL', KEYS[4])
if redis.call('RPUSH', KEYS[5], first, second) == 2 and ttl > 0 then redis.call('EXPIRE', KEYS[5], ttl) end
if ttl > 0 then redis.call('SET', KEYS[6], ARGV[5], 'EX', ttl) end
if redis.call('GET', KEYS[7]) == ARGV[3] then redis.call('DEL', KEYS[7]) end
return 'OK:' .. status`,
);

// For a run whose invocation is gone. It releases no budget: whatever was admitted stays charged.
// KEYS: active, doc, run, events, queue
// ARGV: ownerHash, runId, nowIso, firstSeq, limitationsJson,
//       cancelledEvent1, cancelledEvent2, partialEvent1, partialEvent2, failedEvent1, failedEvent2
export const RECONCILE_SCRIPT = script(
  IS_ACTIVE,
  `local doc = redis.call('HMGET', KEYS[2], 'owner', 'status', 'identity', 'latestSeq', 'cancel', 'validTraining')
if doc[1] ~= ARGV[1] or not active(doc[2]) then return 'NOT_ACTIVE' end
if redis.call('GET', KEYS[1]) == doc[3] then return 'LIVE' end
local seq = tonumber(doc[4] or '0')
if tonumber(ARGV[4]) ~= seq + 1 then return 'SEQUENCE:' .. string.format('%d', seq) end
local status, at = 'FAILED', 10
if doc[5] == '1' then status, at = 'CANCELLED', 6
elseif tonumber(doc[6] or '0') > 0 then status, at = 'PARTIAL', 8 end
local fields = {'status', status, 'errorCode', 'INTERRUPTED', 'endedAt', ARGV[3], 'updatedAt', ARGV[3],
  'latestSeq', string.format('%d', seq + 2), 'limitations', ARGV[5]}
-- A call may have been in flight: the count is the ledger's, and token totals are unknown.
local calls = redis.call('HGET', KEYS[3], 'used_calls')
if calls and tonumber(calls) > 0 then
  fields[#fields + 1] = 'usage'
  fields[#fields + 1] = '{"calls":' .. string.format('%d', tonumber(calls))
    .. ',"inputTokens":null,"outputTokens":null,"totalTokens":null,"costMicrousd":null,"costSource":"unknown"}'
end
redis.call('HSET', KEYS[2], unpack(fields))
local ttl = redis.call('TTL', KEYS[2])
if redis.call('RPUSH', KEYS[4], ARGV[at], ARGV[at + 1]) == 2 and ttl > 0 then redis.call('EXPIRE', KEYS[4], ttl) end
if redis.call('GET', KEYS[5]) == ARGV[2] then redis.call('DEL', KEYS[5]) end
return 'RECONCILED:' .. status`,
);

// One atomic, owner-checked read. A missing run and another owner's run look the same.
// KEYS: rateOwner, rateGlobal, doc, active, events, attempts, candidates, manual, report
// ARGV: ownerHash, ownerLimit or 0 for no limit, globalLimit, windowSeconds,
//       mode (RUN, PAGE or EVIDENCE), firstEventIndex, pageSize
export const READ_SCRIPT = script(
  `local ownerKey, globalKey = KEYS[1], KEYS[2]
local ownerLimit, globalLimit, window = tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
if ownerLimit > 0 then`,
  rateBlock("{'RATE_LIMIT'}"),
  `end
local fields = redis.call('HGETALL', KEYS[3])
local owner, identity = nil, nil
for i = 1, #fields, 2 do
  if fields[i] == 'owner' then owner = fields[i + 1] end
  if fields[i] == 'identity' then identity = fields[i + 1] end
end
if owner ~= ARGV[1] then return {'NOT_FOUND'} end
local held = '0'
if identity and redis.call('GET', KEYS[4]) == identity then held = '1' end
if ARGV[5] == 'RUN' then return {'OK', held, fields} end
if ARGV[5] == 'PAGE' then
  local first = tonumber(ARGV[6])
  return {'OK', held, fields, redis.call('LRANGE', KEYS[5], first, first + tonumber(ARGV[7]) - 1)}
end
return {'OK', held, fields, redis.call('LRANGE', KEYS[5], 0, -1), redis.call('LRANGE', KEYS[6], 0, -1),
  redis.call('LRANGE', KEYS[7], 0, -1), redis.call('LRANGE', KEYS[8], 0, -1), redis.call('GET', KEYS[9]) or ''}`,
);

// Takes the one browser lock and counts the comparison and its submission before either happens.
// KEYS: active, paused, doc, budget, fence
// ARGV: ownerHash, token, leaseTtlMs, maxManual, globalAttemptCap
export const COMPARE_BEGIN_SCRIPT = script(
  IS_TERMINAL,
  `local doc = redis.call('HMGET', KEYS[3], 'owner', 'status', 'modelHash', 'manualUsed')
if doc[1] ~= ARGV[1] then return 'NOT_FOUND' end
if not terminal(doc[2]) then return 'NOT_TERMINAL' end
if doc[3] == '' then return 'NO_MODEL' end
if redis.call('GET', KEYS[2]) == '1' then return 'PAUSED' end
if tonumber(doc[4] or '0') >= tonumber(ARGV[4]) then return 'QUOTA' end
if redis.call('EXISTS', KEYS[1]) == 1 then return 'BUSY' end
if tonumber(redis.call('HGET', KEYS[4], 'targets_total') or '0') + 1 > tonumber(ARGV[5]) then return 'TARGET_CAP' end
local identity = string.format('%d|compare|%s', redis.call('INCR', KEYS[5]), ARGV[2])
redis.call('SET', KEYS[1], identity, 'PX', tonumber(ARGV[3]))
redis.call('HINCRBY', KEYS[3], 'manualUsed', 1)
redis.call('HINCRBY', KEYS[4], 'targets_total', 1)
redis.call('HINCRBY', KEYS[4], 'targets_manual', 1)
return 'OK:' .. identity`,
);

// KEYS: active, doc, manual  ARGV: identity, row or '', nowIso
export const COMPARE_END_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'LEASE_LOST' end
if ARGV[2] ~= '' and redis.call('EXISTS', KEYS[2]) == 1 then
  local ttl = redis.call('TTL', KEYS[2])
  if redis.call('RPUSH', KEYS[3], ARGV[2]) == 1 and ttl > 0 then redis.call('EXPIRE', KEYS[3], ttl) end
  redis.call('HSET', KEYS[2], 'updatedAt', ARGV[3])
end
redis.call('DEL', KEYS[1])
return 'OK'
`;
