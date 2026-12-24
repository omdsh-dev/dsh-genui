// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { registerStyle } from '../src/client/register-style.ts'

it('keeps the original plugin identity, insertion order and one tag per module across mounts', () => {
  const files = ['FirstFixture.module.css', 'OtherFixture.module.css']
  const selector = 'style[data-plugin-css$="Fixture.module.css"]'
  try {
    registerStyle(files[0]!, '.first{}')
    registerStyle(files[1]!, '.other{}')
    registerStyle(files[0]!, '.duplicate{}')
    const styles = [...document.querySelectorAll<HTMLStyleElement>(selector)]
    expect(styles.map(tag => tag.dataset.pluginCss)).toEqual(files.map(name => `@changfenhuang/dsh-genui/${name}`))
    expect(styles.map(tag => tag.textContent)).toEqual(['.first{}', '.other{}'])
    expect(styles.every(tag => tag.dataset.plugin === '@changfenhuang/dsh-genui')).toBe(true)
  } finally {
    document.querySelectorAll(selector).forEach(node => node.remove())
  }
})
