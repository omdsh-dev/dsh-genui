// @vitest-environment jsdom
// Asset-bundle loader: URL resolution (rev from the boot graph), memoized
// script injection, engine handoff, and the failure path.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ASSET_LOAD_TIMEOUT_MS } from '../src/client/asset-script.ts'
import { ASSET_RETRY_COOLDOWN_MS, assetUrl, loadGenuiAsset } from '../src/client/asset-loader.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.head.innerHTML = ''
  for (const frame of document.querySelectorAll('iframe[data-genui-mermaid-measure]')) frame.remove()
  for (const bundle of document.querySelectorAll('script[data-genui-bundle]')) bundle.remove()
  delete (window as unknown as Record<string, unknown>).__DSH_BOOT__
  delete (window as unknown as Record<string, unknown>).__GenuiAssets__
  delete (navigator as unknown as Record<string, unknown>).connection
})

const PLUGIN_ID = '@changfenhuang/dsh-genui'

describe('assetUrl', () => {
  it('returns the asset path without a query when the boot graph is absent', () => {
    expect(assetUrl('mermaid.js')).toBe(`/plugins/${PLUGIN_ID}/assets/mermaid.js`)
  })

  it('appends the plugin row rev from the boot graph', () => {
    ;(window as unknown as Record<string, unknown>).__DSH_BOOT__ = {
      entries: [
        { id: 'other-plugin', rev: 'aaaaaaaaaaaa' },
        { id: PLUGIN_ID, rev: 'bbbbbbbbbbbb' },
      ],
    }
    expect(assetUrl('three.js')).toBe(`/plugins/${PLUGIN_ID}/assets/three.js?rev=bbbbbbbbbbbb`)
  })
})

describe('loadGenuiAsset', () => {
  it('loads the Mermaid engine once in its measurement document', async () => {
    const api = { hello: 'engine' }
    const promise = loadGenuiAsset<typeof api>('mermaid')
    const frames = document.querySelectorAll('iframe[data-genui-mermaid-measure]')
    expect(frames).toHaveLength(1)
    const owner = (frames[0] as HTMLIFrameElement).contentDocument!
    const scripts = owner.head.querySelectorAll('script')
    expect(scripts).toHaveLength(1)
    expect(scripts[0]!.getAttribute('src')).toBe(`/plugins/${PLUGIN_ID}/assets/mermaid.js`)
    // Simulate the bundle having executed and registered its engine.
    ;(owner.defaultView as unknown as Record<string, unknown>).__GenuiAssets__ = { mermaid: api }
    scripts[0]!.dispatchEvent(new Event('load'))
    await expect(promise).resolves.toBe(api)
    // Memoized: a second request reuses the same promise, no new script tag.
    await loadGenuiAsset('mermaid')
    expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(1)
    expect(owner.head.querySelectorAll('script')).toHaveLength(1)
  })

  it('rejects when the script fails to load, removes the script, respects cooldown, then recovers', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')

    const first = fresh.loadGenuiAsset('three')
    const script1 = document.head.querySelector('script')!
    script1.dispatchEvent(new Event('error'))
    await expect(first).rejects.toThrow(/failed to load/)
    expect(document.head.querySelectorAll('script')).toHaveLength(0)

    // Within cooldown: reuses failed result without appending another script (anti-storm).
    const duringCooldown = fresh.loadGenuiAsset('three')
    expect(document.head.querySelectorAll('script')).toHaveLength(0)
    await expect(duringCooldown).rejects.toThrow(/failed to load/)

    // After cooldown: retries cleanly and succeeds.
    vi.advanceTimersByTime(ASSET_RETRY_COOLDOWN_MS)
    const api = { mountScene: vi.fn() }
    const retry = fresh.loadGenuiAsset<typeof api>('three')
    const script2 = document.head.querySelector('script')!
    expect(script2).not.toBeNull()
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = { three: api }
    script2.dispatchEvent(new Event('load'))
    await expect(retry).resolves.toBe(api)
  })

  it('retries the actual Mermaid iframe script at the newly configured prefix', async () => {
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')
    const live = await import('../src/client/base-url.ts')
    const first = fresh.loadGenuiAsset('mermaid')
    const original = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
    expect(original.contentDocument!.head.querySelector('script')!.getAttribute('src')).toBe(`/plugins/${PLUGIN_ID}/assets/mermaid.js`)
    live.setGenuiBaseUrl('https://gw.example.com/ws')
    original.contentDocument!.head.querySelector('script')!.dispatchEvent(new Event('error'))
    await Promise.resolve()
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
    expect(frame).not.toBe(original)
    expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(1)
    const owner = frame.contentDocument!
    const script = owner.head.querySelector('script')!
    expect(script.getAttribute('src')).toBe(`https://gw.example.com/ws/plugins/${PLUGIN_ID}/assets/mermaid.js`)
    const api = { renderMermaid: vi.fn() }
    ;(owner.defaultView as unknown as Record<string, unknown>).__GenuiAssets__ = { mermaid: api }
    script.dispatchEvent(new Event('load'))
    await expect(first).resolves.toBe(api)
  })

  it('rejects and removes the script when it loads but registers no engine', async () => {
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')
    const promise = fresh.loadGenuiAsset('three')
    const script = document.head.querySelector('script')!
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = {}
    script.dispatchEvent(new Event('load'))
    await expect(promise).rejects.toThrow(/registered no 'three' engine/)
    expect(document.head.querySelectorAll('script')).toHaveLength(0)
  })

  it('times out a hung script load, cleans up script & mermaid iframe, and recovers after cooldown', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')

    const first = fresh.loadGenuiAsset('mermaid')
    expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(1)
    vi.advanceTimersByTime(ASSET_LOAD_TIMEOUT_MS)
    await expect(first).rejects.toThrow(/timed out/)
    expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(0)

    vi.advanceTimersByTime(ASSET_RETRY_COOLDOWN_MS)
    const api = { renderMermaid: vi.fn() }
    const retry = fresh.loadGenuiAsset<typeof api>('mermaid')
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
    const owner = frame.contentDocument!
    ;(owner.defaultView as unknown as Record<string, unknown>).__GenuiAssets__ = { mermaid: api }
    owner.head.querySelector('script')!.dispatchEvent(new Event('load'))
    await expect(retry).resolves.toBe(api)
  })

  it('returns a rejected promise without leaking iframes when document.body or contentDocument is null', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')

    const bodySpy = vi.spyOn(document, 'body', 'get').mockReturnValue(null as unknown as HTMLElement)
    const noBody = fresh.loadGenuiAsset('mermaid')
    await expect(noBody).rejects.toThrow(/document\.body is unavailable/)
    expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(0)
    bodySpy.mockRestore()

    vi.advanceTimersByTime(ASSET_RETRY_COOLDOWN_MS)
    const origCreateElement = document.createElement.bind(document)
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tagName, options)
      if (tagName.toLowerCase() === 'iframe') {
        Object.defineProperty(el, 'contentDocument', { get: () => null, configurable: true })
      }
      return el
    }) as typeof document.createElement)
    const noDoc = fresh.loadGenuiAsset('mermaid')
    await expect(noDoc).rejects.toThrow(/measurement iframe document is unavailable/)
    expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(0)
    createSpy.mockRestore()
  })

  it('allows explicit bypassCooldown retry within 500ms while preserving automatic 3s cooldown and in-flight deduplication', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')

    // 1. Initial load fails and arms 3s cooldown.
    const first = fresh.loadGenuiAsset('echarts-core')
    document.head.querySelector('script')!.dispatchEvent(new Event('error'))
    await expect(first).rejects.toThrow(/failed to load/)
    expect(document.head.querySelectorAll('script')).toHaveLength(0)

    // 2. Automatic call at 500ms still hits cooldown without injecting a script.
    vi.advanceTimersByTime(500)
    const autoRetry = fresh.loadGenuiAsset('echarts-core')
    expect(document.head.querySelectorAll('script')).toHaveLength(0)
    await expect(autoRetry).rejects.toThrow(/failed to load/)

    // 3. Explicit bypassCooldown at 500ms evicts cooldown and injects a new script;
    //    a concurrent bypassCooldown call deduplicates against the in-flight promise.
    const manual1 = fresh.loadGenuiAsset('echarts-core', { bypassCooldown: true })
    const manual2 = fresh.loadGenuiAsset('echarts-core', { bypassCooldown: true })
    expect(document.head.querySelectorAll('script')).toHaveLength(1)

    // 4. If manual retry fails again, it cleans up and re-arms the 3s cooldown for auto loads.
    document.head.querySelector('script')!.dispatchEvent(new Event('error'))
    await expect(manual1).rejects.toThrow(/failed to load/)
    await expect(manual2).rejects.toThrow(/failed to load/)
    expect(document.head.querySelectorAll('script')).toHaveLength(0)

    vi.advanceTimersByTime(500)
    const autoAfterSecondFail = fresh.loadGenuiAsset('echarts-core')
    expect(document.head.querySelectorAll('script')).toHaveLength(0)
    await expect(autoAfterSecondFail).rejects.toThrow(/failed to load/)

    // 5. Another explicit bypassCooldown retry succeeds immediately.
    const api = { createChart: vi.fn() }
    const manual3 = fresh.loadGenuiAsset<typeof api>('echarts-core', { bypassCooldown: true })
    const script3 = document.head.querySelector('script')!
    expect(script3).not.toBeNull()
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = { echartsCore: api }
    script3.dispatchEvent(new Event('load'))
    await expect(manual3).resolves.toBe(api)
  })
})

describe('icon-lazy recovery', () => {
  it('clears failed load state so tier-2 icons recover after cooldown and notify subscribers', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const icons = await import('../src/client/icons/icon-lazy.ts')
    const listener = vi.fn()
    const unsub = icons.onIconsLoaded(listener)

    const first = icons.ensureIcons()
    const script1 = document.head.querySelector('script')!
    script1.dispatchEvent(new Event('error'))
    await first
    expect(icons.resolveIcon('AddMember')).toBeUndefined()
    expect(listener).not.toHaveBeenCalled()

    vi.advanceTimersByTime(ASSET_RETRY_COOLDOWN_MS)
    const glyph = { viewBox: '0 0 24 24', shapes: [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } }] }
    const second = icons.ensureIcons()
    const script2 = document.head.querySelector('script')!
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = { icons: { AddMember: glyph } }
    script2.dispatchEvent(new Event('load'))
    await second
    expect(icons.resolveIcon('AddMember')).toEqual(glyph)
    expect(listener).toHaveBeenCalledTimes(1)
    unsub()
    warnSpy.mockRestore()
  })
})

describe('standalone asset-loader recovery', () => {
  it('cleans up mermaid iframe and evicts failed promise on standalone error so retry succeeds', async () => {
    vi.resetModules()
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:standalone-mermaid')
    URL.revokeObjectURL = vi.fn()
    try {
      const bundle = document.createElement('script')
      bundle.type = 'application/octet-stream'
      bundle.setAttribute('data-genui-bundle', 'mermaid')
      bundle.textContent = btoa('console.log("mermaid")')
      document.body.appendChild(bundle)

      const standalone = await import('../src/client/standalone/asset-loader.ts')
      const first = standalone.loadGenuiAsset('mermaid')
      const frame1 = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
      expect(frame1).not.toBeNull()
      frame1.contentDocument!.head.querySelector('script')!.dispatchEvent(new Event('error'))
      await expect(first).rejects.toThrow(/failed to load/)
      expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(0)

      const api = { renderMermaid: vi.fn() }
      const second = standalone.loadGenuiAsset<typeof api>('mermaid')
      const frame2 = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
      ;(frame2.contentDocument!.defaultView as unknown as Record<string, unknown>).__GenuiAssets__ = { mermaid: api }
      frame2.contentDocument!.head.querySelector('script')!.dispatchEvent(new Event('load'))
      await expect(second).resolves.toBe(api)
    } finally {
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
    }
  })
})

describe('signal-driven heavy engine prefetch', () => {
  it('injects one low-priority prefetch link per requested engine and stays idempotent', async () => {
    vi.resetModules()
    const prefetch = await import('../src/client/asset-prefetch.ts')
    prefetch.prefetchGenuiAssets()
    const links = [...document.head.querySelectorAll('link[rel="prefetch"]')]
    expect(links.map(l => l.getAttribute('href'))).toEqual([
      `/plugins/${PLUGIN_ID}/assets/mermaid.js`,
      `/plugins/${PLUGIN_ID}/assets/three.js`,
    ])
    expect(links.every(l => (l as HTMLLinkElement).as === 'script')).toBe(true)
    prefetch.prefetchGenuiAssets()
    expect(document.head.querySelectorAll('link[rel="prefetch"]')).toHaveLength(2)
  })

  it('injects zero prefetch links for ordinary fences (form, table, stat, text)', async () => {
    vi.resetModules()
    const prefetch = await import('../src/client/asset-prefetch.ts')
    const fence = await import('../src/client/fence-render.tsx')
    const ordinary = JSON.stringify({
      items: [
        { type: 'stat', label: 'Users', value: '42' },
        { type: 'table', columns: ['A', 'B'], rows: [['1', '2']] },
        { type: 'text', content: 'No heavy engines here' },
      ],
    })
    prefetch.prefetchEnginesForRaw(ordinary)
    fence.renderResolvedFenceNode(ordinary, 'ordinary-fence')
    expect(document.head.querySelectorAll('link[rel="prefetch"]')).toHaveLength(0)
  })

  it('prefetches only mermaid.js during streaming when "type":"mermaid" appears and stays idempotent', async () => {
    vi.resetModules()
    const prefetch = await import('../src/client/asset-prefetch.ts')
    prefetch.prefetchEnginesForRaw('{"items":[{"type":"mermaid","code":"graph TD')
    prefetch.prefetchEnginesForRaw('{"items":[{"type":"mermaid","code":"graph TD\\nA-->B"}]}')
    const links = [...document.head.querySelectorAll('link[rel="prefetch"]')]
    expect(links.map(l => l.getAttribute('href'))).toEqual([
      `/plugins/${PLUGIN_ID}/assets/mermaid.js`,
    ])
  })

  it('prefetches only three.js for a resolved spec containing nested scene3d', async () => {
    vi.resetModules()
    const prefetch = await import('../src/client/asset-prefetch.ts')
    prefetch.prefetchEnginesForSpec({
      items: [{
        type: 'tabs',
        tabs: [{
          label: '3D',
          items: [{ type: 'scene3d', objects: [{ kind: 'box' }] }],
        }],
      }],
    })
    const links = [...document.head.querySelectorAll('link[rel="prefetch"]')]
    expect(links.map(l => l.getAttribute('href'))).toEqual([
      `/plugins/${PLUGIN_ID}/assets/three.js`,
    ])
  })

  it('skips prefetch when navigator.connection.saveData is true or engine is already preloaded/loading', async () => {
    vi.resetModules()
    const prefetch = await import('../src/client/asset-prefetch.ts')
    const loader = await import('../src/client/asset-loader.ts')

    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true },
      configurable: true,
    })
    prefetch.prefetchGenuiAsset('mermaid')
    prefetch.prefetchGenuiAsset('three')
    expect(document.head.querySelectorAll('link[rel="prefetch"]')).toHaveLength(0)

    Object.defineProperty(navigator, 'connection', {
      value: { saveData: false },
      configurable: true,
    })
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = { three: {} }
    prefetch.prefetchGenuiAsset('three')
    expect(document.head.querySelectorAll('link[rel="prefetch"]')).toHaveLength(0)

    // Also skips when loadGenuiAsset has already initiated loading for mermaid.
    const loading = loader.loadGenuiAsset('mermaid')
    loading.catch(() => {})
    prefetch.prefetchGenuiAsset('mermaid')
    expect(document.head.querySelectorAll('link[rel="prefetch"]')).toHaveLength(0)
  })
})
