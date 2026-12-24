"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { checkBasicAuth } from "@/lib/admin-auth";
import { isStatus, setStatus } from "@/lib/leads/status";

export async function updateLeadStatus(formData: FormData) {
  // proxy.ts already guards /admin, but a server action is a public endpoint, so check again.
  if (!checkBasicAuth((await headers()).get("authorization"))) throw new Error("Not authorized");
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id) || !isStatus(status)) throw new Error("Bad request");
  await setStatus(id, status, String(formData.get("note") ?? ""));
  revalidatePath("/admin/leads");
}
