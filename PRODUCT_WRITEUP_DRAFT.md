# StudioFlow — One-Page Product Write-Up

## 1. Product and problem
Creative users often know what they want visually—a luxury product hero, an editorial scene, or a concept study—but struggle with model selection, prompt syntax, and aspect-ratio parameters. StudioFlow solves this by turning visual creation into a guided conversation: users state a goal in plain language, answer clarifying questions when needed, and review results in one workspace.

## 2. Target user
Independent creators, product designers, and marketing teams who want rapid visual ideation without configuring low-level diffusion pipelines.

## 3. Solution
StudioFlow pairs a Midnight Sapphire landing page (`/`) with a spatial creative workspace (`/studio`). In the studio, a floating command composer sends briefs over Server-Sent Events (SSE) to a server-side provider adapter that supports both the `@fal-ai/client` Agent SDK (`fal`) and an explicitly labelled development-only mock provider (`mock`).

## 4. Version 1 features and why selected
- **Image-first conversational workspace (`/studio`)**: Delivers the core prompt-to-image loop with `Enter`/`Shift+Enter` ergonomics.
- **fal Agent SDK streaming & clarification**: Wires `falAgent.stream()`, `falAgent.responses.answer()`, and `falAgent.responses.stream()` so the agent can clarify ambiguous briefs and maintain `fal.conversation_id` across turns.
- **Operation timeline, Asset Dock & Lightbox**: Reduces wait-time uncertainty during multi-step runs and keeps generated outputs inspectable alongside the thread.
- **Local session history (`localStorage`)**: Lets users revisit recent creations across page reloads without adding database/auth complexity.
- **Dev-only mock provider & read-only diagnostics**: Enables zero-spend UI/SSE testing and safe credential checks without leaking `FAL_KEY`.

## 5. Version 2 features and why deferred
1. **Reference image, video, and URL uploads** — Enables editing real user assets; deferred to keep V1 focused on text-to-image orchestration without storage/upload pipelines.
2. **Video, audio, and 3D generation** — Expands media types; deferred because image generation proves the core agent loop within the 1–2 day scope.
3. **Server-side persistence and user login** — Syncs work across devices; deferred as unnecessary overhead for a single-user V1 prototype.
4. **Model selection and custom saved skills** — Adds power-user control; deferred so first-time users rely on the agent's orchestration.
5. **Multi-step plan editing** — Gives granular step control; deferred until live usage shows where users want manual intervention.

## 6. Technical architecture
Next.js 15 App Router + TypeScript frontend (`CreativeWorkspace`) communicates with `POST /api/agent` over SSE. `src/lib/agent-provider.ts` routes between `fal-provider.ts` (using `@fal-ai/client` `1.11.0-alpha.4` with `aspectRatio` mapped to `fal.generation_settings_overrides.preferences.aspect_ratio`) and `mock-provider.ts` (blocked when `NODE_ENV === "production"`). Per-asset provenance (`isMock`, `provider`, `model`) is normalized in `src/lib/studio-state.ts` so historical mock samples and live outputs remain clearly distinguished.

## 7. Key trade-offs
- **Image-first V1 over multi-modal breadth:** Disabled video generation (`Video · Soon`) and uploads (`Attach · Soon`) in UI controls rather than shipping partial or misleading stubs.
- **Mocked SDK verification vs. live spend:** Verified the refactored `falAgent.stream()` and `answerInput()` pipeline using strict TypeScript types and a mocked SDK adapter; live end-to-end execution against fal's Agent service remains unverified until a live run is triggered.

## 8. What was learned
- Treating SSE updates as full atomic snapshots (`AgentResponseView`) rather than text deltas simplifies state reconciliation and keeps clarification/progress UI consistent.
- Separating global runtime provider status (`/api/health`) from per-asset historical provenance prevents stale mock badges when switching providers across sessions.
