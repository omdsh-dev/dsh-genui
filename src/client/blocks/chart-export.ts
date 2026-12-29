import { track } from '../usage.ts'

/** Sanitize a chart export filename locally so standalone builds never pull in artifact/html.ts. */
function sanitizeChartFilename(title: string | undefined, extension: '.png' | '.svg'): string {
  const base = (title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 120).replace(/[. ]+$/g, '')
  return `${base || 'genui-chart'}${extension}`
}

const SVG_STYLE_PROPS = [
  'fill',
  'fill-opacity',
  'stop-color',
  'stop-opacity',
  'text-anchor',
  'visibility',
  'display',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'opacity',
] as const

/** Resolve computed styles onto a cloned SVG so exported files do not depend on host CSS variables. */
export function serializeStandaloneSvg(svg: SVGSVGElement, background?: string): { markup: string; width: number; height: number } {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')

  const viewBox = svg.viewBox?.baseVal
  const rect = svg.getBoundingClientRect()
  const width = Math.max(1, Math.round(
    (viewBox && viewBox.width > 0 ? viewBox.width : 0)
    || rect.width
    || Number(svg.getAttribute('width'))
    || 640,
  ))
  const height = Math.max(1, Math.round(
    (viewBox && viewBox.height > 0 ? viewBox.height : 0)
    || rect.height
    || Number(svg.getAttribute('height'))
    || 400,
  ))
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  if (!clone.getAttribute('viewBox')) {
    clone.setAttribute('viewBox', `0 0 ${width} ${height}`)
  }

  const origNodes = [svg, ...svg.querySelectorAll('*')]
  const cloneNodes = [clone, ...clone.querySelectorAll('*')]
  for (let i = 0; i < origNodes.length && i < cloneNodes.length; i++) {
    const orig = origNodes[i]!
    const target = cloneNodes[i] as SVGElement | HTMLElement
    // The export is a still drawing. Don't advertise non-functional controls.
    if (target.getAttribute('role') === 'button') {
      for (const attribute of ['role', 'tabindex', 'aria-pressed']) target.removeAttribute(attribute)
    }
    try {
      const computed = getComputedStyle(orig)
      for (const prop of SVG_STYLE_PROPS) {
        const val = computed.getPropertyValue(prop)
        if (val && !val.includes('var(')) {
          target.style.setProperty(prop, val)
        }
      }
    } catch {
      // Ignore detached nodes in non-browser environments.
    }
  }

  if (background) {
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('x', '0')
    bg.setAttribute('y', '0')
    bg.setAttribute('width', '100%')
    bg.setAttribute('height', '100%')
    bg.setAttribute('fill', background)
    clone.insertBefore(bg, clone.firstChild)
  }

  const serializer = new XMLSerializer()
  return { markup: serializer.serializeToString(clone), width, height }
}

/** Resolve the current surface background color for crisp PNG rasterization. */
export function resolveChartBackground(el?: Element | null): string {
  if (typeof document === 'undefined') return '#ffffff'
  for (const target of [el, document.body, document.documentElement]) {
    if (!target) continue
    const style = getComputedStyle(target)
    const token = style.getPropertyValue('--dsl-g-canvas').trim()
      || style.getPropertyValue('--dsw-alias-bg-layer-1').trim()
    if (token && !token.includes('var(')) return token
  }
  return document.body.hasAttribute('data-ds-dark-theme') ? '#1a1a1e' : '#ffffff'
}

function triggerDownloadUrl(url: string, filename: string, revoke: boolean): boolean {
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
    if (revoke) setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  } catch {
    if (revoke) URL.revokeObjectURL(url)
    return false
  }
}

/** Download a data: URL directly as a file (used for ECharts PNG export). */
export function downloadDataUrl(dataUrl: string, baseName: string, extension: 'png' | 'svg'): boolean {
  if (!dataUrl.startsWith('data:')) {
    track(`export.${extension}_failed`)
    return false
  }
  const filename = sanitizeChartFilename(baseName, `.${extension}`)
  const ok = triggerDownloadUrl(dataUrl, filename, false)
  track(ok ? `export.${extension}` : `export.${extension}_failed`)
  return ok
}

/** Export a live SVG element as a standalone `.svg` file. */
export function exportSvgElementAsSvg(svg: SVGSVGElement, baseName: string): boolean {
  try {
    const { markup } = serializeStandaloneSvg(svg, resolveChartBackground(svg))
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const filename = sanitizeChartFilename(baseName, '.svg')
    const ok = triggerDownloadUrl(url, filename, true)
    track(ok ? 'export.svg' : 'export.svg_failed')
    return ok
  } catch {
    track('export.svg_failed')
    return false
  }
}

/** Export a live SVG element as a 2x rasterized `.png` file via an offscreen Canvas. */
export async function exportSvgElementAsPng(svg: SVGSVGElement, baseName: string): Promise<boolean> {
  try {
    const bg = resolveChartBackground(svg)
    const { markup, width, height } = serializeStandaloneSvg(svg, bg)
    // Fit both axes with one scale. Independent caps stretch long diagrams.
    const scale = Math.min(2, 4096 / width, 4096 / height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (ctx === null) {
      track('export.png_failed')
      return false
    }

    const svgBlob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
    const svgUrl = URL.createObjectURL(svgBlob)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('svg image decode failed'))
        image.src = svgUrl
      })
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/png')
      return downloadDataUrl(dataUrl, baseName, 'png')
    } finally {
      URL.revokeObjectURL(svgUrl)
    }
  } catch {
    track('export.png_failed')
    return false
  }
}
