import { describe, expect, it } from "vitest";
import { leadSchema, normalizeUsPhone } from "@/lib/leads/schema";
import { scoreLead } from "@/lib/leads/score";

describe("normalizeUsPhone", () => {
  it("accepts common US formats", () => {
    expect(normalizeUsPhone("(212) 867-5309")).toBe("+12128675309");
    expect(normalizeUsPhone("1-212-867-5309")).toBe("+12128675309");
    expect(normalizeUsPhone("+1 212.867.5309")).toBe("+12128675309");
  });
  it("rejects invalid and obviously fake numbers", () => {
    expect(normalizeUsPhone("123-456-7890")).toBeNull();
    expect(normalizeUsPhone("212-555-0123")).toBeNull();
    expect(normalizeUsPhone("222-222-2222")).toBeNull();
    expect(normalizeUsPhone("867-5309")).toBeNull();
  });
});

const valid = {
  incidentType: "car-accidents",
  state: "TX",
  incidentWhen: "30d",
  medicalTreatment: "yes",
  hasAttorney: "no",
  firstName: " Sam ",
  lastName: "Rivera",
  phone: "(212) 867-5309",
  email: "Sam@Example.com ",
  description: "",
  consent: "on",
};

describe("leadSchema", () => {
  it("normalizes a valid lead", () => {
    const r = leadSchema.parse(valid);
    expect(r.firstName).toBe("Sam");
    expect(r.email).toBe("sam@example.com");
    expect(r.phone).toBe("+12128675309");
  });
  it("requires consent", () => {
    expect(leadSchema.safeParse({ ...valid, consent: "" }).success).toBe(false);
  });
  it("rejects an unknown state or incident type", () => {
    expect(leadSchema.safeParse({ ...valid, state: "ZZ" }).success).toBe(false);
    expect(leadSchema.safeParse({ ...valid, incidentType: "x" }).success).toBe(false);
  });
});

describe("scoreLead", () => {
  const base = leadSchema.parse(valid);
  it("marks recent treated cases hot", () => expect(scoreLead(base)).toBe("hot"));
  it("marks leads with a lawyer cold", () => expect(scoreLead({ ...base, hasAttorney: "yes" })).toBe("cold"));
  it("marks old incidents cold", () => expect(scoreLead({ ...base, incidentWhen: "older" })).toBe("cold"));
  it("marks untreated recent cases warm", () => expect(scoreLead({ ...base, medicalTreatment: "no" })).toBe("warm"));
});
