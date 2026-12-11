import crypto from "node:crypto";
import { executeUpstashCommand } from "@/lib/rate-limit";

export const LIVE_SESSION_COOKIE_NAME = "studioflow_live_session";
const DEFAULT_SESSION_TTL_SEC = 3600; // 1 hour
const MIN_SESSION_TTL_SEC = 300; // 5 minutes
const MAX_SESSION_TTL_SEC = 24 * 60 * 60; // 24 hours
export const MIN_SESSION_SECRET_LEN = 32;

type SessionTokenPayload = {
  v: 1;
  sub: "live-access";
  iat: number;
  exp: number;
  jti: string;
};

export type SessionVerificationResult =
  | { valid: true; expiresAt: number; jti: string }
  | {
      valid: false;
      reason:
        | "missing"
        | "unconfigured"
        | "invalid"
        | "expired"
        | "revoked"
        | "revocation_unavailable";
    };

const devRevokedJtis = new Map<string, number>();

function getUpstashConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) return { url, token };
  return null;
}

function getConfiguredAccessPassword(): string | null {
  const raw = process.env.STUDIOFLOW_ACCESS_PASSWORD;
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  return raw;
}

function getConfiguredSessionSecret(): string | null {
  const raw = process.env.STUDIOFLOW_SESSION_SECRET?.trim();
  if (!raw || raw.length < MIN_SESSION_SECRET_LEN) return null;
  return raw;
}

export function isAccessPasswordConfigured(): boolean {
  return getConfiguredAccessPassword() !== null;
}

export function isSessionSecretConfigured(): boolean {
  return getConfiguredSessionSecret() !== null;
}

export function isLiveAccessAuthConfigured(): boolean {
  return isAccessPasswordConfigured() && isSessionSecretConfigured();
}

/**
 * Constant-time comparison using SHA-256 digests so differing password lengths
 * never leak timing information or throw in timingSafeEqual.
 */
export function verifyAccessPassword(candidate: string): boolean {
  const expected = getConfiguredAccessPassword();
  if (!expected || typeof candidate !== "string" || candidate.length === 0) {
    return false;
  }

  const candidateDigest = crypto.createHash("sha256").update(candidate, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function getSessionTtlSeconds(): number {
  const raw = Number(process.env.STUDIOFLOW_SESSION_TTL_SEC);
  if (!Number.isFinite(raw) || raw < MIN_SESSION_TTL_SEC || raw > MAX_SESSION_TTL_SEC) {
    return DEFAULT_SESSION_TTL_SEC;
  }
  return Math.floor(raw);
}

function signPayload(payloadB64: string, secret: string): Buffer {
  return crypto.createHmac("sha256", secret).update(payloadB64, "utf8").digest();
}

export function createLiveSessionToken(nowMs = Date.now()): {
  token: string;
  expiresAt: number;
  maxAgeSeconds: number;
} {
  const secret = getConfiguredSessionSecret();
  if (!secret) {
    throw new Error(
      `STUDIOFLOW_SESSION_SECRET is missing or shorter than ${MIN_SESSION_SECRET_LEN} characters.`
    );
  }

  const nowSec = Math.floor(nowMs / 1000);
  const maxAgeSeconds = getSessionTtlSeconds();
  const payload: SessionTokenPayload = {
    v: 1,
    sub: "live-access",
    iat: nowSec,
    exp: nowSec + maxAgeSeconds,
    jti: crypto.randomBytes(16).toString("hex"),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = signPayload(payloadB64, secret).toString("base64url");
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: payload.exp * 1000,
    maxAgeSeconds,
  };
}

export function verifyLiveSessionToken(
  token: string | null | undefined,
  nowMs = Date.now()
): SessionVerificationResult {
  if (!token || typeof token !== "string") {
    return { valid: false, reason: "missing" };
  }

  const secret = getConfiguredSessionSecret();
  if (!secret) {
    return { valid: false, reason: "unconfigured" };
  }

  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1 || token.indexOf(".", dotIdx + 1) !== -1) {
    return { valid: false, reason: "invalid" };
  }

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, "base64url");
  } catch {
    return { valid: false, reason: "invalid" };
  }

  // Reject non-canonical base64url encodings (e.g. modified trailing padding bits)
  if (providedSig.toString("base64url") !== sigB64) {
    return { valid: false, reason: "invalid" };
  }

  const expectedSig = signPayload(payloadB64, secret);
  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { valid: false, reason: "invalid" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "invalid" };
  }

  if (!parsed || typeof parsed !== "object") {
    return { valid: false, reason: "invalid" };
  }

  const claims = parsed as Partial<SessionTokenPayload>;
  if (
    claims.v !== 1 ||
    claims.sub !== "live-access" ||
    typeof claims.iat !== "number" ||
    !Number.isFinite(claims.iat) ||
    typeof claims.exp !== "number" ||
    !Number.isFinite(claims.exp) ||
    typeof claims.jti !== "string" ||
    claims.jti.length < 16
  ) {
    return { valid: false, reason: "invalid" };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (claims.iat > nowSec + 60) {
    return { valid: false, reason: "invalid" };
  }
  if (nowSec >= claims.exp) {
    return { valid: false, reason: "expired" };
  }

  return { valid: true, expiresAt: claims.exp * 1000, jti: claims.jti };
}

export async function revokeLiveSessionJti(
  jti: string,
  remainingSeconds: number
): Promise<void> {
  if (!jti) return;
  const ttl = Math.max(60, Math.ceil(remainingSeconds));
  const upstash = getUpstashConfig();
  if (upstash) {
    await executeUpstashCommand(upstash.url, upstash.token, [
      "SET",
      `sf:auth:revoked:${jti}`,
      "1",
      "EX",
      ttl,
    ]);
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    devRevokedJtis.set(jti, Date.now() + ttl * 1000);
  }
}

export async function isLiveSessionJtiRevoked(
  jti: string,
  nowMs = Date.now()
): Promise<boolean> {
  const upstash = getUpstashConfig();
  if (upstash) {
    const val = await executeUpstashCommand<string | null>(upstash.url, upstash.token, [
      "GET",
      `sf:auth:revoked:${jti}`,
    ]);
    return val !== null && val !== undefined;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Upstash Redis is required in production for session revocation checks.");
  }

  for (const [k, exp] of devRevokedJtis.entries()) {
    if (exp <= nowMs) devRevokedJtis.delete(k);
  }
  const exp = devRevokedJtis.get(jti);
  return typeof exp === "number" && exp > nowMs;
}

export function extractLiveSessionCookie(
  request?: Pick<Request, "headers"> & {
    cookies?: { get(name: string): { value: string } | undefined };
  }
): string | null {
  if (!request) return null;

  const fromCookies = request.cookies?.get(LIVE_SESSION_COOKIE_NAME)?.value;
  if (typeof fromCookies === "string" && fromCookies.length > 0) {
    return fromCookies;
  }

  const cookieHeader = request.headers?.get("cookie");
  if (!cookieHeader) return null;

  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== LIVE_SESSION_COOKIE_NAME) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }

  return null;
}

export function verifyRequestLiveSession(
  request?: Pick<Request, "headers"> & {
    cookies?: { get(name: string): { value: string } | undefined };
  },
  nowMs = Date.now()
): SessionVerificationResult {
  const token = extractLiveSessionCookie(request);
  return verifyLiveSessionToken(token, nowMs);
}

export async function verifyRequestLiveSessionWithRevocation(
  request?: Pick<Request, "headers"> & {
    cookies?: { get(name: string): { value: string } | undefined };
  },
  nowMs = Date.now()
): Promise<SessionVerificationResult> {
  const base = verifyRequestLiveSession(request, nowMs);
  if (!base.valid) return base;

  try {
    const revoked = await isLiveSessionJtiRevoked(base.jti, nowMs);
    if (revoked) {
      return { valid: false, reason: "revoked" };
    }
    return base;
  } catch {
    return { valid: false, reason: "revocation_unavailable" };
  }
}

export function shouldUseSecureCookie(request?: Pick<Request, "headers" | "url">): boolean {
  if (process.env.NODE_ENV === "production") return true;
  if (!request) return false;
  if (request.headers?.get("x-forwarded-proto") === "https") return true;
  return typeof request.url === "string" && request.url.startsWith("https://");
}

export function serializeLiveSessionCookie(
  token: string,
  maxAgeSeconds: number,
  secure: boolean
): string {
  const attrs = [
    `${LIVE_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function serializeClearLiveSessionCookie(secure: boolean): string {
  return serializeLiveSessionCookie("", 0, secure);
}
