import { createHmac } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { redis, redisConfigured } from "./redis";
import type { Lead } from "./schema";

// Where leads are saved. A lead can go to several destinations at once, and it
// counts as saved when at least one of them accepts it.
//
//   redis    Upstash Redis (KV_REST_API_URL + KV_REST_API_TOKEN). Keeps every lead
//            durably and powers /admin/leads, duplicate checks and shared rate
//            limits. One click on Vercel: Storage > Upstash for Redis.
//   webhook  POST each lead as JSON to LEAD_WEBHOOK_URL (Zapier, Make, n8n, a CRM,
//            or your own API).
//   file     Append to data/leads.ndjson. For local development only: serverless
//            hosts have no persistent disk, and data/ is gitignored.
//
// LEAD_STORE takes a comma separated list, such as "redis,webhook". Without it,
// every destination that has its env vars set is used, and development falls
// back to "file".

export const LEADS_KEY = "leads";

export type StoreResult = { store: string; ok: true } | { store: string; ok: false; error: string };

export function activeStores(): string[] {
  const explicit = process.env.LEAD_STORE?.split(",").map((s) => s.trim()).filter(Boolean);
  if (explicit?.length) return explicit;
  const stores: string[] = [];
  if (redisConfigured()) stores.push("redis");
  if (process.env.LEAD_WEBHOOK_URL) stores.push("webhook");
  if (!stores.length && process.env.NODE_ENV !== "production") stores.push("file");
  return stores;
}

// Lets the receiver check the payload came from this site and was not replayed:
// HMAC-SHA256 of "<timestamp>.<body>" with LEAD_WEBHOOK_SECRET.
export function signWebhook(body: string, secret: string, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${sig}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postWebhook(lead: Lead) {
  const url = process.env.LEAD_WEBHOOK_URL;
  if (!url) throw new Error("LEAD_WEBHOOK_URL is not set");
  const secret = process.env.LEAD_WEBHOOK_SECRET;
  const body = JSON.stringify(lead);
  let lastError = "";
  // One retry for timeouts, 429 and 5xx. Zapier and Make hooks fail this way now and then.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await sleep(400);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": lead.id,
          ...(secret ? { Authorization: `Bearer ${secret}`, "X-Lead-Signature": signWebhook(body, secret) } : {}),
        },
        body,
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (res.ok) return;
      lastError = `Webhook responded ${res.status}`;
      if (res.status !== 429 && res.status < 500) break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError);
}

async function saveTo(store: string, lead: Lead) {
  switch (store) {
    case "redis":
      await redis(["LPUSH", LEADS_KEY, JSON.stringify(lead)]);
      return;
    case "webhook":
      return postWebhook(lead);
    case "file": {
      const dir = path.join(process.cwd(), "data");
      await fs.mkdir(dir, { recursive: true });
      await fs.appendFile(path.join(dir, "leads.ndjson"), JSON.stringify(lead) + "\n", "utf8");
      return;
    }
    default:
      throw new Error(`Unknown LEAD_STORE "${store}"`);
  }
}

export async function saveLead(lead: Lead): Promise<{ ok: boolean; results: StoreResult[] }> {
  const stores = activeStores();
  if (!stores.length) {
    return { ok: false, results: [{ store: "none", ok: false, error: "No lead store is configured" }] };
  }
  const settled = await Promise.allSettled(stores.map((s) => saveTo(s, lead)));
  const results: StoreResult[] = settled.map((r, i) =>
    r.status === "fulfilled"
      ? { store: stores[i], ok: true }
      : { store: stores[i], ok: false, error: r.reason instanceof Error ? r.reason.message : String(r.reason) },
  );
  return { ok: results.some((r) => r.ok), results };
}

// Most recent leads first. Reads Redis, or the local file when that store is in use.
export async function listLeads(limit = 200): Promise<Lead[]> {
  const stores = activeStores();
  if (stores.includes("redis")) {
    const [rows] = await redis<string[]>(["LRANGE", LEADS_KEY, 0, limit - 1]);
    return (rows ?? []).map((r) => JSON.parse(r) as Lead);
  }
  if (stores.includes("file")) {
    try {
      const raw = await fs.readFile(path.join(process.cwd(), "data", "leads.ndjson"), "utf8");
      return raw.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Lead).reverse().slice(0, limit);
    } catch {
      return [];
    }
  }
  return [];
}
