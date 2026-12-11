# StudioFlow NEXUS 3D

StudioFlow NEXUS 3D is a conversational, image-first AI creative production workspace built with Next.js 15, React 19, TypeScript, Three.js / React Three Fiber, and the `@fal-ai/client` fal Agent SDK (`1.11.0-alpha.4`). Users enter through a five-stage 3D spatial landing experience (`/`) and collaborate in `/studio` with a conversational creative agent over Server-Sent Events (SSE), inspect outputs on a Featured Stage with variation switching, and manage outputs in the contextual Asset Dock. See the one-page product write-up at [PRODUCT_WRITEUP.md](PRODUCT_WRITEUP.md).

> **Important Credit & Verification Notice**
> - **Mock/Demo Mode is the default** (`STUDIOFLOW_PROVIDER=mock` or unset) and runs completely locally with **zero external `fal.ai` requests** and **no API key required**.
> - **Automated checks run in Mock Mode only:** All TypeScript, ESLint, and automated unit tests use mocked SDK responses and a `globalThis.fetch` guard that blocks any `fal.ai` / `fal.run` calls. The project owner has completed a manual live `fal.ai` image generation test separately.

---

## Version 1: What Ships Now

- **5-scene 3D spatial landing (`/`):** Midnight Sapphire Three.js/R3F + GSAP narrative (`#enter`, `#describe`, `#clarify`, `#generate`, `#inspect`) with keyboard/hash navigation routing into `/studio`.
- **Three-zone creative workspace (`/studio`):** `SessionSidebar` (sessions & prompt starters), `CreativeThread` + `FeaturedStage` + `FloatingComposer` (`Enter` submit, `Shift+Enter` newline, aspect ratio `Auto` / `1:1` / `16:9` / `9:16`), and `AssetDock` + `MediaLightbox`.
- **Server-side fal Agent SDK orchestration (`STUDIOFLOW_PROVIDER=fal`):** Integrates `falAgent.stream()`, `falAgent.responses.answer()`, and `falAgent.responses.stream()` with `fal.conversation_id` continuity and `aspect_ratio` overrides (verified with TypeScript, mocked SDK tests, and a manual owner live image-generation test).
- **Clarification & progress timeline:** Interactive `ClarificationCard` for `pending_inputs` and step-by-step SSE operation progress (`Analyzing brief` / 6-step simulated pipeline in Mock Mode; `fal.operation` steps in Live Mode).
- **Zero-credit Mock/Demo Mode (default):** Deterministic local simulation using bundled sample assets in `public/samples/` with zero external API calls and explicit `Demo Mode — Simulated Generation` badges.
- **Persistence, Asset Dock & graceful errors:** Versioned `localStorage` (`v1`) session history across reloads, `All` / `Images` / `Mock` filtering, `Asset Details`, asset download handling, Zod input validation, rate limiting, and explicit error/retry states without silent fallback.

## Version 2: What Comes Next (Deferred)

1. **Video Studio (`Video · Soon`):** Clearly marked coming soon in the composer and sidebar; `POST /api/agent` rejects video requests with HTTP `400` in V1.
2. **Reference image, video & URL uploads (`Attach · Soon`):** Marked coming soon so creators are not misled by nonfunctional upload controls.
3. **Server-side persistence & user authentication:** Multi-user database sync and login to replace browser-local `localStorage` session storage.
4. **Model selection & custom saved skills:** Power-user model overrides and reusable studio presets.
5. **Multi-step plan editing:** Granular editing of intermediate agent steps prior to execution.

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

### Read-Only Health Endpoints
- `GET /api/health` — Returns active `provider` (`"mock"` or `"fal"`), `isMock`, and whether `FAL_KEY` is configured on the server (never triggers upstream generation).
- `GET /api/health/agent` — Returns `demo_mode` in Mock Mode; in Live Mode validates `FAL_KEY` presence and calls `client.agent.conversations.list({ limit: 1 })`.
- `GET /api/health/models` — Returns `demo_mode` in Mock Mode; in Live Mode checks reachability of public `https://api.fal.ai/v1/models`.

---

## Owner-Only Manual Live Test Procedure

Live `fal.ai` generation is intentionally **unverified against live billing** until the project owner personally executes this single manual test:

1. Open the final StudioFlow project locally.
2. Add your `fal.ai` API key personally to `.env.local`: `FAL_KEY=your_key_here`.
3. Set `STUDIOFLOW_PROVIDER=fal` in `.env.local`.
4. Restart the application (`npm run dev`).
5. Open StudioFlow Studio (`/studio`) in the browser.
6. Confirm the header and sidebar show the **Live fal.ai Mode** indicator.
7. Enter one appropriate image-generation prompt (e.g., `"A minimalist sapphire glass perfume bottle on brushed obsidian"`).
8. Manually click **Generate** (Send) **exactly once**.
9. Wait for the actual `fal.ai` Agent SDK response.
10. Verify the generated image, Featured Stage preview, operation progress timeline, and Asset Dock handling.
11. Check that the result is explicitly labelled as a live generation (`LIVE AI · fal-agent-sdk`).
12. Switch back to `STUDIOFLOW_PROVIDER=mock` in `.env.local`.
13. Restart the application.
14. Verify that Demo Mode (`Demo Mode — Simulated Generation`) works without requiring `FAL_KEY`.
15. Remove the local API key from `.env.local` when it is no longer needed.

> **Credit Note:** The `@fal-ai/client` Agent SDK (`falAgent.stream()`) orchestrates planning and calls downstream image generation models on your fal account, which incurs usage credits on the owner's key for that single manual run.

---

## Known Limitations

- Remote `fal.ai` CDN URLs returned during Live Mode are stored as references in browser `localStorage` and are not permanently re-hosted; expired or CORS-restricted URLs fall back cleanly or report an unavailable asset error on download.
- `Video Studio (V2)` and `Attach` remain clearly marked as `Soon` (coming soon).
- Session history is stored locally in `localStorage` (versioned `v1` schema, bounded to 15 sessions per browser).
