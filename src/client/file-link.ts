import { safeHref } from './genui-runtime/value-utils.ts'

export interface ParsedFileLink {
  path: string
  line?: number
}

export type LinkTarget =
  | { type: 'external'; href: string }
  | { type: 'file'; file: ParsedFileLink }
  | { type: 'invalid' }

/** Unwrap a Markdown angle destination before applying URL and file policies. */
function linkDestination(value: string): string | undefined {
  if (value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return undefined
  if (!value.startsWith('<') && !value.endsWith('>')) return value
  if (!/^<[^<>]+>$/.test(value)) return undefined
  const target = value.slice(1, -1)
  // Reject ambiguous padding rather than treating a padded scheme as a file.
  return target.trim() === target ? target : undefined
}

/** Decode a local file destination and its optional first line fragment. */
export function parseFileLink(value: string): ParsedFileLink | undefined {
  const target = linkDestination(value)
  return target === undefined ? undefined : parseFileDestination(target, value.startsWith('<'))
}

function parseFileDestination(target: string, angleWrapped: boolean): ParsedFileLink | undefined {
  const hash = target.indexOf('#')
  const destination = hash < 0 ? target : target.slice(0, hash)
  if (destination.includes('?')) return undefined

  let path: string
  try {
    path = decodeURIComponent(destination)
  } catch {
    return undefined
  }
  // DSH's Markdown link form can spell the Windows drive as </E:/...>.
  // Leave a bare POSIX path (including /E:/...) unchanged.
  if (angleWrapped) path = path.replace(/^\/([a-z]:[/\\])/i, '$1')

  if (path === '' || /[\u0000-\u001f\u007f]/.test(path) || /^[\\/]{2}/.test(path)
    || (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path))) return undefined
  if (hash < 0) return { path }

  const match = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/.exec(target.slice(hash + 1))
  if (match === null) return undefined
  const line = Number(match[1])
  const end = match[2] === undefined ? line : Number(match[2])
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(end) || end < line) return undefined
  return { path, line }
}

/** Classify a link destination while preserving the existing external URL policy. */
export function classifyLinkTarget(value: unknown): LinkTarget {
  if (typeof value !== 'string') return { type: 'invalid' }
  const normalized = value.trim()
  const target = linkDestination(normalized)
  if (target === undefined) return { type: 'invalid' }
  const external = safeHref(target)
  if (external !== undefined) return { type: 'external', href: external }
  const file = parseFileDestination(target, normalized.startsWith('<'))
  return file === undefined ? { type: 'invalid' } : { type: 'file', file }
}
