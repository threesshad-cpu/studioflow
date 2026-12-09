# StudioFlow

StudioFlow is a conversational, image-first AI creative production workspace built with Next.js, TypeScript, and the `@fal-ai/client` fal Agent SDK (`1.11.0-alpha.4`). Users describe a creative brief in natural language, respond to agent clarification prompts when needed, track multi-step operations over Server-Sent Events (SSE), and inspect results in a contextual Asset Dock.

---

## Version 1: What ships now

- **Public landing page (`/`) and spatial creative workspace (`/studio`)**: Midnight Sapphire landing experience routing directly into the three-zone studio (`SessionSidebar`, `CreativeThread` + `FloatingComposer`, `AssetDock`).
- **Server-side fal Agent SDK orchestration (`STUDIOFLOW_PROVIDER=fal`)**: Integrates `falAgent.stream()`, `falAgent.responses.answer()`, and `falAgent.responses.stream()` with `fal.conversation_id` continuity and `fal.generation_settings_overrides.preferences.aspect_ratio` forwarding.
- **Interactive clarification & approval cards (`ClarificationCard`)**: Renders SDK `pending_inputs` (single/multi-select options, custom text, and approval decisions) and resumes the same response stream.
- **Live operation timeline & image previews**: Normalizes SSE snapshots to display `fal.operation` steps, inline image cards, `AssetDock` history, and a full-screen `MediaLightbox`.
- **Local session persistence & prompt starters**: Saves and restores recent threads in `localStorage` across reloads and provides one-click image prompt starters.
- **Development-only mock provider (`STUDIOFLOW_PROVIDER=mock`)**: Simulates streaming, clarification, follow-ups, and error states using explicitly labelled local sample assets in `public/samples/` at zero fal spend (blocked in production).
- **Read-only health diagnostics**: `/api/health`, `/api/health/agent`, and `/api/health/models` verify runtime provider state and configuration without running generation.

## Version 2: What comes next

In priority order, each with why it matters to users:

1. **Reference image, video, and URL uploads** — Lets creators attach their own product shots or style references so the agent can edit and restyle existing assets instead of starting only from text.
2. **Video, audio, and 3D generation** — Expands the workspace from still imagery into multi-format motion and spatial production as live model workflows are verified.
3. **Server-side persistence and user authentication** — Syncs projects, conversation history, and generated asset libraries privately across devices and browsers.
4. **Model selection and custom saved skills** — Gives returning creators control over speed/quality trade-offs and reusable one-click brand workflows.
5. **Multi-step plan editing and richer approval forms** — Lets users inspect and adjust individual agent steps before approving multi-generation runs.

---

## Project introduction & user problem

Creative users often know the visual outcome they want—a luxury product shot, an editorial scene, or a concept study—without knowing which underlying generation model, resolution, or parameter set to configure. StudioFlow replaces parameter-heavy forms with a conversational creative partner that clarifies ambiguous briefs, orchestrates generation, and organizes outputs in one workspace.

**Target audience:** Product designers, marketers, and solo creators who want fast, iterative visual direction through natural conversation.

## Core workflow

1. **Landing (`/`):** Users explore StudioFlow's capabilities and launch `/studio`.
2. **Brief submission:** Users enter a prompt (or select an inspiration card / prompt starter) and optional aspect ratio (`auto`, `1:1`, `16:9`, `9:16`).
3. **Clarification (when triggered):** If the agent emits `waiting_for_input`, `ClarificationCard` collects the user's choice and resumes the response.
4. **Streaming & output:** `POST /api/agent` streams normalized `AgentSnapshot` events over SSE into `CreativeThread` and `AssetDock`.
5. **Continuation & history:** Subsequent prompts pass `conversation` (`fal.conversation_id`) to continue the same thread, and `localStorage` preserves sessions across page reloads.

## Architecture & fal Agent SDK flow

- **Frontend (`/studio`):** `src/app/studio/page.tsx` → `src/components/CreativeWorkspace.tsx` orchestrates `SessionSidebar`, `SpatialHeader`, `CreativeThread`, `FloatingComposer`, `AssetDock`, and `MediaLightbox`. State normalization lives in `src/lib/studio-state.ts` and `src/types/studio.ts`.
- **SSE API route:** `src/app/api/agent/route.ts` validates requests with Zod and delegates to `getAgentProvider()` (`src/lib/agent-provider.ts`).
- **fal Agent SDK orchestration vs. model generation:** `src/lib/fal-agent.ts` initializes `createFalClient({ credentials: process.env.FAL_KEY }).agent`. In `src/lib/providers/fal-provider.ts`, `streamTurn()` calls `falAgent.stream(request, { signal })` so the **Agent SDK** handles planning, clarification (`pending_inputs`), conversation state (`fal.conversation_id`), and downstream model-generation operations (`fal.operation`). `answerInput()` calls `falAgent.responses.answer()` followed by `falAgent.responses.stream()` to resume the same response.
- **Mock provider:** `src/lib/providers/mock-provider.ts` runs only when `NODE_ENV !== "production"` and labels every output `DEV MOCK · SAMPLE ASSETS ONLY`.

## Technology stack

- Node.js `22` LTS (CI & runtime target)
- Next.js `15.5.6` (App Router), React `19.1.0`, TypeScript `5.9.0`
- `@fal-ai/client` `1.11.0-alpha.4`
- Zod `4.1.12`
- CSS Modules (`landing.module.css`) & custom dark design tokens (`globals.css`)

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `FAL_KEY` | Required for `fal` mode | — | Server-side fal API key; never prefixed with `NEXT_PUBLIC_` |
| `STUDIOFLOW_PROVIDER` | Optional | `mock` in development; `fal` in production | Selects `"mock"` or `"fal"`. Setting `"mock"` when `NODE_ENV === "production"` throws `ProviderConfigError`. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Required in production `fal` mode | — | Distributed rate limiter, concurrency cap, idempotency dedupe, and failure cooldown. Production fails closed (`503`) if unset. |
| `STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA` | Optional | `false` | V1 has **no user authentication**. Production live `fal` mode fails closed (`503`) unless a real auth provider is integrated or this is explicitly set to `"true"` for a controlled private beta. |
| `STUDIOFLOW_RATE_LIMIT_MAX` / `_WINDOW_SEC` / `_MAX_CONCURRENCY` | Optional | `20` / `60s` / `2` | Per-client rate limit and active concurrency controls. |
| `STUDIOFLOW_REQUEST_TIMEOUT_MS` | Optional | `120000` | Server-side timeout for `POST /api/agent` streams. |

## Installation & setup

```bash
npm install
cp .env.example .env.local
```

Set `FAL_KEY` in `.env.local` if running live `fal` mode. Never commit `.env.local` or expose `FAL_KEY` in client code.

## Development & test commands

**Run in development mock mode (default when `STUDIOFLOW_PROVIDER` is unset):**
```bash
npm run dev
```

**Run in live fal Agent SDK mode:**
```powershell
$env:STUDIOFLOW_PROVIDER = "fal"
npm run dev
```

**Typecheck, lint, zero-credit tests, and production build:**
```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run start
```

**Read-only health endpoints:**
- `GET /api/health` — active `provider`, `isMock`, `mockAllowed`, `FAL_KEY` presence, and `readiness` flags
- `GET /api/health/agent` — read-only `client.agent.conversations.list({ limit: 1 })` auth check
- `GET /api/health/models` — unauthenticated `GET https://api.fal.ai/v1/models` check

## Production deployment, operations & troubleshooting

- See [docs/PRODUCTION_READINESS.md](docs/PRODUCTION_READINESS.md) for implemented controls, third-party prerequisites (fal billing caps, Upstash Redis, managed auth), launch checklist, and rollback steps.
- **HTTP 503 on `/api/agent` in production:** Expected fail-closed behavior when `UPSTASH_REDIS_REST_URL`/`TOKEN` or authentication configuration is missing.
- **HTTP 429 on `/api/agent`:** Rate limit, concurrency cap, failure cooldown, or duplicate `idempotencyKey` triggered; respect the `Retry-After` header.

## Known limitations

- The SDK-first `falAgent.stream()` and `answerInput()` path in `src/lib/providers/fal-provider.ts` has been verified with TypeScript, production build, and mocked SDK adapter tests; it has **not** yet been executed end-to-end against the live fal Agent service.
- Video generation (`Video · Soon`), reference media/URL uploads (`Attach · Soon`), and in-place image editing are not implemented in Version 1.
- Session history is stored locally in browser `localStorage` (versioned schema `v1`, bounded to 15 sessions) rather than a multi-user database.

## Security notes

- `FAL_KEY` is read exclusively in server-side Node routes/modules and is never bundled into client JavaScript.
- Error messages from the SDK are sanitized via `sanitizeMessage()` in `src/lib/fal-health.ts` and structured logs (`src/lib/logger.ts`) omit prompts, tokens, and headers.
- Security headers (`Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`, and production `Strict-Transport-Security`) are configured in `next.config.ts`.
- Mock mode cannot be enabled in production (`NODE_ENV === "production"`).
