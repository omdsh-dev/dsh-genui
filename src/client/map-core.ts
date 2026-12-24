/** Heavy engine: imported ONLY by the maplibre asset entry. */
import * as maplibre from 'maplibre-gl'
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl'
import type { GenuiMap } from './spec.ts'
import type { MapController, MapMountOptions } from './map-lazy.ts'
import { mapBounds, isMapProjectable } from './map-data.ts'
import { maplibreCss, maplibreWorker } from './maplibre-resources.ts'
import { setOwnedMapWorkerUrl } from './map-worker-ownership.ts'

const ROUTES = '__genui_routes'
let workerUrl: string | undefined
let users = 0
// Preserve an observed document-policy block for this engine instance.
// A new page/engine starts with independent policy evidence.
let workerPolicyBlocked = false
/** Own the worker URL; MapLibre releases its pool after the final Map.remove(). */
function acquireWorker(): () => void {
  if (workerUrl === undefined) {
    workerUrl = URL.createObjectURL(new Blob([maplibreWorker], { type: 'text/javascript' }))
    setOwnedMapWorkerUrl(workerUrl)
    maplibre.setWorkerUrl(workerUrl)
  }
  users++
  let released = false
  return () => {
    if (released) return
    released = true
    if (--users === 0 && workerUrl !== undefined) {
      URL.revokeObjectURL(workerUrl)
      workerUrl = undefined
      setOwnedMapWorkerUrl(undefined)
    }
  }
}
function injectCss(): void {
  if (document.querySelector('[data-genui-maplibre-css]') !== null) return
  const style = document.createElement('style')
  style.dataset.genuiMaplibreCss = ''
  style.textContent = maplibreCss
  document.head.appendChild(style)
}
export function offlineMapStyle(): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef2f6' } }] }
}
/** Follow the shortest segment at the dateline without changing stored WGS84 data. */
export function unwrapRoute(points: readonly [number, number][]): [number, number][] {
  const result: [number, number][] = []
  for (const [lng, lat] of points) {
    const previous = result.at(-1)?.[0]
    const unwrapped = previous === undefined ? lng : lng + 360 * Math.round((previous - lng) / 360)
    result.push([unwrapped, lat])
  }
  return result
}
function viewportDataKey(m: GenuiMap): string {
  return JSON.stringify([
    m.center ?? null,
    m.zoom ?? null,
    m.locations.map(item => item.coordinates),
    (m.routes ?? []).map(route => route.coordinates),
  ])
}

function isNonFatalMapError(event: unknown, starting: boolean): boolean {
  if (starting || event === undefined || event === null || typeof event !== 'object') return false
  const record = event as { sourceId?: unknown; error?: unknown }
  const err = record.error as { status?: unknown; url?: unknown; message?: unknown } | undefined
  const message = typeof err?.message === 'string' ? err.message : ''
  if (/\b(webgl|context|shader|gl)\b/i.test(message)) return false
  if (typeof record.sourceId === 'string' && record.sourceId !== '') return true
  if (typeof err?.status === 'number') return true
  if (typeof err?.url === 'string' && err.url !== '') return true
  return /\b(404|tile|network|fetch|abort|timeout|load failed)\b/i.test(message)
}

export function mountMap(container: HTMLElement, initial: GenuiMap, initialSelection: string, options: MapMountOptions): MapController {
  if (maplibreWorker === '') throw new Error('MapLibre worker missing: use the packaged maplibre engine asset')
  if (workerPolicyBlocked) throw new Error('Map worker blocked by document policy')
  injectCss()
  const releaseWorker = acquireWorker()
  const startupWorkerUrl = workerUrl
  let destroyed = false, failed = false, starting = true, removed = false
  let map: maplibre.Map | undefined
  let canvasEl: HTMLCanvasElement | null = null
  const markers = new Map<string, { marker: maplibre.Marker; button: HTMLButtonElement; click: () => void }>()
  function clearMarkers(): void {
    for (const { marker, button, click } of markers.values()) { button.removeEventListener('click', click); marker.remove() }
    markers.clear()
  }
  function stopStartup(): void {
    starting = false
    document.removeEventListener('securitypolicyviolation', workerPolicyViolation)
  }
  const onContextLost = (event: Event): void => {
    event.preventDefault()
    fatalError()
  }
  function removeMapAndWorker(): void {
    if (removed) return
    removed = true
    stopStartup()
    clearMarkers()
    canvasEl?.removeEventListener('webglcontextlost', onContextLost)
    try { map?.remove() } finally { releaseWorker() }
  }
  function fatalError(): void {
    if (destroyed || failed) return
    failed = true
    stopStartup()
    if (map !== undefined) removeMapAndWorker()
    options.onError()
  }
  function onMapError(event?: unknown): void {
    if (destroyed || failed) return
    if (isNonFatalMapError(event, starting)) {
      console.warn('[dsh-genui] non-fatal map error:', event)
      return
    }
    fatalError()
  }
  function workerPolicyViolation(event: SecurityPolicyViolationEvent): void {
    if (!starting || event.disposition !== 'enforce' || event.effectiveDirective !== 'worker-src') return
    // CSP3 strips non-HTTP URLs to their scheme. A document-level Blob worker
    // denial therefore conservatively fails only this pending initialization;
    // its UUID cannot be attributed. Never affect an already-ready Map, report-
    // only policy, another directive, another full URL, or another document.
    if (event.blockedURI === startupWorkerUrl || event.blockedURI === 'blob' || event.blockedURI === 'blob:') {
      workerPolicyBlocked = true
      fatalError()
    }
  }
  // Observe enforced CSP before construction without changing the host policy;
  // browser worker startup failures need not emit a Map error.
  document.addEventListener('securitypolicyviolation', workerPolicyViolation)
  try {
    map = new maplibre.Map({
      container, style: (options.config?.style as StyleSpecification | undefined) ?? offlineMapStyle(),
      center: initial.center !== undefined && isMapProjectable(initial.center) ? initial.center : [0, 0], zoom: initial.zoom ?? 1,
      minZoom: 0, maxZoom: 20, scrollZoom: false, dragRotate: false, touchPitch: false, attributionControl: {}, renderWorldCopies: true,
    })
  } catch (failure) { stopStartup(); releaseWorker(); throw failure }
  const mapInstance = map
  canvasEl = typeof mapInstance.getCanvas === 'function' ? mapInstance.getCanvas() : null
  let node = initial, selected = initialSelection, styleReady = false, userInteracted = false
  const onUserInteract = (): void => { userInteracted = true }
  function select(id: string): void {
    selected = id
    if (id !== '') userInteracted = true
    for (const [entryId, entry] of markers) entry.button.setAttribute('aria-pressed', String(entryId === selected))
    const location = node.locations.find(item => item.id === id)
    if (!destroyed && !failed && location !== undefined && isMapProjectable(location.coordinates)) mapInstance.easeTo({ center: location.coordinates, duration: 0 })
  }
  function reset(): void {
    if (destroyed || failed) return
    userInteracted = false
    if (node.center !== undefined && isMapProjectable(node.center)) {
      mapInstance.jumpTo({ center: node.center, zoom: node.zoom ?? 10, bearing: 0, pitch: 0 })
      return
    }
    const points = [...node.locations.map(item => item.coordinates), ...(node.routes ?? []).flatMap(route => route.coordinates)].filter(isMapProjectable)
    const bounds = mapBounds(points)
    if (bounds === undefined) mapInstance.jumpTo({ center: [0, 0], zoom: node.zoom ?? 1, bearing: 0, pitch: 0 })
    else mapInstance.fitBounds(bounds, { padding: 40, maxZoom: node.zoom ?? 14, duration: 0, bearing: 0 })
  }
  function renderData(): void {
    if (destroyed || failed) return
    const visibleLocations = node.locations.filter(location => isMapProjectable(location.coordinates))
    const ids = new Set(visibleLocations.map(location => location.id))
    for (const [id, entry] of markers) if (!ids.has(id)) {
      entry.button.removeEventListener('click', entry.click)
      entry.marker.remove()
      markers.delete(id)
    }
    for (const location of visibleLocations) {
      let entry = markers.get(location.id)
      if (entry === undefined) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'genui-map-marker'
        button.textContent = '●'
        const click = (): void => options.onSelect(location.id)
        button.addEventListener('click', click)
        const marker = new maplibre.Marker({ element: button }).setLngLat(location.coordinates).addTo(mapInstance)
        entry = { marker, button, click }
        markers.set(location.id, entry)
      }
      entry.button.setAttribute('aria-label', options.markerLabel(location.label))
      entry.button.setAttribute('aria-pressed', String(location.id === selected))
      entry.marker.setLngLat(location.coordinates)
    }
    if (!styleReady) return
    const data: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
      type: 'FeatureCollection', features: (node.routes ?? []).filter(route => route.coordinates.every(isMapProjectable)).map(route => ({
        type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: unwrapRoute(route.coordinates) },
      })),
    }
    const source = mapInstance.getSource(ROUTES) as GeoJSONSource | undefined
    if (source !== undefined) source.setData(data)
    else {
      mapInstance.addSource(ROUTES, { type: 'geojson', data })
      mapInstance.addLayer({ id: ROUTES, type: 'line', source: ROUTES, paint: { 'line-color': '#315fa8', 'line-width': 4 } })
    }
  }
  const styleLoad = (): void => { if (!destroyed && !failed) { styleReady = true; renderData() } }
  const load = (): void => {
    if (destroyed || failed) return
    styleLoad(); reset(); stopStartup(); options.onReady()
  }
  mapInstance.on('load', load)
  mapInstance.on('style.load', styleLoad)
  mapInstance.on('error', onMapError)
  mapInstance.on('dragstart', onUserInteract)
  if (failed) {
    removeMapAndWorker()
  } else {
    canvasEl?.addEventListener('webglcontextlost', onContextLost)
    try { renderData(); reset() } catch (failure) {
      mapInstance.off('load', load)
      mapInstance.off('style.load', styleLoad)
      mapInstance.off('error', onMapError)
      mapInstance.off('dragstart', onUserInteract)
      removeMapAndWorker()
      throw failure
    }
  }
  return {
    update(next, nextSelected) {
      const prevViewport = viewportDataKey(node)
      const nextViewport = viewportDataKey(next)
      node = next
      selected = nextSelected
      renderData()
      if (!userInteracted && prevViewport !== nextViewport) reset()
    },
    select, reset,
    zoom(delta) {
      if (!destroyed && !failed) {
        userInteracted = true
        mapInstance.zoomTo(Math.min(20, Math.max(0, mapInstance.getZoom() + delta)), { duration: 0 })
      }
    },
    resize() { if (!destroyed && !failed) mapInstance.resize() },
    destroy() {
      if (destroyed) return
      destroyed = true
      mapInstance.off('load', load)
      mapInstance.off('style.load', styleLoad)
      mapInstance.off('error', onMapError)
      mapInstance.off('dragstart', onUserInteract)
      removeMapAndWorker()
    },
  }
}
