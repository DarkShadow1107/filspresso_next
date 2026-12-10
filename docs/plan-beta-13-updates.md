# Plan: LFM 3 transition, llama.cpp-style UI, orchestration frameworks, and Go/Kotlin consolidation

## 1. Goal and fixed decisions

This plan covers:

1. Retiring LFM 2.5 completely and using all four LFM 3 models: 1.7B, VL 2B, Audio 2B and Omni 2B.
2. Adding a system-wide **Notices** page with a bell icon and the retirement announcements.
3. Keeping native OpenAI tool calls while making the web Playground and WinUI desktop app look as close to llama.cpp's default UI as practical, without removing features.
4. Using LangChain/LangGraph for the web agent orchestration and choosing between Semantic Kernel and Microsoft.Extensions.AI for desktop.
5. Keeping llama.cpp at its current version if it supports LFM 3.
6. Moving Kotlin into the existing NestJS stack and deciding separately whether Go should follow.
7. Keeping Java, Rust and Redis as they are.
8. Refining the Kafelot chat UI to be cleaner, more stable and easier to maintain.

Fixed decisions from the request:

- **llama.cpp:** do not update if the pinned build supports LFM 3. `docker-compose.yml` pins `server-cuda-b12464`, and its own comment says LFM 3 needs b11960+. The plan therefore keeps `b12464` and adds qualification instead of an upgrade.
- **Tool protocol:** keep OpenAI-style native `tool_calls`. Do not switch to llama.cpp's Web UI or its tool-call UI as the application protocol.
- **UI:** restyle only. Do not remove Playground features.
- **LFM 3 lineup:** all four LFM 3 models are the product lineup and should be used. LFM 2.5 is removed.
- **Free tier:** uses LFM 3 1.7B. Kafelot's free model follows the same replacement unless separately decided.
- **Notices:** system-wide content, not personalized. The page lists every notice; the navbar uses a bell icon.
- **Kotlin:** move into NestJS.
- **Go:** evaluate separately. This plan recommends moving it too, but only if one backend language is the goal.
- **Java, Rust, Redis:** no consolidation or removal.

## 2. Current-state facts this plan relies on

- `app.py` is FastAPI (`app = FastAPI(...)`); Flask is gone. Remaining "Flask" references are historical comments.
- `docs/nestjs-migration-progress.md` marks the Express-to-NestJS backend migration complete. The Python AI gateway and the polyglot sidecars remain separate services by design.
- All four LFM 3 GGUFs exist under `models/model/`, and `models/router-presets.ini` defines them. `src/lib/modelAccess.ts` maps them to tiers.
- The effective `PLAYGROUND_AGENT_MODEL_FILES` in Compose currently lists LFM 2.5 files only. LFM 3 is not agent-enabled until that value changes.
- `go-ops-service` exposes `/health`, `/events/ingest` and `/events/stats`, storing events in Redis. `OperationsService` calls it directly.
- `kotlin-subscription-service` exposes health, quote and reconcile. `SubscriptionsEngineService` calls it. Its price table duplicates `SUBSCRIPTION_PRICES` in `nestjs-backend/src/subscriptions/subscriptions.service.ts`.
- Redis is used by the NestJS session cache, shared rate limiting, the Go ops event store, and Spectre's Celery/rate limiting.
- There is no existing Notices page. The shared icon manifest `src/icons/playground-icons.json` has no bell entry; only `src/icons/bell-off-icon.tsx` exists.
- The main Privacy Policy mentions GDPR once, in "Your Rights", as an example of applicable law. The Terms and Conditions have a general data-handling clause but no GDPR section. The Kafelot privacy page has no explicit GDPR section.
- The Kafelot chat lives in `src/components/CoffeeRecommender.tsx` (3,476 lines), with its styling mixed into `src/styles/globals.css` (4,765 lines). There are no Kafelot-specific tests.
- The Kafelot transcript keys messages by array index, creates image object URLs during render without revoking them, and uses a custom wheel-momentum scroll handler. Request cleanup clears shared refs without checking which request owns them.
- Today is 10 December 2026, so both retirement dates are already in the past. The Notices UI should present them as dated records, not future notices.

## 3. Resolved product decisions

- The Free tier uses **LFM 3 1.7B**. This replaces LFM 2.5 230M in the Playground and is announced in Notices. Kafelot's free model follows the same replacement unless a separate decision is made.
- All four LFM 3 models - 1.7B, VL 2B, Audio 2B and Omni 2B - are part of the lineup and should be selectable where their modality and plan allow.
- **Notices** is a system-wide page, not a per-user inbox. It shows all notices.
- **Kotlin** moves into NestJS. **Go** is evaluated separately.

This resolves the earlier Free-tier blocker. The remaining implementation risk is keeping historical LFM 2.5 sessions and billing readable while removing LFM 2.5 from new selection and routing.

## 4. Workstream A: retire LFM 2.5 and enable LFM 3 agent tools

### A1. Define "retired"

Retired means:

- not selectable in either client;
- not routable for new turns;
- not advertised by the model catalogue;
- not present in the llama.cpp router presets;
- not in the agent allowlist.

It does **not** mean deleting historical records. Old conversations, run history and billing rows must remain readable. A request for a retired model should return a clear `410 MODEL_RETIRED` response pointing users to the Notices page, not an opaque 404.

### A2. Runtime and Compose

Files:

- `models/router-presets.ini`
- `docker-compose.yml`
- `models/tanka.py`
- `models/residency.py`
- `models/playground_compaction.py`
- deployment `.env` values (do not print secrets)

Changes:

1. Remove the `[LFM2.5-230M-Q4_K_M]` preset. Keep every LFM 3 preset.
2. Set `PLAYGROUND_AGENT_MODEL_FILES` to the LFM 3 files: `LFM3-1.7B-Q4_K_M.gguf`, `LFM3-VL-2B-Q4_K_M.gguf`, `LFM3-Audio-2B-Q4_K_M.gguf` and `LFM3-Omni-2B-Q4_K_M.gguf`. All four are used by the product. Each must pass a live native-tool-call qualification before it is advertised for agent tools; a multimodal model that cannot produce valid native calls stays available for chat/media but is not advertised for tools. The text/tool protocol itself remains text-only.
3. Remove every LFM 2.5 entry from that allowlist.
4. Change the `LLAMA_CPP_MODEL` default from LFM 2.5 to LFM 3 1.7B, or remove the default if the runtime can resolve it from the request.
5. Remove the 230M special cases:
   - `TEXT_MODEL_230M` and its label/base-URL map in `models/tanka.py`;
   - the 230M-only search follow-up branch;
   - the 230M concurrency and latency defaults in `models/residency.py`;
   - the 230M context entry in `models/playground_compaction.py`.
6. Keep the LFM 2.5 GGUF on disk temporarily as a rollback artifact. Do not delete model weights until the release is signed off.

Do **not** change `AI_MODELS_IMAGE` unless LFM 3 qualification fails.

### A3. Selection, catalogue and pricing

Web:

- `src/lib/modelAccess.ts`: remove LFM 2.5 from selectable keys, tier matrix and default selection. Keep a separate historical map for labels/context so old sessions still render.
- Keep all four LFM 3 models in the catalogue with their modality/tier rules; the Free tier defaults to LFM 3 1.7B.
- Any model picker must show retired models as read-only history, not as choices.

Backend:

- `nestjs-backend/src/desktop/text-models.ts`: keep LFM 2.5 in the historical map only. It must not appear in `playgroundTextModelKeys()` or `isPlaygroundTextModel()`.
- `nestjs-backend/src/billing/model-pricing.ts`: retain the historical rate row for past usage. Mark it retired and exclude it from the catalogue response.
- `nestjs-backend/src/kafelot/model-usage.service.ts`: make LFM 3 1.7B the Free-tier model and remove LFM 2.5 from the active matrix.
- `nestjs-backend/src/desktop/desktop.controller.ts`: do not advertise the retired model.
- Database rows for past usage remain. If catalogue rows exist in PostgreSQL, add a migration that marks them retired rather than deleting them.

Desktop:

- `playground-desktop/src/Filspresso.Core/Storage/DesktopPreferences.cs`: remove LFM 2.5 from `SelectableModels`; keep it in `KnownModels` for restoring old sessions. All four LFM 3 models remain selectable where their modality is supported.
- Update `ModelCatalogue`, saved-session restore and send guards so an old session can be opened but not resent on the retired model.
- `NativeProposalReview.IsTextModel` currently assumes the first six `KnownModels` are text models. Replace that positional assumption with an explicit modality lookup when the LFM 2.5 entry is removed.

### A4. Notices page

This is system-wide content, not a personalized inbox.

Backend:

- Add `NoticesService` and `GET /api/playground/notices`. The route is public because notices carry no account data.
- Return a bounded, plain-text list. No HTML.
- Store `id`, `title`, `body`, `publishedAt`, `status` and an optional `link` as UTC timestamps.
- Keep no per-account read/unread rows. The page always returns every notice. If the bell shows a dot, derive it from a local last-seen timestamp only.
- Records:
  1. **LFM 2.5 retirement notice** - "LFM 2.5 will be retired on 9th December 2026."
  2. **LFM 2.5 retirement complete** - "LFM 2.5 models are retired completely on 10th December 2026. The only models currently working are LFM 3 models."
  3. **Free plan model change** - "The Free plan now uses LFM 3 1.7B." If exactly two records are required, fold this sentence into record 2 instead.
- Both retirement records are shown as dated records from 10 December 2026 onward.

Web:

- Add `"notices"` to the Playground view union.
- Add a Bell button to the rail in `PlaygroundWorkspace.tsx`.
- Add a `notices` page slug and a bell link in the site-wide `Navbar` as well.
- Add `NoticesContent.tsx` listing all notices in order.
- Add `src/icons/bell-icon.tsx` (only `bell-off-icon.tsx` exists), map it as `notices` in `WorkspaceIcon.tsx`, and add it to `src/icons/playground-icons.json`.

Desktop:

- Add a Notices item with the bell icon to `MainWindow.xaml`'s rail.
- Add `NoticesPage.xaml` / `.xaml.cs`.
- `SharedIcon` reads generated PNGs, so regenerate them with `playground-desktop/build/Generate-Icons.cjs`.
- Use the same API and the same all-notices list.

Do not insert notice text into any model prompt. It is trusted product copy, not model context.

### A5. Tests and acceptance

- Compose assertion: `PLAYGROUND_AGENT_MODEL_FILES` contains LFM 3 files and no LFM 2.5 file.
- Router test: LFM 2.5 preset is absent; every LFM 3 preset resolves.
- Agent test: each LFM 3 model advertised for tools passes a native tool-call round-trip through the existing strict contract.
- Free-tier test: LFM 3 1.7B is the Free model in Playground, Kafelot and desktop.
- Multimodal test: VL, Audio and Omni remain selectable for their modalities even if one is not advertised for tools.
- Old-session test: LFM 2.5 history opens read-only and a resend is refused with `MODEL_RETIRED`.
- Pricing test: historical LFM 2.5 usage still costs correctly.
- Notices test: all notices render in order, the retirement dates are correct, content is plain text, both clients show them, and there is no per-account filtering.
- Icon test: the bell glyph exists in the shared manifest and renders in both clients.
- A repository gate greps for LFM 2.5 and allows only historical/compatibility files. Every other match must be removed or reclassified.

### A6. GDPR and legal-page alignment

Current state:

- **Privacy Policy** (`src/components/legal/PrivacyPolicyContent.tsx`): GDPR appears once, in "Your Rights", as an example of applicable data-protection law. It does not identify the controller, legal bases, international transfers, a DPO or the supervisory-authority complaint route.
- **Terms and Conditions** (`src/components/legal/TermsAndConditionsContent.tsx`): a general "Data handling" clause inside the Kafelot section, but no GDPR section.
- **Kafelot Privacy** (`src/components/kafelot/KafelotPrivacyContent.tsx`): privacy content, but no explicit GDPR section.

Plan:

1. Have counsel review before changing legal text. This is a documentation task, not legal advice.
2. Privacy Policy additions: controller identity and contact; categories of data; purposes; legal bases (contract, legitimate interest, consent); processors/sub-processors; international transfers and safeguards; retention; GDPR rights; right to complain to a supervisory authority; cookies/local storage; a plain description of AI processing.
3. Terms additions: a data-protection section that identifies the controller, references the Privacy Policy, explains contractual necessity for service data, and does not override statutory rights.
4. Align the Kafelot Privacy page with the same terminology.
5. Cross-link Terms, Privacy Policy and Kafelot Privacy.
6. Version and date the pages, and publish a Notices entry when they change.

## 5. Workstream B: llama.cpp-style UI, without feature removal

### B1. Visual specification

Capture llama.cpp's default Web UI as the reference at desktop and mobile widths. Define tokens for:

- neutral dark surfaces and one accent;
- compact system sans-serif type scale;
- flat panels, thin borders, minimal radius;
- sidebar/rail hierarchy, model selector, transcript, composer;
- message, tool-activity, approval and error states.

Do not copy upstream code or CSS. It is a visual reference. If any upstream asset is ever copied, record its MIT attribution.

### B2. Web

Primary files:

- `src/styles/playground-workspace.css`
- `src/components/playground/PlaygroundWorkspace.tsx`
- `PlaygroundSources.tsx`, `PlaygroundSettings.tsx`, `PlaygroundMessageContent.tsx`
- `LlamaToolActivity.tsx`, `LlamaMessageStatistics.tsx`

Rules:

- Keep every existing control and flow: sources, documents, agent approvals, settings, run history, project panel, compaction, export/import.
- Change layout, spacing, typography, colors and states only.
- Keep the existing accessibility labels and keyboard behavior.

### B3. Desktop

Primary files:

- `playground-desktop/src/Filspresso.App/App.xaml`
- `MainWindow.xaml`
- `PlaygroundPage.xaml`
- `AgentWorkspacePage.xaml`
- `SettingsPage.xaml`, `RunHistoryPage.xaml`, `NoticesPage.xaml`

Apply the same tokens through WinUI resources. Do not replace WinUI with a WebView.

### B4. Verification

- Existing web and desktop tests must pass unchanged except for intentional visual assertions.
- Add Playwright screenshots for the web Playground at desktop and mobile widths.
- Extend the existing desktop theme contract tests for the new tokens.
- Manual contrast and keyboard review.

### B5. Kafelot chat UI refinement

Goal: make the Kafelot window cleaner, stable and maintainable without removing coffee, molecule, product, history or stats features.

Evidence-based issues:

- `CoffeeRecommender.tsx` is a 3,476-line monolith mixing chat, molecule cards, product cards, history, stats and network effects.
- `chatMessages.map` uses `key={idx}`. Editing or deleting a message can reuse component state for the wrong row.
- Image previews call `URL.createObjectURL` during render and never revoke the URLs, so memory grows and previews can reload.
- A custom animation-frame wheel handler takes over scrolling. It can fight trackpads, nested scrollers and accessibility expectations.
- Request cleanup clears the shared abort/request refs unconditionally. A late request can append into a newer conversation or clear a newer request's controller.
- Colors and spacing are largely inline or hard-coded; chat CSS is mixed into `globals.css`.
- The assistant avatar is a GitHub Copilot icon, the molecule welcome text says "Qwen 3 VL Vision", and `ModelUsageKey` still uses `lfm2*` names.
- No Kafelot-specific tests exist.

Refinement steps:

1. **Split by responsibility, without changing behavior first.**
   - Components: `KafelotWindow`, `KafelotHeader`, `KafelotGreeting`, `KafelotChat`, `KafelotMessage`, `KafelotMoleculeCard`, `KafelotProductGrid`, `KafelotComposer`, `KafelotHistory`, `KafelotStats`.
   - Hooks: `useKafelotChat`, `useKafelotModels`, `useKafelotPromptStatus`, `useStableObjectUrls`, `useChatScroll`.
   - Move code in small steps; do not combine the split with logic changes.
2. **Message identity and request ownership.**
   - Add `id` and `createdAt` to `Message`; use stable keys.
   - Append an assistant placeholder with a stable id and update it in place, rather than removing a typing bubble and adding a new message.
   - Add a monotonically increasing request sequence. Only the owning request may append, update or finish. Guard `finally` and abort cleanup with that sequence so a late request is ignored.
   - Keep old saved histories loadable when ids are missing.
3. **Rendering and scroll stability.**
   - Replace the custom wheel momentum with native scrolling and `overscroll-behavior: contain`.
   - Auto-scroll only when the user is already near the bottom; preserve position while reading history; scroll to bottom on send.
   - Clamp the textarea auto-grow and reset its height on clear, edit cancel and history restore.
   - Revoke object URLs in effect cleanup and never create them during render.
   - Memoize message rows and precompute message lines/markdown instead of splitting the same content repeatedly.
4. **Visual cleanup.**
   - Extract Kafelot chat rules from `globals.css` into `src/styles/kafelot-chat.css`, imported at the app root.
   - Define tokens for color, spacing, radius and type; remove inline styles from chat, cards and the composer.
   - Align with the llama.cpp-inspired language used elsewhere in this plan: flat surfaces, compact type, one accent, clear hierarchy.
   - Replace the Copilot avatar with a Kafelot/coffee identity, correct model labels (LFM 3 VL, not Qwen), and rename `lfm2*` usage keys to neutral text/thinking/vision/audio/omni keys.
5. **Accessibility.**
   - Use `role="log"` plus `aria-live="polite"` for the transcript.
   - Label every icon-only control and keep a visible focus ring.
   - Turn the media lightbox into a modal dialog with focus capture, Escape handling and focus restoration.
   - Respect `prefers-reduced-motion`.
6. **Tests.**
   - Unit: request sequencing, message reducer, object-URL cleanup, markdown formatting, history restore with legacy messages.
   - Render: empty state, typing, error, molecule card, product cards, very long message.
   - Browser: send, stop, edit/resend, retry, lightbox, mobile layout, keyboard-only flow.

Acceptance:

- No duplicate, lost or cross-conversation messages after abort, retry or reopen.
- No scroll hijack and no layout jump when a reply arrives.
- Object URLs are revoked; a test asserts the cleanup.
- Kafelot-specific tests pass.
- Visual review at 390 px, 768 px and 1280 px.
- Existing features remain reachable.

## 6. Workstream C: orchestration frameworks

### C1. Web: LangChain + LangGraph

**Placement decision:** use LangGraph JS in the web client agent path, not in the Python AI gateway. The current orchestration lives in `src/lib/playgroundAgentLoop.ts`, and moving it server-side would break the interactive approval flow.

Dependencies:

- `@langchain/core`
- `@langchain/langgraph`

Use LangChain core for message and tool schemas at the boundary. Do **not** replace the native transport with `ChatOpenAI`: the existing `nativeAgentTurn` carries signed receipts, compaction metadata and action tickets that a generic client would lose.

Graph shape:

```
prepare -> model -> validate -> (final | approve -> execute -> observe -> model)
                              \-> refuse / fail / quarantine
```

Nodes:

- `prepare`: build the bounded request from context and mode.
- `model`: call the existing `services.turn`.
- `validate`: run the existing strict reply parser, receipt checks and path checks.
- `approve`: emit the same approval event and await the same consent queue.
- `execute`: call the existing sandbox action service only after consent.
- `observe`: bound results and append the paired tool group.
- `finalize` / `fail`: emit the existing terminal events.

Hard invariants:

- A tool call can execute only in `execute`, after a matching approval.
- No graph edge may jump from model text to execution.
- Cancellation and iterator disposal must still trigger independent sandbox cleanup.
- The graph recursion limit must match the existing turn limit.
- No automatic retry node.
- Quarantine state survives graph failure.

Rollout:

1. Keep `NativeAgentLoop` as the public facade.
2. Add the graph implementation behind an internal flag.
3. Run the existing `tests/client/playground-agent-loop.test.ts` suite against both engines.
4. Add graph-specific tests for approval bypass, cancellation, quarantine, recursion limits and state serialization.
5. Lazy-load the graph modules so ordinary chat does not pay the bundle cost; record the bundle delta.
6. Switch the default only after parity.

### C2. Desktop: Microsoft.Extensions.AI

**Decision: Microsoft.Extensions.AI, not Semantic Kernel.**

Reason: the desktop app needs a clean chat-client abstraction, not a second agent/planner framework. Semantic Kernel sits above Microsoft.Extensions.AI and would duplicate the existing `AgentLoop`, consent and sandbox policy. If SK is wanted later for plugins or telemetry, it can consume the same `IChatClient`.

Plan:

1. Add `Microsoft.Extensions.AI` to `Filspresso.Core`.
2. Implement `FilspressoChatClient : IChatClient` over the existing `NativeAgentTransport`.
3. Map `ChatMessage`, `ChatOptions`, `AITool` and streaming updates to the existing strict wire contract, and keep the strict JSON validation in the adapter.
4. Inject `IChatClient` into `AgentLoop` / `AgentConversationSession`; keep `IAgentLoop`, `AgentConsentQueue` and sandbox boundaries unchanged.
5. Add fake-`IChatClient` tests for streaming, cancellation, tool-call mapping and malformed replies.
6. Do not add Semantic Kernel in this phase.

## 7. Workstream D: Go and Kotlin consolidation

### D1. What they do today

**Kotlin** (`kotlin-subscription-service`, 404 lines):

- health;
- subscription quote (price, annual savings, loyalty discount, recommendation);
- tier reconcile (upgrade/downgrade/noop).

It is called by `SubscriptionsEngineService`. The NestJS `SubscriptionsService` already owns the same price table, so there are two sources for money.

**Go** (`go-ops-service`, 584 lines):

- health;
- operational event ingest;
- event list/stats;
- Redis list storage with a maximum length;
- service-assertion/TLS verification.

It is called by `OperationsService`.

### D2. Decision

- **Kotlin: move into NestJS.** Confirmed by the product decision. It is small, its price table is already duplicated, and a Spring Boot container is heavy for three endpoints.
- **Go: move into NestJS.** Recommended, but separately decided. It is a Redis-backed event log, not a cryptographic boundary. The NestJS controller already has JWT plus replay protection. Do it after Kotlin.
- **Do not move Java invoice, Rust crypto or Redis.** They are explicitly kept.

### D3. Kotlin migration

1. Add quote/reconcile methods to `SubscriptionsService` (or a focused `SubscriptionQuoteService`).
2. Use the existing `SUBSCRIPTION_PRICES` and `TIER_LEVELS` as the only source.
3. Port Kotlin's rounding rules exactly (`HALF_UP`, two decimals) and add golden tests from the Kotlin outputs.
4. Point `SubscriptionsEngineController` at the local implementation.
5. Keep the `kotlin_quote_request_v1` / `kotlin_quote_response_v1` contracts as internal TypeScript validators until the endpoint shape is frozen.
6. Remove `KOTLIN_SUBSCRIPTIONS_URL`, assertion env, the adapter, the Compose service, its Dockerfile and its docs.
7. One release of shadow comparison before deleting the container.

### D4. Go migration

1. Implement `OperationsService` ingest/list/stats against Redis using the existing `resolveRedisUrl()` and `ioredis`.
2. Preserve the `go_ops_event_ingest_v1` payload contract, maximum event count and response shape.
3. Keep JWT auth and `UseReplayGuard` as the authority. The in-process implementation no longer needs a service assertion for a call that never leaves the process.
4. Add tests with a fake Redis client and contract tests for the payload.
5. Remove `GO_OPS_URL`, TLS/mTLS/assertion env, the Go adapter, the Compose service, its Dockerfile and its docs.
6. Shadow-read old and new event lists for one release, then remove the container.

### D5. Gains and verdict

Expected gains:

- two fewer containers and images;
- one less Spring Boot runtime and one less Go toolchain;
- fewer Dockerfiles, Compose services, environment variables and health checks;
- one backend language for these paths;
- no cross-service HTTP hop for quote or event ingest.

Not expected:

- faster AI chat. These services are not on the model path.
- better llama.cpp throughput.
- a meaningful latency win for users. The quote and event endpoints are low-QPS.

Risks:

- a larger NestJS blast radius;
- porting rounding or event-ordering bugs;
- losing the Go service's process isolation, which is not a security boundary here but is an operational one;
- Java/Rust/Redis still dominate the remaining polyglot surface.

Verdict: **Kotlin is approved and scheduled. Go is worth it only if one backend language is the goal.** Do not do either for performance.

## 8. Sequencing

### Milestone 0: decisions
- Free tier: LFM 3 1.7B. Resolved.
- Notices in both clients, system-wide. Resolved.
- LangGraph in the web client. Assumed; confirm before implementation.
- Kotlin consolidation. Resolved.
- Go consolidation. Still optional.

### Milestone 1: LFM 3 agent enablement
- Update the allowlist to the four LFM 3 files.
- Qualify each LFM 3 model for native tool calls; advertise only the ones that pass.
- Remove LFM 2.5 from agent configuration.

### Milestone 2: LFM 2.5 retirement
- Runtime presets and defaults.
- Catalogue, pricing and tier matrix.
- Historical compatibility and `MODEL_RETIRED`.
- Notices page with the bell icon.
- GDPR/legal-page review.
- Full regression and grep gate.

### Milestone 3: UI parity
- Visual spec.
- Web restyle.
- Desktop restyle.
- Kafelot chat split, stability fixes and visual refinement.
- Screenshots and accessibility.

### Milestone 4: orchestration
- LangGraph behind the existing facade.
- Parity tests and bundle measurement.
- Microsoft.Extensions.AI adapter in desktop.
- No Semantic Kernel.

### Milestone 5: Go/Kotlin
- Kotlin is approved: move it first.
- Go is optional: decide after Kotlin and after measuring container memory/startup.
- Remove containers only after shadow comparison.

### Milestone 6: cleanup and qualification
- Docs, Compose simplification, before/after memory measurement.
- Live LFM 3 tool-call check.
- No llama.cpp update unless qualification fails.

## 9. Definition of done

- LFM 2.5 is not selectable, routable or advertised; historical sessions and billing remain readable.
- All four LFM 3 models are used, and each is advertised for agent tools only after qualification.
- The Free tier uses LFM 3 1.7B.
- Notices is a system-wide page with the bell icon, the two dated retirement records and the Free-plan notice, in web and desktop.
- Terms, Privacy Policy and Kafelot Privacy have counsel-reviewed GDPR language.
- The UI matches the llama.cpp visual language without losing Playground features.
- The Kafelot chat is split into focused components, has stable message identity and request ownership, native scrolling, revoked object URLs, accessible dialogs and Kafelot-specific tests.
- The web agent uses LangChain/LangGraph at the orchestration boundary with all existing approval invariants intact.
- The desktop agent uses Microsoft.Extensions.AI; Semantic Kernel is not added.
- The Kotlin container is removed. The Go container is removed only if that consolidation is approved. Java, Rust and Redis remain.
- llama.cpp stays at the current tested build because it supports LFM 3.
- Full tests, typechecks, Compose config checks and a live LFM 3 tool-call qualification pass.

## 10. Out of scope

- Updating llama.cpp when the current build supports LFM 3.
- Removing or consolidating Java invoice, Rust crypto or Redis.
- Deleting historical model pricing or conversation rows.
- Deleting LFM 2.5 GGUF weights before release sign-off.
- Replacing WinUI with a WebView or replacing the hosted product with llama.cpp's Web UI.
