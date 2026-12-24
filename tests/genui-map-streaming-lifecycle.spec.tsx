// @vitest-environment jsdom
// MapLibre streaming viewport auto-fit, user interaction guard, graded error
// handling (non-fatal tile 404 vs fatal/webglcontextlost), and stable MapNode
// key across late-arriving streaming node.id.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenuiMap, GenuiSpec } from '../src/client/spec.ts'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { setLocale } from '../src/client/i18n/index.ts'

const fake = vi.hoisted(() => ({
  maps: [] as any[],
  markers: [] as any[],
  setWorkerUrl: vi.fn(),
  mount: vi.fn(),
  load: vi.fn(),
}))

vi.mock('../src/client/maplibre-resources.ts', () => ({
  maplibreCss: '.maplibre-test{}',
  maplibreWorker: 'self.onmessage = () => {}',
}))

vi.mock('maplibre-gl', () => ({
  setWorkerUrl: fake.setWorkerUrl,
  Map: class {
    options: any
    events = new Map<string, (...args: any[]) => void>()
    sources = new Map<string, any>()
    canvas = document.createElement('canvas')
    remove = vi.fn()
    easeTo = vi.fn()
    jumpTo = vi.fn()
    fitBounds = vi.fn()
    zoomTo = vi.fn()
    resize = vi.fn()
    addLayer = vi.fn()
    constructor(options: any) {
      this.options = options
      fake.maps.push(this)
    }
    getCanvas() { return this.canvas }
    on(event: string, callback: (...args: any[]) => void) { this.events.set(event, callback) }
    off(event: string, callback: (...args: any[]) => void) { if (this.events.get(event) === callback) this.events.delete(event) }
    getSource(id: string) { return this.sources.get(id) }
    addSource(id: string, source: any) { this.sources.set(id, { ...source, setData: vi.fn() }) }
    getZoom() { return 10 }
  },
  Marker: class {
    options: any
    setLngLat = vi.fn().mockReturnThis()
    addTo = vi.fn().mockReturnThis()
    remove = vi.fn()
    constructor(options: any) { this.options = options; fake.markers.push(this) }
  },
}))

vi.mock('../src/client/map-lazy.ts', () => ({ loadMapEngine: fake.load }))

let mountMap: typeof import('../src/client/map-core.ts').mountMap
const destroyList: Array<() => void> = []

beforeEach(async () => {
  vi.resetModules()
  ;({ mountMap } = await import('../src/client/map-core.ts'))
  fake.maps.length = 0
  fake.markers.length = 0
  vi.clearAllMocks()
  setLocale('en')
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:map-worker-stream'),
    revokeObjectURL: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  setLocale('zh')
  for (const dispose of destroyList.splice(0)) dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const beijing = { id: 'bj', label: 'Beijing', coordinates: [116.4, 39.9] as [number, number] }
const shanghai = { id: 'sh', label: 'Shanghai', coordinates: [121.47, 31.23] as [number, number] }

describe('map-core streaming auto-fit & graded error handling', () => {
  it('auto-fits bounds when streaming adds locations/routes, but respects user interaction until reset()', () => {
    const opts = { onSelect: vi.fn(), onError: vi.fn(), onReady: vi.fn(), markerLabel: (s: string) => s }
    const initial: GenuiMap = { type: 'map', locations: [beijing] }
    const controller = mountMap(document.createElement('div'), initial, '', opts)
    destroyList.push(controller.destroy)
    const map = fake.maps[0]
    map.events.get('load')()
    map.fitBounds.mockClear()

    // Streaming appends a second city and a route -> auto-fits bounds
    const expanded: GenuiMap = {
      type: 'map',
      locations: [beijing, shanghai],
      routes: [{ id: 'r1', label: 'Rail', coordinates: [beijing.coordinates, shanghai.coordinates] }],
    }
    controller.update(expanded, '')
    expect(map.fitBounds).toHaveBeenCalledTimes(1)

    // User interacts via dragstart -> further streaming updates must NOT hijack viewport
    map.events.get('dragstart')()
    map.fitBounds.mockClear()
    const thirdCity: GenuiMap = {
      ...expanded,
      locations: [...expanded.locations, { id: 'gz', label: 'Guangzhou', coordinates: [113.26, 23.13] }],
    }
    controller.update(thirdCity, '')
    expect(map.fitBounds).not.toHaveBeenCalled()

    // Explicit reset() fits all points and re-enables auto-fit
    controller.reset()
    expect(map.fitBounds).toHaveBeenCalledTimes(1)
  })

  it('treats post-ready tile 404 errors as non-fatal without locking map controls', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const opts = { onSelect: vi.fn(), onError: vi.fn(), onReady: vi.fn(), markerLabel: (s: string) => s }
    const controller = mountMap(document.createElement('div'), { type: 'map', locations: [beijing] }, '', opts)
    destroyList.push(controller.destroy)
    const map = fake.maps[0]
    map.events.get('load')()

    // Simulate single tile 404 error after map is ready
    map.events.get('error')({
      sourceId: 'openmaptiles',
      error: Object.assign(new Error('AJAXError: Not Found (404)'), { status: 404, url: 'https://tiles.example/0/0/0.pbf' }),
    })

    expect(warnSpy).toHaveBeenCalled()
    expect(opts.onError).not.toHaveBeenCalled()
    expect(map.remove).not.toHaveBeenCalled()

    // Controls remain fully functional
    controller.zoom(1)
    controller.resize()
    controller.select('bj')
    controller.reset()
    expect(map.zoomTo).toHaveBeenCalledTimes(1)
    expect(map.resize).toHaveBeenCalledTimes(1)
    expect(map.easeTo).toHaveBeenCalledTimes(1)
    expect(map.fitBounds).toHaveBeenCalled()
  })

  it('immediately removes map and revokes worker URL on webglcontextlost', () => {
    const opts = { onSelect: vi.fn(), onError: vi.fn(), onReady: vi.fn(), markerLabel: (s: string) => s }
    const controller = mountMap(document.createElement('div'), { type: 'map', locations: [beijing] }, '', opts)
    destroyList.push(controller.destroy)
    const map = fake.maps[0]
    map.events.get('load')()

    const lostEvent = new Event('webglcontextlost', { cancelable: true })
    map.canvas.dispatchEvent(lostEvent)

    expect(lostEvent.defaultPrevented).toBe(true)
    expect(opts.onError).toHaveBeenCalledTimes(1)
    expect(map.remove).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)

    // Subsequent destroy() is idempotent and does not double-remove
    controller.destroy()
    expect(map.remove).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })
})

describe('MapNode stable key and fatal onError teardown', () => {
  it('does not remount MapNode when node.id arrives late during streaming, and syncs selection', async () => {
    const destroySpy = vi.fn()
    const updateSpy = vi.fn()
    fake.mount.mockImplementation((_el, _node, _sel, opts) => {
      opts.onReady()
      return { update: updateSpy, select: vi.fn(), destroy: destroySpy, reset: vi.fn(), zoom: vi.fn(), resize: vi.fn() }
    })
    fake.load.mockResolvedValue({ mountMap: fake.mount })

    const snapshot = vi.fn()
    const partialSpec: GenuiSpec = {
      items: [{ type: 'map', locations: [beijing] }],
    }
    const view = render(<GenuiBlock spec={partialSpec} onStateSnapshot={snapshot} />)
    await screen.findByText(/Offline coordinate map/)
    expect(fake.mount).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /Beijing/ }))

    // Streaming completes: adds Shanghai and fills in node.id = 'trip'
    const settledSpec: GenuiSpec = {
      items: [{ type: 'map', id: 'trip', locations: [beijing, shanghai] }],
    }
    view.rerender(<GenuiBlock spec={settledSpec} onStateSnapshot={snapshot} />)

    await waitFor(() => expect(snapshot.mock.calls.at(-1)?.[0].fields).toEqual({ trip: 'bj' }))
    expect(fake.mount).toHaveBeenCalledTimes(1)
    expect(destroySpy).not.toHaveBeenCalled()
    expect(updateSpy).toHaveBeenCalled()
  })

  it('tears down controller and ResizeObserver immediately when onError fires asynchronously', async () => {
    const destroySpy = vi.fn()
    const disconnectSpy = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect = disconnectSpy
    })
    let capturedOnError: (() => void) | undefined
    fake.mount.mockImplementation((_el, _node, _sel, opts) => {
      capturedOnError = opts.onError
      opts.onReady()
      return { update: vi.fn(), select: vi.fn(), destroy: destroySpy, reset: vi.fn(), zoom: vi.fn(), resize: vi.fn() }
    })
    fake.load.mockResolvedValue({ mountMap: fake.mount })

    const view = render(<GenuiBlock spec={{ items: [{ type: 'map', locations: [beijing] }] }} />)
    await screen.findByText(/Offline coordinate map/)

    act(() => { capturedOnError?.() })
    await screen.findByText(/Map unavailable/)
    expect(destroySpy).toHaveBeenCalledTimes(1)
    expect(disconnectSpy).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(destroySpy).toHaveBeenCalledTimes(1)
  })
})
