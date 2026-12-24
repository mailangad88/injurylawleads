import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { dailySummary, firstReminders, overdueLeads, overdueMessage } from "@/lib/leads/followup";
import { notifyTeam } from "@/lib/leads/notify";
import { redisConfigured } from "@/lib/leads/redis";
import { getStatuses } from "@/lib/leads/status";
import { listLeads } from "@/lib/leads/store";
import { site } from "@/lib/site";

export const dynamic = "force-dynamic";

// Follow-up jobs. Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET".
//   ?task=summary  daily email/Slack summary (scheduled in vercel.json)
//   ?task=overdue  reminder for hot/warm leads not called within LEAD_REMINDER_MINUTES
//                  (default 15). Vercel Hobby cron runs at most daily, so call this
//                  every 5 minutes from an external scheduler such as cron-job.org,
//                  sending the same Authorization header. Needs Redis.
function authorized(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const task = new URL(request.url).searchParams.get("task") ?? "summary";
  const now = Date.now();
  const leads = await listLeads(500);
  const statuses = await getStatuses(leads.map((l) => l.id));

  if (task === "overdue") {
    if (!redisConfigured()) return NextResponse.json({ error: "overdue reminders need Redis" }, { status: 400 });
    const minutes = Number(process.env.LEAD_REMINDER_MINUTES) || 15;
    const due = await firstReminders(overdueLeads(leads, statuses, now, minutes));
    if (!due.length) return NextResponse.json({ task, reminded: 0 });
    // Email and Slack only: a lead's own alert SMS already went out.
    const sent = await notifyTeam(overdueMessage(due, now, site.url), ["email", "slack"]);
    return NextResponse.json({ task, reminded: due.length, sent });
  }

  if (task === "summary") {
    const sent = await notifyTeam(dailySummary(leads, statuses, now, site.url), ["email", "slack"]);
    return NextResponse.json({ task, sent });
  }

  return NextResponse.json({ error: "unknown task" }, { status: 400 });
}
