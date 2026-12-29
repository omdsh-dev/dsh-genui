import { GenuiExportError, type GenuiArtifactV1 } from './types.ts'
import { serializeGenuiArtifact } from './json.ts'
import { buildStandaloneHtml } from './html.ts'
import { parseGenuiArtifact } from './parse.ts'

interface DownloadOptions {
  includeVisualState?: boolean
}

/** A custom visual can store arbitrary JSON under innocuous keys. Only
 * include its sanitized state when the user requested it for this file. */
function forDownload(artifact: GenuiArtifactV1, options?: DownloadOptions): GenuiArtifactV1 {
  if (!artifact.state?.visualStates) return artifact
  if (options?.includeVisualState) {
    const sanitized = parseGenuiArtifact(artifact)
    if (!sanitized) throw new GenuiExportError('artifact-invalid', 'invalid GenUI artifact')
    return sanitized
  }
  const { visualStates: _local, ...state } = artifact.state
  return { ...artifact, state }
}

/** 过滤文件名中的路径符号、控制字符和危险标点。 */
export function sanitizeArtifactFilename(title: string | undefined, extension: '.html' | '.genui.json'): string {
  const base = (title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 120).replace(/[. ]+$/g, '')
  return `${base || 'genui'}${extension}`
}

/** 触发浏览器下载并释放临时地址。 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** 下载规范化 GenUI JSON artifact。 */
export function downloadGenuiArtifactJson(artifact: GenuiArtifactV1, filenameTitle?: string, options?: DownloadOptions): void {
  try {
    downloadBlob(
      new Blob([serializeGenuiArtifact(forDownload(artifact, options))], { type: 'application/json;charset=utf-8' }),
      sanitizeArtifactFilename(filenameTitle ?? artifact.spec.title, '.genui.json'),
    )
  } catch (error) {
    throw new GenuiExportError('download-failed', error instanceof Error ? error.message : 'artifact download failed')
  }
}

/** 生成并下载独立 HTML。 */
export async function downloadGenuiArtifactHtml(artifact: GenuiArtifactV1, filenameTitle?: string, options?: DownloadOptions): Promise<void> {
  try {
    const html = await buildStandaloneHtml(forDownload(artifact, options))
    downloadBlob(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      sanitizeArtifactFilename(filenameTitle ?? artifact.spec.title, '.html'),
    )
  } catch (error) {
    if (error instanceof GenuiExportError) throw error
    throw new GenuiExportError('download-failed', error instanceof Error ? error.message : 'artifact download failed')
  }
}
