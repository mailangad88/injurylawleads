import type { Lead } from "./schema";

const COLUMNS: [string, (l: Lead) => unknown][] = [
  ["created_at", (l) => l.createdAt],
  ["priority", (l) => l.priority],
  ["repeat_of", (l) => l.duplicateOf ?? ""],
  ["first_name", (l) => l.firstName],
  ["last_name", (l) => l.lastName],
  ["phone", (l) => l.phone],
  ["email", (l) => l.email],
  ["incident_type", (l) => l.incidentType],
  ["state", (l) => l.state],
  ["incident_when", (l) => l.incidentWhen],
  ["medical_treatment", (l) => l.medicalTreatment],
  ["has_attorney", (l) => l.hasAttorney],
  ["description", (l) => l.description],
  ["context", (l) => l.tracking.context ?? ""],
  ["landing_page", (l) => l.tracking.pageUrl ?? ""],
  ["referrer", (l) => l.tracking.referrer ?? ""],
  ["utm_source", (l) => l.tracking.utm.utm_source ?? ""],
  ["utm_medium", (l) => l.tracking.utm.utm_medium ?? ""],
  ["utm_campaign", (l) => l.tracking.utm.utm_campaign ?? ""],
  ["gclid", (l) => l.tracking.utm.gclid ?? ""],
  ["fbclid", (l) => l.tracking.utm.fbclid ?? ""],
  ["consent_version", (l) => l.consentVersion],
  ["consent_hash", (l) => l.consentHash],
  ["ip", (l) => l.tracking.ip ?? ""],
  ["user_agent", (l) => l.tracking.userAgent ?? ""],
  ["lead_id", (l) => l.id],
];

function cell(value: unknown) {
  let s = String(value ?? "");
  // Stop spreadsheet formula injection from visitor-typed text (=HYPERLINK(...) and friends).
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function leadsToCsv(leads: Lead[]) {
  const rows = [COLUMNS.map(([h]) => h).join(",")];
  for (const lead of leads) rows.push(COLUMNS.map(([, get]) => cell(get(lead))).join(","));
  return rows.join("\r\n") + "\r\n";
}
