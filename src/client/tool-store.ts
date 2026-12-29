/**
 * Local personal tool library backed by versioned localStorage.
 *
 * Reuses `GenuiArtifactV1` and `parseGenuiArtifact` so every saved or imported
 * tool is schema-validated, canonicalized, and stripped of password fields.
 * Each saved tool gets an isolated cross-session interaction state namespace
 * (`tool:<toolId>`) via `savedToolStateKey`.
 */
import { createGenuiArtifact } from './artifact/create.ts'
import { parseGenuiArtifact } from './artifact/parse.ts'
import type { GenuiArtifactV1 } from './artifact/types.ts'
import { clearBlockState, saveBlockState, savedToolStateKey, type BlockInteractionState } from './interaction-store.ts'
import { t } from './i18n/index.ts'

const LEGACY_TOOLS_STORAGE_KEY = 'dsh.genui.tools'
export const SAVED_TOOLS_STORAGE_KEY = 'dsh.genui.tools.v2'
export const MAX_SAVED_TOOLS = 50
export const MAX_TOOL_JSON_BYTES = 512 * 1024

export interface SavedGenuiTool {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  artifact: GenuiArtifactV1
}

export type SaveToolErrorCode = 'parse' | 'invalid' | 'limit' | 'too-large' | 'quota' | 'not-found'

export type SaveToolResult =
  | { ok: true; tool: SavedGenuiTool }
  | { ok: false; code: SaveToolErrorCode }

const listeners = new Set<() => void>()
let cachedRaw: string | null | undefined = undefined
let cachedList: readonly SavedGenuiTool[] = []
let idSeq = 0

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  return text.length * 2
}

function generateToolId(): string {
  idSeq += 1
  const rand = Math.random().toString(36).slice(2, 8)
  return `t-${Date.now().toString(36)}-${idSeq.toString(36)}-${rand}`
}

function isQuotaError(err: unknown): boolean {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22
  }
  return err instanceof Error && /quota/i.test(err.name + ' ' + err.message)
}

function readStorage(): readonly SavedGenuiTool[] {
  try {
    // Fork on first successful write. Older clients discard file visuals when
    // rewriting their list. An empty v2 list is authoritative after deletion.
    const raw = localStorage.getItem(SAVED_TOOLS_STORAGE_KEY) ?? localStorage.getItem(LEGACY_TOOLS_STORAGE_KEY)
    if (raw === cachedRaw) return cachedList
    cachedRaw = raw
    if (raw === null) {
      cachedList = []
      return cachedList
    }
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      cachedList = []
      return cachedList
    }
    const valid: SavedGenuiTool[] = []
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue
      const rec = entry as Partial<SavedGenuiTool>
      if (typeof rec.id !== 'string' || !rec.id.trim()) continue
      if (typeof rec.name !== 'string' || !rec.name.trim()) continue
      const artifact = parseGenuiArtifact(rec.artifact)
      if (artifact === null) continue
      valid.push({
        id: rec.id,
        name: rec.name.trim().slice(0, 80),
        createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : 0,
        updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0,
        artifact,
      })
    }
    cachedList = valid
    return cachedList
  } catch {
    cachedRaw = null
    cachedList = []
    return cachedList
  }
}

function writeStorage(tools: readonly SavedGenuiTool[]): { ok: true } | { ok: false; code: 'quota' } {
  try {
    const serialized = JSON.stringify(tools)
    localStorage.setItem(SAVED_TOOLS_STORAGE_KEY, serialized)
    cachedRaw = serialized
    cachedList = [...tools]
    for (const fn of listeners) fn()
    return { ok: true }
  } catch (err) {
    if (isQuotaError(err)) return { ok: false, code: 'quota' }
    return { ok: false, code: 'quota' }
  }
}

/** Snapshot getter for `useSyncExternalStore`. */
export function listSavedTools(): readonly SavedGenuiTool[] {
  return readStorage()
}

/** Subscribe to saved tools changes. */
export function subscribeSavedTools(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Look up a saved tool by id. */
export function getSavedTool(id: string): SavedGenuiTool | undefined {
  return readStorage().find(tool => tool.id === id)
}

/** Save a validated, password-stripped `GenuiArtifactV1` into "My tools". */
export function saveToolFromArtifact(artifact: GenuiArtifactV1, customName?: string): SaveToolResult {
  let canonical: GenuiArtifactV1 | null = null
  try {
    canonical = parseGenuiArtifact(artifact)
  } catch {
    canonical = null
  }
  if (canonical === null) {
    try {
      canonical = createGenuiArtifact(artifact.spec, artifact.state, artifact.presentation)
    } catch {
      return { ok: false, code: 'invalid' }
    }
  }
  const serializedArtifact = JSON.stringify(canonical)
  if (utf8Bytes(serializedArtifact) > MAX_TOOL_JSON_BYTES) {
    return { ok: false, code: 'too-large' }
  }
  const existing = readStorage()
  if (existing.length >= MAX_SAVED_TOOLS) {
    return { ok: false, code: 'limit' }
  }
  const now = Date.now()
  const fallbackName = canonical.spec.title?.trim() || t('state.untitledCard')
  const name = (customName?.trim() || fallbackName).slice(0, 80)
  const tool: SavedGenuiTool = {
    id: generateToolId(),
    name,
    createdAt: now,
    updatedAt: now,
    artifact: canonical,
  }
  const writeResult = writeStorage([tool, ...existing])
  if (!writeResult.ok) return writeResult
  if (canonical.state !== undefined) {
    saveBlockState(savedToolStateKey(tool.id), canonical.state)
  }
  return { ok: true, tool }
}

/** Parse and validate a `.genui.json` string via `parseGenuiArtifact`, then save as a tool. */
export function importToolFromJson(rawJson: string, customName?: string): SaveToolResult {
  if (utf8Bytes(rawJson) > MAX_TOOL_JSON_BYTES) {
    return { ok: false, code: 'too-large' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return { ok: false, code: 'parse' }
  }
  const artifact = parseGenuiArtifact(parsed)
  if (artifact === null) {
    return { ok: false, code: 'invalid' }
  }
  return saveToolFromArtifact(artifact, customName)
}

/** Rename an existing saved tool. */
export function renameSavedTool(id: string, nextName: string): boolean {
  const trimmed = nextName.trim().slice(0, 80)
  if (trimmed === '') return false
  const existing = readStorage()
  const idx = existing.findIndex(tool => tool.id === id)
  if (idx === -1) return false
  const next = existing.map(tool =>
    tool.id === id ? { ...tool, name: trimmed, updatedAt: Date.now() } : tool,
  )
  return writeStorage(next).ok
}

/** Overwrite an existing saved tool in place (preserving id and createdAt, bypassing MAX_SAVED_TOOLS). */
export function updateSavedTool(
  id: string,
  artifact: GenuiArtifactV1,
  options?: { name?: string },
): SaveToolResult {
  const existing = readStorage()
  const idx = existing.findIndex(tool => tool.id === id)
  if (idx === -1) return { ok: false, code: 'not-found' }
  let canonical: GenuiArtifactV1 | null = null
  try {
    canonical = parseGenuiArtifact(artifact)
  } catch {
    canonical = null
  }
  if (canonical === null) {
    try {
      canonical = createGenuiArtifact(artifact.spec, artifact.state, artifact.presentation)
    } catch {
      return { ok: false, code: 'invalid' }
    }
  }
  if (utf8Bytes(JSON.stringify(canonical)) > MAX_TOOL_JSON_BYTES) {
    return { ok: false, code: 'too-large' }
  }
  const current = existing[idx]!
  const nextName = options?.name?.trim()
  const updated: SavedGenuiTool = {
    id: current.id,
    name: (nextName && nextName !== '' ? nextName : current.name).slice(0, 80),
    createdAt: current.createdAt,
    updatedAt: Date.now(),
    artifact: canonical,
  }
  const next = existing.map(tool => (tool.id === id ? updated : tool))
  const writeResult = writeStorage(next)
  if (!writeResult.ok) return writeResult
  if (canonical.state !== undefined) {
    saveBlockState(savedToolStateKey(updated.id), canonical.state)
  }
  return { ok: true, tool: updated }
}

/** Restore a previously deleted tool (with optional interaction state and original list index). */
export function restoreSavedTool(
  tool: SavedGenuiTool,
  state?: BlockInteractionState,
  index?: number,
): SaveToolResult {
  const existing = readStorage()
  if (existing.some(item => item.id === tool.id)) {
    return { ok: true, tool }
  }
  if (existing.length >= MAX_SAVED_TOOLS) {
    return { ok: false, code: 'limit' }
  }
  const canonical = parseGenuiArtifact(tool.artifact)
  if (canonical === null) return { ok: false, code: 'invalid' }
  const restored: SavedGenuiTool = { ...tool, artifact: canonical }
  const next = [...existing]
  const insertAt = index !== undefined && Number.isInteger(index)
    ? Math.max(0, Math.min(index, next.length))
    : 0
  next.splice(insertAt, 0, restored)
  const writeResult = writeStorage(next)
  if (!writeResult.ok) return writeResult
  if (state !== undefined) {
    saveBlockState(savedToolStateKey(restored.id), state)
  } else if (canonical.state !== undefined) {
    saveBlockState(savedToolStateKey(restored.id), canonical.state)
  }
  return { ok: true, tool: restored }
}

/** Delete a saved tool and clear its isolated `tool:<toolId>` interaction state. */
export function deleteSavedTool(id: string): boolean {
  const existing = readStorage()
  const next = existing.filter(tool => tool.id !== id)
  if (next.length === existing.length) return false
  if (!writeStorage(next).ok) return false
  clearBlockState(savedToolStateKey(id))
  return true
}

/** Reset internal cache (for tests that mutate localStorage directly). */
export function invalidateSavedToolsCache(): void {
  cachedRaw = undefined
  cachedList = []
}
