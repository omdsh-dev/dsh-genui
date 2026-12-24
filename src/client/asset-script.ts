type AssetWindow = Window & { __GenuiAssets__?: Record<string, unknown> }

/** Default script load timeout (ms) to prevent indefinite stalls on hung networks/proxies. */
export const ASSET_LOAD_TIMEOUT_MS = 15_000

export interface MermaidRenderDocument {
  document: Document
  remove: () => void
}

/** Load an engine in the same document where it will run. */
export function loadAssetScript(
  owner: Document,
  src: string,
  file: string,
  key: string,
  timeoutMs = ASSET_LOAD_TIMEOUT_MS,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (owner.head === null) {
      reject(new Error(`genui asset '${file}' failed to load: document head is unavailable`))
      return
    }
    const script = owner.createElement('script')
    script.src = src
    script.async = true
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanupHandlers = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      script.onload = null
      script.onerror = null
    }
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      cleanupHandlers()
      script.remove()
      reject(error)
    }
    script.onload = () => {
      if (settled) return
      const api = (owner.defaultView as AssetWindow | null)?.__GenuiAssets__?.[key]
      if (api === undefined) {
        fail(new Error(`genui asset '${file}' loaded but registered no '${key}' engine`))
        return
      }
      settled = true
      cleanupHandlers()
      resolve(api)
    }
    script.onerror = () => fail(new Error(`genui asset '${file}' failed to load`))
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => fail(new Error(`genui asset '${file}' timed out after ${timeoutMs}ms`)), timeoutMs)
    }
    try {
      owner.head.appendChild(script)
    } catch (error) {
      fail(error)
    }
  })
}

/** Mermaid measures inside its own document to avoid the transcript's style cascade. */
export function createMermaidRenderDocument(): MermaidRenderDocument {
  if (typeof document === 'undefined' || document.body === null) {
    throw new Error("genui asset 'mermaid.js' failed to load: document.body is unavailable")
  }
  const frame = document.createElement('iframe')
  frame.dataset.genuiMermaidMeasure = ''
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;left:-100vw;top:0;width:100vw;height:100vh;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const contentDocument = frame.contentDocument
  if (contentDocument === null) {
    frame.remove()
    throw new Error("genui asset 'mermaid.js' failed to load: measurement iframe document is unavailable")
  }
  return {
    document: contentDocument,
    remove: () => { frame.remove() },
  }
}
