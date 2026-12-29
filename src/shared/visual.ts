/**
 * File-backed visual contract shared by the Host, the browser renderer, the
 * settings page and the prompt composer. Pure data + validators only: the
 * client bundle imports this module, so no Node APIs here.
 */

/** How the model is told to author `visual` nodes. The renderer accepts both. */
export const VISUAL_MODES = ['file', 'inline'] as const
export type VisualMode = (typeof VISUAL_MODES)[number]

/** Default mode: write the fragment to the visual directory and reference it. */
export const DEFAULT_VISUAL_MODE: VisualMode = 'file'

/** Default directory, relative to DSH_HOME. */
export const DEFAULT_VISUAL_DIR_LABEL = '~/.dsh/dsh-genui/visuals'
export const DEFAULT_VISUAL_SUBDIR = ['dsh-genui', 'visuals'] as const

/** Upper bound for the configured directory string (schema + settings input). */
export const MAX_VISUAL_DIR_CHARS = 512

/** Largest HTML fragment a file-backed visual may reference. */
export const MAX_VISUAL_FILE_BYTES = 1024 * 1024

/** Flat ASCII file name: no slashes, no traversal, `.html` or `.htm` only. */
export const VISUAL_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.html?$/

/** Plugin route that serves fragments from the configured visual directory. */
export const VISUAL_ROUTE_PATH = '/plugins/@changfenhuang/dsh-genui/visual'

export function isVisualMode(value: unknown): value is VisualMode {
  return typeof value === 'string' && (VISUAL_MODES as readonly string[]).includes(value)
}

export function isVisualFileName(value: unknown): value is string {
  return typeof value === 'string' && VISUAL_FILE_RE.test(value)
}

/** Only the host's file endpoint can supply a workspace HTML visual. */
export function isVisualSrc(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('/api/file?') || value !== value.trim()) return false
  const path = new URL(value, 'https://host.invalid').searchParams.get('path')
  return path !== null && /\.html?$/i.test(path)
}
