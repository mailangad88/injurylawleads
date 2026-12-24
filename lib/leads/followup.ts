import { categories } from "../categories";
import { redis, redisConfigured } from "./redis";
import type { Lead } from "./schema";
import { median, speedToLead, type LeadStatus } from "./status";
import type { TeamMessage } from "./notify";

const short = (l: Lead) => categories.find((c) => c.slug === l.incidentType)?.short ?? l.incidentType;
const minsSince = (iso: string, now: number) => Math.floor((now - Date.parse(iso)) / 60000);

// Hot and warm leads nobody has touched after `afterMinutes`, up to a day old
// (older than that, the daily summary covers them).
export function overdueLeads(leads: Lead[], statuses: Record<string, LeadStatus>, now: number, afterMinutes = 15) {
  return leads.filter((l) => {
    const age = minsSince(l.createdAt, now);
    return l.priority !== "cold" && !l.duplicateOf && (statuses[l.id]?.status ?? "new") === "new" && age >= afterMinutes && age < 24 * 60;
  });
}

// Remind once per lead. Without Redis every run reminds again, so only use it with Redis.
export async function firstReminders(leads: Lead[]) {
  if (!redisConfigured() || !leads.length) return leads;
  const results = await redis<string | null>(...leads.map((l) => ["SET", `reminded:${l.id}`, "1", "NX", "EX", 2 * 86400]));
  return leads.filter((_, i) => results[i] === "OK");
}

export function overdueMessage(leads: Lead[], now: number, siteUrl: string): TeamMessage {
  const lines = leads.map(
    (l) => `${l.priority.toUpperCase()}: ${l.firstName} ${l.lastName}, ${short(l)}, ${l.state}, waiting ${minsSince(l.createdAt, now)} min. ${l.phone}`,
  );
  const n = leads.length;
  return {
    subject: `${n} lead${n === 1 ? "" : "s"} still waiting for a call`,
    text: [...lines, "", `Mark them in the inbox once called: ${siteUrl}/admin/leads?priority=open`].join("\n"),
    sms: `${n} lead${n === 1 ? "" : "s"} waiting for a call. Oldest: ${leads[leads.length - 1].firstName}, ${minsSince(leads[leads.length - 1].createdAt, now)} min.`,
  };
}

export function dailySummary(leads: Lead[], statuses: Record<string, LeadStatus>, now: number, siteUrl: string): TeamMessage {
  const day = leads.filter((l) => minsSince(l.createdAt, now) < 24 * 60);
  const count = (p: Lead["priority"]) => day.filter((l) => l.priority === p).length;
  const touched = day.filter((l) => (statuses[l.id]?.status ?? "new") !== "new");
  const speeds = day.map((l) => speedToLead(l.createdAt, statuses[l.id])).filter((m): m is number => m !== null);
  const repeats = day.filter((l) => l.duplicateOf).length;
  const waiting = day.filter((l) => l.priority !== "cold" && !l.duplicateOf && (statuses[l.id]?.status ?? "new") === "new");
  const med = median(speeds);
  const bySource = new Map<string, number>();
  for (const l of day) {
    const src = l.tracking.utm.utm_source || (l.tracking.referrer ? new URL(l.tracking.referrer, "https://x").hostname : "direct");
    bySource.set(src, (bySource.get(src) ?? 0) + 1);
  }
  const text = [
    `Last 24 hours: ${day.length} leads (${count("hot")} hot, ${count("warm")} warm, ${count("cold")} cold${repeats ? `; ${repeats} repeat` : ""}).`,
    `Called or updated: ${touched.length} of ${day.length}. Median time to first call: ${med === null ? "n/a" : `${med} min`}.`,
    bySource.size ? `By source: ${[...bySource].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}.` : "",
    waiting.length ? `\nStill not called (${waiting.length}):` : "\nEvery hot and warm lead has been called.",
    ...waiting.map((l) => `- ${l.priority.toUpperCase()}: ${l.firstName} ${l.lastName}, ${short(l)}, ${l.state}, ${l.phone}`),
    "",
    `Inbox: ${siteUrl}/admin/leads`,
  ].filter((s) => s !== "");
  return {
    subject: `Daily leads: ${day.length} new, ${waiting.length} not called`,
    text: text.join("\n"),
    sms: `Daily leads: ${day.length} new, ${waiting.length} hot/warm not called yet.`,
  };
}
