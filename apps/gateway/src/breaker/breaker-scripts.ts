// All transitions use Redis time and execute atomically against one hash.
export const circuitScript = `
local key = KEYS[1]
local action = ARGV[1]
local fresh = ARGV[2]
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local cooldown = tonumber(ARGV[6])
local lease = tonumber(ARGV[7])
local threshold = tonumber(ARGV[8])

if action == 'acquire' then
  if redis.call('EXISTS', key) == 0 then
    redis.call('HSET', key, 'state', 'closed', 'epoch', fresh, 'failures', 0)
  end
  local epoch = redis.call('HGET', key, 'epoch')
  local state = redis.call('HGET', key, 'state')
  if state == 'closed' then return {epoch, ''} end
  local untilTime = tonumber(redis.call('HGET', key, 'until') or '0')
  if untilTime > now then return {} end
  redis.call('HSET', key, 'state', 'half_open', 'probe', fresh, 'until', now + lease)
  return {epoch, fresh}
end

local epoch = ARGV[3]
local probe = ARGV[4]
local outcome = ARGV[5]
if redis.call('HGET', key, 'epoch') ~= epoch then return 0 end
local state = redis.call('HGET', key, 'state')
if probe ~= '' then
  if state ~= 'half_open' or redis.call('HGET', key, 'probe') ~= probe then return 0 end
  if tonumber(redis.call('HGET', key, 'until') or '0') <= now then return 0 end
  if outcome == 'success' then
    redis.call('HSET', key, 'state', 'closed', 'epoch', fresh, 'failures', 0, 'probe', '', 'until', 0)
  else
    redis.call('HSET', key, 'state', 'open', 'epoch', fresh, 'probe', '', 'until', now + cooldown)
  end
  return 1
end
if state ~= 'closed' then return 0 end
if outcome == 'success' then
  redis.call('HSET', key, 'failures', 0)
elseif outcome == 'failure' then
  local failures = redis.call('HINCRBY', key, 'failures', 1)
  if failures >= threshold then
    redis.call('HSET', key, 'state', 'open', 'epoch', fresh, 'until', now + cooldown)
  end
end
return 1
`;
