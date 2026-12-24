import { leadsToCsv } from "@/lib/leads/csv";
import { getStatuses } from "@/lib/leads/status";
import { listLeads } from "@/lib/leads/store";

export const dynamic = "force-dynamic";

// CSV export of recent leads. Auth is enforced in proxy.ts.
export async function GET(request: Request) {
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 1000, 1), 10_000);
  const leads = await listLeads(limit);
  const statuses = await getStatuses(leads.map((l) => l.id));
  return new Response(leadsToCsv(leads, statuses), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
