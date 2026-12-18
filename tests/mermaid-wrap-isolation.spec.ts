import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 宿主 Markdown 容器上的 `overflow-wrap: anywhere` 会继承进 Mermaid 的
 * HTML 标签（foreignObject 内的 div/span）：Mermaid 按 200px 测量成单行，
 * 浏览器挂到宿主后却二次折行，超出 foreignObject 高度的第二行被裁掉，
 * 长标识符只剩前半截（如 `cx_change_status_and_rescore_flo`）。
 * 卡片根容器 `.host` 与放大舞台 `.surface` 必须隔断这条继承。
 */
const css = (): string => readFileSync(join(process.cwd(), 'src/client/blocks/mermaid-zoom.module.css'), 'utf8')

describe('Mermaid label wrap isolation', () => {
  it('resets inherited wrapping on the card host and the preview surface', () => {
    const source = css()
    const rule = /\.host,\s*\.surface\s*\{([^}]*)\}/.exec(source)
    expect(rule, 'card/surface wrap isolation rule must exist').not.toBeNull()
    expect(rule![1]).toMatch(/overflow-wrap:\s*normal/)
    expect(rule![1]).toMatch(/word-break:\s*normal/)
  })
})
