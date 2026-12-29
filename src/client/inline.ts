/** Shared rich text for GenUI labels and content. Data values stay unchanged. */
import { createElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import css from './GenuiBlock.module.css'
import { classifyLinkTarget } from './file-link.ts'
import { FileLink } from './file-link-context.tsx'
import { ensureKatex, onKatexLoaded, resolveKatex, type KatexAssetApi } from './katex-lazy.ts'
import { FENCE_MARKER, hasInlineMarkup, hasInlineMath, INLINE } from './inline-math.ts'

export { hasInlineMarkup, hasInlineMath }

/** KaTeX owns this span's children; React owns the span and its lifecycle.
 * The host's ui-primitives already supplies KaTeX CSS/fonts, including embeds. */
function InlineMath({ source, display }: { source: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [engine, setEngine] = useState<KatexAssetApi | undefined>(() => resolveKatex())
  useEffect(() => {
    if (engine !== undefined) return
    const ready = resolveKatex()
    if (ready !== undefined) {
      setEngine(ready)
      return
    }
    const unsub = onKatexLoaded(() => {
      const loaded = resolveKatex()
      if (loaded !== undefined) setEngine(loaded)
    })
    void ensureKatex()
    return unsub
  }, [engine])
  useLayoutEffect(() => {
    if (ref.current === null || engine === undefined) return
    engine.render(source, ref.current, {
      displayMode: display, throwOnError: false, trust: false,
      maxExpand: 1000, maxSize: 20, output: 'htmlAndMathml',
    })
  }, [engine, source, display])
  return createElement('span', { ref, className: css.inlineMath }, engine === undefined ? source : null)
}

// Code is literal. TeX tokens are opaque to emphasis/link parsing; the other
// rich-text tokens recurse so **$x$** and ==\\(x\\)== work without nested DOM roots.
// A real newline in the string stays a REAL newline in the DOM — not a `<br>`.
// A `<br>` paints a visual break but contributes nothing to `textContent`, so
// selecting and copying a multi-line cell yielded one run-on line: a pasted
// `python - <<'PY' … PY` heredoc lost its line structure and could no longer
// run. Real newlines survive both the paint and the copy path; containers that
// can carry them declare `white-space: pre-line` (prose) or `pre-wrap` (code).
// No HTML parsing happens here, only the model's `\n`.
/** Render safe phrasing content, usable in headings, buttons and labels too. */
export function renderInline(text: string, allowLinks: boolean | 'file' = true, depth = 0): ReactNode {
  if (typeof text !== 'string' || text === '' || !hasInlineMarkup(text) || depth >= 8) return text
  const segments: ReactNode[] = []
  let fenceEnd = 0
  for (const opening of text.matchAll(FENCE_MARKER)) {
    const openingStart = opening.index ?? 0
    if (openingStart < fenceEnd) continue
    const marker = opening[0]
    const contentStart = openingStart + marker.length
    let closingEnd: number | undefined
    for (const candidate of text.slice(contentStart).matchAll(FENCE_MARKER)) {
      if (candidate[0][0] === marker[0] && candidate[0].length >= marker.length) {
        closingEnd = contentStart + (candidate.index ?? 0) + candidate[0].length
        break
      }
    }
    if (openingStart > fenceEnd) segments.push(renderInline(text.slice(fenceEnd, openingStart), allowLinks, depth))
    // 围栏及其中的代码、换行和行内标记都保持原文。
    fenceEnd = closingEnd ?? text.length
    segments.push(text.slice(openingStart, fenceEnd))
    if (closingEnd === undefined) break
  }
  if (segments.length > 0) {
    if (fenceEnd < text.length) segments.push(renderInline(text.slice(fenceEnd), allowLinks, depth))
    return segments
  }
  const out: ReactNode[] = []
  let last = 0
  let key = 0
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0
    const token = match[0]
    if (index > last) out.push(text.slice(last, index))
    if (token === '\n' || token === '\r\n') {
      // Keep the newline character itself: it is what `textContent`,
      // `Selection.toString()` and the clipboard carry. `pre-line`/`pre-wrap`
      // on the owning container turns it into a visible line break.
      out.push('\n')
    } else if (token.startsWith('`')) {
      out.push(createElement('code', { key: key++, className: css.inlineCode }, token.slice(1, -1)))
    } else if (token === '\\$' || token === '\\\\') {
      // Escaped markers: the regex consumed the backslash to keep the literal
      // character from opening math/emphasis, so render it without the escape.
      out.push(token.slice(1))
    } else if (token.startsWith('$') || token.startsWith('\\(') || token.startsWith('\\[')) {
      const display = token.startsWith('$$') || token.startsWith('\\[')
      const width = token.startsWith('$') && !display ? 1 : 2
      out.push(createElement(InlineMath, { key: key++, source: token.slice(width, -width), display }))
    } else if (token.startsWith('**') || token.startsWith('==')) {
      const bold = token.startsWith('**')
      out.push(createElement(bold ? 'strong' : 'mark', {
        key: key++, className: bold ? css.inlineStrong : css.inlineMark,
      }, renderInline(token.slice(2, -2), allowLinks, depth + 1)))
    } else {
      const parts = /^\[([^\]\n]+)\]\((<[^<>\r\n]+>|[^)\s<>]+)\)$/.exec(token)
      if (parts === null) {
        out.push(token)
      } else {
        const target = classifyLinkTarget(parts[2])
        const label = renderInline(parts[1]!, false, depth + 1)
        if (target.type === 'external' && allowLinks === true) {
          out.push(createElement('a', {
            key: key++, className: css.inlineLink, href: target.href, target: '_blank', rel: 'noreferrer noopener',
          }, label))
        } else if (target.type === 'file' && allowLinks !== false) {
          out.push(createElement(FileLink, {
            key: key++, path: target.file.path, label: parts[1]!,
            ...(target.file.line === undefined ? {} : { line: target.file.line }),
          }, label))
        } else {
          out.push(label)
        }
      }
    }
    last = index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out.length === 0 ? text : out
}
