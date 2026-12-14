import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Exercise the installed DOM renderer; no model calls or real user content. */
export async function runFenceContentBrowserChecks({ page, artifactsDir }) {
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
    row.style.cssText = 'padding:20px;max-width:720px;background:white;color:black;--dsw-alias-label-primary:#17181a'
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
    // Component tails get their own actionable alert, outside the host's
    // copyable code. No partial card or second component is executed (#488).
    const joined = spec + ',{"type":"callout","content":"Second component"}'
    await raw.evaluate((pre, value) => { pre.textContent = value }, joined)
    const alert = fixture.locator('[role=alert]').filter({ hasText: 'items' })
    await alert.waitFor({ state: 'visible' })
    assert.equal(await raw.textContent(), joined)
    assert.ok(await alert.evaluate(node => node.closest('.md-code-block') === null))
    assert.equal(await alert.evaluate(node => getComputedStyle(node).color), 'rgb(23, 24, 26)')
    assert.equal(await fixture.locator('[data-genui]').count(), 0)
    await fixture.screenshot({ path: join(artifactsDir, 'fence-extra-components.png') })
    const lightStyle = await fixture.evaluate(row => row.style.cssText)
    await fixture.evaluate(row => {
      row.style.background = '#151619'
      row.style.color = '#f4f5f6'
      row.style.setProperty('--dsw-alias-label-primary', '#f4f5f6')
    })
    assert.equal(await alert.evaluate(node => getComputedStyle(node).color), 'rgb(244, 245, 246)')
    await fixture.screenshot({ path: join(artifactsDir, 'fence-extra-components-dark.png') })
    await fixture.evaluate((row, css) => { row.style.cssText = css }, lightStyle)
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
  } finally {
    await fixture.evaluate(row => row.remove())
  }
}
