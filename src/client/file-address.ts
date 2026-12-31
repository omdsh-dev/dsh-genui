const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'

/** Encode one address segment while keeping a Windows drive colon readable. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

/** Encode each path segment independently so separators retain their structure. */
function encodePath(path: string): string {
  return path.split('/').map(encodeSegment).join('/')
}

/** Check whether a path uses a Windows drive or UNC spelling. */
function isWindowsStylePath(value: string): boolean {
  return /^[A-Za-z]:[/\\]/.test(value) || value.startsWith('\\\\')
}

/** Check whether a path is absolute in a spelling accepted by the host. */
function isAbsoluteWorkspacePath(path: string): boolean {
  return path.startsWith('/') || isWindowsStylePath(path)
}

/** Build a session resource address while preserving encoded path segments. */
export function sessionFileAddress(sessionId: string, path: string, hostId?: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  const query = hostId ? `?host=${encodeURIComponent(hostId)}` : ''
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${encodePath(normalized)}${query}`
}

/**
 * Match DSH's resolveWorkspacePath before encoding. Older hosts ship a
 * fileAddressFor that strips the root and cannot carry an execution host.
 */
export function fileAddressFor(sessionId: string, cwd: string | undefined, path: string, hostId?: string): string {
  if (!cwd || isAbsoluteWorkspacePath(path)) return sessionFileAddress(sessionId, path, hostId)
  const base = cwd.replace(/[/\\]+$/, '')
  const relative = path.replace(/^(?:\.?[/\\])+/, '')
  return sessionFileAddress(sessionId, `${base}/${relative}`, hostId)
}
