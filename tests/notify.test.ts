import { afterEach, describe, expect, it, vi } from "vitest";
import { leadsToCsv } from "@/lib/leads/csv";
import { notifyNewLead, slackEscape, summaryLines } from "@/lib/leads/notify";
import { rateLimited, resetMemoryLimiter } from "@/lib/leads/rate-limit";
import { checkBasicAuth } from "@/lib/admin-auth";
import { makeLead } from "./fixtures";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("alerts", () => {
  it("escapes Slack control sequences typed by visitors", () => {
    expect(slackEscape("<!channel> & <https://x|y>")).toBe("&lt;!channel&gt; &amp; &lt;https://x|y&gt;");
  });

  it("flags repeat leads", () => {
    expect(summaryLines(makeLead({ duplicateOf: "old-1" }))[0]).toMatch(/^HOT \(REPEAT\) lead/);
  });

  it("skips unconfigured channels and reports failures", async () => {
    vi.stubEnv("SLACK_WEBHOOK_URL", "https://hooks.slack.com/x");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));
    const r = await notifyNewLead(makeLead());
    expect(r.email).toBe("skipped");
    expect(r.slack).toMatch(/^failed/);
  });
});

describe("csv export", () => {
  it("quotes and neutralizes formulas", () => {
    const csv = leadsToCsv([makeLead({ description: '=HYPERLINK("x"), "hi"' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x""), ""hi"""`);
  });
});

describe("rate limit (no Redis)", () => {
  it("blocks after the max in a window", async () => {
    resetMemoryLimiter();
    for (let i = 0; i < 3; i++) expect(await rateLimited("k", { max: 3 })).toBe(false);
    expect(await rateLimited("k", { max: 3 })).toBe(true);
  });
});

describe("admin auth", () => {
  const basic = (pw: string) => `Basic ${Buffer.from(`any:${pw}`).toString("base64")}`;
  it("accepts only the configured password", () => {
    vi.stubEnv("ADMIN_PASSWORD", "correct-horse-battery");
    expect(checkBasicAuth(basic("correct-horse-battery"))).toBe(true);
    expect(checkBasicAuth(basic("wrong"))).toBe(false);
    expect(checkBasicAuth(null)).toBe(false);
  });
  it("rejects everything when no password is set", () => {
    vi.stubEnv("ADMIN_PASSWORD", "");
    expect(checkBasicAuth(basic(""))).toBe(false);
  });
});
