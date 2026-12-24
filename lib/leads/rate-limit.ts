import { redis, redisConfigured } from "./redis";

// Fixed-window limiter to blunt form spam. With Redis configured the count is
// shared by every serverless instance; without it, each instance counts on its own.
const hits = new Map<string, number[]>();

function memoryHit(key: string, windowMs: number, max: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) hits.clear();
  return recent.length > max;
}

export async function rateLimited(key: string, { windowMs = 10 * 60 * 1000, max = 5 } = {}) {
  if (redisConfigured()) {
    const bucket = `rl:${key}:${Math.floor(Date.now() / windowMs)}`;
    try {
      const [count] = await redis<number>(["INCR", bucket], ["EXPIRE", bucket, Math.ceil(windowMs / 1000)]);
      return count > max;
    } catch {
      // If Redis is down, fall through to the local limiter rather than block real people.
    }
  }
  return memoryHit(key, windowMs, max);
}

export function resetMemoryLimiter() {
  hits.clear();
}
