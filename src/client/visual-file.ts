/**
 * File-backed visual loader. The fragment lives in the plugin's visual
 * directory on the Host; the browser reads it through the plugin's own route
 * and hands the text to the same sandboxed srcdoc renderer as inline visuals.
 */

import { genuiUrl } from './base-url.ts'
import { MAX_VISUAL_FILE_BYTES, VISUAL_ROUTE_PATH } from '../shared/visual.ts'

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
export async function fetchVisualFile(file: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(visualFileUrl(file), {
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  })
  if (!response.ok) throw new VisualFileError(response.status, `HTTP ${response.status}`)
  const text = await response.text()
  if (text.length > MAX_VISUAL_FILE_BYTES) throw new VisualFileError(413, 'fragment exceeds the size limit')
  return text
}
