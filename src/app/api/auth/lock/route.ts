import { NextRequest } from "next/server";
import {
  revokeLiveSessionJti,
  serializeClearLiveSessionCookie,
  shouldUseSecureCookie,
  verifyRequestLiveSession,
} from "@/lib/live-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const session = verifyRequestLiveSession(request);
  if (session.valid) {
    const remainingSec = Math.max(60, Math.ceil((session.expiresAt - Date.now()) / 1000));
    try {
      await revokeLiveSessionJti(session.jti, remainingSec);
    } catch {
      // Still clear browser cookie even if revocation store is unreachable
    }
  }

  const cookieHeader = serializeClearLiveSessionCookie(shouldUseSecureCookie(request));
  return Response.json(
    { unlocked: false },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": cookieHeader,
      },
    }
  );
}
