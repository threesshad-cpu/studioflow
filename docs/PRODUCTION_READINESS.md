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
- **Production authentication guard (`src/app/api/agent/route.ts`):**
  - **No user authentication provider is integrated in V1** (`AUTHENTICATION_INTEGRATED = false`). StudioFlow does not treat environment variable presence or `localStorage` session IDs as authentication.
  - In `NODE_ENV=production` with `fal` active, `/api/agent` **fails closed (`503`)** unless `STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA=true` is explicitly opted in for a controlled private beta.
  - Local `mock` development (`NODE_ENV !== "production"`) remains usable without authentication at zero fal spend.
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

- **Live SDK service run not yet verified:** `falAgent.stream()` and `answerInput()` are verified via TypeScript, production build, and mocked SDK adapter tests; live end-to-end execution against fal's Agent service must be manually tested with `STUDIOFLOW_PROVIDER=fal` before launch.
- **Dependency advisory (`postcss` via `next@15.5.6`):** `npm audit` reports a `postcss <=8.5.22` advisory nested in `next`, which requires a major upgrade to `next@16.5.1` to resolve. Deferred to avoid breaking changes in V1.
- **Local-only persistence:** Browser `localStorage` is per-device/per-origin and is not cloud-synced or backed by user accounts.

---

## 4. Launch Checklist

- [ ] `npm run typecheck`, `npm test`, and `npm run build` pass on Node 22 LTS.
- [ ] `FAL_KEY` configured in hosting secret manager with fal.ai billing cap active.
- [ ] `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` configured and verified.
- [ ] Authentication provider integrated (or `STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA=true` intentionally set for private beta).
- [ ] One manual live prompt + clarification flow verified on `/studio` with `STUDIOFLOW_PROVIDER=fal`.
- [ ] `GET /api/health` returns `provider: "fal"`, `isMock: false`, and `readiness.distributedRateLimiterConfigured: true`.

---

## 5. Rollback Procedure

1. **Disable live generation immediately:** Set `STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA=false` (or unset `FAL_KEY` / redeploy previous known-good release) so `/api/agent` fails closed without incurring fal spend.
2. **Revert deployment:** Promote the prior verified commit/deployment in your hosting platform.
3. **Rotate credentials if compromised:** Revoke `FAL_KEY` and `UPSTASH_REDIS_REST_TOKEN` in their respective dashboards and issue replacements.
