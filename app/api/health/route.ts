import { NextResponse } from "next/server";
import { alertChannels } from "@/lib/leads/notify";
import { redis, redisConfigured } from "@/lib/leads/redis";
import { activeStores } from "@/lib/leads/store";

export const dynamic = "force-dynamic";

// Shows whether a lead submitted right now would be saved and would alert someone.
// Reports only on/off flags, never URLs, keys or lead data.
export async function GET() {
  const stores = activeStores();
  const alerts = alertChannels();
  let redisOk: boolean | null = null;
  if (redisConfigured()) {
    try {
      const [pong] = await redis<string>(["PING"]);
      redisOk = pong === "PONG";
    } catch {
      redisOk = false;
    }
  }
  const storeReady = stores.length > 0 && !(stores.length === 1 && stores[0] === "redis" && redisOk === false);
  const alertReady = Object.values(alerts).some(Boolean);
  const ready = storeReady && alertReady;
  return NextResponse.json(
    {
      ready,
      stores,
      redis: redisOk,
      alerts,
      problems: [
        !stores.length && "No lead store is configured, so every form submission fails. Connect Upstash Redis or set LEAD_WEBHOOK_URL.",
        redisOk === false && "Redis is configured but not answering.",
        !alertReady && "No alert channel is configured, so nobody is told about new leads. Set Resend, Twilio or Slack env vars.",
      ].filter(Boolean),
    },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
