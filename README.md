<div align="center">

<img src="./assets/genui-logo.svg" width="380" alt="GenUI for DeepSeek Harness">

<p align="center">
  <strong>Generative UI for DeepSeek Harness (DSH)</strong><br>
  Interactive, rich components rendered inline alongside the model's textual responses.
</p>

[![npm version](https://img.shields.io/npm/v/@changfenhuang/dsh-genui.svg?style=flat-square&color=3B82F6)](https://www.npmjs.com/package/@changfenhuang/dsh-genui)
[![DSH Compatibility](https://img.shields.io/badge/DSH-Web%20compatibility-10B981?style=flat-square)](.github/workflows/compatibility.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg?style=flat-square)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Topic: dsh-plugin](https://img.shields.io/badge/ecosystem-dsh--plugin-purple?style=flat-square)](https://github.com/topics/dsh-plugin)

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://omdsh-dev.github.io/dsh-genui/"><strong>🌐 Live Product Site</strong></a> · 
  <a href="#-real-interface-showcase"><strong>🎬 Real Demo</strong></a> · 
  <a href="#-quick-start"><strong>🚀 Quick Start</strong></a> · 
  <a href="#-capability-matrix"><strong>🧩 Feature Matrix</strong></a> · 
  <a href="./SKILL.md"><strong>📖 Component Syntax (SKILL.md)</strong></a>
</p>

</div>

---

GenUI turns DeepSeek Harness (DSH) assistant replies into **safe, fully interactive UI surfaces**.

> [!IMPORTANT]
> Install GenUI using the full npm package name **`@changfenhuang/dsh-genui`**. See [Quick Start](#-quick-start) for setup.

Ask “How are this month’s orders doing?”, and instead of plain text or raw code blocks, the response streams out an **interactive sortable data table**, **audio/video players**, **draggable function plots**, **self-grading quizzes**, or a **persistent workspace dock** — all embedded seamlessly within the conversation.

---

## 🎬 Real Interface Showcase

> [!NOTE]
> **Real Interface Captures:** All recordings and screenshots below are captured directly from real DSH interface rendering — no conceptual mockups or faked pre-renders.

### 40-Second Walkthrough

<div align="center">

https://github.com/user-attachments/assets/f5db33ec-7471-4d4a-a85b-79c9962ab4ef

<p align="center">
  <a href="./assets/demo.mp4"><img src="./assets/demo-thumb.png" width="88%" alt="Preview of the complete dsh-genui walkthrough video"></a>
  <br><em>(Click the thumbnail to download the <a href="./assets/demo.mp4">original MP4</a> if the GitHub video player fails to load. The prompt sequence is documented in <a href="./demo-prompts.md">demo-prompts.md</a>.)</em>
</p>

</div>

### Three Concrete Real Outputs

| 1. Monitoring Panel: Answer is the Dashboard | 2. Function Plot: Drag to Redraw Instantly | 3. Composable Hierarchy: Work Surface |
| :--- | :--- | :--- |
| ![Monitoring Panel](./assets/showcase-panel.png) | ![Function Plot](./assets/showcase-plot.png) | ![Composable Hierarchy](./assets/showcase.png) |
| **Data Insights:** Eyebrow stats, filterable/drill-down service table, grouped totals, and spark/ring cells directly live in the assistant reply. | **Zero-Latency Exploration:** `plot` draws mathematical curves; drag parameter sliders to re-calculate and redraw locally in real time. | **Structured Hierarchy:** Display quotes, stat cards, ring progress, and labeled chapter dividers composed declaratively by the model. |

---

## ✨ Before vs. After

| Scenario | Plain Text Response | With dsh-genui |
| :--- | :--- | :--- |
| **Business Overview** | “Revenue this month is ¥128,430 (+12.4% MoM); conversion rate is slightly dipping…” | One line of concise prose + 3 stat cards (revenue/orders/conversion), a trend chart, and a progress bar rendered right beside it. |
| **Data Exploration** | Type another prompt to ask the model to re-sort or filter. | Click table headers to **sort numbers locally**, or use the search box to filter rows in real time. |
| **Parameter Tuning** | Re-prompt the model and wait for another full generation. | Drag sliders to see curves update in **sub-millisecond speed** with animation preview. |
| **Next Actions** | Copy text and manually perform follow-up tasks elsewhere. | Click interactive action buttons (e.g. “Refresh”, “Switch View”) to trigger **bidirectional model event loops**. |

---

## 🚀 Quick Start

### 1. Prerequisites

Ensure your environment meets the following requirements:
- **DSH compatibility**: The packed plugin is tested in real Web replay conversations against 25 exact npm host versions from `0.2.0-rc.1` through `0.3.0-rc.2`. **Exception: stock `0.2.3-alpha.1` is unsupported**: it [fails to start before loading plugins](https://github.com/deepseek-ai/deepseek-harness/discussions/14062). Upgrade to `0.2.3-alpha.2` or later. The Web matrix uses Node.js 24.22.3 and does not certify native Desktop builds.
- **pnpm on PATH**: The `dsh plugin` CLI requires pnpm. If missing: run `corepack enable` or `npm i -g pnpm`, then **open a new terminal** and confirm `pnpm -v` prints a version number.

### 2. Install & Activate

Run a single command in your terminal (all dependencies are fetched automatically):

```sh
# Public npm package (works without an npm account)
dsh plugin --profile web add @changfenhuang/dsh-genui
```

> [!TIP]
> **Adding only as a Node package?** Run `npm install @changfenhuang/dsh-genui`. Note that `npm install` only adds the dependency and does not register the plugin with DSH; use the `dsh plugin add` command above for DSH integration.

### 3. Verify in 60 Seconds

1. Restart the DSH web service and **hard refresh** your browser (`Cmd + Shift + R` or `Ctrl + F5`).
2. In a **new conversation session**, send:
   ```text
   Use dsh-ui to draw a stats dashboard with a sortable service table.
   ```
3. **Expected result**: The reply renders an in-place interactive dashboard rather than a plain code block.
4. **Console activation check**: Open your browser Developer Tools Console and look for `[genui] client active; fence-channel=dom`.

---

> [!WARNING]
> ### ⚠️ Installation Pitfalls to Avoid
>
> 1. **Do Not Use `link:` on a Freshly Cloned Directory**:
>    `link:` alone does not bundle or resolve peer assets (mermaid, three.js, React). Use npm for standard usage; reserve `link:` strictly for local development (see [Developer Guide](#-developer-guide)).
> 2. **Migrating from Legacy `@omdsh-dev`**:
>    If you installed from GitHub or the old org name before v0.9.2, clean up the stale key:
>    ```sh
>    dsh plugin --profile web remove @omdsh-dev/dsh-genui
>    dsh plugin --profile web add @changfenhuang/dsh-genui
>    ```

---

## 🧩 Capability Matrix

Every component and behavior is guarded by the strict `dsh-ui` specification. See [SKILL.md](./SKILL.md) for full JSON schema details.

```
dsh-genui Capabilities
├── 🌊 1. Streaming & Realtime Mounting
├── 🎨 2. 30+ Component Ecosystem
├── ⚡ 3. Local-First Responsiveness
├── 🔄 4. Bidirectional Action Event Loop
├── 📌 5. Persistent Session Workspace & Templates
└── 🛡️ 6. Sandboxing, Guards & Self-Healing
```

### 1. 🌊 Streaming & Realtime Mounting
- **Answer-as-UI**: Components stream into the conversation as tokens arrive, mounting incrementally without waiting for the full reply to finish.
- **Graceful Fallback**: If the plugin is absent or disabled, fences degrade cleanly to standard Markdown code blocks without breaking the chat history.

### 2. 🎨 30+ Component Ecosystem
- **Freeform visual (`visual`)**. The model can lay out a ticket, preview an interface, draw a diagram or build a small interactive tool directly in a reply. Each visual is a self-contained HTML fragment with inline CSS, SVG and optional JavaScript. Two authoring modes are available (configurable): **file** (default) saves the fragment through the `write_visual_file` tool into the plugin's visual directory (≤1 MB, served live through the plugin route, so one long poster stays unbroken) under an immutable, content-versioned file name — edits create a new file so older messages keep their original visual; **inline** keeps the fragment in the fence (≤12,000 characters). See [docs/visual-guide.md](docs/visual-guide.md) for the authoring guide adapted from Codex visualize's approach.
  - The poster editor in the component anthology lets you edit the title, switch palettes and motifs, adjust line density and preview the result. [Component anthology](https://omdsh-dev.github.io/dsh-genui/anthology.html) · [Prototype source](src/client/examples/poster-studio.ts)
- **Display & Typography**: Hero banner, Stat cards (`stat` with eyebrow labels, deltas, and sparklines), Tables, Timelines, Code Diffs, Step progress, File trees (interactive expand/collapse), Callouts, and Badges.
- **Content Font Size**: Card typography grows with the host's Appearance → Content Font Size setting above 17px. At 17px or below, each component keeps its existing size. Standalone HTML exports keep their existing sizes.
- **Advanced Tables**:
  - Click headers to **sort locally** (ascending / descending / reset) with smart parsing for numbers, currency, commas, percentages, and `k/m/b` units;
  - Columns support inline progress bars (`bar`), rings (`ring`), sparklines (`spark`), and badges;
  - One-click data export (Copy Markdown / CSV) and instant client-side text filtering (`filter`).
- **ECharts Integration (`echart`)**:
  - **Preset Mode**: Shorthand presets (`bar`, `line`, `area`, `pie`, `scatter`, `radar`, `gauge`, `funnel`, `treemap`, `sankey`, `graph`, `heatmap`, `bigline`, `wordCloud`) that adapt automatically to host light/dark themes;
  - **Full Option Mode**: Full native ECharts options for advanced features like DataZoom and VisualMap;
  - **On-Demand Lazy Loading**: The ~1 MB ECharts engine is loaded asynchronously only when an `echart` block is encountered.
- **Mathematical Function Plots (`plot`)**:
  - Multi-series plotting with expressions (trig, log, exp, power);
  - **Live Parameter Sliders**: Drag sliders to redraw curves instantly at 60 FPS; supports auto-animation loops.
- **Mermaid & 3D Visuals**: Flowcharts, sequence diagrams, and lightweight 3D models with on-demand asset loading. A rendered Mermaid diagram opens a zoomable SVG dialog on click: wheel zoom, drag pan, zoom/reset controls, Esc, Close or backdrop to close with focus restored.
- **Native Galleries**: `carousel` composes existing cards and forms in a responsive, keyboard-navigable horizontal track; `image-group` opens images in a local lightbox with focus restoration. Navigation does not invoke model actions. [Examples and verification](docs/gallery.md).
- **QR codes**: `qrcode` renders text or URLs as a client-side SVG QR code. With `scan`, the owner reviews the message and enables a link. Anyone with the link can confirm sending that message to the session. Opening or previewing the link alone is read-only. Links expire after ten minutes by default. Use `once: false` only for intentional repeated delivery. Set `publicOrigin` when the host is reached through a proxy or LAN address; a localhost URL is not reachable from a phone.
- **Native Media**: Inline playback for accessible audio and video URLs, with poster images, aspect ratios, and controls; a single `image` opens a zoom dialog on click and returns focus to the picture when it closes.
- **KaTeX Math Rendering**: Inline math (`$...$`) and display blocks (`$$...$$`), supporting matrices and multi-line equations.

### 3. ⚡ Local-First Responsiveness
- **Zero-Latency Interactions**: State transitions that the frontend can handle alone (sorting, filtering, accordion toggling, slider redraws, tab switches) execute **entirely client-side** without round-trips to the model.
- **Quizzes & Submission (`quiz` / `submit`)**:
  - Single quizzes evaluate instantly with explanations and retry options;
  - Multi-question assessments support batch grading and progress tracking with the `groups` schema.
- **Durable Persistence**: User inputs, form fields, and quiz states persist across page reloads via session fingerprints (LRU cache of 200 blocks).

### 4. 🔄 Bidirectional Action Event Loop
- **Closed-Loop Interactions**: Interactive elements equipped with an `action` payload package user events back to the model to trigger follow-up reasoning.
- **Honest UI Guarantee**: Buttons without an `action` render disabled to eliminate "dead clicks"; active buttons show immediate visual feedback upon trigger.
- **Debounced Delivery**: Discrete taps send immediately; continuous slider drags apply trailing-edge debounce to prevent message flooding.

### 5. 📌 Persistent Session Workspace & Templates
- **Session Dock Panel**: Open a persistent dock above the composer via `/panel` or `panel: true`; resize by dragging its border; append tabs incrementally with `append: true`.
- **My Tools** reads your existing library. The first successful edit saves a separate copy for this version. A downgrade sees the older copy. Later edits in the two versions stay separate.
- Downloads omit saved custom visual state by default. To include it once, open the card and select **Include custom visual state** in its export menu. Review the file before sharing. Keep the visual directory with your backups. Old messages may still use earlier files.
- **Template Center & Badges**:
  - **Templates**: Browse 11 pre-built scenario templates directly from the dock to kickstart prompts;
  - **Achievements**: Unlock 12 built-in local exploration badges as you interact with various components.

### 6. 🛡️ Sandboxing, Guards & Self-Healing
- GenUI validates component fields. A `visual` runs its markup and scripts in a sandboxed document isolated from the chat. GenUI prohibits requests for passwords and secrets.
- **Same-Turn Fence Steering**: If a generated fence fails validation, diagnostic errors are fed back to the model within the **same turn** so it can self-correct (can be disabled via `fenceFeedback: false`).
- **Resilient Fallbacks**: Malformed nodes are safely discarded while siblings render normally (single node errors never crash the fence); Mermaid syntax glitches are automatically repaired.

---

## 💻 Quick Examples

### Example 1: Executive KPI Dashboard

The model emits the following `dsh-ui` code block:

```dsh-ui
{
  "title": "Q3 2026 Executive Overview",
  "items": [
    {
      "type": "row",
      "items": [
        { "type": "stat", "label": "Total Revenue", "value": "¥128,430", "delta": "+12.4%", "spark": [40, 55, 60, 85, 120] },
        { "type": "stat", "label": "Completed Orders", "value": "1,024", "delta": "-3.1%", "spark": [90, 85, 80, 75, 70] },
        { "type": "progress", "label": "Quarterly Target", "value": 82, "variant": "ring" }
      ]
    }
  ]
}
```

### Example 2: ECharts Revenue Trend

```dsh-ui
{
  "title": "Revenue Breakdown",
  "items": [
    {
      "type": "echart",
      "title": "Monthly Performance",
      "preset": "bar",
      "data": [
        { "label": "Jan", "value": 98 },
        { "label": "Feb", "value": 112 },
        { "label": "Mar", "value": 128 },
        { "label": "Apr", "value": 145 },
        { "label": "May", "value": 160 }
      ]
    }
  ]
}
```

> For the comprehensive specification and full component catalog, refer to [SKILL.md](./SKILL.md).

---

## ⚙️ Architecture & How It Works

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant Host as DSH Host / LLM
    participant DOM as Conversation DOM
    participant GenUI as GenUI Client Renderer
    participant Assets as On-Demand Assets (ECharts/Three)

    User->>Host: Prompt (e.g. "Analyze recent order trends")
    Host-->>DOM: Streams Markdown prose & ```dsh-ui fence
    DOM->>GenUI: Detects fence and normalizes schema against whitelist
    alt Requires Heavy Engines
        GenUI->>Assets: Dynamically fetches engine bundles
        Assets-->>GenUI: Assets loaded
    end
    GenUI->>DOM: Mounts React component tree incrementally
    opt Client-Side Local Actions
        User->>GenUI: Sort table / Drag plot slider / Answer quiz
        GenUI-->>User: Instant sub-millisecond local update
    end
    opt Model Action Feedback
        User->>GenUI: Click interactive action button
        GenUI->>Host: Dispatches structured action payload
        Host-->>DOM: Model responds with next-step reasoning / updates panel
    end
```

### Artifact Exporting
Completed GenUI blocks can be exported on demand:
- **Standalone `.html`**: Inlines the lightweight renderer, CSS styles, KaTeX fonts, required chart engines, and the same-origin images it can read so the interactive UI can be viewed and tested offline in any browser.
- **`.genui.json`**: Retains the normalized specification and durable interaction states for storage and portability.

---

## 🧑‍💻 Developer Guide

### Local Development (Link Mode)

```sh
git clone https://github.com/omdsh-dev/dsh-genui.git
cd dsh-genui
pnpm install

# Build and link into your DSH web profile
dsh plugin --profile web add link:$PWD
```

### Useful Commands

```sh
pnpm run check           # Type checks + full unit test suite + build
pnpm run test            # Run Vitest unit tests
pnpm run check:host-api dsh-v0.2.1-rc.3  # Check the retained rc.3 host API
pnpm run check:host-api dsh-v0.2.1-rc.4  # Check the earlier rc.4 API
pnpm run check:host-api dsh-v0.2.1-rc.5  # Check the earlier rc.5 API, full suite and build
pnpm run check:host-api dsh-v0.2.2-rc.1  # Check the earlier 0.2.2 RC API, full suite and build
pnpm run check:host-api dsh-v0.2.2-rc.5  # Check the current RC API, full suite and build
pnpm run check:host-api dsh-v0.2.2-alpha.2  # Check the supported npm alpha API, full suite and build
node scripts/verify-pack.mjs --keep  # Verify and inspect npm tarball
```

### End-to-End (E2E) Testing

CI and the release workflow use `scripts/prepare-published-host.mjs` to install exact npm hosts `0.2.2-rc.5` and `0.2.2-alpha.2` for browser checks in fresh web profiles. Set `DSH_HOST_LAYOUT=registry` and `DSH_HOST_VERSION` to the exact version, and use the returned `DSH_ROOT` and `DSH_BIN`. The setup pins Cordis dependencies to each host's published manifest. Gallery, computed fields and Linux Map use official local replay. Source-host jobs stay pinned to official tags, with third-party sidebar integration checked on `0.2.1-rc.3`.

CI checks prompt assembly and a real Web conversation with the packed plugin on `0.2.3-alpha.3` and `0.2.3-alpha.4`, using Node.js `24.22.3`. The [exact-version matrix](scripts/compat-host-versions.json) installs one identical tarball on the 25 supported npm-released hosts from 0.2.0-rc.1 through 0.3.0-rc.2, opens a real deterministic Web conversation, verifies a table and a schedule, and checks a single round-trip action. The release job publishes that same tarball only after the matrix and existing deeper release checks pass. Web checks are not native Desktop or physical-device acceptance.

- **Visual E2E Smoke (No Model API Key Required)**:
  ```sh
  npx tsx scripts/e2e-visual.mts          # Boots headless Chrome, tests gallery rendering and asserts interactions
  ```
- **Real-Model Integration E2E**:
  ```sh
  export DSH_ROOT=/path/to/deepseek-harness-0.2.1-rc.3
  export DSH_BIN="$DSH_ROOT/apps/cli/lib/bin.js"
  DEEPSEEK_API_KEY=sk-... node scripts/e2e.mjs
  ```

### Advanced Profile Configurations

Starting with 0.20, usage reporting is **on by default**. The first owner page shows a notice, including after an upgrade. Turn it off there or under **Settings → GenUI → Send usage statistics to GenUI developers**. The same switch is available under **GenUI panel → Achievements**, including on hosts without plugin settings. Changes apply immediately. Existing explicit opt-outs and local-only choices are respected. GenUI sends daily counts, a random installation ID, OS family and plugin version for 90 days. It excludes chats, form values and files. Local counts are available for 30 days and can be exported or cleared. See the [data guide](docs/usage.md).

Since 0.21, daily categories also cover package origins and card outcomes. No paths, repository URLs, copied content or answers are sent.

To customize plugin behaviors, add configurations under `cordis.patch.yml` in your profile:

```yaml
- id: genui
  name: '@changfenhuang/dsh-genui'
  config:
    renderUiTool: false   # Disable registering the render_ui tool card (fences and panel remain active)
    fenceFeedback: false  # Disable automatic same-turn steer correction on malformed fences
    fenceSection: full    # full (default), minimal, strict, or false
    skillMode: full       # full (default) or compact (common-component quick reference; read the full SKILL.md on demand)
    customPrompt: ''      # Optional extra prompt text (max 1200 chars), editable in the settings page
    promptMode: append    # append (default) adds customPrompt after the built-in section; override replaces it
    baseUrl: ''           # Optional prefix for this plugin's own root-relative URLs (assets and /api/genui/*)
    visualMode: file      # file (default): write_visual_file saves an immutable, versioned file in visualDir; inline: html directly in the fence
    visualDir: ''         # '' = ~/.dsh/dsh-genui/visuals; supports ~, absolute paths, or paths relative to DSH_HOME
```

On DSH 0.3+ the same fields are editable from **Settings → GenUI** (host `settings.section` + `configForms`): the page saves through the host's config editor, and all fields are volatile so changes apply without restarting DSH.

`baseUrl` prefixes every root-relative URL the plugin uses (`/plugins/@changfenhuang/dsh-genui/assets/*`, `/plugins/@changfenhuang/dsh-genui/visual/*`, `/api/genui/usage`, `/api/genui/qr/mint`). Empty (default) keeps today's URLs. A relative value (`ws-1`, no leading slash) resolves against `document.baseURI` in the browser, so a path-prefixed gateway inherits its prefix; a value starting with `/` is rejected, because it would re-anchor to the origin root and silently drop the prefix. An absolute http(s) value is used as-is and also prefixes the scan link the Host mints for `qrcode` `scan`, taking precedence over `publicOrigin` for that link; the Host cannot resolve a relative base, so QR under a prefixed deployment needs an absolute `baseUrl`. Anything that is neither an http(s) URL nor a plain path prefix (`javascript:`, `data:`, credentials, query, fragment) is rejected: the mint route answers HTTP 400, while the browser warns and keeps the unprefixed URLs, because a client exception would break asset loading and rendering. The browser reads `baseUrl` through the host `configForms` service, so requests issued before that binding takes effect stay root-relative, and hosts without `configForms` (and standalone artifacts) never apply a base. When the prefix changes, GenUI discards old usage state and pending counts, refreshes reporting preferences, and retries in-flight engine loads that failed at the old URL, and recovers an already failed Mermaid card. Use `.` when the document base already carries the prefix: every path then resolves against that base. `baseUrl` is configured in `cordis.patch.yml` only; the settings page does not expose it.

`fenceSection` controls both fence guidance detail and usage preference:

| Mode | Behavior |
| --- | --- |
| `full` (default) | Provides syntax and essential rules, and proactively uses components for comparisons along shared dimensions, numerical trends, process dependencies, and user interaction, without waiting for a reminder. |
| `minimal` | Keeps only the fence example and the requirement to load the GenUI skill; user instructions determine usage preference. |
| `strict` | Logic that can be shown graphically (flows, chains, architecture, state, comparisons/trade-offs, plans, troubleshooting, metric trends) MUST default to a `dsh-ui` fence, with a content-type → component map. Prose is reserved for true exceptions (one-line facts, small talk, explicit prose requests). No per-answer card or component quota. |
| `false` | Omits the `genui:fence` section. |

`skillMode` chooses the bundled `genui` skill body loaded through the skill loader. `full` (default) keeps the complete reference. `compact` loads [SKILL.compact.md](./SKILL.compact.md), a quick reference for common layouts, data displays, charts, forms and interaction rules; advanced/low-frequency components, `Computed`, and the full `visual`/`echart`/`mermaid` constraints direct the model to read the complete `SKILL.md` from the skill's `resourceBase` when needed. The compact file is 8,482 characters versus 46,208 for the full reference (both include frontmatter); the trade-off is one extra file read when a response needs the omitted details. `skillMode` does not change what fences can render, does not alter `genui:fence`, and does not rewrite a user-installed `genui` skill. Both values apply on the next skill read without restarting DSH 0.3+.

If Compact still loads the full guide, check your project and personal skill directories. A `genui` skill in either location takes precedence over the bundled one, including copies created by `scripts/install.sh`.

`customPrompt` (max 1200 characters) appends to the `genui:fence` section by default (`promptMode: append`) or replaces it (`promptMode: override`). When `fenceSection: false` the custom prompt is not injected. The combined GenUI fence + reference sections always stay within the 3400-character budget: text that would overflow in `append` mode is clipped to the remaining room, and the settings page shows a live counter plus the remaining capacity, blocking saves that exceed either limit.

Requirement words follow [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119): valid JSON, current fields, and explicit user language and presentation requirements are MUST rules. In `full`, using appropriate UI for comparisons, trends, dependencies, and interaction is SHOULD guidance; card wrappers are MAY. `full` sets no list-length trigger or component quota. Ordinary explanations and short lists default to prose. Modes guide behavior rather than guaranteeing a fixed usage rate.

Use fences for inline reply content, `render_ui` for a standalone UI in the tool result, and `panel:true` for the session panel that updates in place. Both fences and tools preserve interaction state; choose by placement. `card` is an optional container: avoiding unnecessary card wrappers does not mean avoiding GenUI.

For long comparisons, keep cells short and put explanations in the reply. Split independent topics into separate specs and validate each one. Keep linked controls and their submit button together. `validate_dsh_ui` accepts JSON text or an object in `spec`. If the provider rejects the outer arguments as `MALFORMED_RESPONSE`, the tool never runs and the turn may stop. Retry with a smaller spec.

Skill availability is resolved in the current agent's tool view, including preset-owned loaders. The visible tool must expose the Skill loader contract, and `genui` must allow model invocation. When the skill already includes current fields, no component reference is injected, even if the user has appended preferences.

If a local `genui` skill is out of date, the plugin reserves space for the configured fence and custom prompt first. It then adds missing or changed fields in `genui:reference`, switching to compact examples and validation guidance if the update exceeds the remaining space. Current system fields take precedence over older fields. The plugin leaves user skill files untouched and passes expressions such as `{{fieldId}}` in custom prompts through literally.

If a compatible loader or model-invocable GenUI skill is unavailable, a compact field reference is supplied for fence guidance or an available `render_ui` tool. `fenceSection: false` omits fence guidance; disabling both fence guidance and `render_ui` also omits the reference. Neither setting disables fence rendering or panels. The dsh-go `genui:native` section and tool definitions have independent guidance and token costs. Loading the full skill for an actual UI response still consumes context; this change removes the unconditional duplicate catalog rather than making that load free.

### Embedding into Other Applications

You can import `GenuiBlock`, `GenuiActionContext`, and `processGenuiSpec` from `@changfenhuang/dsh-genui/embed` to embed the renderer into any React application supporting CSS Modules.

### dsh-go integration

The dsh-go integration uses the App’s existing native cards, inline choices and plugin panels; no App patch or replacement APK is needed. The complete web spec stays authoritative. Native panels support choices, switches, buttons, submissions, local grading, tabs, accordions, copy and confirmed HTTPS links. Validation can produce one JSON fence readable by both renderers. Panels currently require the local-engine dsh-go bridge; SSH and relay hosts retain native tool cards. Advanced graphics and free-text input remain explicit limitations. See [capabilities and verification](docs/dsh-go.md).

### Theming: non-opaque host canvases

Every surface resolves through one chain: `--dsl-g-surface` → `--dsh-genui-surface` → `--dsw-alias-bg-layer-2` → … → `#fff`. A skin that paints the page itself (wallpaper, glass / translucent look) can pin the surface once without touching the host's own tokens:

```css
:root { --dsh-genui-surface: rgba(255, 255, 255, 0.58); }
body[data-ds-dark-theme] { --dsh-genui-surface: rgba(32, 32, 34, 0.54); }
```

`callout` and toned `card` washes are painted *over* that surface, so they stay readable on any canvas. `card.flat` and `table` are surface-less by design (a printed block, a bare data grid) and would show a non-opaque page through — they fill only when a skin asks for it:

```css
:root {
  --dsh-genui-surface: rgba(255, 255, 255, 0.58);      /* cards, callouts, controls */
  --dsh-genui-surface-flat: var(--dsh-genui-surface);  /* card.flat */
  --dsh-genui-surface-table: var(--dsh-genui-surface); /* table */
}
```

Leaving the last two unset keeps today's look (transparent table, 2.5% printed flat card); pointing them at `var(--dsh-genui-surface)` gives all three one fill. Wrapping a table in a `card` fills it too, since the parent surface shows through (issue #398).

---

### Sidechat surfaces (optional)

GenUI can render settled `dsh-ui` fences on provider-declared sidechat surfaces. BetterSidebar uses its `registerSidechatSurfaceAdapter` capability; other providers can expose the optional `genuiSidechat` Cordis service. Each surface carries its owning thread identity and prompt callback, so actions and interaction state stay within that child thread. Streaming rows and unsupported or invalid fences keep their original Markdown.

See [the sidechat surface adapter contract](docs/sidechat-surfaces.md). BetterSidebar support requires a release containing [its provider implementation](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1033); the released 0.28.0 does not expose `registerSidechatSurfaceAdapter`. The DSH native Side Chat provider must expose `genuiSidechat` to enable this integration.

## ❓ FAQ & Troubleshooting

<details>
<summary><strong>Q: Why are dsh-ui fences still showing up as raw code blocks?</strong></summary>

1. Open your browser Developer Tools (F12) and inspect the Console.
2. Search for the log `[genui] client active; fence-channel=dom`:
   - **If missing**: The client bundle was not activated by the host. Verify that `dsh plugin list` shows the plugin as active, restart DSH web, and hard refresh your browser;
   - **If present**: Check whether the code block language identifier is strictly `dsh-ui` and that its body contains valid JSON.
</details>

<details>
<summary><strong>Q: Error: "pnpm not found on PATH"?</strong></summary>

DSH plugin management calls `pnpm` under the hood. Run `corepack enable` or `npm i -g pnpm`, then **open a new terminal window** before running `dsh plugin add`.
</details>

<details>
<summary><strong>Q: npm install returns 404?</strong></summary>

The package is public and requires no login. Verify the package name via `npm view @changfenhuang/dsh-genui version`. If a version was published very recently, allow a few moments for registry mirrors to synchronize.
</details>

<details>
<summary><strong>Q: 3D scene, Mermaid, or ECharts does not render?</strong></summary>

Heavier engines are lazy-loaded through plugin-provided static routes upon their first appearance. Hard refresh your browser (`Cmd + Shift + R`). If the issue persists, reinstall the package:
```sh
dsh plugin --profile web remove @changfenhuang/dsh-genui
dsh plugin --profile web add @changfenhuang/dsh-genui
```
</details>

<details>
<summary><strong>Q: The chat screen goes blank when rendering a fence?</strong></summary>

This version requires DSH `^0.2.0-rc.1 <0.2.3-alpha.1 || ^0.2.1-alpha.1 <0.2.3-alpha.1 || ^0.2.2-alpha.2 <0.2.3-alpha.1 || ^0.2.3-alpha.2 || ^0.3.0-alpha.1 <0.4.0-0`. Older host versions lack necessary React slot/context capabilities; please upgrade DSH.
</details>

---

## 🗺️ Roadmap Evaluation

| Exploration Area | Decision | Rationale |
| :--- | :---: | :--- |
| **Incremental Diff Patching** | Declined | A fence costs only 200–800 tokens; resending is fast and safe. Teaching models a patch diff protocol introduces high friction and hallucination rates. |
| **Granular Action Delivery** | ✅ Done | Discrete gestures send immediately; continuous slider drags apply trailing-edge debounce to keep chat context clean. |
| **Cross-Session Replay Persistence** | Declined | Resetting on replay is the more natural expectation when the model updates the UI; state is preserved seamlessly during streaming. |
| **Separate Gallery / i18n Strings** | Declined | The component gallery is covered by `demo-prompts`, `gallery.ts`, and README screenshots; the core bundle carries only 6 built-in UI strings. |

---

## 🔗 Links & Community

- [🎨 Share component designs, style ideas and pull requests](https://github.com/omdsh-dev/dsh-genui/discussions/510)
- [Linux.do Community Discussion](https://linux.do)
- Visit the [Live Product Site](https://omdsh-dev.github.io/dsh-genui/) to explore more demos.

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).

### Interactive maps

The `map` node combines lazy MapLibre markers and inline routes with an
always-available keyboard-operable location list. Selection stays local and can
be persisted/submitted as a stable location ID through the existing fields
contract. The default is an offline blank coordinate map, not a street basemap;
external styles belong to trusted host configuration, never model JSON.
See [the map contract and embedding/export guide](docs/map.md).
