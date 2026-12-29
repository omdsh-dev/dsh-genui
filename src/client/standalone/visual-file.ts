// Standalone visuals use the embedded copy. Keep the live plugin route out
// of the export even if a caller tries to request a missing file.

export class VisualFileError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'VisualFileError'
  }
}

/** Kept for API parity; standalone visuals must be inline fragments. */
export function visualFileUrl(file: string): string {
  return file
}

/** File-backed fragments cannot be fetched from an offline export. */
export async function fetchVisualFile(file: string): Promise<string> {
  // status 0 = offline export: the renderer shows the friendly offline notice.
  throw new VisualFileError(0, `${file} is not included in standalone export`)
}
