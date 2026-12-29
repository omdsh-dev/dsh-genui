/** Pure fence-aware inline markup and TeX math detection (no React/CSS dependencies). */

export const INLINE = /(?<!`)`[^`\n]+`(?!`)|\\\\|\\\$|(?<![\\$])\$\$(?:\\.|[^\\])*?\$\$|\\\[(?:\\(?!\])[^]|[^\\])*?\\\]|\\\((?:\\(?!\))[^]|[^\\])*?\\\)|(?<![\\$])\$(?!\s|\$)(?:\\.|[^$\\\n])+(?<!\s)\$(?!\d|\$)|\*\*[\s\S]+?\*\*|==[\s\S]+?==|\[[^\]\n]+\]\((?:<[^<>\r\n]+>|[^)\s<>]+)\)|\r?\n/g
export const FENCE_MARKER = /`{3,}|~{3,}/g

export function hasInlineMarkup(text: string): boolean {
  return typeof text === 'string' && /[`*=$\\\n\r]|\[/.test(text)
}

/** Fence-aware check for TeX math tokens using the exact same rules as `renderInline`. */
export function hasInlineMath(text: string, depth = 0): boolean {
  if (typeof text !== 'string' || text === '' || depth >= 8) return false
  if (!text.includes('$') && !text.includes('\\')) return false
  let fenceEnd = 0
  let sawFence = false
  for (const opening of text.matchAll(FENCE_MARKER)) {
    const openingStart = opening.index ?? 0
    if (openingStart < fenceEnd) continue
    sawFence = true
    const marker = opening[0]
    const contentStart = openingStart + marker.length
    let closingEnd: number | undefined
    for (const candidate of text.slice(contentStart).matchAll(FENCE_MARKER)) {
      if (candidate[0][0] === marker[0] && candidate[0].length >= marker.length) {
        closingEnd = contentStart + (candidate.index ?? 0) + candidate[0].length
        break
      }
    }
    if (openingStart > fenceEnd && hasInlineMath(text.slice(fenceEnd, openingStart), depth)) return true
    fenceEnd = closingEnd ?? text.length
    if (closingEnd === undefined) break
  }
  if (sawFence) {
    return fenceEnd < text.length && hasInlineMath(text.slice(fenceEnd), depth)
  }
  for (const match of text.matchAll(INLINE)) {
    const token = match[0]
    if (token === '\n' || token === '\r\n' || token.startsWith('`') || token === '\\$' || token === '\\\\') continue
    if (token.startsWith('$') || token.startsWith('\\(') || token.startsWith('\\[')) return true
    if (token.startsWith('**') || token.startsWith('==')) {
      if (hasInlineMath(token.slice(2, -2), depth + 1)) return true
    } else {
      const parts = /^\[([^\]\n]+)\]\((<[^<>\r\n]+>|[^)\s<>]+)\)$/.exec(token)
      if (parts !== null && hasInlineMath(parts[1]!, depth + 1)) return true
    }
  }
  return false
}
