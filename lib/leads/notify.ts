import { categories } from "../categories";
import { whenOptions, type Lead } from "./schema";

// Instant alerts so someone can call the lead back within minutes. Each channel
// turns on when its env vars are set; configure at least one before launch.

function label(lead: Lead) {
  const type = categories.find((c) => c.slug === lead.incidentType)?.short ?? lead.incidentType;
  const when = whenOptions.find((w) => w.value === lead.incidentWhen)?.label ?? lead.incidentWhen;
  return { type, when };
}

function tag(lead: Lead) {
  return `${lead.priority.toUpperCase()}${lead.duplicateOf ? " (REPEAT)" : ""}`;
}

export function summaryLines(lead: Lead) {
  const { type, when } = label(lead);
  return [
    `${tag(lead)} lead: ${lead.firstName} ${lead.lastName}`,
    `Phone: ${lead.phone}`,
    `Email: ${lead.email}`,
    `What happened: ${type} in ${lead.state}, ${when.toLowerCase()}`,
    `Medical treatment: ${lead.medicalTreatment}. Already has a lawyer: ${lead.hasAttorney}`,
    lead.description ? `Details: ${lead.description}` : null,
    lead.tracking.context ? `Context: ${lead.tracking.context}` : null,
    `Source: ${lead.tracking.pageUrl ?? "unknown"}`,
    lead.duplicateOf ? `Same phone sent a request in the last 7 days: ${lead.duplicateOf}` : null,
    `Lead ID: ${lead.id}`,
  ].filter(Boolean) as string[];
}

// One alert, rendered for each channel. SMS stays short and light on personal
// details: it goes to your own staff phones.
export type TeamMessage = { subject: string; text: string; sms: string };

export function leadMessage(lead: Lead): TeamMessage {
  const { type } = label(lead);
  return {
    subject: `[${tag(lead)}] New injury lead: ${type}, ${lead.state}`,
    text: summaryLines(lead).join("\n"),
    sms: `${tag(lead)} lead: ${lead.firstName}, ${type}, ${lead.state}. Call ${lead.phone} now.`,
  };
}

const list = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);

async function sendEmail(m: TeamMessage) {
  const key = process.env.RESEND_API_KEY;
  const to = process.env.LEAD_ALERT_EMAIL_TO;
  const from = process.env.LEAD_ALERT_EMAIL_FROM;
  if (!key || !to || !from) return "skipped";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: list(to), subject: m.subject, text: m.text }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
  return "sent";
}

async function sendSms(m: TeamMessage) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  const to = process.env.LEAD_ALERT_SMS_TO;
  if (!sid || !token || !from || !to) return "skipped";
  const auth = Buffer.from(`${sid}:${token}`).toString("base64");
  await Promise.all(
    list(to).map(async (recipient) => {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ From: from, To: recipient, Body: m.sms }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`Twilio ${res.status}`);
    }),
  );
  return "sent";
}

// Visitor text goes into Slack as-is otherwise, so "<!channel>" would ping everyone
// and "<https://evil|click>" would render as a disguised link.
export function slackEscape(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function sendSlack(m: TeamMessage) {
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) return "skipped";
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: slackEscape(`*${m.subject}*\n${m.text}`) }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Slack ${res.status}`);
  return "sent";
}

export function alertChannels() {
  const env = process.env;
  return {
    email: Boolean(env.RESEND_API_KEY && env.LEAD_ALERT_EMAIL_TO && env.LEAD_ALERT_EMAIL_FROM),
    sms: Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM && env.LEAD_ALERT_SMS_TO),
    slack: Boolean(env.SLACK_WEBHOOK_URL),
  };
}

export async function notifyTeam(m: TeamMessage, only?: ("email" | "sms" | "slack")[]) {
  const all = { email: sendEmail, sms: sendSms, slack: sendSlack };
  const channels = Object.fromEntries(Object.entries(all).filter(([k]) => !only || only.includes(k as keyof typeof all)));
  const results = await Promise.allSettled(Object.values(channels).map((fn) => fn(m)));
  const report: Record<string, string> = {};
  Object.keys(channels).forEach((name, i) => {
    const r = results[i];
    report[name] = r.status === "fulfilled" ? r.value : `failed: ${r.reason}`;
  });
  return report;
}

export function notifyNewLead(lead: Lead) {
  return notifyTeam(leadMessage(lead));
}
