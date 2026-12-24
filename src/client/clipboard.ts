import { writeClipboard } from './primitive-adapter.ts'

/**
 * Copy plain text to the system clipboard, falling back to a hidden textarea
 * when the async Clipboard API is unavailable or rejects.
 */
export async function writeCopyText(text: string): Promise<boolean> {
  /* oxlint-disable-next-line typescript/no-unnecessary-condition */
  const hasAsyncClipboard = typeof navigator.clipboard?.writeText === 'function'
  const accepted = await writeClipboard(text)
  if (accepted || !hasAsyncClipboard) return accepted

  /* oxlint-disable typescript/no-deprecated */
  const exec = typeof document.execCommand === 'function'
    ? document.execCommand.bind(document)
    : undefined
  if (exec === undefined) return false
  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.left = '-9999px'
  document.body.appendChild(el)
  el.select()
  try {
    return exec('copy')
  } catch {
    return false
  } finally {
    el.remove()
  }
  /* oxlint-enable typescript/no-deprecated */
}
