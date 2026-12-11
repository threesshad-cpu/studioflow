import crypto from "node:crypto";

export type RateLimitDecision =
  | {
      allowed: true;
      mode: "memory_dev" | "upstash_redis";
      release: () => Promise<void>;
    }
  | {
      allowed: false;
      status: 429 | 503;
      reason: "rate_limited" | "concurrency_limited" | "cooldown_active" | "duplicate_request" | "limiter_unconfigured";
      retryAfterSeconds: number;
      message: string;
    };

export type RateLimitConfig = {
  windowMs: number;
  maxRequestsPerWindow: number;
  maxConcurrency: number;
  cooldownFailureThreshold: number;
  cooldownSeconds: number;
  idempotencyTtlSeconds: number;
};

export function getRateLimitConfig(): RateLimitConfig {
  const parsePosInt = (val: string | undefined, fallback: number, min = 1, max = 3600): number => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return Math.floor(n);
  };

  return {
    windowMs: parsePosInt(process.env.STUDIOFLOW_RATE_LIMIT_WINDOW_SEC, 60, 10, 3600) * 1000,
    maxRequestsPerWindow: parsePosInt(process.env.STUDIOFLOW_RATE_LIMIT_MAX, 20, 1, 500),
    maxConcurrency: parsePosInt(process.env.STUDIOFLOW_MAX_CONCURRENCY, 2, 1, 20),
    cooldownFailureThreshold: parsePosInt(process.env.STUDIOFLOW_COOLDOWN_FAILURES, 5, 1, 50),
    cooldownSeconds: parsePosInt(process.env.STUDIOFLOW_COOLDOWN_SECONDS, 60, 5, 3600),
    idempotencyTtlSeconds: 120,
  };
}

export interface RateLimiter {
  acquire(params: {
    clientId: string;
    idempotencyKey?: string;
    isProductionFal: boolean;
  }): Promise<RateLimitDecision>;
  recordFailure(clientId: string): Promise<void>;
  recordSuccess(clientId: string): Promise<void>;
}

export type TrustedProxyPlatform = "vercel" | "cloudflare" | "none";

/**
 * Extract a client IP ONLY from a verified deployment proxy/platform configuration.
 * - Vercel (`VERCEL=1` or `STUDIOFLOW_TRUST_PROXY_PLATFORM=vercel`): reads documented `x-vercel-forwarded-for`.
 * - Cloudflare (`STUDIOFLOW_TRUST_PROXY_PLATFORM=cloudflare`): reads `cf-connecting-ip` (requires verified Cloudflare origin protection).
 * - Reverse proxy (`STUDIOFLOW_TRUST_PROXY_HEADERS=true`): reads `x-real-ip` or rightmost `x-forwarded-for` hop.
 * Otherwise returns a deterministic fallback bucket so unverified headers cannot spoof client identity.
 */
export function resolveTrustedClientIp(
  headers: Pick<Headers, "get">,
  options: {
    trustedProxyPlatform?: TrustedProxyPlatform;
    trustProxyHeaders?: boolean;
    isProduction?: boolean;
  } = {}
): string {
  const envPlatform = process.env.STUDIOFLOW_TRUST_PROXY_PLATFORM?.trim().toLowerCase();
  const platform: TrustedProxyPlatform =
    options.trustedProxyPlatform ??
    (envPlatform === "cloudflare"
      ? "cloudflare"
      : envPlatform === "vercel" || process.env.VERCEL === "1"
        ? "vercel"
        : "none");

  if (platform === "vercel") {
    const vercelIp = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) return vercelIp;
  }

  if (platform === "cloudflare") {
    const cfIp = headers.get("cf-connecting-ip")?.split(",")[0]?.trim();
    if (cfIp) return cfIp;
  }

  const trustProxy =
    options.trustProxyHeaders ?? process.env.STUDIOFLOW_TRUST_PROXY_HEADERS === "true";
  if (trustProxy) {
    const realIp = headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
    const xff = headers.get("x-forwarded-for");
    if (xff) {
      const parts = xff
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      // Rightmost hop is appended by the trusted edge proxy, not the client.
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }

  const isProd = options.isProduction ?? process.env.NODE_ENV === "production";
  return isProd ? "untrusted-proxy-client" : "local-dev";
}

/**
 * Derive a privacy-safe hashed client identifier from request headers.
 * Never stores or logs raw IP addresses.
 */
export function hashClientIdentifier(rawIp: string | null | undefined): string {
  const normalized = (rawIp ?? "local").split(",")[0]?.trim() || "local";
  return crypto.createHash("sha256").update(`studioflow:${normalized}`).digest("hex").slice(0, 24);
}

/**
 * Process-local in-memory limiter for local development and unit tests ONLY.
 * Not production-safe across serverless or multi-instance deployments.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly timestamps = new Map<string, number[]>();
  private readonly active = new Map<string, number>();
  private readonly failures = new Map<string, { count: number; cooldownUntil: number }>();
  private readonly seenIdempotency = new Map<string, number>();

  constructor(private readonly getConfig: () => RateLimitConfig = getRateLimitConfig) {}

  async acquire({
    clientId,
    idempotencyKey,
  }: {
    clientId: string;
    idempotencyKey?: string;
    isProductionFal: boolean;
  }): Promise<RateLimitDecision> {
    const cfg = this.getConfig();
    const now = Date.now();

    // Clean expired idempotency entries
    for (const [k, exp] of this.seenIdempotency.entries()) {
      if (exp <= now) this.seenIdempotency.delete(k);
    }

    if (idempotencyKey) {
      const dedupeKey = `${clientId}:${idempotencyKey}`;
      const existingExp = this.seenIdempotency.get(dedupeKey);
      if (existingExp && existingExp > now) {
        return {
          allowed: false,
          status: 429,
          reason: "duplicate_request",
          retryAfterSeconds: Math.max(1, Math.ceil((existingExp - now) / 1000)),
          message: "A request with this submission key is already being processed.",
        };
      }
      this.seenIdempotency.set(dedupeKey, now + cfg.idempotencyTtlSeconds * 1000);
    }

    const failState = this.failures.get(clientId);
    if (failState && failState.cooldownUntil > now) {
      return {
        allowed: false,
        status: 429,
        reason: "cooldown_active",
        retryAfterSeconds: Math.max(1, Math.ceil((failState.cooldownUntil - now) / 1000)),
        message: "Too many recent failures. Please wait before trying again.",
      };
    }

    const activeCount = this.active.get(clientId) ?? 0;
    if (activeCount >= cfg.maxConcurrency) {
      return {
        allowed: false,
        status: 429,
        reason: "concurrency_limited",
        retryAfterSeconds: 5,
        message: "Too many active requests in progress. Please wait for the current generation to finish.",
      };
    }

    const recent = (this.timestamps.get(clientId) ?? []).filter((ts) => now - ts < cfg.windowMs);
    if (recent.length >= cfg.maxRequestsPerWindow) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + cfg.windowMs - now) / 1000));
      return {
        allowed: false,
        status: 429,
        reason: "rate_limited",
        retryAfterSeconds,
        message: "Rate limit exceeded. Please wait before sending another request.",
      };
    }

    recent.push(now);
    this.timestamps.set(clientId, recent);
    this.active.set(clientId, activeCount + 1);

    let released = false;
    return {
      allowed: true,
      mode: "memory_dev",
      release: async () => {
        if (released) return;
        released = true;
        const curr = this.active.get(clientId) ?? 0;
        if (curr <= 1) this.active.delete(clientId);
        else this.active.set(clientId, curr - 1);
      },
    };
  }

  async recordFailure(clientId: string): Promise<void> {
    const cfg = this.getConfig();
    const now = Date.now();
    const prev = this.failures.get(clientId);
    const nextCount = (prev && prev.cooldownUntil <= now ? prev.count : prev ? prev.count : 0) + 1;
    if (nextCount >= cfg.cooldownFailureThreshold) {
      this.failures.set(clientId, {
        count: 0,
        cooldownUntil: now + cfg.cooldownSeconds * 1000,
      });
    } else {
      this.failures.set(clientId, { count: nextCount, cooldownUntil: 0 });
    }
  }

  async recordSuccess(clientId: string): Promise<void> {
    this.failures.delete(clientId);
  }
}

export async function executeUpstashCommand<T = unknown>(
  restUrl: string,
  restToken: string,
  args: Array<string | number>
): Promise<T> {
  const response = await fetch(restUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${restToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Distributed rate limiter returned HTTP ${response.status}`);
  }
  const data = (await response.json()) as { result?: T; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result as T;
}

/**
 * Distributed Upstash Redis REST rate limiter for production serverless deployments.
 */
export class UpstashRateLimiter implements RateLimiter {
  constructor(
    private readonly restUrl: string,
    private readonly restToken: string,
    private readonly getConfig: () => RateLimitConfig = getRateLimitConfig
  ) {}

  private redisCommand<T = unknown>(args: Array<string | number>): Promise<T> {
    return executeUpstashCommand<T>(this.restUrl, this.restToken, args);
  }

  async acquire({
    clientId,
    idempotencyKey,
  }: {
    clientId: string;
    idempotencyKey?: string;
    isProductionFal: boolean;
  }): Promise<RateLimitDecision> {
    const cfg = this.getConfig();
    const windowSec = Math.max(10, Math.round(cfg.windowMs / 1000));

    if (idempotencyKey) {
      const idemKey = `sf:idem:${clientId}:${idempotencyKey}`;
      const setRes = await this.redisCommand<string | null>([
        "SET",
        idemKey,
        "1",
        "NX",
        "EX",
        cfg.idempotencyTtlSeconds,
      ]);
      if (setRes !== "OK") {
        return {
          allowed: false,
          status: 429,
          reason: "duplicate_request",
          retryAfterSeconds: 10,
          message: "A request with this submission key is already being processed.",
        };
      }
    }

    const cooldownKey = `sf:cd:${clientId}`;
    const cdTtl = await this.redisCommand<number>(["TTL", cooldownKey]);
    if (typeof cdTtl === "number" && cdTtl > 0) {
      return {
        allowed: false,
        status: 429,
        reason: "cooldown_active",
        retryAfterSeconds: cdTtl,
        message: "Too many recent failures. Please wait before trying again.",
      };
    }

    const concKey = `sf:conc:${clientId}`;
    const conc = await this.redisCommand<number>(["INCR", concKey]);
    await this.redisCommand(["EXPIRE", concKey, 180]);
    if (conc > cfg.maxConcurrency) {
      await this.redisCommand(["DECR", concKey]);
      return {
        allowed: false,
        status: 429,
        reason: "concurrency_limited",
        retryAfterSeconds: 5,
        message: "Too many active requests in progress. Please wait for the current generation to finish.",
      };
    }

    const winKey = `sf:rl:${clientId}:${Math.floor(Date.now() / cfg.windowMs)}`;
    const count = await this.redisCommand<number>(["INCR", winKey]);
    if (count === 1) {
      await this.redisCommand(["EXPIRE", winKey, windowSec]);
    }
    if (count > cfg.maxRequestsPerWindow) {
      await this.redisCommand(["DECR", concKey]);
      return {
        allowed: false,
        status: 429,
        reason: "rate_limited",
        retryAfterSeconds: windowSec,
        message: "Rate limit exceeded. Please wait before sending another request.",
      };
    }

    let released = false;
    return {
      allowed: true,
      mode: "upstash_redis",
      release: async () => {
        if (released) return;
        released = true;
        try {
          const left = await this.redisCommand<number>(["DECR", concKey]);
          if (left <= 0) await this.redisCommand(["DEL", concKey]);
        } catch {
          // Best-effort cleanup; 180s TTL prevents permanent lockouts
        }
      },
    };
  }

  async recordFailure(clientId: string): Promise<void> {
    const cfg = this.getConfig();
    const failKey = `sf:fail:${clientId}`;
    const count = await this.redisCommand<number>(["INCR", failKey]);
    await this.redisCommand(["EXPIRE", failKey, cfg.cooldownSeconds]);
    if (count >= cfg.cooldownFailureThreshold) {
      await this.redisCommand(["SET", `sf:cd:${clientId}`, "1", "EX", cfg.cooldownSeconds]);
      await this.redisCommand(["DEL", failKey]);
    }
  }

  async recordSuccess(clientId: string): Promise<void> {
    await this.redisCommand(["DEL", `sf:fail:${clientId}`]);
  }
}

const devLimiterSingleton = new InMemoryRateLimiter();

export type LoginRateLimitConfig = {
  windowMs: number;
  maxAttemptsPerWindow: number;
  lockoutFailures: number;
  lockoutSeconds: number;
};

export type LoginRateDecision =
  | { allowed: true }
  | {
      allowed: false;
      status: 429;
      reason: "rate_limited" | "cooldown_active";
      retryAfterSeconds: number;
      message: string;
    };

export interface LoginRateLimiter {
  checkAttempt(clientId: string): Promise<LoginRateDecision>;
  recordFailure(clientId: string): Promise<void>;
  recordSuccess(clientId: string): Promise<void>;
}

export function getLoginRateLimitConfig(): LoginRateLimitConfig {
  const parsePosInt = (val: string | undefined, fallback: number, min = 1, max = 3600): number => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return Math.floor(n);
  };

  return {
    windowMs: parsePosInt(process.env.STUDIOFLOW_LOGIN_WINDOW_SEC, 900, 30, 3600) * 1000,
    maxAttemptsPerWindow: parsePosInt(process.env.STUDIOFLOW_LOGIN_MAX_ATTEMPTS, 10, 3, 50),
    lockoutFailures: parsePosInt(process.env.STUDIOFLOW_LOGIN_LOCKOUT_FAILURES, 5, 2, 20),
    lockoutSeconds: parsePosInt(process.env.STUDIOFLOW_LOGIN_LOCKOUT_SEC, 900, 30, 3600),
  };
}

export class InMemoryLoginRateLimiter implements LoginRateLimiter {
  private readonly attempts = new Map<string, number[]>();
  private readonly failures = new Map<string, { count: number; lockoutUntil: number }>();

  constructor(private readonly getConfig: () => LoginRateLimitConfig = getLoginRateLimitConfig) {}

  async checkAttempt(clientId: string): Promise<LoginRateDecision> {
    const cfg = this.getConfig();
    const now = Date.now();

    const failState = this.failures.get(clientId);
    if (failState && failState.lockoutUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((failState.lockoutUntil - now) / 1000));
      return {
        allowed: false,
        status: 429,
        reason: "cooldown_active",
        retryAfterSeconds,
        message: "Too many failed unlock attempts. Please wait before trying again.",
      };
    }

    const recent = (this.attempts.get(clientId) ?? []).filter((ts) => now - ts < cfg.windowMs);
    if (recent.length >= cfg.maxAttemptsPerWindow) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + cfg.windowMs - now) / 1000));
      return {
        allowed: false,
        status: 429,
        reason: "rate_limited",
        retryAfterSeconds,
        message: "Too many unlock requests. Please wait before trying again.",
      };
    }

    recent.push(now);
    this.attempts.set(clientId, recent);
    return { allowed: true };
  }

  async recordFailure(clientId: string): Promise<void> {
    const cfg = this.getConfig();
    const now = Date.now();
    const prev = this.failures.get(clientId);
    const prevCount = prev && prev.lockoutUntil <= now ? prev.count : 0;
    const nextCount = prevCount + 1;

    if (nextCount >= cfg.lockoutFailures) {
      this.failures.set(clientId, {
        count: 0,
        lockoutUntil: now + cfg.lockoutSeconds * 1000,
      });
    } else {
      this.failures.set(clientId, { count: nextCount, lockoutUntil: 0 });
    }
  }

  async recordSuccess(clientId: string): Promise<void> {
    this.failures.delete(clientId);
  }
}

export class UpstashLoginRateLimiter implements LoginRateLimiter {
  constructor(
    private readonly restUrl: string,
    private readonly restToken: string,
    private readonly getConfig: () => LoginRateLimitConfig = getLoginRateLimitConfig
  ) {}

  private redisCommand<T = unknown>(args: Array<string | number>): Promise<T> {
    return executeUpstashCommand<T>(this.restUrl, this.restToken, args);
  }

  async checkAttempt(clientId: string): Promise<LoginRateDecision> {
    const cfg = this.getConfig();
    const windowSec = Math.max(30, Math.round(cfg.windowMs / 1000));

    const lockTtl = await this.redisCommand<number>(["TTL", `sf:login:lock:${clientId}`]);
    if (typeof lockTtl === "number" && lockTtl > 0) {
      return {
        allowed: false,
        status: 429,
        reason: "cooldown_active",
        retryAfterSeconds: lockTtl,
        message: "Too many failed unlock attempts. Please wait before trying again.",
      };
    }

    const winKey = `sf:login:rl:${clientId}:${Math.floor(Date.now() / cfg.windowMs)}`;
    const count = await this.redisCommand<number>(["INCR", winKey]);
    if (count === 1) {
      await this.redisCommand(["EXPIRE", winKey, windowSec]);
    }
    if (count > cfg.maxAttemptsPerWindow) {
      return {
        allowed: false,
        status: 429,
        reason: "rate_limited",
        retryAfterSeconds: windowSec,
        message: "Too many unlock requests. Please wait before trying again.",
      };
    }

    return { allowed: true };
  }

  async recordFailure(clientId: string): Promise<void> {
    const cfg = this.getConfig();
    const failKey = `sf:login:fail:${clientId}`;
    const count = await this.redisCommand<number>(["INCR", failKey]);
    await this.redisCommand(["EXPIRE", failKey, cfg.lockoutSeconds]);
    if (count >= cfg.lockoutFailures) {
      await this.redisCommand(["SET", `sf:login:lock:${clientId}`, "1", "EX", cfg.lockoutSeconds]);
      await this.redisCommand(["DEL", failKey]);
    }
  }

  async recordSuccess(clientId: string): Promise<void> {
    await this.redisCommand(["DEL", `sf:login:fail:${clientId}`]);
  }
}

const devLoginLimiterSingleton = new InMemoryLoginRateLimiter();

export function isDistributedRateLimiterConfigured(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() &&
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );
}

/**
 * Multi-user OAuth/account authentication is not integrated in V1.
 * Shared-password Live Mode gating is handled separately by live-auth.ts.
 */
export const AUTHENTICATION_INTEGRATED = false;

export function getRateLimiter(): RateLimiter | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    return new UpstashRateLimiter(url, token);
  }
  if (process.env.NODE_ENV !== "production") {
    return devLimiterSingleton;
  }
  return null;
}

export function getLoginRateLimiter(): LoginRateLimiter | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    return new UpstashLoginRateLimiter(url, token);
  }
  if (process.env.NODE_ENV !== "production") {
    return devLoginLimiterSingleton;
  }
  return null;
}
