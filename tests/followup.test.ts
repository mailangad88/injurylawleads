import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fbcValue, gaClientId, metaEvent, sendConversions } from "@/lib/leads/conversions";
import { dailySummary, overdueLeads, overdueMessage } from "@/lib/leads/followup";
import { getStatuses, median, setStatus, speedToLead, type LeadStatus } from "@/lib/leads/status";
import { makeLead } from "./fixtures";

const NOW = Date.parse("2026-12-24T17:00:00.000Z");
const at = (minsAgo: number) => new Date(NOW - minsAgo * 60000).toISOString();
const st = (status: LeadStatus["status"], firstTouchAt: string | null = null): LeadStatus => ({ status, note: "", updatedAt: at(0), firstTouchAt });

describe("overdue reminders", () => {
  const leads = [
    makeLead({ id: "a", createdAt: at(5) }),
    makeLead({ id: "b", createdAt: at(30) }),
    makeLead({ id: "c", createdAt: at(30), priority: "cold" }),
    makeLead({ id: "d", createdAt: at(30) }),
    makeLead({ id: "e", createdAt: at(26 * 60) }),
  ];
  it("picks untouched hot and warm leads past the threshold and under a day old", () => {
    const due = overdueLeads(leads, { d: st("contacted", at(10)) }, NOW, 15);
    expect(due.map((l) => l.id)).toEqual(["b"]);
  });
  it("writes a readable message", () => {
    const m = overdueMessage([makeLead({ createdAt: at(30) })], NOW, "https://site.test");
    expect(m.subject).toBe("1 lead still waiting for a call");
    expect(m.text).toContain("waiting 30 min");
    expect(m.text).toContain("https://site.test/admin/leads?priority=open");
  });
});

describe("daily summary", () => {
  it("counts leads, speed to lead and who is still waiting", () => {
    const leads = [
      makeLead({ id: "a", createdAt: at(60), tracking: { ...makeLead().tracking, utm: { utm_source: "google" } } }),
      makeLead({ id: "b", createdAt: at(120), priority: "warm", firstName: "Ana" }),
      makeLead({ id: "c", createdAt: at(200), priority: "cold" }),
      makeLead({ id: "old", createdAt: at(30 * 60) }),
    ];
    const m = dailySummary(leads, { a: st("contacted", at(50)) }, NOW, "https://site.test");
    expect(m.subject).toBe("Daily leads: 3 new, 1 not called");
    expect(m.text).toContain("3 leads (1 hot, 1 warm, 1 cold)");
    expect(m.text).toContain("Median time to first call: 10 min");
    expect(m.text).toContain("google 1");
    expect(m.text).toContain("WARM: Ana");
  });
});

describe("status helpers", () => {
  it("computes speed to lead and median", () => {
    expect(speedToLead(at(30), st("contacted", at(18)))).toBe(12);
    expect(speedToLead(at(30), st("new"))).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(3);
    expect(median([])).toBeNull();
  });

  describe("file store", () => {
    let dir = "";
    beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), "leads-"));
      vi.spyOn(process, "cwd").mockReturnValue(dir);
      vi.stubEnv("LEAD_STORE", "file");
      vi.stubEnv("KV_REST_API_URL", "");
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });
    it("keeps the first touch time when the status changes later", async () => {
      const t1 = new Date(NOW - 60000);
      await setStatus("id-1", "no-answer", "voicemail", t1);
      await setStatus("id-1", "contacted", "  booked consult  ", new Date(NOW));
      const s = (await getStatuses(["id-1", "missing"]))["id-1"];
      expect(s).toMatchObject({ status: "contacted", note: "booked consult", firstTouchAt: t1.toISOString() });
    });
  });
});

describe("conversions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("parses click ids", () => {
    expect(gaClientId("GA1.1.123456789.1700000000")).toBe("123456789.1700000000");
    expect(gaClientId("junk")).toBeNull();
    expect(fbcValue(undefined, "abc", "2026-12-24T00:00:00.000Z")).toBe(`fb.1.${Date.parse("2026-12-24T00:00:00.000Z")}.abc`);
    expect(fbcValue("fb.1.1.x", "abc", "2026-12-24T00:00:00.000Z")).toBe("fb.1.1.x");
  });

  it("hashes contact details for Meta", () => {
    const e = metaEvent(makeLead({ email: "Sam@Example.com" }), {});
    expect(e.user_data.em[0]).toBe(createHash("sha256").update("sam@example.com").digest("hex"));
    expect(e.user_data.ph[0]).toBe(createHash("sha256").update("12125550123").digest("hex"));
    expect(e.event_id).toBe("lead-1");
    expect(JSON.stringify(e)).not.toContain("sam@example.com");
  });

  it("sends to configured platforms and skips repeats", async () => {
    vi.stubEnv("META_PIXEL_ID", "123");
    vi.stubEnv("META_CAPI_TOKEN", "tok");
    vi.stubEnv("GA4_MEASUREMENT_ID", "");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendConversions(makeLead(), {})).toEqual({ meta: "sent", ga4: "skipped" });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.0\/123\/events/);
    expect(await sendConversions(makeLead({ duplicateOf: "x" }), {})).toEqual({ meta: "skipped", ga4: "skipped" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("repeat leads", () => {
  it("are left out of reminders and the waiting list", () => {
    const leads = [makeLead({ id: "a", createdAt: at(30) }), makeLead({ id: "b", createdAt: at(20), duplicateOf: "a" })];
    expect(overdueLeads(leads, {}, NOW).map((l) => l.id)).toEqual(["a"]);
    const m = dailySummary(leads, {}, NOW, "https://site.test");
    expect(m.subject).toBe("Daily leads: 2 new, 1 not called");
    expect(m.text).toContain("1 repeat");
  });
});
