# StudioFlow — Demo Recording Script (3–5 Minutes)

> **Recording note:** Segments marked **[MOCK DEMO]** can be recorded immediately at zero spend (`STUDIOFLOW_PROVIDER=mock`). Segments marked **[REQUIRES LIVE FAL AGENT TEST]** should only be recorded after running one live `STUDIOFLOW_PROVIDER=fal` session—never present a mock sample as live AI output.

---

## 0:00–0:30 · Product Introduction
- **Screen:** Open `/` (Midnight Sapphire landing page).
- **Narration:** Introduce StudioFlow as an AI creative production workspace built on Next.js, TypeScript, and the `@fal-ai/client` Agent SDK. Highlight the core problem: creators know what they want visually, but configuring models and parameters gets in the way.
- **Action:** Hover over the hero CTAs and scroll briefly to `#features` and `#workflows`.

## 0:30–1:00 · First-Time User Experience
- **Screen:** Click **Get Started Free** → lands on `/studio`.
- **Narration:** Point out the three-zone spatial layout (collapsible left rail with prompt starters & recent sessions, central creative thread + floating composer, right-hand Asset Dock), and note the truthful topbar provider badge (`DEV MOCK · SAMPLE ASSETS ONLY` in mock mode, or `LIVE AI · FAL` in live mode).
- **Action:** Click `+ New creation` to show a clean starting state.

## 1:00–2:00 · Creative Prompt & Agent Conversation
- **Screen:** `FloatingComposer` at the bottom of `/studio`.
- **Narration:** Explain how users can pick an aspect ratio (`auto`, `1:1`, `16:9`, `9:16` — forwarded via `fal.generation_settings_overrides.preferences.aspect_ratio`) while unsupported V2 features (`Video · Soon`, `Attach · Soon`) are honestly disabled.
- **Action [MOCK DEMO]:** Click a prompt starter or type `"please clarify"` and press `Enter`.

## 2:00–3:00 · Clarification, Generation Progress & Image Result
- **Screen:** `CreativeThread` showing `OperationTimeline` and `ClarificationCard`.
- **Narration:** Show how `waiting_for_input` renders an interactive `ClarificationCard`. Selecting an option calls `POST /api/agent` → `answerInput()` (`falAgent.responses.answer()` + `falAgent.responses.stream()` in live mode, or simulated in mock mode).
- **Action [MOCK DEMO or REQUIRES LIVE FAL AGENT TEST]:** Select **Product still (SVG)** → click **Continue** → watch the operation timeline complete and the image appear in the thread and Asset Dock.

## 3:00–4:00 · Asset Inspection & Conversation History
- **Screen:** `AssetDock` and `MediaLightbox`.
- **Narration:** Click **Inspect** to open the full-screen `MediaLightbox`, show metadata/provenance labels (`DEV MOCK SAMPLE · NOT REAL AI` vs. `LIVE AI · fal-agent-sdk`), press `Escape` to close, click **Reuse prompt**, and send a follow-up prompt showing `conversation` continuity and `localStorage` session restoration after a browser refresh.

## 4:00–5:00 · Technical Architecture & Version 2 Decisions
- **Screen:** Briefly show `src/lib/providers/fal-provider.ts` and `README.md`.
- **Narration:** Summarize the provider adapter (`fal` vs. dev-only `mock` blocked in production), read-only `/api/health` diagnostics, and why uploads, video generation, auth, and model picking were intentionally deferred to Version 2.
