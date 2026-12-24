#!/usr/bin/env node
/**
 * 真实 Chromium 验收：Mermaid 点击放大预览（#314 / #437）。
 *
 * BROWSER_BIN=/path/to/chrome node scripts/check-mermaid-zoom-browser.mjs
 * 与 check-mermaid-browser.mjs 同一套 Vite + CDP 管线，不引入新依赖、不连宿主。
 * 交互全部走 CDP Input 事件（真实用户路径），断言读 DOM 与几何，截图落
 * .e2e-artifacts/mermaid-zoom/。jsdom 没有布局，CSS 尺寸与模态行为只能在这里验。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(root, '.e2e-artifacts/mermaid-zoom')
const browser = process.env.BROWSER_BIN ?? 'google-chrome'
const profile = await mkdtemp(resolve(tmpdir(), 'genui-mermaid-zoom-'))
await mkdir(out, { recursive: true })

const SOURCE = [
  'flowchart LR',
  ...Array.from({ length: 18 }, (_, i) =>
    i === 17
      ? `  N${i}["驱动适配器 ${i} · 输入边界"] --> P${i}("端口 / 应用内核 / 用例 ${i}") --> D${i}["cx_change_status_and_rescore_flow_extended_name"]`
      : `  N${i}["驱动适配器 ${i} · 输入边界"] --> P${i}("端口 / 应用内核 / 用例 ${i}") --> D${i}["领域服务与仓储 ${i}"]`),
].join(String.fromCharCode(10))

const fixture = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MermaidNode } from '/src/client/blocks/advanced.tsx'
import { GenuiBlock } from '/src/client/GenuiBlock.tsx'
import { setLocale } from '/src/client/i18n/runtime.ts'
import { renderMermaid } from '/src/client/mermaid-core.ts'
import { assertSafeSvg } from '/src/client/mermaid-safe.ts'

// The checks below use Chinese accessible names, independent of the runner locale.
setLocale('zh')
window.renderCount = 0
window.__GenuiAssets__ = {
  mermaid: {
    renderMermaid: async (code, target) => {
      window.renderCount += 1
      if (code.startsWith('WIDE')) {
        return '<svg viewBox="0 0 3000 400" xmlns="http://www.w3.org/2000/svg" style="max-width: 3000px;"><g><rect x="10" y="10" width="2980" height="380" fill="none" stroke="#333"/><text x="40" y="200" font-size="60">WIDE</text></g></svg>'
      }
      const svg = await renderMermaid(code, target)
      assertSafeSvg(svg)
      return svg
    },
  },
}
const spacer = document.createElement('div')
spacer.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:2400px;z-index:-1;pointer-events:none;'
document.body.append(spacer)
const hostStyle = document.createElement('style')
hostStyle.textContent = [
  'html,body { margin:0; font-family: -apple-system, "Helvetica Neue", sans-serif; }',
  ':root { --dsl-g-gap-xs:4px; --dsl-g-gap-sm:8px; --dsl-g-gap-md:12px; --dsl-g-gap-lg:16px;',
  '  --dsl-g-radius-control:8px; --dsl-g-radius-surface:12px; --dsl-g-border:#d0d3d8;',
  '  --dsl-g-border-surface:#c6cad1; --dsl-g-surface:#ffffff; --dsl-g-accent:#3b6cf6;',
  '  --dsl-g-shadow-card:0 12px 36px rgba(0,0,0,.22); --dsl-g-font-h3:16px; --dsl-g-font-meta:12.5px;',
  '  --dsw-alias-label-primary:#0f1115; --dsw-alias-label-secondary:#5a6270;',
  '  --dsw-alias-label-tertiary:#8b929d; --dsw-alias-bg-layer-1:#ffffff;',
  '  --dsw-alias-bg-layer-2:#f4f6f9; --dsw-alias-border-l1:#d8dce2; --dsw-alias-border-l2:#c6cad1; }',
  // 宿主消息体 .markdown 会给所有后代继承 overflow-wrap: anywhere；夹具带上它，
  // 才能复现 Mermaid 标签在 foreignObject 内二次折行后被裁的级联。
  '.markdown { overflow-wrap: anywhere; }',
].join('\\n')
document.head.append(hostStyle)

const card = document.createElement('div')
card.className = 'markdown'
card.style.cssText = 'width:760px;margin:24px;padding:16px;border:1px solid #d8dce2;border-radius:12px;background:#fff;'
document.body.append(card)
card.append(Object.assign(document.createElement('h2'), { textContent: '对话里的 Mermaid 卡片', style: 'font-size:15px;margin:0 0 12px' }))
const mount = document.createElement('div')
card.append(mount)
createRoot(mount).render(React.createElement(MermaidNode, {
  node: { type: 'mermaid', code: ${JSON.stringify(SOURCE)} },
}))
window.mountWide = () => {
  const wide = document.createElement('div')
  wide.className = 'markdown'
  wide.style.cssText = 'width:760px;margin:24px;padding:16px;border:1px solid #d8dce2;border-radius:12px;background:#fff;'
  document.body.append(wide)
  wide.append(Object.assign(document.createElement('h2'), { textContent: '宽图卡片', style: 'font-size:15px;margin:0 0 12px' }))
  const wideMount = document.createElement('div')
  wide.append(wideMount)
  createRoot(wideMount).render(React.createElement(MermaidNode, {
    node: { type: 'mermaid', code: 'WIDE' },
  }))
}
window.mountTabs = () => {
  const mount = document.createElement('div')
  mount.className = 'markdown'
  mount.style.cssText = card.style.cssText
  document.body.prepend(mount)
  createRoot(mount).render(React.createElement(GenuiBlock, { spec: { items: [
    { type: 'tabs', tabs: [
      { label: 'Router', items: [{ type: 'mermaid', code: ${JSON.stringify(SOURCE)} }] },
      { label: 'Worker', items: [{ type: 'mermaid', code: 'flowchart TD\\nA --> B --> C' }] },
    ] },
  ] } }))
}
window.fixtureReady = true
`

let server, chrome, socket
try {
  server = await createServer({
    root,
    configFile: false,
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root, resolve(root, 'node_modules')] } },
    optimizeDeps: {
      noDiscovery: true,
      include: [
        'mermaid', 'react', 'react-dom/client', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime',
        'twitter-text/dist/extractUrlsWithIndices.js', 'twitter-text/dist/configs.js', 'twitter-text/dist/parseTweet.js',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: [{
        find: /^(?:.*\/)?primitive-adapter\.ts$/,
        replacement: resolve(root, 'src/client/standalone/primitive-adapter.tsx'),
      }],
    },
    plugins: [{
      name: 'mermaid-zoom-fixture',
      resolveId(id) { if (id === '/zoom-check.js') return id },
      load(id) { if (id === '/zoom-check.js') return fixture },
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (req.url === '/zoom-check') {
            res.setHeader('Content-Type', 'text/html')
            res.end('<!doctype html><html><head></head><body><script type="module" src="/zoom-check.js"></script></body></html>')
          } else next()
        })
      },
    }],
  })
  await server.listen()
  const port = server.httpServer.address().port

  chrome = spawn(browser, [
    '--headless=new', '--password-store=basic', '--use-mock-keychain', '--no-sandbox',
    '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  const endpoint = await new Promise((ok, no) => {
    let log = ''
    const timeout = setTimeout(() => no(new Error('Chrome startup timeout: ' + log)), 20000)
    chrome.once('error', no)
    chrome.stderr.on('data', data => {
      log += data
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(log)
      if (match) { clearTimeout(timeout); ok(match[1]) }
    })
  })
  socket = new WebSocket(endpoint)
  await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no })
  let seq = 0
  const pending = new Map()
  const listeners = new Map()
  socket.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (!msg.id) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params)
      return
    }
    const p = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result)
  }
  const on = (method, fn) => listeners.set(method, [...listeners.get(method) ?? [], fn])
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    const id = ++seq
    pending.set(id, { resolve: ok, reject: no })
    socket.send(JSON.stringify({ id, method, params, sessionId }))
  })
  const evaluate = async (sessionId, expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description ?? ''))
    return r.result.value
  }
  const poll = async (sessionId, expression, label) => {
    for (let i = 0; i < 400; i++) {
      const value = await evaluate(sessionId, expression)
      if (value) return value
      await new Promise(r => setTimeout(r, 100))
    }
    throw new Error('timed out waiting for ' + label)
  }
  const shot = async (sessionId, name) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId)
    await writeFile(resolve(out, name), Buffer.from(r.data, 'base64'))
  }
  const rectOf = async (sessionId, selector) => {
    const r = await evaluate(sessionId, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; })()`)
    if (r === null) throw new Error('element not found: ' + selector)
    return r
  }
  const mouse = async (sessionId, type, x, y, extra = {}) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseWheel' ? 'none' : 'left', clickCount: 1, ...extra }, sessionId)

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  await send('Page.enable', {}, sessionId)
  await send('Page.bringToFront', {}, sessionId)
  // Headless Chromium can keep a second target unfocused even after
  // bringToFront. Keep native fullscreen requests tied to the active test page.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId)
  await send('Runtime.enable', {}, sessionId)
  await send('LayerTree.enable', {}, sessionId)
  let layers = []
  on('LayerTree.layerTreeDidChange', params => { if (params.layers) layers = params.layers })
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/zoom-check` }, sessionId)

  await poll(sessionId, 'typeof window.fixtureReady === "boolean"', 'fixture')
  await poll(sessionId, '!!document.querySelector("[data-genui-mermaid] svg")', 'rendered svg')
  await new Promise(r => setTimeout(r, 400))

  const report = { checks: [], passed: false }
  const check = (name, pass, detail) => {
    report.checks.push({ name, pass, detail })
    if (!pass) throw new Error('FAILED: ' + name + ' ' + JSON.stringify(detail))
  }

  const before = await evaluate(sessionId, `(() => {
    const svg = document.querySelector('[data-genui-mermaid] svg');
    const b = svg.getBoundingClientRect();
    const host = document.querySelector('[data-genui-mermaid]');
    const diagram = svg.parentElement;
    const cardRect = document.querySelector('.markdown').getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const diagramStyle = getComputedStyle(diagram);
    const hostStyle = getComputedStyle(host);
    const lastNode = [...svg.querySelectorAll('g.node')].at(-1);
    const lastRect = lastNode.getBoundingClientRect();
    return { renderCount: window.renderCount, cardWidth: Math.round(b.width), drawingHeight: b.height,
      viewportHeight: diagram.clientHeight, scrollHeight: diagram.scrollHeight,
      diagramOverflowX: diagramStyle.overflowX, diagramOverflowY: diagramStyle.overflowY,
      diagramMaxHeight: diagramStyle.maxHeight,
      hostClientWidth: host.clientWidth, hostScrollWidth: host.scrollWidth,
      hostOverflowX: hostStyle.overflowX, hostOverflowY: hostStyle.overflowY,
      hostOverflowWrap: hostStyle.overflowWrap,
      diagramBottom: svgRect.bottom, cardBottom: cardRect.bottom,
      lastNodeBottom: lastRect.bottom, lastNodeHeight: lastRect.height,
      intrinsic: svg.getAttribute('viewBox'), opener: !!document.querySelector('button[aria-haspopup="dialog"]'), dialogOpen: !!document.querySelector('dialog')?.open };
  })()`)
  report.before = before
  check('完成态有放大入口且未打开弹层', before.opener === true && before.dialogOpen === false, before)
  check('卡片里的图被约束在可读宽度内', before.cardWidth <= 730, before)
  // 新规则：卡片直接完整展示整张图——不设固定高度上限、不出现内部滚动条，
  // 超长图不再靠卡片内滚动查看，而是用展开按钮进放大/全屏舞台。
  check('长图在卡片内完整展示，不设固定高度上限也不出现内部滚动',
    before.drawingHeight > 520
    && before.viewportHeight > 520
    && before.scrollHeight <= before.viewportHeight + 1
    && before.diagramMaxHeight === 'none'
    && before.diagramOverflowX === 'visible' && before.diagramOverflowY === 'visible'
    && before.hostScrollWidth <= before.hostClientWidth + 1
    && before.lastNodeBottom <= before.cardBottom, before)
  const label = await evaluate(sessionId, `(() => {
    const svg = document.querySelector('[data-genui-mermaid] svg');
    const span = [...svg.querySelectorAll('foreignObject span')].find(s => s.textContent.includes('cx_change_status_and_rescore_flow'));
    const node = span.closest('g.node');
    const rect = node.querySelector('rect, polygon, path').getBoundingClientRect();
    // 只量文本节点的矩形：span / p 的元素盒会额外带一层块盒，不能拿来数行数。
    const range = document.createRange();
    const textRects = [];
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      range.selectNodeContents(text);
      textRects.push(...[...range.getClientRects()].filter(r => r.width > 0 && r.height > 0));
    }
    const lineTops = [...new Set(textRects.map(r => Math.round(r.top)))];
    const lines = lineTops.length;
    const sr = span.getBoundingClientRect();
    const fo = span.closest('foreignObject').getBoundingClientRect();
    const cs = getComputedStyle(span);
    return { text: span.textContent, overflowWrap: cs.overflowWrap, wordBreak: cs.wordBreak,
      spanWidth: sr.width, spanHeight: sr.height, foWidth: fo.width, foHeight: fo.height,
      textWidth: Math.max(...textRects.map(r => r.right)) - Math.min(...textRects.map(r => r.left)),
      textRects: textRects.map(r => ({ top: r.top, left: r.left, width: r.width, height: r.height })),
      lines,
      insideForeignObject: sr.left >= fo.left - 1 && sr.right <= fo.right + 1 && sr.top >= fo.top - 1 && sr.bottom <= fo.bottom + 1,
      insideNode: sr.left >= rect.left - 1 && sr.right <= rect.right + 1 && sr.top >= rect.top - 1 && sr.bottom <= rect.bottom + 1 };
  })()`)
  report.label = label
  check('长标识符节点文字单行完整显示、不被折行裁切且在节点框内',
    label.overflowWrap === 'normal' && label.wordBreak === 'normal'
    && label.lines === 1
    && label.insideForeignObject && label.insideNode, label)
  await shot(sessionId, 'before.png')

  // 完整展示后长图会超过视口，展开按钮在卡片底部，先把它滚进视口再点。
  await evaluate(sessionId, `document.querySelector('button[aria-haspopup="dialog"]').scrollIntoView({ block: 'center' })`)
  const opener = await rectOf(sessionId, 'button[aria-haspopup="dialog"]')
  await mouse(sessionId, 'mousePressed', opener.x, opener.y)
  await mouse(sessionId, 'mouseReleased', opener.x, opener.y)
  await poll(sessionId, '!!document.querySelector("dialog")?.open', 'dialog open')

  const opened = await evaluate(sessionId, `(() => {
    const d = document.querySelector('dialog');
    const s = document.querySelector('[data-genui-mermaid-surface]');
    return { modal: d.matches(':modal'), open: d.open, focus: document.activeElement?.getAttribute('aria-label'), svgCount: s?.querySelectorAll('svg').length, transform: s?.style.transform, willChange: s && getComputedStyle(s).willChange, renderCount: window.renderCount, closedby: d.getAttribute('closedby') };
  })()`)
  report.opened = opened
  const geom = await evaluate(sessionId, `(() => {
    const s = document.querySelector('[data-genui-mermaid-surface]');
    const svg = s.querySelector('svg');
    const cs = getComputedStyle(svg);
    const r = svg.getBoundingClientRect();
    const sr = s.getBoundingClientRect();
    const st = document.querySelector('[data-genui-mermaid-stage]').getBoundingClientRect();
    return { svgAttrs: { width: svg.getAttribute('width'), height: svg.getAttribute('height'), style: svg.getAttribute('style') },
      svgRect: { w: r.width, h: r.height, x: r.x, y: r.y },
      surfaceRect: { w: sr.width, h: sr.height }, stageRect: { w: st.width, h: st.height },
      computed: { width: cs.width, height: cs.height, maxWidth: cs.maxWidth, maxHeight: cs.maxHeight, display: cs.display } };
  })()`)
  report.geom = geom
  check('原生模态打开，焦点在关闭按钮', opened.modal === true && opened.focus === '关闭图表预览', opened)
  check('弹层内是同一份 SVG，且没有重跑 Mermaid', opened.svgCount === 1 && opened.renderCount === 1, opened)
  check('closedby=any 渐进增强已声明', opened.closedby === 'any', opened)
  // 不能把 surface 提升为独立合成层：否则它会按初始 fit 尺寸（约 248x648）
  // 栅格化成固定纹理，后续放大只是拉伸旧纹理。will-change:auto 时矢量内容
  // 会随 transform 按当前显示尺寸重新栅格化。
  check('放大层不声明 will-change，未固定成初始尺寸的独立合成层', opened.willChange === 'auto', opened)
  const staleSurfaceLayers = () => layers.filter(l => l.drawsContent && l.width > 0 && l.width < 1000).map(l => ({ id: l.layerId, width: l.width, height: l.height, paintCount: l.paintCount }))
  const layersAtOpen = staleSurfaceLayers()
  check('打开时 surface 未被单独栅格化为小纹理层', layersAtOpen.length === 0, layersAtOpen)
  // Pan and zoom are disclosed on demand. Only the preview SVG should count
  // towards the render assertions, never icons in the surrounding toolbar.
  const toolbarLabels = fullscreen => [
    '向左平移', '向上平移', '向下平移', '向右平移', '缩小', '放大', '重置',
    '导出 SVG', '导出 PNG', fullscreen ? '退出全屏' : '全屏查看', '关闭图表预览',
  ].join(',')
  const toggleControls = async () => {
    const summary = await rectOf(sessionId, 'dialog[open] details > summary')
    await mouse(sessionId, 'mousePressed', summary.x, summary.y)
    await mouse(sessionId, 'mouseReleased', summary.x, summary.y)
  }
  const windowLayout = await evaluate(sessionId, `(() => {
    const dialog = document.querySelector('dialog');
    const stage = dialog.querySelector('[data-genui-mermaid-stage]');
    return { width: dialog.getBoundingClientRect().width, height: dialog.getBoundingClientRect().height,
      viewportWidth: innerWidth, viewportHeight: innerHeight, stageHeight: stage.getBoundingClientRect().height,
      heading: dialog.querySelector('h3')?.textContent, toolbar: [...dialog.querySelectorAll('button')].map(b => b.getAttribute('aria-label')),
      hint: dialog.querySelector('[data-genui-mermaid-shell] > p')?.textContent };
  })()`)
  check('预览保留原版窗口边距、标题、工具栏与操作提示',
    windowLayout.width === Math.min(1200, windowLayout.viewportWidth - 32)
    && windowLayout.height <= windowLayout.viewportHeight - 32
    && Math.abs(windowLayout.stageHeight - (windowLayout.viewportHeight * .72 + 2)) < 1
    && windowLayout.heading === '图表预览'
    && windowLayout.toolbar.join(',') === toolbarLabels(false)
    && windowLayout.hint === '滚轮缩放 · 拖拽平移 · Esc 关闭', windowLayout)
  await shot(sessionId, 'after.png')

  // 全屏：原生 requestFullscreen 作用在 dialog 内的 shell 上（Chrome 不允许 dialog 本身全屏），
  // dialog 仍是模态与 aria-labelledby 的宿主，shell 铺满视口、舞台填满剩余高度。
  const fsButton = await rectOf(sessionId, 'button[aria-label="全屏查看"]')
  await mouse(sessionId, 'mousePressed', fsButton.x, fsButton.y)
  await mouse(sessionId, 'mouseReleased', fsButton.x, fsButton.y)
  await poll(sessionId, 'document.fullscreenElement === document.querySelector("[data-genui-mermaid-shell]")', 'fullscreen entered')
  await new Promise(r => setTimeout(r, 200))
  const fsLayout = await evaluate(sessionId, `(() => {
    const d = document.querySelector('dialog');
    const stage = d.querySelector('[data-genui-mermaid-stage]');
    const hint = d.querySelector('[data-genui-mermaid-shell] > p');
    const r = d.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const cs = getComputedStyle(d);
    return { fullscreen: document.fullscreenElement === d.querySelector('[data-genui-mermaid-shell]'), width: r.width, height: r.height,
      x: r.x, y: r.y, viewportWidth: innerWidth, viewportHeight: innerHeight,
      clientWidth: document.documentElement.clientWidth, clientHeight: document.documentElement.clientHeight,
      stageHeight: sr.height, stageTop: sr.top, stageBottom: sr.bottom,
      hintTop: hint.getBoundingClientRect().top, hintBottom: hint.getBoundingClientRect().bottom,
      hintText: hint.textContent, borderRadius: cs.borderRadius, margin: cs.margin, padding: cs.padding,
      toolbar: [...d.querySelectorAll('button')].map(b => b.getAttribute('aria-label')),
      exitText: [...d.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '退出全屏')?.textContent,
      focus: document.activeElement?.getAttribute('aria-label') };
  })()`)
  report.fullscreen = fsLayout
  check('点击全屏后原生 fullscreenElement 是 dialog 内的 shell，dialog 铺满视口',
    fsLayout.fullscreen === true
    && Math.abs(fsLayout.width - fsLayout.clientWidth) < 1 && Math.abs(fsLayout.height - fsLayout.clientHeight) < 1
    && Math.abs(fsLayout.x) < 1 && Math.abs(fsLayout.y) < 1, fsLayout)
  check('全屏下无圆角/边距，舞台填满工具栏与提示之间的剩余高度',
    fsLayout.borderRadius === '0px' && fsLayout.margin === '0px' && fsLayout.padding === '0px'
    && fsLayout.stageTop >= 0 && fsLayout.stageBottom <= fsLayout.hintTop + 1
    && fsLayout.hintBottom <= fsLayout.viewportHeight + 1
    && fsLayout.stageHeight > fsLayout.viewportHeight * .85
    && fsLayout.hintText === '滚轮缩放 · 拖拽平移 · Esc 退出全屏', fsLayout)
  check('全屏按钮切为「退出全屏」，工具栏顺序不变并保留焦点',
    fsLayout.toolbar.join(',') === toolbarLabels(true)
    && fsLayout.exitText === '退出全屏' && fsLayout.focus === '退出全屏', fsLayout)
  await shot(sessionId, 'after-fullscreen.png')

  // 全屏下滚轮缩放、拖拽平移、重置仍然生效。
  const fsStage = await rectOf(sessionId, '[data-genui-mermaid-stage]')
  const fsMeasure = () => evaluate(sessionId, `(() => {
    const transform = document.querySelector('[data-genui-mermaid-surface]').style.transform;
    return { scale: new DOMMatrix(transform).a, transform };
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: fsStage.x, y: fsStage.y, deltaX: 0, deltaY: -120, button: 'none' }, sessionId)
  await new Promise(r => setTimeout(r, 250))
  const fsZoomed = await fsMeasure()
  check('全屏下滚轮缩放仍生效', Math.abs(fsZoomed.scale - 1.25) < 1e-5, fsZoomed)
  await mouse(sessionId, 'mousePressed', fsStage.x, fsStage.y, { buttons: 1 })
  await mouse(sessionId, 'mouseMoved', fsStage.x + 70, fsStage.y + 40, { buttons: 1 })
  await mouse(sessionId, 'mouseReleased', fsStage.x + 70, fsStage.y + 40)
  await new Promise(r => setTimeout(r, 150))
  const fsPanned = await evaluate(sessionId, `document.querySelector('[data-genui-mermaid-surface]').style.transform`)
  check('全屏下拖拽平移仍生效', /translate\(70px, 40px\)/.test(fsPanned), fsPanned)
  await shot(sessionId, 'after-fullscreen-zoom.png')
  await toggleControls()
  const fsReset = await rectOf(sessionId, 'button[aria-label="重置"]')
  await mouse(sessionId, 'mousePressed', fsReset.x, fsReset.y)
  await mouse(sessionId, 'mouseReleased', fsReset.x, fsReset.y)
  await new Promise(r => setTimeout(r, 150))
  const fsResetTransform = await evaluate(sessionId, `document.querySelector('[data-genui-mermaid-surface]').style.transform`)
  check('全屏下重置回到 1 倍零位移', /scale\(1\)/.test(fsResetTransform) && /translate\(0px, 0px\)/.test(fsResetTransform), fsResetTransform)

  await toggleControls()
  // Esc 在原生全屏下先退出全屏：预览保持打开、恢复普通布局、焦点留在全屏按钮。
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  await poll(sessionId, 'document.fullscreenElement === null', 'fullscreen exited by Esc')
  await new Promise(r => setTimeout(r, 250))
  const afterFsEsc = await evaluate(sessionId, `(() => {
    const d = document.querySelector('dialog');
    const r = d.getBoundingClientRect();
    const stage = d.querySelector('[data-genui-mermaid-stage]').getBoundingClientRect();
    return { open: d.open, fullscreen: document.fullscreenElement !== null, width: r.width, height: r.height,
      stageHeight: stage.height, viewportWidth: innerWidth, viewportHeight: innerHeight,
      toolbar: [...d.querySelectorAll('button')].map(b => b.getAttribute('aria-label')),
      hintText: d.querySelector('[data-genui-mermaid-shell] > p').textContent, focus: document.activeElement?.getAttribute('aria-label') };
  })()`)
  report.afterFullscreenEsc = afterFsEsc
  check('全屏下 Esc 只退出全屏：预览保持打开并恢复原布局',
    afterFsEsc.open === true && afterFsEsc.fullscreen === false
    && afterFsEsc.width === Math.min(1200, afterFsEsc.viewportWidth - 32)
    && Math.abs(afterFsEsc.stageHeight - (afterFsEsc.viewportHeight * .72 + 2)) < 1
    && afterFsEsc.toolbar.join(',') === toolbarLabels(false)
    && afterFsEsc.hintText === '滚轮缩放 · 拖拽平移 · Esc 关闭'
    && afterFsEsc.focus === '全屏查看', afterFsEsc)
  await shot(sessionId, 'after-fullscreen-esc.png')

  // 再次进入全屏后用「退出全屏」按钮退出，布局同样恢复。
  const fsButton2 = await rectOf(sessionId, 'button[aria-label="全屏查看"]')
  await mouse(sessionId, 'mousePressed', fsButton2.x, fsButton2.y)
  await mouse(sessionId, 'mouseReleased', fsButton2.x, fsButton2.y)
  await poll(sessionId, 'document.fullscreenElement === document.querySelector("[data-genui-mermaid-shell]")', 'fullscreen re-entered')
  await new Promise(r => setTimeout(r, 150))
  const fsExitButton = await rectOf(sessionId, 'button[aria-label="退出全屏"]')
  await mouse(sessionId, 'mousePressed', fsExitButton.x, fsExitButton.y)
  await mouse(sessionId, 'mouseReleased', fsExitButton.x, fsExitButton.y)
  await poll(sessionId, 'document.fullscreenElement === null', 'fullscreen exited by button')
  await new Promise(r => setTimeout(r, 250))
  const afterFsButton = await evaluate(sessionId, `(() => {
    const d = document.querySelector('dialog');
    const r = d.getBoundingClientRect();
    return { open: d.open, width: r.width, height: r.height, viewportWidth: innerWidth,
      toolbar: [...d.querySelectorAll('button')].map(b => b.getAttribute('aria-label')),
      focus: document.activeElement?.getAttribute('aria-label') };
  })()`)
  report.afterFullscreenButton = afterFsButton
  check('「退出全屏」按钮退出全屏并恢复原窗口布局',
    afterFsButton.open === true && afterFsButton.width === Math.min(1200, afterFsButton.viewportWidth - 32)
    && afterFsButton.height <= 900 - 32
    && afterFsButton.toolbar.join(',') === toolbarLabels(false)
    && afterFsButton.focus === '全屏查看', afterFsButton)

  await evaluate(sessionId, 'window.scrollTo(0, 1200)')
  const scrollBefore = await evaluate(sessionId, 'window.scrollY')
  const stage = await rectOf(sessionId, '[data-genui-mermaid-stage]')
  const wheel = deltaY => send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x: stage.x, y: stage.y, deltaX: 0, deltaY, button: 'none',
  }, sessionId)
  const measureZoom = () => evaluate(sessionId, `(() => {
    const transform = document.querySelector('[data-genui-mermaid-surface]').style.transform;
    return { scale: new DOMMatrix(transform).a, transform, renderCount: window.renderCount,
      scrollY: window.scrollY, scrollBefore: ${scrollBefore}, scrollable: document.documentElement.scrollHeight > innerHeight };
  })()`)
  // CSSOM serializes the transform with rounded decimal values.
  const near = (actual, expected) => Math.abs(actual - expected) < 1e-5

  await wheel(-1)
  await new Promise(r => setTimeout(r, 100))
  const smallZoom = await measureZoom()
  check('单个微小滚动仍生效，放大不到 0.16%', smallZoom.scale > 1 && smallZoom.scale < 1.0016, smallZoom)
  for (let i = 1; i < 12; i++) await wheel(-1)
  await new Promise(r => setTimeout(r, 100))
  const accumulated = await measureZoom()
  check('12 个微小输入仍连续累积，放大 1.5%–2%', accumulated.scale > 1.015 && accumulated.scale < 1.02, accumulated)
  for (let i = 0; i < 12; i++) await wheel(1)
  await new Promise(r => setTimeout(r, 100))
  const reversed = await measureZoom()
  check('同一串微小输入反向滚动恢复原比例', near(reversed.scale, 1), reversed)

  await wheel(-120)
  await new Promise(r => setTimeout(r, 250))
  const zoomed = await measureZoom()
  report.zoomed = zoomed
  check('120 像素滚动放大 25%，背景页停在原位', near(zoomed.scale, 1.25) && zoomed.scrollable && zoomed.scrollBefore > 0 && zoomed.scrollY === zoomed.scrollBefore, zoomed)
  const svgIsolation = await evaluate(sessionId, `(() => {
    const card = document.querySelector('[data-genui-mermaid] svg').getBoundingClientRect();
    const pane = document.querySelector('[data-genui-mermaid-surface] svg').getBoundingClientRect();
    return { cardWidth: Math.round(card.width), paneWidth: Math.round(pane.width), paneHeight: Math.round(pane.height) };
  })()`)
  report.svgIsolation = svgIsolation
  check('弹层 SVG 不受卡片尺寸规则影响', svgIsolation.paneHeight > 600 && svgIsolation.cardWidth <= 730, svgIsolation)
  await shot(sessionId, 'after-zoom.png')

  // 连续点 + 到 8 倍：仍是同一份 inline SVG，且放大后没有停在旧尺寸的合成层。
  await toggleControls()
  const plus = await rectOf(sessionId, 'button[aria-label="放大"]')
  for (let i = 0; i < 10; i++) {
    await mouse(sessionId, 'mousePressed', plus.x, plus.y)
    await mouse(sessionId, 'mouseReleased', plus.x, plus.y)
  }
  await new Promise(r => setTimeout(r, 500))
  const maxZoom = await evaluate(sessionId, `(() => {
    const s = document.querySelector('[data-genui-mermaid-surface]');
    const svg = s.querySelector('svg');
    const r = svg.getBoundingClientRect();
    return { scale: new DOMMatrix(s.style.transform).a, willChange: getComputedStyle(s).willChange,
      inlineSvg: svg.tagName.toLowerCase() === 'svg' && svg.parentElement === s,
      viewBox: svg.getAttribute('viewBox'), foreignObject: svg.querySelectorAll('foreignObject').length,
      imageTags: svg.querySelectorAll('image, canvas').length, svgWidth: Math.round(r.width), svgHeight: Math.round(r.height), renderCount: window.renderCount };
  })()`)
  report.maxZoom = maxZoom
  report.maxZoomLayers = staleSurfaceLayers()
  check('8 倍放大仍是同一份 inline 矢量 SVG，未位图化且不重跑 Mermaid',
    near(maxZoom.scale, 8) && maxZoom.inlineSvg && maxZoom.viewBox !== null && maxZoom.foreignObject > 0
    && maxZoom.imageTags === 0 && maxZoom.renderCount === 1 && maxZoom.svgWidth > 1500, maxZoom)
  check('8 倍放大后没有停在初始尺寸的独立合成层，按当前尺寸重新栅格化',
    maxZoom.willChange === 'auto' && report.maxZoomLayers.length === 0, report.maxZoomLayers)
  await shot(sessionId, 'after-zoom-8x.png')

  await mouse(sessionId, 'mousePressed', stage.x, stage.y, { buttons: 1 })
  await mouse(sessionId, 'mouseMoved', stage.x + 90, stage.y + 50, { buttons: 1 })
  await mouse(sessionId, 'mouseReleased', stage.x + 90, stage.y + 50)
  await new Promise(r => setTimeout(r, 150))
  const panned = await evaluate(sessionId, `document.querySelector('[data-genui-mermaid-surface]').style.transform`)
  report.panned = panned
  check('拖拽平移改变位移', /translate\(90px, 50px\)/.test(panned), panned)

  const reset = await rectOf(sessionId, 'button[aria-label="重置"]')
  await mouse(sessionId, 'mousePressed', reset.x, reset.y)
  await mouse(sessionId, 'mouseReleased', reset.x, reset.y)
  await new Promise(r => setTimeout(r, 150))
  const resetTransform = await evaluate(sessionId, `document.querySelector('[data-genui-mermaid-surface]').style.transform`)
  await toggleControls()
  report.reset = resetTransform
  check('重置回到 1 倍零位移', /scale\(1\)/.test(resetTransform) && /translate\(0px, 0px\)/.test(resetTransform), resetTransform)

  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  await new Promise(r => setTimeout(r, 300))
  const closed = await evaluate(sessionId, `(() => ({ open: !!document.querySelector('dialog')?.open, focus: document.activeElement?.getAttribute('aria-label'), renderCount: window.renderCount }))()`)
  report.closed = closed
  check('Esc 关闭且焦点还给放大按钮', closed.open === false && closed.focus === '放大图表', closed)
  check('全程只渲染一次 Mermaid', closed.renderCount === 1, closed)
  await shot(sessionId, 'after-close.png')

  // 宽图：Mermaid 会给 SVG 写 inline max-width: 3000px，弹层必须按舞台宽度
  // 收住它，否则初始视图会横向溢出、用户只能靠拖拽找内容。
  await evaluate(sessionId, 'window.mountWide()')
  await poll(sessionId, "document.querySelectorAll('button[aria-haspopup=\"dialog\"]').length === 2", 'wide rendered')
  await evaluate(sessionId, `(() => { const b = [...document.querySelectorAll('button[aria-haspopup="dialog"]')][1]; b.click(); })()`)
  await poll(sessionId, 'document.querySelectorAll("dialog[open]").length >= 1', 'wide dialog open')
  const wide = await evaluate(sessionId, `(() => {
    const d = [...document.querySelectorAll('dialog')].find(x => x.open);
    const svg = d.querySelector('[data-genui-mermaid-surface] svg');
    const r = svg.getBoundingClientRect();
    const st = d.querySelector('[data-genui-mermaid-stage]').getBoundingClientRect();
    return { svgWidth: Math.round(r.width), svgHeight: Math.round(r.height), stageWidth: Math.round(st.width), stageHeight: Math.round(st.height), renderCount: window.renderCount, scrollWidth: d.scrollWidth, clientWidth: d.clientWidth };
  })()`)
  report.wide = wide
  check('宽图初始按舞台收住，不横向溢出', wide.svgWidth <= wide.stageWidth + 2 && wide.svgHeight > 0 && wide.scrollWidth <= wide.clientWidth + 2, wide)
  check('两张图共渲染两次，弹层仍不重跑', wide.renderCount === 2, wide)
  await shot(sessionId, 'after-wide.png')
  // At mobile widths, expanded controls must not crowd the title or push
  // export/close outside the modal, and must leave the chart unobstructed.
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 680, deviceScaleFactor: 1, mobile: false }, sessionId)
  await toggleControls()
  const narrow = await evaluate(sessionId, `(() => {
    const d = document.querySelector('dialog[open]');
    const stage = d.querySelector('[data-genui-mermaid-stage]').getBoundingClientRect();
    const buttons = [...d.querySelectorAll('button')].map(b => b.getBoundingClientRect());
    const title = d.querySelector('h3');
    return {
      title: title.clientWidth, overflow: d.scrollWidth - d.clientWidth,
      visible: buttons.filter(b => b.width > 0 && b.left >= stage.left && b.right <= stage.right && b.bottom <= stage.top).length
    };
  })()`)
  check('320px 展开视图控件后标题仍可见，所有按钮在绘图区外可用', narrow.title > 0 && narrow.overflow === 0 && narrow.visible === toolbarLabels(false).split(',').length, narrow)
  await shot(sessionId, 'narrow-controls.png')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  check('第一次 Esc 仅收起视图菜单，焦点回到菜单入口',
    await evaluate(sessionId, `document.activeElement?.matches('dialog[open] details:not([open]) > summary')`), narrow)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)

  await evaluate(sessionId, 'window.mountTabs(); window.scrollTo(0, 0)')
  for (const label of ['Router', 'Worker']) {
    await evaluate(sessionId, `document.querySelector('button[role="tab"][id$="-tab-${label === 'Router' ? 0 : 1}"]').scrollIntoView({ block: 'center' })`)
    const tab = await rectOf(sessionId, `button[role="tab"][id$="-tab-${label === 'Router' ? 0 : 1}"]`)
    await mouse(sessionId, 'mousePressed', tab.x, tab.y)
    await mouse(sessionId, 'mouseReleased', tab.x, tab.y)
    await poll(sessionId, `!!document.querySelector('[role="tabpanel"][aria-labelledby$="-tab-${label === 'Router' ? 0 : 1}"] [data-genui-mermaid] svg')`, label + ' inline chart')
    // 完整展示后长图会让展开按钮落到视口外，先滚进视口再按真实坐标点击。
    const opener = await evaluate(sessionId, `(() => { const b = document.querySelector('[role="tabpanel"] button[aria-haspopup="dialog"]'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`)
    if (opener === null) throw new Error('element not found: [role="tabpanel"] button[aria-haspopup="dialog"]')
    await mouse(sessionId, 'mousePressed', opener.x, opener.y)
    await mouse(sessionId, 'mouseReleased', opener.x, opener.y)
    await poll(sessionId, '!!document.querySelector(\'[role="tabpanel"] dialog[open] [data-genui-mermaid-surface] svg\')', label + ' preview SVG')
    // wheel 监听在打开后的 passive effect 里注册；等一帧再发真实滚轮事件，
    // 避免极快时事件早于监听器到达而丢失（与产品逻辑无关的测试竞态）。
    await new Promise(r => setTimeout(r, 150))
    const chart = await rectOf(sessionId, '[role="tabpanel"] [data-genui-mermaid-stage]')
    await evaluate(sessionId, 'window.previewSvg = document.querySelector(\'dialog[open] [data-genui-mermaid-surface] svg\')')
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: chart.x, y: chart.y, deltaX: 0, deltaY: -120, button: 'none' }, sessionId)
    await poll(sessionId, `document.querySelector('dialog[open] [data-genui-mermaid-surface]').style.transform.includes('scale(1.25)')`, label + ' wheel zoom')
    check(`${label} 页签的滚轮缩放复用原 SVG DOM`, await evaluate(sessionId, `window.previewSvg === document.querySelector('dialog[open] [data-genui-mermaid-surface] svg')`), label)
    const result = await evaluate(sessionId, `(() => {
      const stage = document.querySelector('dialog[open] [data-genui-mermaid-stage]').getBoundingClientRect();
      const svg = document.querySelector('dialog[open] [data-genui-mermaid-surface] svg').getBoundingClientRect();
      const card = document.querySelector('[role="tabpanel"] [data-genui-mermaid] svg').parentElement;
      const cs = getComputedStyle(card);
      return { stageWidth: stage.width, stageHeight: stage.height, svgHeight: svg.height, inlineHeight: card.clientHeight, inlineScrollHeight: card.scrollHeight,
        inlineMaxHeight: cs.maxHeight, inlineOverflowX: cs.overflowX, inlineOverflowY: cs.overflowY };
    })()`)
    report[label] = result
    check(`${label} 页签使用同一尺寸的预览视口`, Math.abs(result.stageWidth - geom.stageRect.w) <= 2 && Math.abs(result.stageHeight - geom.stageRect.h) <= 2, { ...result, standalone: geom.stageRect })
    if (label === 'Router') {
      check('Router 页签的卡片同样完整展示不内滚，展开后缩放舞台内的 SVG',
        result.inlineHeight > 520
        && result.inlineScrollHeight <= result.inlineHeight + 1
        && result.inlineMaxHeight === 'none'
        && result.inlineOverflowX === 'visible' && result.inlineOverflowY === 'visible'
        && result.svgHeight > result.stageHeight, result)
      await shot(sessionId, 'after-tabs.png')
    }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, sessionId)
    await poll(sessionId, '!document.querySelector(\'[role="tabpanel"] dialog[open]\')', label + ' preview closed')
  }

  report.passed = true
  await writeFile(resolve(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  await writeFile(resolve(out, 'failure.txt'), String(error?.stack ?? error))
  throw error
} finally {
  socket?.close()
  chrome?.kill()
  await server?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
