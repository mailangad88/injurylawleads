import fs from "node:fs/promises";
import path from "node:path";
import { redis, redisConfigured } from "./redis";
import { activeStores } from "./store";

// Follow-up status for each lead, kept apart from the lead itself so the original
// submission (and its consent record) is never rewritten.

export const statusOptions = [
  { value: "new", label: "New" },
  { value: "no-answer", label: "Called, no answer" },
  { value: "contacted", label: "Spoke with them" },
  { value: "qualified", label: "Qualified" },
  { value: "referred", label: "Sent to a firm" },
  { value: "not-a-fit", label: "Not a fit" },
] as const;

export type LeadStatusValue = (typeof statusOptions)[number]["value"];

export type LeadStatus = {
  status: LeadStatusValue;
  note: string;
  updatedAt: string;
  // First time anyone moved the lead off "new": the speed-to-lead clock stops here.
  firstTouchAt: string | null;
};

const HASH = "lead-status";
const filePath = () => path.join(process.cwd(), "data", "lead-status.json");

export function isStatus(v: string): v is LeadStatusValue {
  return statusOptions.some((o) => o.value === v);
}

async function readFile(): Promise<Record<string, LeadStatus>> {
  try {
    return JSON.parse(await fs.readFile(filePath(), "utf8"));
  } catch {
    return {};
  }
}

function useRedis() {
  return redisConfigured() && activeStores().includes("redis");
}

export async function getStatuses(ids: string[]): Promise<Record<string, LeadStatus>> {
  if (!ids.length) return {};
  if (useRedis()) {
    const [values] = await redis<(string | null)[]>(["HMGET", HASH, ...ids]);
    const out: Record<string, LeadStatus> = {};
    ids.forEach((id, i) => {
      const v = values?.[i];
      if (v) out[id] = JSON.parse(v);
    });
    return out;
  }
  const all = await readFile();
  return Object.fromEntries(ids.filter((id) => all[id]).map((id) => [id, all[id]]));
}

export async function setStatus(id: string, status: LeadStatusValue, note: string, now = new Date()) {
  const prev = (await getStatuses([id]))[id];
  const next: LeadStatus = {
    status,
    note: note.trim().slice(0, 1000),
    updatedAt: now.toISOString(),
    firstTouchAt: prev?.firstTouchAt ?? (status === "new" ? null : now.toISOString()),
  };
  if (useRedis()) {
    await redis(["HSET", HASH, id, JSON.stringify(next)]);
  } else {
    const all = await readFile();
    all[id] = next;
    await fs.mkdir(path.dirname(filePath()), { recursive: true });
    await fs.writeFile(filePath(), JSON.stringify(all), "utf8");
  }
  return next;
}

// Minutes from submission to first touch, for leads that have one.
export function speedToLead(createdAt: string, s?: LeadStatus) {
  if (!s?.firstTouchAt) return null;
  return Math.max(0, Math.round((Date.parse(s.firstTouchAt) - Date.parse(createdAt)) / 60000));
}

export function median(nums: number[]) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
