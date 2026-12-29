/**
 * File-backed visual loader. The fragment lives in the plugin's visual
 * directory on the Host; the browser reads it through the plugin's own route
 * and hands the text to the same sandboxed srcdoc renderer as inline visuals.
 */

import { genuiUrl } from './base-url.ts'
import { isVisualFileName, isVisualSrc, MAX_VISUAL_FILE_BYTES, VISUAL_ROUTE_PATH } from '../shared/visual.ts'

export class VisualFileError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'VisualFileError'
  }
}

/** URL of one visual fragment on the plugin's Host route. */
export function visualFileUrl(file: string): string {
  return genuiUrl(`${VISUAL_ROUTE_PATH}/${encodeURIComponent(file)}`)
}

/** Fetch one fragment, never from an HTTP cache: the model may rewrite the file between turns. */
export async function fetchVisualFile(file: string, signal?: AbortSignal, hostFile = false): Promise<string> {
  if (hostFile ? !isVisualSrc(file) : !isVisualFileName(file)) throw new VisualFileError(400, 'invalid visual source')
  const response = await fetch(hostFile ? file : visualFileUrl(file), {
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  })
  if (!response.ok) throw new VisualFileError(response.status, `HTTP ${response.status}`)
  if (hostFile && response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'text/html') {
    throw new VisualFileError(415, 'expected an HTML file')
  }
  const text = await response.text()
  if (!text.trim()) throw new VisualFileError(422, 'empty visual')
  if (new TextEncoder().encode(text).byteLength > MAX_VISUAL_FILE_BYTES) throw new VisualFileError(413, 'fragment exceeds the size limit')
  return text
}
