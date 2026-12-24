import { createHash } from "node:crypto";
import { redis, redisConfigured } from "./redis";

const WINDOW_SECONDS = 7 * 24 * 60 * 60;

// People often submit twice (a second tab, the calculator and then the form).
// Returns the id of an earlier lead with the same phone in the last 7 days, so the
// new one is flagged rather than sold or called twice. Needs Redis; otherwise null.
export async function findDuplicate(phone: string, leadId: string): Promise<string | null> {
  if (!redisConfigured()) return null;
  const key = `dup:${createHash("sha256").update(phone).digest("hex").slice(0, 32)}`;
  try {
    const [set] = await redis<string | null>(["SET", key, leadId, "NX", "EX", WINDOW_SECONDS]);
    if (set === "OK") return null;
    const [existing] = await redis<string | null>(["GET", key]);
    return existing && existing !== leadId ? existing : null;
  } catch {
    return null;
  }
}
