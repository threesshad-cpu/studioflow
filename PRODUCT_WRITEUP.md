# StudioFlow NEXUS 3D — One-Page Product Write-Up

## 1. User Problems Addressed
Creators, product designers, and marketing teams often have a clear visual goal—such as a hero product shot, an architectural concept, or an editorial scene—but face friction translating that intent into diffusion parameters, aspect ratios, and multi-turn prompt tweaks. StudioFlow NEXUS 3D turns visual ideation into a guided conversation: users describe their brief in plain language, answer focused clarification prompts when details are missing, watch real-time generation progress, and inspect results side-by-side with their conversation history.

## 2. Version 1 Features Selected (and Why)
- **Guided 5-Stage Landing (`/`) into 3-Zone Studio (`/studio`):** Introduces the workflow (`Enter` → `Describe` → `Clarify` → `Generate` → `Inspect`) and drops first-time users directly into a workspace with Prompt Starters, an inline composer (`Enter` to send, `Shift+Enter` for newline), and a contextual `AssetDock`.
- **Image-First Agent Loop via `@fal-ai/client` (`1.11.0-alpha.4`):** Implements server-side `falAgent.stream()`, `responses.answer()`, and `responses.stream()` over Server-Sent Events (SSE), preserving `fal.conversation_id` across follow-up turns and forwarding aspect-ratio preferences (`Auto`, `1:1`, `16:9`, `9:16`).
- **Interactive Clarification & Operation Timeline:** Renders `pending_inputs` as selectable `ClarificationCard` choices and normalizes `fal.operation` steps so users understand what the agent is doing rather than staring at an opaque spinner.
- **Featured Stage, Variations & Asset Dock:** Keeps the active visual, prompt reuse, lightbox inspection, downloads, and metadata (`Asset Details`) accessible without scrolling away from the thread.
- **Local Session Persistence (`localStorage` v1) & Zero-Credit Mock Mode:** Restores recent sessions across reloads and provides a deterministic `Demo Mode — Simulated Generation` default so anyone can evaluate the full UX without spending `fal.ai` credits or configuring `FAL_KEY`.

## 3. Version 2 Features (and Why Deferred)
1. **Video Generation (`Video · Soon`):** Clearly labelled coming soon and rejected cleanly at `/api/agent` (`400`) so V1 stays focused on a reliable image-first loop.
2. **Reference Media & URL Uploads (`Attach · Soon`):** Marked unavailable in V1 rather than shipping a stub uploader; avoids asset-hosting complexity while proving core text-to-image direction.
3. **Server-Side Persistence & User Authentication:** Deferred to V2 because `localStorage` (`v1` schema, up to 15 sessions) covers single-browser prototyping without database or OAuth setup.
4. **Manual Model Selection & Saved Skills:** Deferred so V1 lets the Agent SDK handle model orchestration rather than re-exposing parameter complexity.
5. **Editable Multi-Step Plans:** Deferred until real creator usage indicates which intermediate agent steps benefit from manual overrides.

## 4. Product & Technical Trade-Offs
- **Honest "Soon" Boundaries over Half-Finished Controls:** Disabling `Video (V2)` and `Attach` explicitly prevents dead clicks and builds trust with first-time users.
- **Dual-Mode Architecture with No Silent Fallback:** `STUDIOFLOW_PROVIDER` defaults to `"mock"` for safe local demos; when `"fal"` is configured, missing keys or upstream errors fail explicitly instead of silently serving mock assets as real AI outputs.
- **Mocked SDK Verification vs. Live Spend:** `falAgent.stream()` and `answerInput()` are verified in CI/local automation with TypeScript and mocked SDK tests (`tests/studioflow.test.cjs`) so automated runs never touch `fal.ai` billing, alongside a single manual owner live image-generation test.
- **Prototype Scope & Production Guardrails:** Designed as an assignment prototype where public visitors stay in zero-credit Mock Mode and authorized Live Mode (`STUDIOFLOW_PROVIDER=fal`) is gated behind a shared access password (`STUDIOFLOW_ACCESS_PASSWORD`), a 32+ character `STUDIOFLOW_SESSION_SECRET` (`HttpOnly` signed cookie with Upstash Redis revocation), and distributed Upstash Redis login/generation rate limiting—failing closed (`503`) if unconfigured and rejecting unauthenticated Live requests (`401`). Multi-user OAuth remains deferred to V2.
- **Client `localStorage` Persistence:** Simple and zero-infrastructure for V1, with the trade-off that sessions are per-browser and remote live CDN URLs are stored as references rather than permanently re-hosted.

## 5. What I Learned Building This Project
- Modeling SSE updates as normalized atomic snapshots (`AgentResponseView` → `AgentSnapshot`) makes streaming, clarification pauses, cancellation, and retry recovery much easier to keep consistent in React state.
- Separating **runtime provider status** (`/api/health`) from **per-asset provenance** (`isMock`, `provider`, `model`) prevents simulated demo assets and live outputs from ever being mislabelled in mixed history.
- Enforcing strict server-side secret boundaries (`FAL_KEY` never prefixed with `NEXT_PUBLIC_`) plus automated `fetch` network guards lets teams test error paths, timeouts, and UI states thoroughly without risking accidental API spend.
