// Remove expired admissions, check capacity and insert in one Redis operation.
// Only admitted requests are stored; denials do not refresh expiration.
export const rateLimitScript = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  -- If an allowance was decreased, enough old entries must expire first.
  local next = redis.call('ZRANGE', key, count - limit, count - limit, 'WITHSCORES')
  return {0, math.max(1, tonumber(next[2]) + window - now)}
end

redis.call('ZADD', key, now, ARGV[3])
redis.call('PEXPIRE', key, window)
return {1, 0}
`;
