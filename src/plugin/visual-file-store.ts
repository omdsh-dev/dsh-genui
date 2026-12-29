/**
 * Host-side storage for file-backed visuals: directory creation, immutable
 * versioned saves for the model tool, and containment checks for the route.
 * Every filesystem target is resolved and checked against the visual root so
 * symlinks cannot read or write outside the configured directory.
 */

import { createHash, randomBytes } from 'node:crypto'
import { accessSync, constants as fsConstants, mkdirSync } from 'node:fs'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { MAX_VISUAL_FILE_BYTES } from '../shared/visual.ts'

/** Create the visual directory when possible; report whether it is writable. */
export function ensureVisualDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true })
    accessSync(dir, fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

/** Canonical root-relative containment check (never string-prefix matching). */
export function isInsideDir(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Resolve the real target of one flat visual file and require it to stay inside
 * the real visual directory. A symlink pointing outside is rejected even when
 * the link itself sits in the visual directory.
 */
export async function resolveVisualTarget(directory: string, file: string): Promise<string> {
  const root = await realpath(directory)
  const candidate = join(root, file)
  const target = await realpath(candidate)
  if (!isInsideDir(root, target)) throw new Error('visual file resolves outside the visual directory')
  return target
}

/** ASCII base from the model's optional display name; never a path. */
function visualFileBase(name: string | undefined): string {
  const leaf = (name ?? '').trim().replace(/\\/gu, '/').split('/').pop() ?? ''
  const cleaned = leaf
    .replace(/\.html?$/iu, '')
    .replace(/[^A-Za-z0-9._-]+/gu, '-')
    .replace(/^[^A-Za-z0-9]+/u, '')
    .replace(/[-.]+$/u, '')
    .slice(0, 100)
  return cleaned || 'visual'
}

export interface SavedVisualFragment {
  readonly file: string
  readonly bytes: number
}

/**
 * Save a fragment under a content-versioned immutable file name. Identical
 * content/name is idempotent; changed content always gets a new file, so an
 * older fence keeps rendering its original content. Existing entries are never
 * overwritten (O_EXCL write).
 */
export async function saveVisualFragment(
  directory: string,
  content: string,
  name?: string,
): Promise<SavedVisualFragment> {
  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('content must be a non-empty HTML fragment')
  }
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_VISUAL_FILE_BYTES) {
    throw new Error(`content is ${bytes} bytes, exceeding the ${MAX_VISUAL_FILE_BYTES}-byte visual limit`)
  }
  if (!ensureVisualDir(directory)) throw new Error(`visual directory is not writable: ${directory}`)
  const root = await realpath(directory)
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10)
  const base = visualFileBase(name)
  let file = `${base}-${hash}.html`
  for (let attempt = 0; attempt < 6; attempt++) {
    const target = join(root, file)
    try {
      await writeFile(target, content, { encoding: 'utf8', flag: 'wx' })
      return { file, bytes }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        // Reuse only a contained target with identical bytes; never follow a
        // symlink out of the visual directory just to compare content.
        const existingTarget = await resolveVisualTarget(root, file)
        const existing = await readFile(existingTarget)
        if (existing.equals(Buffer.from(content, 'utf8'))) return { file, bytes }
      } catch {
        // Colliding non-file entry: never overwrite it; allocate another name.
      }
      if (attempt === 0) {
        file = `${base}-${hash}-${randomBytes(3).toString('hex')}.html`
      } else {
        file = `${base}-${hash}-${randomBytes(4).toString('hex')}.html`
      }
    }
  }
  throw new Error('could not allocate a unique visual file name')
}
