import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as cron } from "@/app/api/cron/leads/route";
import { GET as health } from "@/app/api/health/route";

afterEach(() => vi.unstubAllEnvs());

describe("cron route", () => {
  it("rejects calls without the secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    expect((await cron(new Request("http://x/api/cron/leads"))).status).toBe(401);
    const wrong = new Request("http://x/api/cron/leads", { headers: { authorization: "Bearer nope" } });
    expect((await cron(wrong)).status).toBe(401);
  });
  it("is closed when CRON_SECRET is unset", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const req = new Request("http://x/api/cron/leads", { headers: { authorization: "Bearer " } });
    expect((await cron(req)).status).toBe(401);
  });
});

describe("health route", () => {
  it("reports not ready with nothing configured", async () => {
    for (const k of ["LEAD_STORE", "LEAD_WEBHOOK_URL", "KV_REST_API_URL", "UPSTASH_REDIS_REST_URL", "RESEND_API_KEY", "TWILIO_ACCOUNT_SID", "SLACK_WEBHOOK_URL"]) vi.stubEnv(k, "");
    vi.stubEnv("NODE_ENV", "production");
    const res = await health();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ready).toBe(false);
    expect(body.problems.length).toBe(2);
  });
});
