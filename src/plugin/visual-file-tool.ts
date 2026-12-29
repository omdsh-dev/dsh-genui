/**
 * The `write_visual_file` model tool: saves one file-backed visual fragment
 * under an immutable, content-versioned name and returns the exact file to put
 * in the `visual` fence. Because each save of changed content gets a new file,
 * older messages keep rendering the content they originally referenced.
 */

import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { GenericCallView, GenericResultView, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { MAX_VISUAL_FILE_BYTES } from '../shared/visual.ts'
import { saveVisualFragment } from './visual-file-store.ts'

const WRITE_VISUAL_FILE_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    name: {
      type: 'string',
      description: 'Optional short ASCII base name for the file (letters, digits, . _ -); folders are ignored. A content hash is appended automatically.',
    },
    content: {
      type: 'string',
      description: 'The complete self-contained HTML fragment (no doctype, html, head or body tags; inline CSS/SVG/JS only; at most 1 MB).',
    },
  },
  required: ['content'],
  additionalProperties: false,
}

const WRITE_VISUAL_FILE_DESCRIPTION =
  'Write one self-contained HTML fragment for a file-backed GenUI visual. Use this in visual file mode, then reference the returned immutable file name in the dsh-ui visual node. '
  + 'Every changed fragment gets a new content-versioned file, so older messages keep their original visual; never reuse an older file name for changed content. '
  + 'The fragment must have no doctype/html/head/body wrapper and cannot make network requests.'

function lineError(error: string): string {
  return ['[genui-visual-file]', 'status=invalid', `error=${error}`, 'next=fix_content_or_fallback_to_inline_visual'].join('\n')
}

/** Build the versioned file writer tool; `getDir` reads the live configured directory. */
export function createWriteVisualFileTool(getDir: () => string): ToolDefinition {
  return {
    name: 'write_visual_file',
    description: WRITE_VISUAL_FILE_DESCRIPTION,
    parameters: WRITE_VISUAL_FILE_PARAMETERS,
    output: {
      schema: { type: 'string', description: 'Protocol result containing the immutable visual file name to reference.' },
      render(_args: unknown, value: JsonValue) {
        return [{ type: 'text', text: String(value) }]
      },
    },
    async execute(args: unknown): Promise<JsonValue> {
      const record = typeof args === 'object' && args !== null && !Array.isArray(args)
        ? args as Record<string, unknown>
        : undefined
      if (record === undefined) return lineError('missing_arguments')
      const content = record.content
      if (typeof content !== 'string' || content.trim() === '') return lineError('missing_content')
      if (Buffer.byteLength(content, 'utf8') > MAX_VISUAL_FILE_BYTES) {
        return lineError(`content_too_large (max ${MAX_VISUAL_FILE_BYTES} bytes)`)
      }
      const name = typeof record.name === 'string' ? record.name : undefined
      try {
        const saved = await saveVisualFragment(getDir(), content, name)
        return [
          '[genui-visual-file]',
          'status=saved',
          `file=${saved.file}`,
          `bytes=${saved.bytes}`,
          'next=Reference this exact file in the visual node; each changed fragment gets its own immutable version.',
        ].join('\n')
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        if (/not writable|outside the visual directory|ENOENT|EACCES|EPERM/iu.test(message)) {
          return ['[genui-visual-file]', 'status=unavailable', `error=${message}`, 'next=fallback_to_inline_visual'].join('\n')
        }
        return lineError(message.replace(/\s+/gu, '_'))
      }
    },
    presentCall(): GenericCallView | undefined {
      return { card: 'generic', title: '写入文件型 visual', kind: 'other' }
    },
    presentResult(): GenericResultView | undefined {
      return { card: 'generic', title: '写入文件型 visual' }
    },
  }
}
