import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeStores, saveLead, signWebhook } from "@/lib/leads/store";
import { makeLead } from "./fixtures";

const ENV = ["LEAD_STORE", "LEAD_WEBHOOK_URL", "LEAD_WEBHOOK_SECRET", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"];

beforeEach(() => {
  for (const k of ENV) vi.stubEnv(k, "");
  vi.stubEnv("NODE_ENV", "production");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("activeStores", () => {
  it("is empty in production with nothing configured", () => {
    expect(activeStores()).toEqual([]);
  });
  it("uses every configured destination", () => {
    vi.stubEnv("LEAD_WEBHOOK_URL", "https://hooks.example.com/x");
    vi.stubEnv("KV_REST_API_URL", "https://redis.example.com");
    vi.stubEnv("KV_REST_API_TOKEN", "t");
    expect(activeStores()).toEqual(["redis", "webhook"]);
  });
  it("honors an explicit list", () => {
    vi.stubEnv("LEAD_STORE", "webhook, file");
    expect(activeStores()).toEqual(["webhook", "file"]);
  });
});

describe("saveLead", () => {
  it("fails clearly when no store is configured", async () => {
    const r = await saveLead(makeLead());
    expect(r.ok).toBe(false);
    expect(r.results[0]).toMatchObject({ store: "none", ok: false });
  });

  it("retries the webhook once on a 5xx and signs the body", async () => {
    vi.stubEnv("LEAD_WEBHOOK_URL", "https://hooks.example.com/x");
    vi.stubEnv("LEAD_WEBHOOK_SECRET", "s3cret");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 502 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await saveLead(makeLead());
    expect(r.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const init = fetchMock.mock.calls[1][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("lead-1");
    const [, t, v1] = headers["X-Lead-Signature"].match(/^t=(\d+),v1=([a-f0-9]+)$/)!;
    expect(v1).toBe(createHmac("sha256", "s3cret").update(`${t}.${init.body}`).digest("hex"));
  });

  it("does not retry a 4xx", async () => {
    vi.stubEnv("LEAD_WEBHOOK_URL", "https://hooks.example.com/x");
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await saveLead(makeLead());
    expect(r.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("counts as saved when one of two destinations works", async () => {
    vi.stubEnv("LEAD_WEBHOOK_URL", "https://hooks.example.com/x");
    vi.stubEnv("KV_REST_API_URL", "https://redis.example.com");
    vi.stubEnv("KV_REST_API_TOKEN", "t");
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.startsWith("https://redis.example.com")
        ? Response.json([{ result: 1 }])
        : new Response("", { status: 404 }),
    ));
    const r = await saveLead(makeLead());
    expect(r.ok).toBe(true);
    expect(r.results).toEqual([
      { store: "redis", ok: true },
      { store: "webhook", ok: false, error: "Webhook responded 404" },
    ]);
  });
});

describe("signWebhook", () => {
  it("is stable for a fixed timestamp", () => {
    expect(signWebhook("{}", "k", 1)).toBe(`t=1,v1=${createHmac("sha256", "k").update("1.{}").digest("hex")}`);
  });
});
