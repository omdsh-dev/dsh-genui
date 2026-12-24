/** Shared by the inlined CSS modules in the client and portable runtime. */
export function registerStyle(file: string, css: string): void {
  if (typeof document === 'undefined') return
  const plugin = '@changfenhuang/dsh-genui'
  const id = `${plugin}/${file}`
  if (document.querySelector(`style[data-plugin-css=${JSON.stringify(id)}]`)) return
  const tag = document.createElement('style')
  tag.dataset.plugin = plugin
  tag.dataset.pluginCss = id
  tag.textContent = css
  document.head.appendChild(tag)
}
