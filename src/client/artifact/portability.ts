import { echartEngineFor } from '../echarts-engine.ts'
import type { GenuiNode, GenuiSpec } from '../spec.ts'
import { GENUI_NATIVE_TYPES } from '../genui-runtime/schema.ts'
import { ICONS } from '../icons/icon-data.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import { collectGenuiMediaRefs } from './media.ts'
import { safeMediaSrc } from '../genui-runtime/value-utils.ts'
import type { GenuiPortabilityReport, GenuiStandaloneAsset } from './types.ts'

const ASSET_ORDER: GenuiStandaloneAsset[] = ['mermaid', 'three', 'echarts-core', 'echarts-full', 'icons', 'maplibre']

/** 递归收集当前节点树依赖的引擎和媒体信息。 */
function scan(items: unknown[], report: GenuiPortabilityReport, assets: Set<GenuiStandaloneAsset>, depth = 0): void {
  if (depth > GENUI_LIMITS.maxDepth) return
  for (const item of items) {
    if (typeof item !== 'object' || item === null || !('type' in item) || typeof item.type !== 'string') continue
    const node = item as GenuiNode & Record<string, unknown>
    if (!GENUI_NATIVE_TYPES.has(node.type)) report.customTypes.push(node.type)
    if (node.type === 'mermaid') assets.add('mermaid')
    if (node.type === 'visual') {
      report.hasVisual = true
      if (typeof node.src === 'string' && node.src.trim() !== '') {
        const src = safeMediaSrc(node.src.trim())
        if (src !== undefined) {
          report.externalVisuals ??= []
          if (!report.externalVisuals.includes(src)) report.externalVisuals.push(src)
        }
      }
    }
    if (node.type === 'scene3d') assets.add('three')
    if (node.type === 'map') assets.add('maplibre')
    if (node.type === 'echart') assets.add(echartEngineFor(node as Extract<GenuiNode, { type: 'echart' }>))
    // An icon outside the inlined 62 needs the lazily-fetched catalogue; a
    // standalone export must therefore embed `icons` too, or the glyph degrades
    // to the fallback dot in the exported HTML.
    if (node.type === 'icon' && typeof node.name === 'string' && ICONS[node.name] === undefined) assets.add('icons')
    if (typeof node.action === 'string' || node.type === 'entity-card' && Array.isArray(node.actions) && node.actions.some(action => typeof action.action === 'string')
      || node.type === 'submit' && (typeof node.action === 'string' || typeof node.resetAction === 'string')) report.hasModelActions = true
    if (depth >= GENUI_LIMITS.maxDepth) continue
    switch (node.type) {
      case 'row':
      case 'col':
      case 'grid':
      case 'card':
        if (Array.isArray(node.items)) scan(node.items, report, assets, depth + 1)
        break
      case 'carousel':
        if (Array.isArray(node.items)) scan(node.items.slice(0, GENUI_LIMITS.maxCarouselItems), report, assets, depth + 1)
        break
      case 'list':
        if (Array.isArray(node.items)) {
          scan(node.items.filter(child => typeof child === 'object' && child !== null && 'type' in child) as unknown[], report, assets, depth + 1)
        }
        break
      case 'accordion':
        if (Array.isArray(node.items)) {
          for (const section of node.items) {
            if (typeof section === 'object' && section !== null && 'items' in section && Array.isArray(section.items)) {
              scan(section.items, report, assets, depth + 1)
            }
          }
        }
        break
      case 'tabs':
        if (Array.isArray(node.tabs)) {
          for (const tab of node.tabs) {
            if (typeof tab === 'object' && tab !== null && 'items' in tab && Array.isArray(tab.items)) {
              scan(tab.items, report, assets, depth + 1)
            }
          }
        }
        break
      case 'table':
        if (Array.isArray(node.details)) {
          for (const row of node.details) if (Array.isArray(row)) scan(row, report, assets, depth + 1)
        }
        break
    }
  }
}

/** 扫描嵌套 GenUI 节点，选择运行资源并列出独立页面限制。 */
export function analyzeGenuiPortability(spec: GenuiSpec): GenuiPortabilityReport {
  const report: GenuiPortabilityReport = { requiredAssets: [], customTypes: [], externalMedia: [], hasModelActions: false }
  const assets = new Set<GenuiStandaloneAsset>()
  scan(spec.items, report, assets)
  report.requiredAssets = ASSET_ORDER.filter(name => assets.has(name))
  report.customTypes = [...new Set(report.customTypes)]
  for (const ref of collectGenuiMediaRefs(spec)) {
    const src = safeMediaSrc(ref.src)
    if (src !== undefined && !report.externalMedia.includes(src)) report.externalMedia.push(src)
  }
  return report
}
