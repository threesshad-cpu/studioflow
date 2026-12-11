# StudioFlow NEXUS 3D

StudioFlow NEXUS 3D is a conversational, image-first AI creative production workspace built with Next.js 15, React 19, TypeScript, Three.js / React Three Fiber, and the `@fal-ai/client` fal Agent SDK (`1.11.0-alpha.4`). Users enter through a five-stage 3D spatial landing experience (`/`) and collaborate in `/studio` with a conversational creative agent over Server-Sent Events (SSE), inspect outputs on a Featured Stage with variation switching, and manage outputs in the contextual Asset Dock. See the one-page product write-up at [PRODUCT_WRITEUP.md](PRODUCT_WRITEUP.md).

> **Important Credit & Verification Notice**
> - **Assignment Prototype Status:** StudioFlow NEXUS 3D is an assignment prototype, not a multi-tenant public SaaS. Public visitors run in zero-credit Mock Mode by default. Enabling authorized Live Mode in production requires `STUDIOFLOW_PROVIDER=fal`, `FAL_KEY`, `STUDIOFLOW_ACCESS_PASSWORD`, `STUDIOFLOW_SESSION_SECRET` (32+ characters), and Upstash Redis (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`); otherwise Live Mode endpoints fail closed (`503`) and unauthenticated Live requests return `401`. Multi-user OAuth remains deferred to Version 2.
> - **Mock/Demo Mode is the default** (`STUDIOFLOW_PROVIDER=mock` or unset) and runs completely locally with **zero external `fal.ai` requests** and **no API key required**.
> - **Verification Split:** One owner-performed manual live `fal.ai` image-generation test (`STUDIOFLOW_PROVIDER=fal`, `fal-agent-sdk`, `fal-ai/nano-banana-2` `COMPLETED`) was completed successfully. Automated checks and GitHub Actions CI run strictly in **Mock Mode / mocked SDK responses only** with zero live API calls or credits spent. Video generation was not tested and remains deferred to Version 2.

---

## Version 1: What Ships Now

- **5-scene 3D spatial landing (`/`):** Midnight Sapphire Three.js/R3F + GSAP narrative (`#enter`, `#describe`, `#clarify`, `#generate`, `#inspect`) with keyboard/hash navigation routing into `/studio`.
- **Three-zone creative workspace (`/studio`):** `SessionSidebar` (sessions & prompt starters), `CreativeThread` + `FeaturedStage` + `FloatingComposer` (`Enter` submit, `Shift+Enter` newline, aspect ratio `Auto` / `1:1` / `16:9` / `9:16`), and `AssetDock` + `MediaLightbox`.
- **Server-side fal Agent SDK orchestration (`STUDIOFLOW_PROVIDER=fal`):** Integrates `falAgent.stream()`, `falAgent.responses.answer()`, and `falAgent.responses.stream()` with `fal.conversation_id` continuity and `aspect_ratio` overrides (verified with TypeScript, mocked SDK tests, and a manual owner live image-generation test).
- **Clarification & progress timeline:** Interactive `ClarificationCard` for `pending_inputs` and step-by-step SSE operation progress (`Analyzing brief` / 6-step simulated pipeline in Mock Mode; `fal.operation` steps in Live Mode).
- **Zero-credit Mock/Demo Mode (default):** Deterministic local simulation using bundled sample assets in `public/samples/` with zero external API calls and explicit `Demo Mode — Simulated Generation` badges.
- **Persistence, Asset Dock & graceful errors:** Versioned `localStorage` (`v1`) session history across reloads, `All` / `Images` / `Mock` filtering, `Asset Details`, asset download handling, Zod input validation, rate limiting, and explicit error/retry states without silent fallback.

## Version 2: What Comes Next (Deferred, Priority Order)

1. **Video Studio (`Video · Soon`):** Lets creators animate generated hero stills into short motion clips inside the same workspace; clearly marked coming soon in V1 (`POST /api/agent` rejects video requests with HTTP `400`).
2. **Reference image, video & URL uploads (`Attach · Soon`):** Lets users ground edits and style transfers in their own brand assets; marked coming soon in V1 so creators are not misled by nonfunctional upload controls.
3. **Server-side persistence & user authentication:** Syncs conversation history across devices and secures public live usage with user accounts, replacing browser-local `localStorage` session storage.
4. **Model selection & custom saved skills:** Gives repeat creators one-click reusable style presets and explicit model overrides once the core conversational loop is validated.
5. **Multi-step plan editing:** Lets users adjust intermediate agent steps before generation runs to avoid wasted iterations and credits.

## Assignment Deliverables Status

- **Required (Included):** Public GitHub repository (`https://github.com/threesshad-cpu/studioflow`), setup/run/environment documentation in `README.md`, explicit Version 1 & Version 2 scope, and one-page product write-up in [PRODUCT_WRITEUP.md](PRODUCT_WRITEUP.md).
- **Optional (Included / Notes):** Public Demo Mode deployment at `https://gostudioai-studioflow.vercel.app` (public visitors run strictly in zero-credit Demo Mode while Live fal.ai Mode is gated behind password authentication and Upstash Redis rate limiting); evaluator walkthrough script provided in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) in lieu of a recorded video.

---

## Dual-Mode Architecture (Mock Default + Explicit Live `fal.ai`)

| Feature | Demo / Mock Mode (`STUDIOFLOW_PROVIDER=mock`, default) | Live `fal.ai` Mode (`STUDIOFLOW_PROVIDER=fal`) |
|---|---|---|
| **API Key (`FAL_KEY`)** | Not required | Required on the server (`.env.local`, never exposed to browser) |
| **External Network Calls** | **Zero** (`fal.ai` is never contacted) | Calls `@fal-ai/client` Agent SDK on the server only |
| **UI Status Badges** | `Demo Mode — Simulated Generation` / `DEMO · SIMULATED` | `Live fal.ai Mode` / `LIVE AI · fal-agent-sdk` |
| **Error Handling** | Deterministic local error simulation (`[simulate-error]`) | Fails accurately without silent fallback to Mock Mode or fake assets |

### What is Real vs. Simulated
- **Real in Version 1:** 5-scene 3D spatial landing (`/#enter`–`/#inspect`), 3-zone Studio workspace (`/studio`), Zod request validation, SSE streaming protocol (`/api/agent`), rate limiting & idempotency dedupe, `localStorage` v1 session persistence, Asset Dock filtering/inspection/downloads, and server-side `@fal-ai/client` `1.11.0-alpha.4` integration (`src/lib/fal-agent.ts` + `src/lib/providers/fal-provider.ts`).
- **Simulated in Demo Mode:** 6-step agent progress pipeline (`Understanding creative intent` → `Preparing asset inspection`), conversational clarifications, follow-up turns, and local bundled sample assets in `public/samples/`.
- **Deferred (Version 2):** Video generation (`Video · Soon`), reference file/URL attachments (`Attach · Soon`), and multi-user server-side database storage.

---

## Requirements & Installation

- **Node.js:** `22` LTS (or compatible Node 20+/22+ runtime)
- **Install dependencies from lockfile:**
  ```bash
  npm ci
  ```
- **Create local environment file (optional for Demo Mode):**
  ```bash
  cp .env.example .env.local
  ```
  `.env.example` contains placeholders only:
  ```env
  STUDIOFLOW_PROVIDER=mock
  FAL_KEY=
  ```
  > Never commit `.env.local` or paste real keys into client code, logs, or screenshots.
  >
  > **Password-Protected Live Mode Variables (Vercel / Server-Only, never prefix with `NEXT_PUBLIC_`):**
  > - `STUDIOFLOW_PROVIDER=fal` — enables Live Mode capability on the server (public visitors still remain in Mock Mode unless authenticated).
  > - `FAL_KEY` — server-side fal.ai API key.
  > - `STUDIOFLOW_ACCESS_PASSWORD` — shared private access password required to unlock Live Mode via `POST /api/auth/unlock`.
  > - `STUDIOFLOW_SESSION_SECRET` — strong random HMAC-SHA256 signing secret (minimum 32 characters, e.g. `openssl rand -hex 32`) for the `HttpOnly`, `Secure`, `SameSite=Lax` session cookie (1-hour default TTL with Redis revocation on lock).
  > - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` — required in `NODE_ENV=production` for brute-force login protection and distributed generation rate limiting (otherwise `/api/auth/unlock` and `/api/agent` Live Mode fail closed with HTTP `503`).

---

## Running & Testing Locally

### Run in Demo / Mock Mode (default, zero API calls)
```bash
npm run dev
```
Open `http://localhost:3000` (or the active port shown by Next.js) for the landing page and `/studio` for the workspace.

### Run Automated Checks (Zero-Credit, Mocked Only)
All automated tests include a `globalThis.fetch` safety guard that blocks any accidental request to `fal.ai` or `fal.run`:
```bash
npm run typecheck
npm run lint
npm test
npm run build
```

### Run Production Server Locally (Demo Mode)
```bash
npm run build
npm run start
```

### API & Health Endpoints
- `POST /api/agent` — Streams Mock Mode locally for public visitors (`requestedMode: "mock"` or when `STUDIOFLOW_PROVIDER=mock`) with explicit SSE keepalive heartbeats (`15`s) and `50`s server stream timeout (`maxDuration = 60`); when `STUDIOFLOW_PROVIDER=fal`, requires a valid password-unlocked `HttpOnly` session (`401` if missing/expired/revoked; `503` if auth or production Upstash Redis is unconfigured) before calling the fal Agent SDK.
- `GET /api/agent/status` — Read-only status recovery endpoint (`agent.responses.retrieve` on fal; never starts a new generation) validating `responseId`, enforcing the same Live Mode session/revocation and Upstash rate-limit checks (`400`/`401`/`403`/`404`/`429`/`503`).
- `POST /api/auth/unlock` & `POST /api/auth/lock` — Password unlock (Upstash brute-force protected, constant-time SHA-256 comparison, 1-hour signed cookie) and logout with Redis `jti` revocation.
- `GET /api/health` — Returns active `provider` (`"mock"` or `"fal"`), `isMock`, `FAL_KEY` presence boolean, and `liveAccess` unlock state (never triggers upstream generation).
- `GET /api/health/agent` — Returns `demo_mode` in Mock Mode; in Live Mode (`STUDIOFLOW_PROVIDER=fal`), requires a valid unlocked Live Mode session (`401` if unauthenticated) before calling `client.agent.conversations.list({ limit: 1 })`.
- `GET /api/health/models` — Returns `demo_mode` in Mock Mode; in Live Mode (`STUDIOFLOW_PROVIDER=fal`), requires a valid unlocked Live Mode session (`401` if unauthenticated) before checking public `https://api.fal.ai/v1/models` reachability.

---

## Owner-Only Manual Live Test Procedure (Completed Once for Image Generation)

One owner-performed manual live image-generation test against `fal.ai` (`fal-agent-sdk` / `fal-ai/nano-banana-2`) was completed successfully. Automated tests and CI continue to use Mock Mode and mocked SDK responses only, and video generation remains deferred to Version 2. The repeatable single-run steps used by the owner are:

1. Open the StudioFlow project locally.
2. Add your `fal.ai` API key personally to `.env.local`: `FAL_KEY=your_key_here`.
3. Set `STUDIOFLOW_PROVIDER=fal` in `.env.local`.
4. Restart the application (`npm run dev`).
5. Open StudioFlow Studio (`/studio`) in the browser.
6. Confirm the header and sidebar show the **Live fal.ai Mode** indicator.
7. Enter one appropriate image-generation prompt (e.g., `"A minimalist sapphire glass perfume bottle on brushed obsidian"`).
8. Manually click **Send** **exactly once**.
9. Wait for the actual `fal.ai` Agent SDK response.
10. Verify the generated image, Featured Stage preview, operation progress timeline, and Asset Dock details (`LIVE AI · fal-agent-sdk`, `Image (Live AI)`).
11. Switch back to `STUDIOFLOW_PROVIDER=mock` in `.env.local`.
12. Restart the application.
13. Verify that Demo Mode (`Demo Mode — Simulated Generation`) works without requiring `FAL_KEY`.
14. Remove the local API key from `.env.local` when it is no longer needed.

> **Credit Note:** The `@fal-ai/client` Agent SDK (`falAgent.stream()`) orchestrates planning and calls downstream image generation models on your fal account, which incurs usage credits on the owner's key for that single manual run.

---

## Known Limitations

- Remote `fal.ai` CDN URLs returned during Live Mode are stored as references in browser `localStorage` and are not permanently re-hosted; expired or CORS-restricted URLs fall back cleanly or report an unavailable asset error on download.
- `Video Studio (V2)` and `Attach` remain clearly marked as `Soon` (coming soon).
- Session history is stored locally in `localStorage` (versioned `v1` schema, bounded to 15 sessions per browser).
