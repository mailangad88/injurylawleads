"use server";

import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { consentHash, CONSENT_VERSION } from "@/lib/leads/consent";
import { sendConversions } from "@/lib/leads/conversions";
import { findDuplicate } from "@/lib/leads/dedupe";
import { notifyNewLead } from "@/lib/leads/notify";
import { rateLimited } from "@/lib/leads/rate-limit";
import { leadSchema, type Lead } from "@/lib/leads/schema";
import { scoreLead } from "@/lib/leads/score";
import { saveLead } from "@/lib/leads/store";

export type LeadFormState = {
  status: "idle" | "error";
  message?: string;
  fieldErrors?: Record<string, string>;
};

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"];

function str(v: FormDataEntryValue | null) {
  return typeof v === "string" ? v : "";
}

// TrustedForm certificate URLs look like https://cert.trustedform.com/<40 hex>.
function trustedFormUrl(v: string) {
  return /^https:\/\/cert\.trustedform\.com\/[0-9a-f]{40}$/.test(v) ? v : undefined;
}

function jornayaId(v: string) {
  return /^[0-9A-F-]{36}$/i.test(v) ? v : undefined;
}

export async function submitLead(_prev: LeadFormState, formData: FormData): Promise<LeadFormState> {
  // Bots fill the hidden "company" field or submit faster than a person can type.
  const startedAt = Number(str(formData.get("startedAt")));
  if (str(formData.get("company")) || (startedAt && Date.now() - startedAt < 2500)) {
    redirect("/thank-you");
  }

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  const tooMany = { status: "error", message: "Too many submissions. Please wait a few minutes or give us a call." } as const;
  // A loose cap on every attempt, so someone fixing typos is not locked out...
  if (ip && (await rateLimited(`try:${ip}`, { max: 20 }))) return tooMany;

  const parsed = leadSchema.safeParse({
    incidentType: str(formData.get("incidentType")),
    state: str(formData.get("state")),
    incidentWhen: str(formData.get("incidentWhen")),
    medicalTreatment: str(formData.get("medicalTreatment")),
    hasAttorney: str(formData.get("hasAttorney")),
    firstName: str(formData.get("firstName")),
    lastName: str(formData.get("lastName")),
    phone: str(formData.get("phone")),
    email: str(formData.get("email")),
    description: str(formData.get("description")),
    consent: str(formData.get("consent")),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      fieldErrors[key] ??= issue.message;
    }
    return { status: "error", message: "Please fix the highlighted fields.", fieldErrors };
  }

  // ...and a tight cap on complete submissions, per IP and per phone number.
  if ((ip && (await rateLimited(`ok:${ip}`))) || (await rateLimited(`phone:${parsed.data.phone}`, { max: 3 }))) {
    return tooMany;
  }

  const utm: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const v = str(formData.get(key));
    if (v) utm[key] = v.slice(0, 200);
  }

  const id = randomUUID();
  const lead: Lead = {
    ...parsed.data,
    id,
    createdAt: new Date().toISOString(),
    priority: scoreLead(parsed.data),
    consentVersion: CONSENT_VERSION,
    consentHash: consentHash(),
    duplicateOf: await findDuplicate(parsed.data.phone, id),
    certificates: {
      trustedForm: trustedFormUrl(str(formData.get("xxTrustedFormCertUrl"))),
      jornayaLeadId: jornayaId(str(formData.get("universal_leadid"))),
    },
    tracking: {
      ip,
      userAgent: h.get("user-agent"),
      pageUrl: str(formData.get("pageUrl")).slice(0, 500) || null,
      referrer: str(formData.get("referrer")).slice(0, 500) || null,
      utm,
      context: str(formData.get("context")).slice(0, 500) || null,
    },
  };

  const [stored, alerts] = await Promise.all([saveLead(lead), notifyNewLead(lead)]);
  const alerted = Object.values(alerts).includes("sent");

  for (const r of stored.results) {
    if (!r.ok) console.error(`[lead ${lead.id}] store "${r.store}" failed: ${r.error}`);
  }
  for (const [channel, result] of Object.entries(alerts)) {
    if (result.startsWith("failed")) console.error(`[lead ${lead.id}] ${channel} alert ${result}`);
  }

  // Only tell the person we have their request if it actually landed somewhere.
  if (!stored.ok && !alerted) {
    console.error(`[lead ${lead.id}] NOT SAVED: no store accepted it and no alert was sent. The visitor was asked to retry. Check /api/health.`);
    return {
      status: "error",
      message: "Sorry, something went wrong on our side and your request was not sent. Please try again or call us.",
    };
  }

  const jar = await cookies();
  const clickIds = { ga: jar.get("_ga")?.value, fbp: jar.get("_fbp")?.value, fbc: jar.get("_fbc")?.value };
  after(async () => {
    const result = await sendConversions(lead, clickIds);
    for (const [platform, r] of Object.entries(result)) {
      if (r.startsWith("failed")) console.error(`[lead ${lead.id}] ${platform} conversion ${r}`);
    }
  });

  redirect(`/thank-you?p=${lead.priority === "cold" ? "c" : "w"}`);
}
