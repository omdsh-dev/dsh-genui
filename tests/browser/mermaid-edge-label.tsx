/** Actual GenUI card + Mermaid engine. Preload the real engine to isolate
 * the color regression from transport; use the standalone export's theme. */
import { createRoot } from 'react-dom/client'
import { GenuiBlock } from '../../src/client/GenuiBlock.tsx'
import { STANDALONE_THEME_CSS } from '../../src/client/artifact/standalone-theme.ts'
import '../../src/client/asset-mermaid.ts'

const params = new URLSearchParams(location.search)
const mode = params.get('palette') === 'host' ? 'host' : 'export'
const finalDark = params.get('theme') === 'dark'
const theme = document.createElement('style')
theme.textContent = STANDALONE_THEME_CSS
// Representative host overrides differ from the standalone palette to
// demonstrate that colors resolve in the surrounding message rather than
// being hard-coded to white or a single RGB value.
if (mode === 'host') theme.textContent += `
  body { --dsw-alias-bg-layer-2: rgb(239, 244, 252); --dsw-alias-label-primary: rgb(31, 31, 31); }
  body[data-ds-dark-theme] { --dsw-alias-bg-layer-2: rgb(34, 37, 43); --dsw-alias-label-primary: rgb(230, 230, 230); }
`
document.head.append(theme)
document.body.style.backgroundColor = 'var(--dsw-alias-bg-base)'
document.body.style.color = 'var(--dsw-alias-label-primary)'

// Long enough to exceed the 200px limit even on CI machines whose
// fallback font has much narrower CJK glyphs than a desktop font.
const long = '如果条件不满足则返回上一流程并检查所有输入参数确认数据来源是否准确重新计算全部结果并记录异常原因等待系统复核通过之后继续后续流程'
const source = [
  'flowchart LR',
  '  D{"条件?"} -->|是| A["分支一"]',
  '  D -- 否 --> X["分支二"]',
  '  X == ' + long + ' ==> B["复核"]',
  '  A --> B',
].join('\n')
const root = document.getElementById('root')!
createRoot(root).render(<GenuiBlock spec={{ items: [{ type: 'mermaid', code: source }] }} />)

const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
async function snapshot(previous?: SVGElement) {
  // Require the mounted renderer to replace its SVG after the same-session
  // theme change; direct engine calls would not verify the rerender path.
  let svg: SVGElement | null = null
  const deadline = Date.now() + 20_000
  do {
    svg = root.querySelector<SVGElement>('[data-genui-mermaid] svg')
    if (svg && svg !== previous) break
    await pause(50)
  } while (Date.now() < deadline)
  if (svg === null || svg === previous) throw new Error('Mermaid card did not render a fresh diagram')
  const labels = [...svg.querySelectorAll<HTMLElement>('.labelBkg')].map(box => {
    const label = box.querySelector<HTMLElement>('p, .edgeLabel') ?? box
    const rect = box.getBoundingClientRect()
    // Measure the actual line fragments, rather than inferring wrapping
    // from the height of a different label (which depends on fallback fonts).
    const range = document.createRange()
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
    const lineTops = new Set<number>()
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      range.selectNodeContents(text)
      for (const fragment of range.getClientRects()) {
        if (fragment.width > 0 && fragment.height > 0) lineTops.add(Math.round(fragment.top))
      }
    }
    return {
      text: label.textContent?.replace(/\s+/g, '').trim() ?? '',
      background: getComputedStyle(box).backgroundColor,
      color: getComputedStyle(label).color,
      width: rect.width,
      height: rect.height,
      lines: lineTops.size,
    }
  })
  return { svg, labels, paths: svg.querySelectorAll('.flowchart-link').length,
    htmlLabels: svg.querySelectorAll('foreignObject').length }
}
const first = await snapshot()
document.body.setAttribute('data-ds-dark-theme', '')
const dark = await snapshot(first.svg)
document.body.removeAttribute('data-ds-dark-theme')
const restored = await snapshot(dark.svg)
if (finalDark) {
  document.body.setAttribute('data-ds-dark-theme', '')
  await snapshot(restored.svg)
}
const { svg: _firstSvg, ...lightResult } = first
const { svg: _darkSvg, ...darkResult } = dark
const { svg: _restoredSvg, ...restoredResult } = restored
document.getElementById('results')!.textContent = JSON.stringify({ light: lightResult, dark: darkResult, restored: restoredResult, long })
