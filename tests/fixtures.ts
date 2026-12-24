import type { Lead } from "@/lib/leads/schema";

export function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "lead-1",
    createdAt: "2026-12-24T16:00:00.000Z",
    priority: "hot",
    incidentType: "car-accidents",
    state: "TX",
    incidentWhen: "7d",
    medicalTreatment: "yes",
    hasAttorney: "no",
    firstName: "Sam",
    lastName: "Rivera",
    phone: "+12125550123",
    email: "sam@example.com",
    description: "",
    consent: "on",
    consentVersion: "v1",
    consentHash: "abc",
    duplicateOf: null,
    tracking: { ip: "1.2.3.4", userAgent: "test", pageUrl: null, referrer: null, utm: {}, context: null },
    ...overrides,
  };
}
