import { timingSafeEqual } from "node:crypto";

// HTTP Basic auth for /admin and /api/admin. Any username, password = ADMIN_PASSWORD.
// With ADMIN_PASSWORD unset the admin pages do not exist (404).
export function adminEnabled() {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 12);
}

export function checkBasicAuth(header: string | null) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected || !header?.startsWith("Basic ")) return false;
  let decoded = "";
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return false;
  }
  const password = decoded.slice(decoded.indexOf(":") + 1);
  const a = Buffer.from(password);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
