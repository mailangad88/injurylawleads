import { NextResponse, type NextRequest } from "next/server";
import { adminEnabled, checkBasicAuth } from "@/lib/admin-auth";

// Guards the lead inbox. Lead data is personal information: keep ADMIN_PASSWORD long and private.
export function proxy(request: NextRequest) {
  if (!adminEnabled()) return new NextResponse("Not found", { status: 404 });
  if (!checkBasicAuth(request.headers.get("authorization"))) {
    return new NextResponse("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Lead inbox", charset="UTF-8"' },
    });
  }
  const res = NextResponse.next();
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*"],
};
