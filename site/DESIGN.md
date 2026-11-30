# dsh-genui product site — design contract

Status: active design contract (v10 — Shared-Hairline Architectural Specimen Gallery + Bold Hero FLIP Morph).

## Thesis

> **Lead with GenUI's highest-impact live visuals inside shared-hairline gallery sheets; scale hero from bold `284×64` down to pixel-exact `98×22` in the dock; mount all 64/64 automatically.**

## Layout, Craft & Architecture

- **Surfaces & Zenith Studio Glow**: `--bg: #FFFFFF` (light) / `#08090C` (obsidian dark via `body[data-ds-dark-theme]`), subtle ambient cobalt zenith radial wash (`body::before`), hairline `1px` grid seams (`gap: 1px; background: var(--line);`).
- **Hero → Dock Morph (`site.js` `initScrollDock`)**:
  - One bold `284×64` Hero logo and one `504×40` machined install command pill glide & scale continuously via GPU `translate3d` + `scale` into `98×22` and `224/124/86×30` dock anchors (`centerY` locked identically to `.dock__tabs`).
- **Showcase-First Chapter Order & Shared-Hairline Gallery (`genui.js`)**:
  - Chapters ordered for immediate impact: `01 图表` (`01—03`) → `02 高级` (`04—12`) → `03 展示` (`13—36`) → `04 交互` (`37—54`) → `05 布局` (`55—64`).
  - Museum-plaque `.specimen__foot` places `<type>`, label, optional `#issue` pill, and hover-revealed `源码` / `Issue` / `Discuss` under the live component stage.
  - Top 6 specimens mount immediately; `IntersectionObserver` + staggered background idle queue guarantees **64/64 live mount completion** regardless of user scroll speed.
- **Community**: Chapter `06 社区` closes the gallery with a 2-pane shared-hairline `.community-sheet` (inline mode switcher + seed chips + machined draft input on left, tabbed live Open Issues & Releases feed on right), backed by a slide-over Drawer (`[data-open-community]`) and composer `<dialog>`.
