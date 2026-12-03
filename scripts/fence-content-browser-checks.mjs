import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Exercise the installed DOM renderer; no model calls or real user content. */
export async function runFenceContentBrowserChecks({ page, artifactsDir }) {
  const blockedDirectives = new Set()
  const observePolicy = message => {
    const text = message.text()
    if (/content security policy/i.test(text)) {
      for (const directive of text.match(/(?:frame|child|script|default)-src(?:-elem)?/g) ?? []) blockedDirectives.add(directive)
    }
  }
  const explanation = 'The explanation after the component must remain visible.'
  const suffix = `${explanation}\n<script>window.genuiTailExecuted = true</script>`
  const spec = JSON.stringify({ items: [{ type: 'callout', content: 'Fence content preservation' }] })
  await page.evaluate(({ spec, suffix }) => {
    const row = document.createElement('div')
    row.dataset.fenceContentSmoke = ''
    row.dataset.chatFlowKind = 'assistant-step'
    row.dataset.chatNodeKey = 'fence-content-smoke'
    row.dataset.chatAnchorKey = 'fence-content-smoke'
    row.dataset.streaming = ''
    row.style.cssText = 'padding:20px;max-width:720px;background:white;color:black'
    const block = document.createElement('div')
    block.className = 'md-code-block'
    const banner = document.createElement('div')
    banner.dataset.codeBlockBanner = ''
    const label = document.createElement('div')
    label.textContent = 'dsh-ui'
    banner.append(label)
    const pre = document.createElement('pre')
    pre.style.whiteSpace = 'pre-wrap'
    pre.textContent = `${spec}\n${suffix}`
    block.append(banner, pre)
    row.append(block)
    document.body.prepend(row)
  }, { spec, suffix })
  const fixture = page.locator('[data-fence-content-smoke]')
  page.on('console', observePolicy)
  try {
    await fixture.locator('[data-genui]').waitFor({ state: 'visible' })
    // Streaming still renders progressively. Completion must restore the source.
    await fixture.evaluate(row => row.removeAttribute('data-streaming'))
    await fixture.locator('[role=alert]').waitFor({ state: 'visible' })
    const raw = fixture.locator('.md-code-block > pre')
    await raw.waitFor({ state: 'visible' })
    assert.equal(await raw.textContent(), `${spec}\n${suffix}`)
    assert.equal(await fixture.locator('[data-genui-export]').count(), 0)
    assert.equal(await page.evaluate(() => window.genuiTailExecuted), undefined)
    await fixture.screenshot({ path: join(artifactsDir, 'fence-content-preserved.png') })
    // A corrected reply has a proper fence and a separate paragraph.
    await fixture.evaluate((row, { spec, suffix }) => {
      row.querySelector('pre').textContent = spec
      const paragraph = document.createElement('p')
      paragraph.textContent = suffix
      row.append(paragraph)
    }, { spec, suffix })
    await fixture.locator('[data-genui]').waitFor({ state: 'visible' })
    await fixture.locator('[role=alert]').waitFor({ state: 'detached' })
    await fixture.locator('p').waitFor({ state: 'visible' })
    assert.equal(await fixture.locator('p').textContent(), suffix)
    assert.equal(await page.evaluate(() => window.genuiTailExecuted), undefined)
    await fixture.screenshot({ path: join(artifactsDir, 'fence-content-corrected.png') })

    // A visual can combine ordinary HTML with a locally interactive drawing.
    // Exercise the authored document through the installed fence and both frames.
    const visual = { items: [{ type: 'visual', title: 'Seating preview', html: `
      <label>Seat size <input type="range" min="8" max="20" value="8"></label>
      <svg viewBox="0 0 80 48" width="80" aria-label="Seat"><circle cx="40" cy="24" r="8"/></svg>
      <script>
        const slider = document.querySelector('input')
        slider.addEventListener('input', () => document.querySelector('circle').setAttribute('r', slider.value))
      </script>` }] }
    // Append a new fence the way a reply does. Keep the already-settled callout
    // so the check also covers mounting another block beside existing content.
    await fixture.evaluate((row, json) => {
      const block = document.createElement('div')
      block.className = 'md-code-block'
      block.innerHTML = '<div data-code-block-banner><div>dsh-ui</div></div><pre></pre>'
      block.querySelector('pre').textContent = json
      row.append(block)
    }, JSON.stringify(visual))
    await fixture.getByText('Seating preview', { exact: true }).waitFor({ state: 'visible' })
    const shell = fixture.locator('[data-genui-visual] > iframe')
    await shell.waitFor({ state: 'attached' })
    const inner = shell.contentFrame().locator('iframe')
    await inner.waitFor({ state: 'attached' })
    const content = inner.contentFrame()
    await content.locator('input[type="range"]').waitFor({ state: 'attached' })
    await content.getByRole('slider', { name: 'Seat size' }).press('End')
    assert.equal(await content.locator('circle').getAttribute('r'), '20')
    assert.equal(await fixture.locator('p').textContent(), suffix)
    assert.equal(await fixture.locator('[data-genui-visual] input').count(), 0)
  } catch (error) {
    if (blockedDirectives.size) console.error('Blocked browser policy directives:', [...blockedDirectives].join(', '))
    const [frame] = await fixture.locator('[data-genui-visual] > iframe').elementHandles()
    if (frame) {
      const shell = await frame.contentFrame()
      for (const child of shell?.childFrames() ?? []) {
        const state = await child.evaluate(() => ({
          protocol: location.protocol, scripts: document.scripts.length, inputs: document.querySelectorAll('input').length,
        })).catch(() => 'detached')
        console.error('Visual document at failure:', state)
      }
    }
    throw error
  } finally {
    page.off('console', observePolicy)
    await fixture.evaluate(row => row.remove())
  }
}
