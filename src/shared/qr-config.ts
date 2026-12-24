/**
 * Pure QR scan configuration constants and validators shared between the Host
 * plugin and the browser settings page. Keep free of Node and host imports.
 */

/** Default lifetime of one scan token (ten minutes). */
export const DEFAULT_QR_SCAN_TTL_MS = 10 * 60 * 1000

/** Normalize and validate the configured public origin (no path/query/fragment). */
export function normalizePublicOrigin(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`genui: publicOrigin must be an absolute http(s) origin, received ${JSON.stringify(raw)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`genui: publicOrigin must use http or https, received ${JSON.stringify(raw)}`)
  }
  if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error(`genui: publicOrigin must be an origin without credentials, path, query, or fragment, received ${JSON.stringify(raw)}`)
  }
  return url.origin
}

/** Whether a settings-page `publicOrigin` draft is valid (empty means auto-derive). */
export function isValidPublicOrigin(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed === '') return true
  try {
    normalizePublicOrigin(trimmed)
    return true
  } catch {
    return false
  }
}

/** Whether a `qrScanTtlMs` value is a positive integer number of milliseconds. */
export function isValidQrScanTtlMs(value: number): boolean {
  return Number.isInteger(value) && value >= 1
}
