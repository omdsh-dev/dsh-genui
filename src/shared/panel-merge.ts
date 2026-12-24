import type { GenuiComputed, GenuiNode, GenuiSpec, GenuiTab } from '../client/spec.ts'

/** If `spec` is a single root `tabs` node, its tabs; otherwise null. */
function asTabs(spec: GenuiSpec): GenuiTab[] | null {
  if (spec.items.length !== 1) return null
  const only = spec.items[0]
  if (only?.type !== 'tabs' || !Array.isArray(only.tabs)) return null
  return only.tabs
}

/**
 * Merge an `append` spec into the current panel spec:
 * - both sides single-tabs containers → merge BY TAB LABEL: items of
 *   same-labelled tabs are appended, new labels are added (order preserved);
 * - otherwise → plain item lists are appended to the tail.
 * The previous title wins unless it was absent. `next` is returned as-is when
 * there is nothing to merge into. Export for tests.
 */
export function mergePanelSpecs(prev: GenuiSpec | null, next: GenuiSpec): GenuiSpec {
  if (prev === null || prev.items.length === 0 && (prev.computed?.length ?? 0) === 0) return next
  const title = prev.title ?? next.title
  const stateId = prev.stateId ?? next.stateId
  const computed = [...(prev.computed ?? []), ...(next.computed ?? [])]
  const base = {
    ...prev,
    ...(title === undefined ? {} : { title }),
    ...(stateId === undefined ? {} : { stateId }),
    ...(computed.length === 0 ? {} : { computed }),
  }
  const prevTabs = asTabs(prev)
  const nextTabs = asTabs(next)
  if (prevTabs !== null && nextTabs !== null) {
    const merged = new Map(prevTabs.map(t => [t.label, { label: t.label, items: [...t.items] }]))
    for (const tab of nextTabs) {
      const existing = merged.get(tab.label)
      if (existing !== undefined) existing.items.push(...tab.items)
      else merged.set(tab.label, { label: tab.label, items: [...tab.items] })
    }
    return { ...base, items: [{ type: 'tabs', tabs: [...merged.values()] }] }
  }
  return { ...base, items: [...prev.items, ...next.items] }
}

/** Upsert computed fields by `id`, preserving existing order and appending new entries. */
function upsertComputed(prev: readonly GenuiComputed[] | undefined, next: readonly GenuiComputed[] | undefined): GenuiComputed[] {
  const result = prev ? prev.map(entry => ({ ...entry })) : []
  if (!next || next.length === 0) return result
  const indexById = new Map(result.map((entry, index) => [entry.id, index]))
  for (const entry of next) {
    const existing = indexById.get(entry.id)
    if (existing !== undefined) {
      result[existing] = entry
    } else {
      indexById.set(entry.id, result.length)
      result.push(entry)
    }
  }
  return result
}

function stripPatchMeta(spec: GenuiSpec): GenuiSpec {
  const { patch: _patch, removeIds: _removeIds, ...rest } = spec
  return rest
}

/**
 * Apply a lightweight `patch` spec to the current panel spec:
 * - nodes matching an `id` in `patch.items` are replaced in place (recursing
 *   into `row`, `col`, `grid`, `card`, `carousel`, `tabs`, `accordion`, `list`,
 *   and `table.details`);
 * - nodes whose `id` is listed in `patch.removeIds` (and not replaced by
 *   `patch.items`) are removed;
 * - items in `patch.items` that did not match an existing node are appended to
 *   the root `items` tail in order;
 * - `computed` fields are upserted by `id`;
 * - `title` overrides when provided by `patch`.
 */
export function patchPanelSpecs(prev: GenuiSpec | null, patch: GenuiSpec): GenuiSpec {
  if (prev === null || (prev.items.length === 0 && (prev.computed?.length ?? 0) === 0)) {
    return stripPatchMeta(patch)
  }
  const removeSet = new Set(patch.removeIds ?? [])
  const patchById = new Map<string, GenuiNode>()
  for (const item of patch.items) {
    if (typeof item.id === 'string' && item.id !== '') patchById.set(item.id, item)
  }
  const matchedIds = new Set<string>()

  const transformNode = (node: GenuiNode): GenuiNode | null => {
    const id = typeof node.id === 'string' && node.id !== '' ? node.id : undefined
    if (id !== undefined) {
      const replacement = patchById.get(id)
      if (replacement !== undefined) {
        matchedIds.add(id)
        return replacement
      }
      if (removeSet.has(id)) return null
    }
    switch (node.type) {
      case 'row':
      case 'col':
      case 'grid':
      case 'card':
      case 'carousel':
        return { ...node, items: transformList(node.items) }
      case 'tabs':
        return {
          ...node,
          tabs: node.tabs.map(tab => ({ ...tab, items: transformList(tab.items) })),
        }
      case 'accordion':
        return {
          ...node,
          items: node.items.map(entry => ({ ...entry, items: transformList(entry.items) })),
        }
      case 'list': {
        const nextListItems: typeof node.items = []
        for (const entry of node.items) {
          if (entry !== null && typeof entry === 'object' && 'type' in entry) {
            const updated = transformNode(entry)
            if (updated !== null) nextListItems.push(updated)
          } else {
            nextListItems.push(entry)
          }
        }
        return { ...node, items: nextListItems }
      }
      case 'table':
        if (!Array.isArray(node.details)) return node
        return {
          ...node,
          details: node.details.map(detail => detail === null ? null : transformList(detail)),
        }
      default:
        return node
    }
  }

  const transformList = (nodes: readonly GenuiNode[]): GenuiNode[] => {
    const out: GenuiNode[] = []
    for (const node of nodes) {
      const updated = transformNode(node)
      if (updated !== null) out.push(updated)
    }
    return out
  }

  const nextItems = transformList(prev.items)
  for (const item of patch.items) {
    const id = typeof item.id === 'string' && item.id !== '' ? item.id : undefined
    if (id === undefined || !matchedIds.has(id)) nextItems.push(item)
  }

  const title = patch.title ?? prev.title
  const computed = upsertComputed(prev.computed, patch.computed)
  const { patch: _patch, removeIds: _removeIds, computed: _prevComputed, title: _prevTitle, ...base } = prev
  return {
    ...base,
    ...(title === undefined ? {} : { title }),
    ...(computed.length === 0 ? {} : { computed }),
    items: nextItems,
  }
}
