// Minimal Upstash Redis REST client (no SDK needed). Turns on when the env vars
// from the Vercel Marketplace Upstash integration (KV_REST_API_*) or from an
// Upstash console database (UPSTASH_REDIS_REST_*) are set.

type Command = (string | number)[];

function config() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

export function redisConfigured() {
  return config() !== null;
}

// Runs commands in one round trip. Throws if Redis is not configured or any command fails.
export async function redis<T = unknown>(...commands: Command[]): Promise<T[]> {
  const cfg = config();
  if (!cfg) throw new Error("Redis is not configured");
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(4000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Redis responded ${res.status}`);
  const out = (await res.json()) as { result?: T; error?: string }[];
  return out.map((r) => {
    if (r.error) throw new Error(`Redis: ${r.error}`);
    return r.result as T;
  });
}
