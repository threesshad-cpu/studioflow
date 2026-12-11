# StudioFlow NEXUS 3D — Evaluator Demo Script

> **Zero-Credit Default:** StudioFlow NEXUS 3D runs in **Mock Mode** (`STUDIOFLOW_PROVIDER=mock` or unset) by default. This entire walkthrough runs locally with **no API key**, **no `fal.ai` requests**, and **zero credits spent**. Every simulated output is explicitly labelled as a demo asset and must never be presented as real AI output.

---

## Mode Distinction at a Glance

| Mode | Header & Sidebar Badges | Asset & Details Labels | Execution |
|---|---|---|---|
| **Mock Mode (Default)** | `Demo Mode — Simulated Generation` · `Mock Active · No External API` | `DEMO · SIMULATED`, `IMAGE (V1) · Simulated Demo`, `Image (Demo)` / `Local Demo Asset` | Local deterministic simulation using bundled assets in `public/samples/` and `public/images/stages/` |
| **Live fal.ai Mode** (`STUDIOFLOW_PROVIDER=fal`) | `Live fal.ai Mode` · `FAL key configured · Agent access unverified` | `LIVE AI · fal-agent-sdk`, `Image (Live AI)` / provider-reported dimensions (or `Not reported by provider`) | Server-side `@fal-ai/client` Agent SDK (`falAgent.stream()`, `responses.answer()`, `responses.stream()`) |

---

## 1. Open the Landing Page (`/`)
1. Run `npm run dev` (in default Mock Mode) and open `http://localhost:3000`.
2. Observe the 5-stage Midnight Sapphire 3D spatial narrative in the top navigation pill:
   - `Enter` (`#enter`) → `Describe` (`#describe`) → `Clarify` (`#clarify`) → `Generate` (`#generate`) → `Inspect` (`#inspect`).
3. Click **Begin Story →** (or use the mouse wheel, keys `1`–`5`, or bottom stage dots) to step through the 3D scenes.

## 2. Enter the Studio (`/studio`)
1. Click **Enter Studio →** in the top-right header to open `/studio`.
2. Confirm the Mock Mode indicators in the top header (`Demo Mode — Simulated Generation` and `Mock Active · No External API`) and left sidebar footer (`Demo Mode — Simulated Generation` / `Local demo assets · Zero API calls`).
3. Note the honest V1/V2 boundaries in the composer (`Image (V1)` active, `Video · Soon` and `Attach · Soon` disabled) and aspect ratio controls (`Ratio: Auto`, `1:1`, `16:9`, `9:16`).

## 3. Submit a Creative Image Prompt
1. Click **+ New Session** (or start directly from the welcome screen).
2. Choose a starter chip (e.g., **Product hero**, **Editorial scene**, **Concept art**, **Environment**) or type a prompt such as `"A minimalist cobalt glass perfume bottle on dark stone"` and press `Enter` (use `Shift+Enter` for a newline).
   - *Optional:* To preview interactive clarification, include `"please clarify"` in the prompt to trigger a `ClarificationCard` (`waiting_for_input`).

## 4. Observe the Agent Response & Six Progress Stages
1. In the left **Creative Thread**, watch the StudioFlow assistant response stream over SSE (`POST /api/agent`) with the `MOCK SAMPLE` badge.
2. Expand or observe the **Operation Timeline** stepping through the six simulated progress stages:
   1. `Understanding creative intent`
   2. `Refining visual direction`
   3. `Preparing composition`
   4. `Simulating image generation`
   5. `Creating demo output`
   6. `Preparing asset inspection`
   *(In **Live fal.ai Mode**, this timeline displays real `fal.operation` steps returned by the Agent SDK.)*

## 5. Inspect the Generated Image on the Featured Stage
1. Once completed, the resulting preview appears on the **Featured Stage** beside the thread (with a compact `Demo output · Active on Stage` reference in the thread so the image is not duplicated).
2. Point out the `IMAGE (V1) · Simulated Demo` badge (or `LIVE AI · fal-agent-sdk` in Live Mode), prompt caption, **Reuse prompt**, **Download ↓**, **Open ↗**, **↻ Regenerate**, and **⛶ Expand** (opens the full-screen `MediaLightbox`; press `Escape` to close).

## 6. Demonstrate the Asset Dock & Asset Details
1. Open or inspect the right-hand **Session assets** dock (`Asset Dock` in the sidebar or **Assets** button in the header).
2. Show the filter tabs (`All`, `Images`, `Mock`), the asset card (`DEMO · SIMULATED` or `LIVE AI`), and the **Inspect**, **Reuse**, and download (`↓`) actions.
3. Review the **Asset Details** card at the bottom of the dock:
   - **Mock Mode:** `Type: Image (Demo)`, `Dimensions: Local Demo Asset`, and `Prompt` with **Copy**.
   - **Live fal.ai Mode:** `Type: Image (Live AI)`, `Dimensions: <width × height>` (or `Not reported by provider` if omitted), `Provider: fal-agent-sdk`, and `Prompt` with **Copy**.

## 7. Verify Session History Persistence
1. Send a follow-up refinement prompt (e.g., `"Shift to warmer amber rim lighting"`) to confirm conversation continuity.
2. Refresh the browser page: the session appears under **RECENT SESSIONS** in the left sidebar (persisted in `localStorage` under the `v1` session schema) and restores messages and assets when selected.
