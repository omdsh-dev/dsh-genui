import type { AssistantBlock, ChatNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { normalizeFenceLanguage } from '../shared/fence-language.ts'

export interface SourceFence {
  lang: string | null
  value: string
  openingLineComplete: boolean
}

const ASCII_ESCAPABLE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/
const THEMATIC_BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/

function isBlank(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    if (ch !== 32 && ch !== 9) return false
  }
  return true
}

/** Measure leading space/tab indentation in CommonMark 4-column tab stops. */
function leadingIndent(line: string, startCol = 0): { cols: number; index: number } {
  let cols = 0
  let index = 0
  while (index < line.length) {
    const ch = line.charCodeAt(index)
    if (ch === 32) {
      cols += 1
      index += 1
    } else if (ch === 9) {
      cols += 4 - ((startCol + cols) % 4)
      index += 1
    } else {
      break
    }
  }
  return { cols, index }
}

/** Strip up to `maxCols` columns of leading indentation, preserving partial tab remainder as spaces. */
function stripIndentCols(line: string, maxCols: number, startCol = 0): string {
  if (maxCols <= 0) return line
  let removed = 0
  let index = 0
  while (index < line.length && removed < maxCols) {
    const ch = line.charCodeAt(index)
    if (ch === 32) {
      removed += 1
      index += 1
    } else if (ch === 9) {
      const step = 4 - ((startCol + removed) % 4)
      if (removed + step <= maxCols) {
        removed += step
        index += 1
      } else {
        const remainingSpaces = removed + step - maxCols
        return ' '.repeat(remainingSpaces) + line.slice(index + 1)
      }
    } else {
      break
    }
  }
  return line.slice(index)
}

/** Strip leading CommonMark blockquote markers (`>` with 0–3 leading spaces and optional trailing space). */
function stripBlockquotes(line: string, limit = Infinity): { depth: number; rest: string; col: number } {
  let rest = line
  let depth = 0
  let col = 0
  while (depth < limit) {
    const indent = leadingIndent(rest, col)
    if (indent.cols > 3 || rest.charCodeAt(indent.index) !== 62 /* '>' */) break
    depth += 1
    col += indent.cols + 1
    const after = indent.index + 1
    const next = rest.charCodeAt(after)
    if (next === 32) {
      rest = rest.slice(after + 1)
      col += 1
    } else if (next === 9) {
      const step = 4 - (col % 4)
      rest = ' '.repeat(step - 1) + rest.slice(after + 1)
      col += 1
    } else {
      rest = rest.slice(after)
    }
  }
  return { depth, rest, col }
}

interface ParsedFenceOpen {
  readonly markerChar: '`' | '~'
  readonly markerLen: number
  readonly indent: number
  readonly lang: string | null
}

/** Match a CommonMark fenced code block opening line (0–3 leading spaces, >=3 backticks or tildes). */
function matchFenceOpen(line: string, startCol: number): ParsedFenceOpen | null {
  const indent = leadingIndent(line, startCol)
  if (indent.cols > 3) return null
  const first = line[indent.index]
  if (first !== '`' && first !== '~') return null
  let pos = indent.index
  while (pos < line.length && line[pos] === first) pos += 1
  const markerLen = pos - indent.index
  if (markerLen < 3) return null
  const info = line.slice(pos)
  // CommonMark: backtick fence info string cannot contain backticks.
  if (first === '`' && info.includes('`')) return null
  const trimmed = info.trim()
  if (trimmed === '') return { markerChar: first, markerLen, indent: indent.cols, lang: null }
  let spaceIdx = -1
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed.charCodeAt(i)
    if (ch === 32 || ch === 9) {
      spaceIdx = i
      break
    }
  }
  const rawToken = spaceIdx >= 0 ? trimmed.slice(0, spaceIdx) : trimmed
  const unescaped = rawToken.includes('\\') ? rawToken.replace(ASCII_ESCAPABLE, '$1') : rawToken
  return {
    markerChar: first,
    markerLen,
    indent: indent.cols,
    lang: normalizeFenceLanguage(unescaped),
  }
}

/** Match a CommonMark fenced code block closing line. */
function isFenceClose(line: string, startCol: number, markerChar: '`' | '~', markerLen: number): boolean {
  const indent = leadingIndent(line, startCol)
  if (indent.cols > 3) return false
  let pos = indent.index
  while (pos < line.length && line[pos] === markerChar) pos += 1
  if (pos - indent.index < markerLen) return false
  return isBlank(line.slice(pos))
}

/** Match an unordered or ordered CommonMark list item marker at the start of a line. */
function matchListMarker(line: string, startCol: number, inParagraph: boolean): { contentIndent: number; rest: string; restCol: number } | null {
  const indent = leadingIndent(line, startCol)
  if (indent.cols > 3) return null
  const slice = line.slice(indent.index)
  if (slice.length === 0) return null
  if (THEMATIC_BREAK.test(slice)) return null

  let markerLen = 0
  let orderedStart = -1
  const ch = slice.charCodeAt(0)
  if (ch === 45 /* '-' */ || ch === 42 /* '*' */ || ch === 43 /* '+' */) {
    markerLen = 1
  } else if (ch >= 48 /* '0' */ && ch <= 57 /* '9' */) {
    let digits = 0
    while (digits < slice.length && digits < 9) {
      const code = slice.charCodeAt(digits)
      if (code < 48 || code > 57) break
      digits += 1
    }
    if (digits > 0 && (slice.charCodeAt(digits) === 46 /* '.' */ || slice.charCodeAt(digits) === 41 /* ')' */)) {
      orderedStart = Number(slice.slice(0, digits))
      markerLen = digits + 1
    }
  }
  if (markerLen === 0) return null

  const afterMarker = slice.slice(markerLen)
  const markerEndCol = startCol + indent.cols + markerLen
  if (afterMarker.length === 0) {
    if (inParagraph) return null
    return { contentIndent: indent.cols + markerLen + 1, rest: '', restCol: markerEndCol + 1 }
  }
  const nextCh = afterMarker.charCodeAt(0)
  if (nextCh !== 32 && nextCh !== 9) return null
  if (inParagraph && orderedStart !== -1 && orderedStart !== 1) return null

  const afterIndent = leadingIndent(afterMarker, markerEndCol)
  const restAfter = afterMarker.slice(afterIndent.index)
  if (restAfter.length === 0) {
    if (inParagraph) return null
    return { contentIndent: indent.cols + markerLen + 1, rest: '', restCol: markerEndCol + 1 }
  }
  // CommonMark: >4 spaces after marker means indented code block inside list item; content indent is marker + 1.
  if (afterIndent.cols > 4) {
    return {
      contentIndent: indent.cols + markerLen + 1,
      rest: stripIndentCols(afterMarker, 1, markerEndCol),
      restCol: markerEndCol + 1,
    }
  }
  return {
    contentIndent: indent.cols + markerLen + afterIndent.cols,
    rest: restAfter,
    restCol: markerEndCol + afterIndent.cols,
  }
}

/** Raw HTML blocks consume their own lines, including apparent code fences. */
function htmlBlockEnd(line: string): RegExp | undefined {
  if (!/^ {0,3}</.test(line)) return undefined
  const start = line.trimStart()
  if (start.startsWith('<!--')) return /-->/
  if (start.startsWith('<?')) return /\?>/
  if (start.startsWith('<![CDATA[')) return /\]\]>/
  if (/^<![a-z]/i.test(start)) return />/
  if (/^<(?:pre|script|style|textarea)(?:[ \t>]|$)/i.test(start)) return /<\/(?:pre|script|style|textarea)>/i
  return undefined
}

interface OpenFence {
  readonly markerChar: '`' | '~'
  readonly markerLen: number
  readonly indent: number
  readonly quoteDepth: number
  readonly listIndent: number
  readonly lang: string | null
  readonly openingLineComplete: boolean
  readonly bodyLines: string[]
}

interface OpenIndented {
  readonly quoteDepth: number
  readonly listIndent: number
  readonly openingLineComplete: boolean
  readonly bodyLines: string[]
}

/**
 * 按 Markdown 文档顺序读取所有代码围栏。
 *
 * 使用零依赖的轻量级 CommonMark 行扫描器（支持围栏代码块、嵌套引用块、
 * 列表内围栏与顶层缩进代码块），避免客户端首包静态引入完整 mdast/micromark。
 *
 * @param markdown - assistant text block 中的 Markdown 内容
 * @returns Markdown 文档中的代码围栏
 */
export function sourceFencesOf(markdown: string): SourceFence[] {
  const fences: SourceFence[] = []
  let openFence: OpenFence | null = null
  let openIndented: OpenIndented | null = null
  let html: { end: RegExp; quoteDepth: number; listIndent: number } | undefined
  let inParagraph = false
  let prevQuoteDepth = 0
  let listIndents: number[] = []

  const flushFence = (): void => {
    if (openFence === null) return
    fences.push({
      lang: openFence.lang,
      value: openFence.bodyLines.join('\n'),
      openingLineComplete: openFence.openingLineComplete,
    })
    openFence = null
    inParagraph = false
  }

  const flushIndented = (): void => {
    if (openIndented === null) return
    const lines = openIndented.bodyLines
    while (lines.length > 0 && isBlank(lines[lines.length - 1]!)) lines.pop()
    fences.push({
      lang: null,
      value: lines.join('\n'),
      openingLineComplete: openIndented.openingLineComplete,
    })
    openIndented = null
    inParagraph = false
  }

  let pos = 0
  const len = markdown.length
  while (pos <= len) {
    if (pos === len) break
    const nl = markdown.indexOf('\n', pos)
    const hasNewline = nl >= 0
    let lineEnd = hasNewline ? nl : len
    if (lineEnd > pos && markdown.charCodeAt(lineEnd - 1) === 13 /* '\r' */) {
      lineEnd -= 1
    }
    const rawLine = markdown.slice(pos, lineEnd)
    pos = hasNewline ? nl + 1 : len

    // Inside a literal block only the opening container's markers are syntax.
    // An extra ">" in a code sample must never turn into a closing fence.
    const { depth: quoteDepth, rest: afterQuote, col: quoteCol } = stripBlockquotes(rawLine, openFence?.quoteDepth ?? html?.quoteDepth)
    if (html !== undefined) {
      if (quoteDepth === html.quoteDepth && (isBlank(afterQuote) || leadingIndent(afterQuote, quoteCol).cols >= html.listIndent)) {
        if (html.end.test(afterQuote)) html = undefined
        continue
      }
      html = undefined
    }

    // 1. Continue or close an open fenced code block.
    if (openFence !== null) {
      if (quoteDepth < openFence.quoteDepth) {
        flushFence()
      } else {
        let content = afterQuote
        let contentCol = quoteCol
        let containerBroken = false
        if (openFence.listIndent > 0 && !isBlank(content)) {
          const ind = leadingIndent(content, contentCol)
          if (ind.cols < openFence.listIndent) {
            containerBroken = true
          } else {
            content = stripIndentCols(content, openFence.listIndent, contentCol)
            contentCol += openFence.listIndent
          }
        } else if (openFence.listIndent > 0) {
          content = stripIndentCols(content, openFence.listIndent, contentCol)
          contentCol += openFence.listIndent
        }

        if (containerBroken) {
          flushFence()
        } else if (isFenceClose(content, contentCol, openFence.markerChar, openFence.markerLen)) {
          flushFence()
          continue
        } else {
          openFence.bodyLines.push(stripIndentCols(content, openFence.indent, contentCol))
          continue
        }
      }
    }

    // 2. Continue or close an open indented code block.
    if (openIndented !== null) {
      if (quoteDepth < openIndented.quoteDepth) {
        flushIndented()
      } else {
        const content = openIndented.listIndent > 0
          ? stripIndentCols(afterQuote, openIndented.listIndent, quoteCol)
          : afterQuote
        const contentCol = quoteCol + openIndented.listIndent
        if (isBlank(content)) {
          openIndented.bodyLines.push(stripIndentCols(content, 4, contentCol))
          continue
        }
        const ind = leadingIndent(content, contentCol)
        if (ind.cols >= 4) {
          openIndented.bodyLines.push(stripIndentCols(content, 4, contentCol))
          continue
        }
        flushIndented()
      }
    }

    if (quoteDepth !== prevQuoteDepth) {
      inParagraph = false
      listIndents = []
      prevQuoteDepth = quoteDepth
    }

    // 3. Blank line resets paragraph state.
    if (isBlank(afterQuote)) {
      inParagraph = false
      continue
    }

    // 4. Maintain active list container indentation.
    let line = afterQuote
    let col = quoteCol
    let activeListIndent = 0
    while (listIndents.length > 0) {
      const top = listIndents[listIndents.length - 1]!
      const ind = leadingIndent(line, col)
      if (ind.cols >= top) {
        line = stripIndentCols(line, top, col)
        col += top
        activeListIndent += top
        break
      }
      listIndents.pop()
    }

    // Consume nested list markers on this line (e.g. `- ```ts`).
    while (true) {
      const listMatch = matchListMarker(line, col, inParagraph)
      if (listMatch === null) break
      listIndents.push(listMatch.contentIndent)
      activeListIndent += listMatch.contentIndent
      line = listMatch.rest
      col = listMatch.restCol
      inParagraph = false
      if (line.length === 0) break
    }
    if (isBlank(line)) {
      inParagraph = false
      continue
    }

    const end = htmlBlockEnd(line)
    if (end !== undefined) {
      if (!end.test(line)) html = { end, quoteDepth, listIndent: activeListIndent }
      inParagraph = false
      continue
    }

    // 5. Try opening a fenced code block.
    const fenceOpen = matchFenceOpen(line, col)
    if (fenceOpen !== null) {
      openFence = {
        markerChar: fenceOpen.markerChar,
        markerLen: fenceOpen.markerLen,
        indent: fenceOpen.indent,
        quoteDepth,
        listIndent: activeListIndent,
        lang: fenceOpen.lang,
        openingLineComplete: hasNewline,
        bodyLines: [],
      }
      inParagraph = false
      continue
    }

    // 6. Try opening an indented code block (cannot interrupt a paragraph).
    const lineIndent = leadingIndent(line, col)
    if (!inParagraph && lineIndent.cols >= 4) {
      openIndented = {
        quoteDepth,
        listIndent: activeListIndent,
        openingLineComplete: hasNewline,
        bodyLines: [stripIndentCols(line, 4, col)],
      }
      continue
    }

    // 7. Track block-level elements that do not leave a paragraph open.
    const trimmedStart = line.slice(lineIndent.index)
    if (lineIndent.cols <= 3 && (ATX_HEADING.test(trimmedStart) || THEMATIC_BREAK.test(trimmedStart))) {
      inParagraph = false
    } else {
      inParagraph = true
    }
  }

  flushFence()
  flushIndented()
  return fences
}

/**
 * 只从 assistant 的 text blocks 中读取代码围栏。
 *
 * @param blocks - ChatSnapshot 提供的 assistant 内容块
 * @returns 按内容块顺序排列的代码围栏
 */
export function sourceFencesOfAssistant(blocks: readonly AssistantBlock[]): SourceFence[] {
  const fences: SourceFence[] = []
  for (const block of blocks) {
    if (block.kind === 'text') fences.push(...sourceFencesOf(block.text))
  }
  return fences
}

/**
 * 根据 assistant node key 和围栏序号读取公开 ChatSnapshot 中的 language。
 *
 * @param chat - 当前会话的 ChatSnapshot
 * @param nodeKey - DOM assistant row 对应的 Chat node key
 * @param index - assistant row 内从零开始的宿主代码块序号
 * @returns 规范化后的 language；null 表示围栏没有 language，undefined 表示 source 不可用
 */
export function sourceLanguageAt(chat: ChatSnapshot | undefined, nodeKey: string, index: number): string | null | undefined {
  const node = chat?.nodes.get(nodeKey)
  if (node?.kind !== 'assistant-step') return undefined
  const assistantNode = node as ChatNode<'assistant-step'>
  const fence = sourceFencesOfAssistant(assistantNode.data.blocks)[index]
  return fence?.lang
}
