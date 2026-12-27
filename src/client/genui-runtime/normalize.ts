/** Deterministic GenUI alias and structural normalization. */
import { getComponentSchema } from './schema.ts'
import type { ComponentRecordSchema, ScalarCoercionKind } from './schema.ts'
import { isComponentRoot } from '../spec.ts'
import type { GenuiDiagnostic } from './diagnostics.ts'
import { isTableRowDetailReachable, tableRowsForDetails } from '../table-details.ts'
import { GENUI_LIMITS } from './limits.ts'

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/**
 * Resolve an explicit component type or a type uniquely identified by fields.
 *
 * @param value - Value to inspect without changing it.
 * @returns The explicit or inferred component type when available.
 */
function nodeTypeOf(value: unknown): string | undefined {
  const candidate = record(value)
  if (candidate === undefined) return undefined
  if (typeof candidate.type === 'string') return candidate.type
  if ('type' in candidate) return undefined
  const matches: string[] = []
  if (Array.isArray(candidate.columns) && Array.isArray(candidate.rows)) matches.push('table')
  if (Array.isArray(candidate.pairs)) matches.push('keyvalue')
  if (Array.isArray(candidate.steps)) matches.push('steps')
  if (Array.isArray(candidate.diffs)) matches.push('diff')
  if (Array.isArray(candidate.meshes)) matches.push('scene3d')
  if (Array.isArray(candidate.tabs)) matches.push('tabs')
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * Check whether a value can be treated as a component node.
 *
 * @param value - Value to inspect without changing it.
 * @returns Whether the value has an explicit or uniquely inferred type.
 */
function isNode(value: unknown): value is Record<string, unknown> {
  return nodeTypeOf(value) !== undefined
}

/** Fields a `stat` keeps when a metric record is folded into its own node. */
const STAT_METRIC_FIELDS = ['label', 'value', 'delta', 'spark', 'size'] as const
const LIST_ITEM_ALIASES = { label: 'title', name: 'title', description: 'desc', content: 'desc', text: 'desc', body: 'desc', detail: 'desc' } as const

/**
 * Normalize one metric record of a stat group into a single-metric `stat`
 * node, or null when the entry is not a metric at all.
 */
function statMetricsOf(
  entries: readonly unknown[],
  path: string,
  normalizeChild: (child: unknown, childPath: string) => unknown,
): unknown[] | null {
  if (entries.length === 0) return null
  const metrics: unknown[] = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]
    const metric = record(entry)
    if (metric === undefined) return null
    // An entry that is already a node passes through: the model enumerated
    // its own components instead of bare metrics.
    if (isNode(entry)) {
      metrics.push(normalizeChild(entry, `${path}.items[${index}]`))
      continue
    }
    if (typeof metric.label !== 'string' && typeof metric.value !== 'string' && !(typeof metric.value === 'number' && Number.isFinite(metric.value))) return null
    const stat: Record<string, unknown> = { type: 'stat' }
    for (const field of STAT_METRIC_FIELDS) {
      if (metric[field] !== undefined) stat[field] = metric[field]
    }
    metrics.push(normalizeChild(stat, `${path}.items[${index}]`))
  }
  return metrics
}

const STRICT_NUMERIC_STRING_RE = /^-?\d+(?:\.\d+)?$/

function isComputedRef(value: unknown): boolean {
  const holder = record(value)
  return holder !== undefined && Object.keys(holder).length === 1 && typeof holder.$computed === 'string'
}

function isChartNumericItem(value: unknown): boolean {
  return (typeof value === 'number' && Number.isFinite(value)) || isComputedRef(value)
}

function expandChartTuple(entry: unknown): unknown {
  if (!Array.isArray(entry) || (entry.length !== 2 && entry.length !== 3)) return entry
  const [label, value, color] = entry
  if (typeof label !== 'string' || !isChartNumericItem(value)) return entry
  if (entry.length === 3 && typeof color !== 'string') return entry
  return entry.length === 3 ? { label, value, color } : { label, value }
}

/** Expand chart/echart shared `labels` + numeric arrays and `[label, value, color?]` tuples without warnings. */
function expandChartShorthand(out: Record<string, unknown>): void {
  const hasLabels = out.labels !== undefined
  const validLabels = Array.isArray(out.labels) && out.labels.every(label => typeof label === 'string')
    ? out.labels as string[]
    : undefined
  let labelsMismatch = false

  const expandPointArray = (points: unknown): unknown => {
    if (!Array.isArray(points)) return points
    if (points.length > 0 && points.every(isChartNumericItem)) {
      if (validLabels !== undefined) {
        if (points.length === validLabels.length) {
          return points.map((value, index) => ({ label: validLabels[index]!, value }))
        }
        labelsMismatch = true
      }
      return points
    }
    return points.map(expandChartTuple)
  }

  if (Array.isArray(out.data)) {
    out.data = expandPointArray(out.data)
  }
  if (Array.isArray(out.series)) {
    out.series = out.series.map(entry => {
      const holder = record(entry)
      if (holder === undefined || !Array.isArray(holder.data)) return entry
      return { ...holder, data: expandPointArray(holder.data) }
    })
  }
  if (hasLabels && validLabels !== undefined && !labelsMismatch) {
    delete out.labels
  }
}

function applyValueAliases(
  out: Record<string, unknown>,
  valueAliases: Readonly<Record<string, Readonly<Record<string, string>>>>,
  at: string,
  type: string,
  warnings: GenuiDiagnostic[],
): void {
  for (const [field, values] of Object.entries(valueAliases)) {
    const written = out[field]
    if (typeof written !== 'string') continue
    const canonical = Object.hasOwn(values, written) ? values[written] : undefined
    if (canonical === undefined || canonical === written) continue
    out[field] = canonical
    warnings.push({
      kind: 'alias',
      path: `${at}.${field}`,
      message: `${at}.${field} '${written}' normalized to '${canonical}'`,
      type,
      field,
      canonical,
    })
  }
}

function applyScalarCoercions(
  out: Record<string, unknown>,
  scalarCoercions: Readonly<Record<string, ScalarCoercionKind>>,
  at: string,
  type: string,
  warnings: GenuiDiagnostic[],
): void {
  for (const [field, kind] of Object.entries(scalarCoercions)) {
    if (!(field in out)) continue
    const raw = out[field]
    if (kind === 'number-to-string') {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
      out[field] = String(raw)
      warnings.push({
        kind: 'alias',
        path: `${at}.${field}`,
        message: `${at}.${field} finite number ${raw} normalized to string`,
        type,
        field,
        canonical: field,
      })
    } else if (kind === 'numeric-string-to-number') {
      if (typeof raw !== 'string') continue
      const trimmed = raw.trim()
      if (!STRICT_NUMERIC_STRING_RE.test(trimmed)) continue
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed)) continue
      out[field] = parsed
      warnings.push({
        kind: 'alias',
        path: `${at}.${field}`,
        message: `${at}.${field} numeric string '${raw}' normalized to number`,
        type,
        field,
        canonical: field,
      })
    }
  }
}

function normalizeAliasFields(value: Record<string, unknown>, path: string, type: string, warnings: GenuiDiagnostic[]): Record<string, unknown> {
  const definition = getComponentSchema(type)
  if (definition === undefined) return value
  const out: Record<string, unknown> = { ...value }
  for (const [alias, canonical] of Object.entries(definition.aliases)) {
    if (!(alias in out)) continue
    const aliasPath = `${path}.${alias}`
    const keptCanonical = canonical in out
    if (!keptCanonical) out[canonical] = out[alias]
    delete out[alias]
    warnings.push({
      kind: 'alias',
      path: aliasPath,
      message: keptCanonical
        ? `${aliasPath} is ignored because canonical field '${canonical}' is present`
        : `${aliasPath} normalized/adopted as '${canonical}'`,
      type,
      field: alias,
      canonical,
    })
  }
  applyValueAliases(out, definition.valueAliases, path, type, warnings)
  applyScalarCoercions(out, definition.scalarCoercions, path, type, warnings)
  return out
}

/**
 * Apply a nested record schema's field aliases, value aliases, and controlled
 * scalar coercions to a record tree: every entry of an array (and every nested
 * record collection below it) is rewritten in place-equivalent copies, so
 * validation, repair, and diagnostics all see the canonical record fields.
 */
function normalizeRecordTree(
  value: unknown,
  definition: ComponentRecordSchema,
  at: string,
  type: string,
  warnings: GenuiDiagnostic[],
): unknown {
  if (Array.isArray(value)) {
    // A record collection is flat. Nested arrays are malformed records, not
    // another collection to normalize; leave them for field validation.
    return value.map((entry, index) => Array.isArray(entry)
      ? entry : normalizeRecordTree(entry, definition, `${at}[${index}]`, type, warnings))
  }
  const holder = record(value)
  if (holder === undefined) return value
  const out = { ...holder }
  for (const [alias, canonical] of Object.entries(definition.aliases)) {
    if (!(alias in out)) continue
    const keptCanonical = canonical in out
    if (!keptCanonical) out[canonical] = out[alias]
    delete out[alias]
    warnings.push({
      kind: 'alias',
      path: `${at}.${alias}`,
      message: keptCanonical
        ? `${at}.${alias} is ignored because canonical field '${canonical}' is present`
        : `${at}.${alias} normalized/adopted as '${canonical}'`,
      type,
      field: alias,
      canonical,
    })
  }
  applyValueAliases(out, definition.valueAliases, at, type, warnings)
  applyScalarCoercions(out, definition.scalarCoercions, at, type, warnings)
  for (const [field, nested] of Object.entries(definition.nested)) {
    if (out[field] !== undefined) out[field] = normalizeRecordTree(out[field], nested, `${at}.${field}`, type, warnings)
  }
  return out
}

/**
 * file-tree parents without a `type`: a record that carries `children` is a
 * directory in every model-written tree, and the renderer's collapse
 * affordance depends on the marker (issue #186).
 */
function defaultFileTreeDirectories(value: unknown, depth = 0): unknown {
  if (depth > GENUI_LIMITS.maxTreeDepth) return value
  if (Array.isArray(value)) return value.map(entry => Array.isArray(entry)
    ? entry : defaultFileTreeDirectories(entry, depth))
  const holder = record(value)
  if (holder === undefined) return value
  const out = { ...holder }
  if (out.type === undefined && Array.isArray(out.children)) out.type = 'dir'
  if (out.children !== undefined) out.children = defaultFileTreeDirectories(out.children, depth + 1)
  return out
}

/**
 * Normalize one component node and its renderer-reachable children.
 *
 * @param value - Raw component or other value.
 * @param path - Stable diagnostic path for this node.
 * @param warnings - Alias and structural normalization diagnostics.
 * @param depth - Node nesting depth; beyond {@link GENUI_LIMITS.maxDepth} the
 *   subtree is returned untouched (validation and repair drop it anyway).
 * @returns The normalized component, or the original value when it is not a node.
 */
function normalizeNode(value: unknown, path: string, warnings: GenuiDiagnostic[], depth = 0): unknown {
  // Depth beyond the validator/repair limit is never rendered: keep the raw
  // subtree instead of walking it (pathological nesting is model input, not
  // trusted data).
  if (depth > GENUI_LIMITS.maxDepth) return value
  const type = nodeTypeOf(value)
  const candidate = record(value)
  if (type === undefined || candidate === undefined) return value
  const node = typeof candidate.type === 'string' ? candidate : { ...candidate, type }
  const definition = getComponentSchema(type)
  // Keep unsupported input intact for the validator's type/path diagnostic.
  if (definition === undefined) return node
  const out = normalizeAliasFields(node, path, type, warnings)
  if (type === 'keyvalue' && Array.isArray(out.pairs)) {
    // Pair-as-array (`[[key, value], …]` or `[[key], …]`) is canonicalized
    // before nested record normalization so finite numeric values in tuples
    // also pass through keyValueRecordSchema's scalar coercion.
    if (out.pairs.length > 0 && out.pairs.some(pair => Array.isArray(pair))) {
      out.pairs = out.pairs.map(pair => {
        if (!Array.isArray(pair)) return pair
        return { key: pair[0], value: pair.length > 1 ? pair[1] : '' }
      })
    }
  } else if (type === 'choices' && Array.isArray(out.items)) {
    out.items = out.items.map((item, index) => {
      if (typeof item !== 'string') return item
      warnings.push({
        kind: 'alias',
        path: `${path}.items[${index}]`,
        message: `${path}.items[${index}] string option normalized to { label }`,
        type,
        field: 'items',
        canonical: 'label',
      })
      return { label: item }
    })
  } else if (type === 'quiz' && Array.isArray(out.options)) {
    out.options = out.options.map((option, index) => {
      const holder = record(option)
      if (holder === undefined || !('text' in holder)) return option
      const normalizedOption = { ...holder }
      const keptCanonical = 'label' in normalizedOption
      if (!keptCanonical) normalizedOption.label = normalizedOption.text
      delete normalizedOption.text
      warnings.push({
        kind: 'alias',
        path: `${path}.options[${index}].text`,
        message: keptCanonical
          ? `${path}.options[${index}].text is ignored because canonical field 'label' is present`
          : `${path}.options[${index}].text normalized/adopted as 'label'`,
        type,
        field: 'text',
        canonical: 'label',
      })
      return normalizedOption
    })
  } else if (type === 'chart' || (type === 'echart' && (out.option === undefined || out.data !== undefined || out.series !== undefined))) {
    expandChartShorthand(out)
  }
  // Nested data records (keyvalue pairs, file-tree items, …) carry their own
  // field aliases — apply them before validation/repair see the records.
  for (const [field, nested] of Object.entries(definition.nested)) {
    if (out[field] === undefined) continue
    const nestedValue = out[field]
    const cap = type === 'image-group' && field === 'items' ? GENUI_LIMITS.maxImageGroupItems
      : type === 'entity-card' && field === 'metadata' ? GENUI_LIMITS.maxEntityMetadata
      : type === 'entity-card' && field === 'actions' ? GENUI_LIMITS.maxEntityActions
      : type === 'map' && field === 'locations' ? GENUI_LIMITS.maxMapLocations
      : type === 'map' && field === 'routes' ? GENUI_LIMITS.maxMapRoutes : undefined
    if (cap !== undefined && Array.isArray(nestedValue)) {
      out[field] = [
        ...normalizeRecordTree(nestedValue.slice(0, cap), nested, `${path}.${field}`, type, warnings) as unknown[],
        ...nestedValue.slice(cap),
      ]
    } else {
      out[field] = normalizeRecordTree(nestedValue, nested, `${path}.${field}`, type, warnings)
    }
  }
  const normalizeNodeValue = (child: unknown, childPath: string): unknown => normalizeNode(child, childPath, warnings, depth + 1)
  const normalizeNodeArray = (children: unknown, childPath: string): unknown => Array.isArray(children)
    ? children.map((child, index) => normalizeNodeValue(child, `${childPath}[${index}]`))
    : children

  if (type === 'file-tree' && out.items !== undefined) {
    out.items = defaultFileTreeDirectories(out.items)
  }

  if (type === 'stat' && Array.isArray(out.items) && out.label === undefined && out.value === undefined) {
    // Model-side generalization: one `stat` carrying a metric list
    // ({type:'stat',items:[{label,value},…]}) means "these metrics, side by
    // side". Normalize it into a row of single-metric stats, the documented
    // multi-stat idiom (SKILL.md), instead of letting repair drop the node and
    // reject the whole fence (issue #172, case A). A group that also declares
    // `label`/`value` is a single stat with stray fields and stays untouched.
    const metrics = statMetricsOf(out.items, path, normalizeNodeValue)
    if (metrics !== null) {
      warnings.push({
        kind: 'alias',
        path: `${path}.items`,
        message: `${path}.items normalized into a row of 'stat' nodes`,
        type,
        field: 'items',
        canonical: 'row',
      })
      return { type: 'row', items: metrics, ...(out.span !== undefined ? { span: out.span } : {}) }
    }
  }

  if (type === 'row' || type === 'col' || type === 'grid' || type === 'card' || type === 'carousel' || type === 'file-tree' || type === 'timeline' || type === 'breadcrumb') {
    if (type !== 'file-tree' && type !== 'timeline' && type !== 'breadcrumb') {
      if (type === 'carousel' && Array.isArray(out.items)) {
        const rendered = out.items.slice(0, GENUI_LIMITS.maxCarouselItems)
        out.items = [
          ...normalizeNodeArray(rendered, `${path}.items`) as unknown[],
          ...out.items.slice(GENUI_LIMITS.maxCarouselItems),
        ]
      } else {
        out.items = normalizeNodeArray(out.items, `${path}.items`)
      }
    }
  } else if (type === 'list' && Array.isArray(out.items)) {
    // List records and nested nodes share items; aliases only belong to records.
    out.items = out.items.map((child, index) => {
      if (isNode(child)) return normalizeNodeValue(child, `${path}.items[${index}]`)
      if (Array.isArray(child) && child.length === 1 && typeof child[0] === 'string') return child[0]
      const holder = record(child)
      if (holder === undefined) return child
      const normalizedHolder = { ...holder }
      const itemPath = `${path}.items[${index}]`
      for (const [alias, canonical] of Object.entries(LIST_ITEM_ALIASES)) {
        if (!(alias in normalizedHolder)) continue
        const keptCanonical = canonical in normalizedHolder
        if (!keptCanonical) normalizedHolder[canonical] = normalizedHolder[alias]
        delete normalizedHolder[alias]
        warnings.push({
          kind: 'alias', path: `${itemPath}.${alias}`, type, field: alias, canonical,
          message: keptCanonical
            ? `${itemPath}.${alias} is ignored because canonical field '${canonical}' is present`
            : `${itemPath}.${alias} normalized/adopted as '${canonical}'`,
        })
      }
      if (!('title' in normalizedHolder) && typeof normalizedHolder.desc === 'string') {
        normalizedHolder.title = normalizedHolder.desc
        delete normalizedHolder.desc
        warnings.push({ kind: 'alias', path: `${itemPath}.desc`, type, field: 'desc', canonical: 'title', message: `${itemPath}.desc normalized/adopted as 'title'` })
      }
      return normalizedHolder
    })
  } else if (type === 'tabs' && Array.isArray(out.tabs)) {
    out.tabs = out.tabs.map((tab, index) => {
      const holder = record(tab)
      if (holder === undefined) return tab
      const normalizedHolder = { ...holder }
      if ('content' in normalizedHolder) {
        const tabPath = `${path}.tabs[${index}].content`
        const hasItems = 'items' in normalizedHolder
        if (!hasItems) normalizedHolder.items = normalizedHolder.content
        delete normalizedHolder.content
        warnings.push({
          kind: 'alias',
          path: tabPath,
          message: hasItems
            ? `${tabPath} is ignored because canonical field 'items' is present`
            : `${tabPath} normalized/adopted as 'items'`,
          type,
          field: 'content',
          canonical: 'items',
        })
      }
      if (normalizedHolder.items !== undefined) {
        normalizedHolder.items = Array.isArray(normalizedHolder.items)
          ? normalizedHolder.items.map((child, childIndex) => normalizeNodeValue(child, `${path}.tabs[${index}].items[${childIndex}]`))
          : [normalizeNodeValue(normalizedHolder.items, `${path}.tabs[${index}].items[0]`)]
      }
      return normalizedHolder
    })
  } else if (type === 'accordion' && Array.isArray(out.items)) {
    out.items = out.items.map((item, index) => {
      const holder = record(item)
      if (holder === undefined) return item
      return { ...holder, items: Array.isArray(holder.items) ? holder.items.map((child, childIndex) => normalizeNodeValue(child, `${path}.items[${index}].items[${childIndex}]`)) : holder.items }
    })
  } else if (type === 'table' && Array.isArray(out.details)) {
    const rows = tableRowsForDetails({ columns: out.columns, rows: out.rows, types: out.types })
    out.details = out.details.map((detail, rowIndex) => {
      if (!Array.isArray(detail) || !isTableRowDetailReachable(rows, rowIndex, out.types)) return detail
      return detail.map((child, childIndex) => normalizeNodeValue(child, `${path}.details[${rowIndex}][${childIndex}]`))
    })
  }
  return out
}

/**
 * Normalize a raw GenUI value into canonical field names.
 *
 * Only deterministic aliases and structural aliases are changed. Resource
 * limits, type repair, security filtering, and semantic validation remain in
 * the guard layer. Unknown component types are returned opaque.
 *
 * @param value - Raw GenUI spec or bare native component.
 * @returns Canonical value and stable alias diagnostics.
 */
export function normalizeGenuiSpec(value: unknown): { value: unknown; warnings: GenuiDiagnostic[] } {
  const warnings: GenuiDiagnostic[] = []
  if (typeof value === 'string') {
    // Double-encoded body (issue #186): the model escaped the whole spec into
    // a JSON string. Decode exactly once — anything deeper is quoted prose,
    // not a spec, and stays unrenderable.
    try {
      const decoded: unknown = JSON.parse(value)
      if (record(decoded) !== undefined || Array.isArray(decoded)) {
        value = decoded
        warnings.push({
          kind: 'alias',
          path: 'spec',
          message: 'double-encoded JSON string unwrapped into a spec value',
        })
      }
    } catch {
      // Not JSON text: leave as-is; repair rejects the root as usual.
    }
  }
  if (Array.isArray(value) && value.length > 0) {
    // A root-level component list is the envelope minus its braces (issue
    // #186): adopt it as `items` instead of rejecting the whole fence. An
    // empty list has nothing to render and stays an invalid root.
    value = { items: value }
    warnings.push({
      kind: 'alias',
      path: 'items',
      message: 'root array normalized into an items envelope',
    })
  }
  const root = record(value)
  if (root === undefined) return { value, warnings }
  const out = { ...root }
  // A bare component root is normalized as a node, not as an envelope whose
  // `items` are its children: for a data component (steps/list/timeline/…)
  // `items` is the record list and its aliases must still apply (issue #172).
  if (isComponentRoot(out)) {
    return { value: normalizeNode(out, 'spec', warnings), warnings }
  }
  if (Array.isArray(out.items)) {
    out.items = out.items.map((item, index) => normalizeNode(item, `items[${index}]`, warnings))
  }
  return { value: out, warnings }
}
