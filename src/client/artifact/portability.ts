import { echartEngineFor } from '../echarts-engine.ts'
import type { GenuiNode, GenuiSpec } from '../spec.ts'
import { GENUI_NATIVE_TYPES } from '../genui-runtime/schema.ts'
import { ICONS } from '../icons/icon-data.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import { hasInlineMath } from '../inline-math.ts'
import { collectGenuiMediaRefs } from './media.ts'
import { safeMediaSrc } from '../genui-runtime/value-utils.ts'
import type { GenuiPortabilityReport, GenuiStandaloneAsset } from './types.ts'

const ASSET_ORDER: GenuiStandaloneAsset[] = ['mermaid', 'three', 'echarts-core', 'echarts-full', 'icons', 'maplibre', 'katex', 'katex-style']

/** Node types whose primary body is literal code/data rather than inline rich text. */
const LITERAL_BODY_NODES = new Set(['code', 'mermaid', 'diff', 'json', 'visual', 'file-tree'])

/** Non-rich-text keys that should never trigger KaTeX detection. */
const NON_RICH_TEXT_KEYS = new Set([
  'type', 'id', 'action', 'resetAction', 'src', 'poster', 'href', 'url',
  'icon', 'preset', 'tone', 'size', 'mode', 'format', 'language', 'lang',
  'code', 'html', 'before', 'after', 'option', 'meshes', 'coordinates',
  'center', 'palette', 'groups', 'selected', 'items', 'tabs', 'details',
])

/** Check whether any rich-text string property on a single node contains TeX math. */
function valueHasInlineMath(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || value === undefined) return false
  if (typeof value === 'string') return hasInlineMath(value)
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (valueHasInlineMath(entry, depth + 1)) return true
    }
    return false
  }
  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (NON_RICH_TEXT_KEYS.has(key)) continue
      if (valueHasInlineMath(entry, depth + 1)) return true
    }
  }
  return false
}

function nodeHasInlineMath(node: GenuiNode & Record<string, unknown>): boolean {
  if (LITERAL_BODY_NODES.has(node.type)) {
    return (typeof node.title === 'string' && hasInlineMath(node.title))
      || (typeof node.label === 'string' && hasInlineMath(node.label))
      || (typeof node.caption === 'string' && hasInlineMath(node.caption))
  }
  if (node.type === 'icon') {
    return typeof node.label === 'string' && hasInlineMath(node.label)
  }
  for (const [key, value] of Object.entries(node)) {
    if (NON_RICH_TEXT_KEYS.has(key)) continue
    if (valueHasInlineMath(value)) return true
  }
  if (node.type === 'list' && Array.isArray(node.items)) {
    for (const entry of node.items) {
      // Typed list children are visited by scan with their own literal-field rules.
      if (typeof entry === 'object' && entry !== null && 'type' in entry) continue
      if (valueHasInlineMath(entry)) return true
    }
  } else if (node.type === 'accordion' && Array.isArray(node.items)) {
    for (const section of node.items) {
      if (typeof section === 'object' && section !== null && 'title' in section && typeof section.title === 'string' && hasInlineMath(section.title)) return true
    }
  } else if (node.type === 'tabs' && Array.isArray(node.tabs)) {
    for (const tab of node.tabs) {
      if (typeof tab === 'object' && tab !== null && 'label' in tab && typeof tab.label === 'string' && hasInlineMath(tab.label)) return true
    }
  } else if ((node.type === 'choices' || node.type === 'timeline' || node.type === 'image-group' || node.type === 'breadcrumb') && Array.isArray(node.items)) {
    if (valueHasInlineMath(node.items)) return true
  }
  return false
}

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
      if (typeof node.file === 'string') {
        const title = typeof node.title === 'string' && node.title.trim() ? node.title.trim() : undefined
        ;(report.fileVisuals ??= []).push({ file: node.file, ...(title === undefined ? {} : { title }) })
      } else if (typeof node.src === 'string' && node.src.trim() !== '') {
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
    if (!assets.has('katex') && nodeHasInlineMath(node)) {
      assets.add('katex')
      assets.add('katex-style')
    }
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
  if (typeof spec.title === 'string' && hasInlineMath(spec.title)) {
    assets.add('katex')
    assets.add('katex-style')
  }
  scan(spec.items, report, assets)
  report.requiredAssets = ASSET_ORDER.filter(name => assets.has(name))
  report.customTypes = [...new Set(report.customTypes)]
  for (const ref of collectGenuiMediaRefs(spec)) {
    const src = safeMediaSrc(ref.src)
    if (src !== undefined && !report.externalMedia.includes(src)) report.externalMedia.push(src)
  }
  return report
}
