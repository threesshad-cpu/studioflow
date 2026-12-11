# StudioFlow Production Readiness

This document tracks the implemented hardening controls, external prerequisites, known risks, launch checklist, and rollback procedure for StudioFlow V1.

---

## 1. Implemented Controls

- **SDK-first Agent orchestration (`STUDIOFLOW_PROVIDER=fal`):** `src/lib/providers/fal-provider.ts` routes creative requests through `@fal-ai/client@1.11.0-alpha.4` (`falAgent.stream()`, `falAgent.responses.answer()`, `falAgent.responses.stream()`), forwarding `idempotencyKey`, `timeoutMs`, and `AbortSignal`.
- **Strict request validation (`src/app/api/agent/route.ts`):**
  - Enforces a `32 KB` payload cap (`413 Payload Too Large`).
  - Strict Zod schemas (`.strict()`) for prompts, conversation/response/request IDs, aspect ratios (`auto | 1:1 | 16:9 | 9:16`), and `idempotencyKey`.
  - Rejects `outputMode: "video"` with HTTP `400` in V1.
- **Rate limiting, concurrency, and failure cooldown (`src/lib/rate-limit.ts`):**
  - Development: process-local `InMemoryRateLimiter` (dev/test only).
  - Production: `UpstashRateLimiter` over HTTPS REST (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`).
  - **Fail-closed:** In `NODE_ENV=production` with `fal` active, requests are rejected (`503`) if Upstash Redis is not configured.
  - **Client IP trust boundary:** `resolveTrustedClientIp()` only reads `x-vercel-forwarded-for` when running on Vercel (`VERCEL=1` or `STUDIOFLOW_TRUST_PROXY_PLATFORM=vercel`), `cf-connecting-ip` when `STUDIOFLOW_TRUST_PROXY_PLATFORM=cloudflare` (under verified Cloudflare origin protection), or `x-real-ip` / rightmost `x-forwarded-for` when `STUDIOFLOW_TRUST_PROXY_HEADERS=true`. Without a verified proxy configuration, it falls back deterministically to `"untrusted-proxy-client"` in production rather than trusting spoofable headers.
- **Password-protected Live Mode access (`src/lib/live-auth.ts`, `src/app/api/auth/unlock/route.ts`, `src/app/api/auth/lock/route.ts`):**
  - Public visitors always default to Demo/Mock Mode and are never silently upgraded to Live Mode.
  - Enabling Live Mode requires `STUDIOFLOW_ACCESS_PASSWORD` (constant-time SHA-256 + `timingSafeEqual` check) and `STUDIOFLOW_SESSION_SECRET` (minimum 32 characters, HMAC-SHA256 signed `HttpOnly`, `Secure` in prod/HTTPS, `SameSite=Lax` cookie with 1-hour default TTL and Upstash Redis `jti` revocation on `POST /api/auth/lock`).
  - `POST /api/auth/unlock` is protected by brute-force Upstash login rate limiting (`sf:login:*`) and fails closed (`503`) in production when Upstash or auth secrets are unconfigured.
  - Every `POST /api/agent` Live Mode request, `GET /api/health/agent`, and `GET /api/health/models` Live check validates the signed non-revoked session cookie on the server before `fal-provider`, `FAL_KEY`, or external `fal.ai` endpoints can run, rejecting unauthorized requests with HTTP `401` (or `403` when server Live Mode is disabled).
- **Multi-user OAuth deferred (`AUTHENTICATION_INTEGRATED = false`):** Full multi-user accounts/OAuth remain deferred to Version 2; V1 uses the shared access password gate above without unrestricted unauthenticated beta fallback.
- **SSE reliability & timeouts:** `Cache-Control: no-store, no-cache, no-transform, must-revalidate`, `X-Request-Id` correlation headers, linked client-disconnect + server-timeout `AbortController`, and single terminal event guarantees.
- **Privacy-safe structured logging (`src/lib/logger.ts`):** Emits JSON logs with `requestId`, `operation`, `provider`, `model`, `durationMs`, `status`, sanitized `errorCode`, and `rateLimitEvent`. Never logs `FAL_KEY`, tokens, headers, or user prompts.
- **Security headers (`next.config.ts`):** `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy`, `poweredByHeader: false`, and `Strict-Transport-Security` in production.
- **Versioned local session persistence (`src/lib/studio-state.ts`):** Versioned schema (`SESSION_SCHEMA_VERSION = 1`), legacy array migration, corruption recovery, bounded history (`15` sessions / `60` messages), and storage-quota fallback trimming.

---

## 2. Required Third-Party Configuration (Before Public Beta)

1. **fal.ai Account & Spend Limits:** Configure `FAL_KEY` (server-side only) and set monthly/daily spend caps directly in the fal.ai billing dashboard.
2. **Upstash Redis (Distributed Rate Limiting):** Provision an Upstash Redis database and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
3. **Managed Authentication (Required before open public launch):** Integrate Clerk or Auth.js and enforce verified user session/token checks inside `POST /api/agent` (updating `AUTHENTICATION_INTEGRATED` only after real token verification is wired) before removing the fail-closed guard.

---

## 3. Known Risks & Honest Limitations

- **Assignment prototype status & verification scope:** One owner-performed manual live image-generation test (`STUDIOFLOW_PROVIDER=fal`, `fal-agent-sdk`, `fal-ai/nano-banana-2` `COMPLETED`) has been completed successfully. Automated regression tests (`npm test`) and GitHub Actions CI run strictly in Mock Mode with mocked SDK responses only. Video generation (`Video (V2)`) is unimplemented/untested and deferred to Version 2. StudioFlow NEXUS 3D is an assignment prototype, not a fully production-ready public service: public deployment requires integrating user authentication and configuring distributed Upstash Redis rate limiting.
- **Dependency advisory (`postcss` via `next@15.5.6`):** `npm audit` reports a `postcss <=8.5.22` advisory nested in `next`, which requires a major upgrade to `next@16.5.1` to resolve. Deferred to avoid breaking changes in V1.
- **Local-only persistence:** Browser `localStorage` is per-device/per-origin and is not cloud-synced or backed by user accounts.

---

## 4. Launch Checklist

- [x] `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass in Mock Mode on Node 22 LTS (verified locally and in GitHub Actions CI).
- [x] One owner-performed manual live image-generation test completed on `/studio` with `STUDIOFLOW_PROVIDER=fal` (`fal-agent-sdk` / `fal-ai/nano-banana-2`).
- [ ] `FAL_KEY` configured in hosting secret manager with fal.ai billing cap active (for live public deployment).
- [ ] `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` configured and verified (required for production Live Mode).
- [ ] Authentication provider integrated (required before public launch; `STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA=true` only for controlled private beta).
- [ ] `GET /api/health` in deployed production returns `provider: "fal"`, `isMock: false`, and `readiness.distributedRateLimiterConfigured: true`.

---

## 5. Rollback Procedure

1. **Disable live generation immediately:** Set `STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA=false` (or unset `FAL_KEY` / redeploy previous known-good release) so `/api/agent` fails closed without incurring fal spend.
2. **Revert deployment:** Promote the prior verified commit/deployment in your hosting platform.
3. **Rotate credentials if compromised:** Revoke `FAL_KEY` and `UPSTASH_REDIS_REST_TOKEN` in their respective dashboards and issue replacements.
