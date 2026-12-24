import type { Metadata } from "next";
import { connection } from "next/server";
import { categories } from "@/lib/categories";
import { whenOptions, type Lead } from "@/lib/leads/schema";
import { getStatuses, median, speedToLead, statusOptions } from "@/lib/leads/status";
import { listLeads } from "@/lib/leads/store";
import { updateLeadStatus } from "./actions";

export const metadata: Metadata = { title: "Lead inbox", robots: { index: false, follow: false } };

const badge: Record<Lead["priority"], string> = {
  hot: "bg-red-100 text-red-800",
  warm: "bg-amber-100 text-amber-800",
  cold: "bg-slate-100 text-slate-700",
};

function prettyPhone(e164: string) {
  const m = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

function minutes(m: number | null) {
  if (m === null) return "n/a";
  return m < 120 ? `${m} min` : `${Math.round(m / 60)} h`;
}

function ago(iso: string, now: number) {
  const mins = Math.round((now - Date.parse(iso)) / 60000);
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} days ago`;
}

// Auth is enforced in proxy.ts. Reads from Redis (or data/leads.ndjson in development).
export default async function LeadInbox(props: PageProps<"/admin/leads">) {
  await connection();
  const sp = await props.searchParams;
  const filter = typeof sp.priority === "string" ? sp.priority : "";
  const all = await listLeads(300);
  const statuses = await getStatuses(all.map((l) => l.id));
  const statusOf = (id: string) => statuses[id]?.status ?? "new";
  const leads = all.filter((l) => (filter === "open" ? statusOf(l.id) === "new" : !filter || l.priority === filter));
  const now = Date.now();
  const counts = { hot: 0, warm: 0, cold: 0 };
  for (const l of all) counts[l.priority]++;
  const open = all.filter((l) => statusOf(l.id) === "new" && l.priority !== "cold").length;
  const speeds = all.map((l) => speedToLead(l.createdAt, statuses[l.id])).filter((m): m is number => m !== null);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900">Lead inbox</h1>
          <p className="mt-1 text-slate-600">
            Latest {all.length} lead{all.length === 1 ? "" : "s"}: {counts.hot} hot, {counts.warm} warm, {counts.cold} cold. Newest first.
          </p>
          <p className="mt-1 text-sm text-slate-600">
            <strong className={open ? "text-red-700" : ""}>{open} hot or warm not yet called.</strong> Median time to first
            call: {minutes(median(speeds))} (from {speeds.length} lead{speeds.length === 1 ? "" : "s"}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {["", "open", "hot", "warm", "cold"].map((p) => (
            <a key={p || "all"} href={p ? `?priority=${p}` : "?"} className={`rounded-lg border px-3 py-1.5 ${filter === p ? "border-blue-700 bg-blue-50" : "border-slate-300"}`}>
              {p === "open" ? "Not called" : p || "All"}
            </a>
          ))}
          <a href="/api/admin/leads" className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white">Download CSV</a>
        </div>
      </div>

      {leads.length === 0 ? (
        <p className="mt-10 rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-600">
          No leads yet. If you expected some, open /api/health to check that a lead store is connected.
        </p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Received</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Contact</th>
                <th className="px-3 py-2">Case</th>
                <th className="px-3 py-2">Details</th>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">Follow-up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white align-top">
              {leads.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600" title={l.createdAt}>{ago(l.createdAt, now)}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-bold uppercase ${badge[l.priority]}`}>{l.priority}</span>
                    {l.duplicateOf && <div className="mt-1 text-xs text-slate-500">Repeat</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">{l.firstName} {l.lastName}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <a href={`tel:${l.phone}`} className="text-blue-800 underline">{prettyPhone(l.phone)}</a>
                    <div><a href={`mailto:${l.email}`} className="text-slate-600">{l.email}</a></div>
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {categories.find((c) => c.slug === l.incidentType)?.short ?? l.incidentType}, {l.state}
                    <div className="text-xs text-slate-500">
                      {whenOptions.find((w) => w.value === l.incidentWhen)?.label}. Treated: {l.medicalTreatment}. Lawyer: {l.hasAttorney}
                    </div>
                  </td>
                  <td className="max-w-sm px-3 py-2 text-slate-700">
                    {l.description || <span className="text-slate-400">None</span>}
                    {l.tracking.context && <div className="mt-1 text-xs text-slate-500">{l.tracking.context}</div>}
                  </td>
                  <td className="max-w-[14rem] break-words px-3 py-2 text-xs text-slate-500">
                    {l.tracking.utm.utm_source ? `${l.tracking.utm.utm_source} / ${l.tracking.utm.utm_campaign ?? ""}` : l.tracking.referrer || "Direct"}
                    <div>{l.tracking.pageUrl}</div>
                  </td>
                  <td className="px-3 py-2">
                    <form action={updateLeadStatus} className="flex min-w-[13rem] flex-col gap-1">
                      <input type="hidden" name="id" value={l.id} />
                      <select name="status" defaultValue={statusOf(l.id)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                        {statusOptions.map((o) => (
                          <option key={o.value} value={o.value}>{o.label}</option>
                        ))}
                      </select>
                      <input name="note" defaultValue={statuses[l.id]?.note ?? ""} placeholder="Note" maxLength={1000} className="rounded border border-slate-300 px-2 py-1 text-xs" />
                      <button className="rounded bg-blue-700 px-2 py-1 text-xs font-semibold text-white">Save</button>
                      {statuses[l.id]?.firstTouchAt && (
                        <span className="text-xs text-slate-500">First call after {minutes(speedToLead(l.createdAt, statuses[l.id]))}</span>
                      )}
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
