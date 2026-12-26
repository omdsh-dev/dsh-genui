/**
 * Pure `baseUrl` validation shared between the Host plugin and the browser
 * client. Keep free of Node and host imports.
 */

/** Whether a normalized base is an absolute http(s) prefix the Host can also use. */
export function isAbsoluteBaseUrl(base: string): boolean {
  return /^https?:\/\//iu.test(base)
}

/**
 * Normalize and validate the configured base prefix (no trailing slash).
 * Absolute values must be http(s) without credentials, query, or fragment;
 * every other value must be a plain path prefix without a leading slash, so
 * `javascript:` / `data:` / protocol-relative values can never reach a URL and
 * a prefix can never silently re-anchor to the origin root. Empty means unset.
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  if (/[\u0000-\u0020\u007f"'<>\\`]/u.test(trimmed) || trimmed.includes('?') || trimmed.includes('#')) {
    throw new Error(`genui: baseUrl must not contain whitespace, quotes, angle brackets, backslashes, a query, or a fragment, received ${JSON.stringify(raw)}`)
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(trimmed)) {
    let url: URL
    try {
      url = new URL(trimmed)
    } catch {
      throw new Error(`genui: baseUrl must be an absolute http(s) URL or a path prefix, received ${JSON.stringify(raw)}`)
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`genui: baseUrl must use http or https, received ${JSON.stringify(raw)}`)
    }
    if (url.username !== '' || url.password !== '') {
      throw new Error(`genui: baseUrl must not carry credentials, received ${JSON.stringify(raw)}`)
    }
    return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
  }
  // A leading slash would anchor to the origin root and silently drop a gateway prefix.
  if (trimmed.startsWith('/')) {
    throw new Error(`genui: baseUrl must be a path prefix without a leading slash, received ${JSON.stringify(raw)}`)
  }
  return trimmed.replace(/\/+$/u, '')
}
