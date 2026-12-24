import { createHash, randomUUID } from "node:crypto";
import type { Lead } from "./schema";

// Server-side "lead" conversions for ad platforms. Browser pixels miss a good share
// of conversions (ad blockers, Safari limits); sending them from the server fixes
// that. Each platform turns on when its env vars are set. Runs after the visitor
// has been redirected, so it never slows the form down.
//
// Hashed contact details go to Meta. Say so in your privacy policy before enabling.

export type ClickIds = { ga?: string; fbp?: string; fbc?: string };

const sha = (v: string) => createHash("sha256").update(v.trim().toLowerCase()).digest("hex");

// "_ga" cookie "GA1.1.1234567890.1700000000" -> client id "1234567890.1700000000".
export function gaClientId(cookie?: string) {
  const m = cookie?.match(/^GA\d\.\d\.(\d+\.\d+)$/);
  return m ? m[1] : null;
}

// Meta wants "fb.1.<ms>.<fbclid>" when the _fbc cookie is missing but the URL had fbclid.
export function fbcValue(cookie: string | undefined, fbclid: string | undefined, createdAt: string) {
  if (cookie) return cookie;
  return fbclid ? `fb.1.${Date.parse(createdAt)}.${fbclid}` : undefined;
}

export function metaEvent(lead: Lead, ids: ClickIds) {
  const fbc = fbcValue(ids.fbc, lead.tracking.utm.fbclid, lead.createdAt);
  return {
    event_name: "Lead",
    event_time: Math.floor(Date.parse(lead.createdAt) / 1000),
    // Same id as the browser pixel's eventID (if you add one) so Meta counts it once.
    event_id: lead.id,
    action_source: "website",
    event_source_url: lead.tracking.pageUrl ?? undefined,
    user_data: {
      em: [sha(lead.email)],
      ph: [sha(lead.phone.replace(/\D/g, ""))],
      fn: [sha(lead.firstName)],
      ln: [sha(lead.lastName)],
      st: [sha(lead.state)],
      country: [sha("us")],
      client_ip_address: lead.tracking.ip ?? undefined,
      client_user_agent: lead.tracking.userAgent ?? undefined,
      fbc,
      fbp: ids.fbp,
    },
    custom_data: { lead_priority: lead.priority, incident_type: lead.incidentType },
  };
}

async function sendMeta(lead: Lead, ids: ClickIds) {
  const pixel = process.env.META_PIXEL_ID;
  const token = process.env.META_CAPI_TOKEN;
  if (!pixel || !token) return "skipped";
  const version = process.env.META_GRAPH_VERSION || "v26.0";
  const res = await fetch(`https://graph.facebook.com/${version}/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      data: [metaEvent(lead, ids)],
      ...(process.env.META_TEST_EVENT_CODE ? { test_event_code: process.env.META_TEST_EVENT_CODE } : {}),
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Meta ${res.status}`);
  return "sent";
}

// GA4 Measurement Protocol. Import the generate_lead event into Google Ads as a
// conversion; the gclid also rides along on every lead for offline imports.
async function sendGa4(lead: Lead, ids: ClickIds) {
  const id = process.env.GA4_MEASUREMENT_ID;
  const secret = process.env.GA4_API_SECRET;
  if (!id || !secret) return "skipped";
  const res = await fetch(
    `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(id)}&api_secret=${encodeURIComponent(secret)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: gaClientId(ids.ga) ?? randomUUID(),
        timestamp_micros: Date.parse(lead.createdAt) * 1000,
        events: [
          {
            name: "generate_lead",
            params: {
              lead_id: lead.id,
              lead_priority: lead.priority,
              incident_type: lead.incidentType,
              ...(lead.tracking.utm.gclid ? { gclid: lead.tracking.utm.gclid } : {}),
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) throw new Error(`GA4 ${res.status}`);
  return "sent";
}

export async function sendConversions(lead: Lead, ids: ClickIds) {
  // Repeat submissions are not new conversions.
  if (lead.duplicateOf) return { meta: "skipped", ga4: "skipped" };
  const [meta, ga4] = await Promise.allSettled([sendMeta(lead, ids), sendGa4(lead, ids)]);
  const out = (r: PromiseSettledResult<string>) => (r.status === "fulfilled" ? r.value : `failed: ${r.reason}`);
  return { meta: out(meta), ga4: out(ga4) };
}
