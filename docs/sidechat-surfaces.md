# Sidechat surface integration

GenUI supports sidechat rendering through two distinct integration paths depending on whether the sidebar reuses DSH's official `ChatView` pipeline or renders its own Markdown surface:

## DSH 0.3.0+ official Sidechat (native HOC slot)

In DSH `0.3.0+`, the official `@deepseek-ai/dsh-client-ui-sidechat` renders `ChatView` inside a `SessionProvider` (marking its root with `data-sidechat=""` and `data-sidebar-chat=""`) and reuses the `dsh-client-ui-chat` Markdown pipeline. It does **not** need to expose `genuiSidechat`.

GenUI probes `conversation.chat.markdown.fence` (`kind: 'hoc'`, `scope: 'session'`) via `ctx.slots.inject` and registers `dsh-ui` and `svg` HOC layers. Because the slot is session-scoped:

- Both the main conversation and every official Sidechat child thread automatically render `dsh-ui` and `svg` fences natively in the same React tree, consuming the host's `streaming` signal and default `FenceCodeBlock` (`children`) fallback.
- Each Sidechat thread receives its own `sessionId`, routing `[genui-action]` dispatches directly to that child session's `conversation.send` without affecting the main session, and keeping persisted form/interaction state isolated per thread.
- `panel:true` fences encountered inside an official Sidechat session (`origin === 'side'` or `[data-sidechat]` / `[data-sidebar-chat]`) retain the original `children` code block and never silently publish to the main session's panel dock.
- Native HOC outputs are marked with `data-genui-native-fence=""` and coordinate with `dom-fence.tsx` so ordinary code blocks are never double-rendered, while DSH `0.2.x` hosts without `conversation.chat.markdown.fence` transparently fall back to `dom-fence.tsx`.

## Third-party / custom sidebars (`SidechatSurfaceService`)

For third-party or custom sidebars that do not reuse DSH `0.3.0+`'s `ChatView` / `conversation.chat.markdown.fence` pipeline (such as BetterSidebar or DSH `0.2.x` custom sidebars), GenUI renders settled `dsh-ui` fences from a provider-declared sidechat surface. Each provider owns the original Markdown, durable message identity and child-thread prompt route. GenUI owns fence recognition and rendering through its existing resolver and block renderer. This explicit boundary keeps custom sidechat DOM outside the main-conversation DOM renderer.

### Optional Cordis service

Third-party sidebar providers expose the optional `genuiSidechat` service with `registerSidechatSurfaceAdapter(adapter)`. GenUI also registers with the existing `betterSidebar` service for BetterSidebar installations. The service method receives `{ id: 'dsh-genui', mount(surface) }`; registration and each mounted surface return cleanup functions. The public `SidechatSurface` and `SidechatSurfaceService` types are exported from `@changfenhuang/dsh-genui/client`.

A provider surface supplies:

- `root`: the real Markdown `HTMLElement`, marked `data-genui-surface` with the same value as `source`.
- `source`: a stable, provider-owned namespace such as `dsh-better-sidebar/sidechat` or `third-party/sidechat`.
- `threadId`: the owning child thread, never the parent UI session.
- `eventSeq` and `contentBlockIndex`: safe nonnegative integers from the durable assistant message and its original content array. Empty and non-text blocks must not renumber later text blocks.
- `text`: the original Markdown, before presentation-only rewriting.
- `sendPrompt(text)`: the owning view's live child-thread callback. It reports errors in that view and rejects stale or unmounted bindings.

Providers opt in only visible, settled assistant text rows. They keep the root marker while streaming or while no adapter is registered, so GenUI's main-chat observer never takes over those rows. Providers do not fabricate main-conversation `data-chat-*` attributes. Optional Cordis injection lets GenUI and the provider load in either order or run independently.

The provider enables rendering for each surface by registering its adapter and supplying the required identity and route. This keeps admission at the surface boundary without changing the main DOM scan rules. Changing or removing the root's `data-genui-surface` marker closes its actions and restores the original Markdown. A separate GenUI marker keeps the main DOM renderer from taking over while the sidechat root remains in the document.

### Rendering and lifecycle (explicit surface adapter)

GenUI pairs all Markdown AST code nodes with all original host code-block surfaces by ordinal, then checks body equality. It claims only explicitly labelled `dsh-ui` inline specs. Duplicate content is not used as identity. Missing identity, incomplete DOM shape, body mismatch, invalid specs, `panel:true`, SVG and unlabelled code retain the original Markdown. Streaming remains Markdown until the durable message arrives; temporary stream sequence numbers never become storage keys.

Rendering uses the existing GenUI resolver, block renderer, export wrapper, action context and bounded interaction store. The source/thread/event/text-block/fence tuple forms the state identity. State is flushed under its captured key before a root is replaced or disposed. Password fields follow the existing non-persistence rule. Actions are invalidated before deferred React teardown and never use a main-session route.

The observer is limited to the supplied root, ignores its own output and adds no polling. A root can have one active GenUI mount; overlapping mount attempts are ignored, and a stale disposer cannot remove a newer mount's exclusion marker. Removing the adapter or surface restores the original code blocks while the sidechat exclusion boundary remains in place.

Third-party sidebar providers that do not reuse DSH `0.3.0+`'s `conversation.chat.markdown.fence` slot must expose `genuiSidechat` (or `betterSidebar`) to enable this integration; official `@deepseek-ai/dsh-client-ui-sidechat` in DSH `0.3.0+` is covered automatically through the native HOC slot above.

## Required release validation

- Both normal package builds and pack lifecycles, plus type checks and focused/full regression suites.
- Real DSH `0.3.0+` with `@deepseek-ai/dsh-client-ui-sidechat` (verifying native `conversation.chat.markdown.fence` activation, main + official Sidechat streaming/rendering, action routing, state isolation, and `panel:true` skip in Sidechat) as well as DSH `0.2.1-rc.3` fallback + explicit `SidechatSurfaceService` regression.
- Identical forms in the main conversation and two side threads: isolated state, multiple original text blocks and mixed/repeated fences, rapid hide/reopen and DOM replacement.
- Real control actions reach the owning child's prompt route and events/inbox, while the main conversation and other child remain unchanged. Synthetic replay/provider data must be labelled as such.
- Existing mount invariants, plugin removal/late arrival, no page errors, and original Markdown fallback.

Component/jsdom tests do not establish the real-host gate. Released BetterSidebar 0.28.0 has no surface capability; the coordinated provider change is required.
