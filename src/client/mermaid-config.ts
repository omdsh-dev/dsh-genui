/**
 * Live Mermaid sizing for the renderer. Bound to the host's shared `genui`
 * config form by the settings install; hosts without `configForms` (and
 * standalone artifacts) keep the defaults.
 */
import { useSyncExternalStore } from 'react'
import { DEFAULT_MERMAID_SIZE, normalizeMermaidSize, type MermaidSizeConfig } from '../shared/mermaid-size.ts'

/** Structural view of the host's shared config form (see settings.tsx). */
export interface MermaidSizeSource {
  getSnapshot(): { value: Record<string, unknown> | undefined }
  subscribe(listener: () => void): () => void
}

let current: MermaidSizeConfig = DEFAULT_MERMAID_SIZE
const listeners = new Set<() => void>()

function sameSize(a: MermaidSizeConfig, b: MermaidSizeConfig): boolean {
  return a.mode === b.mode && a.height === b.height && a.overflow === b.overflow && a.maxWidth === b.maxWidth
}

/** Update the live sizing (tests and host binding); invalid input falls back to defaults. */
export function setMermaidSizeConfig(next: Partial<Record<keyof MermaidSizeConfig, unknown>> | undefined): void {
  const normalized = normalizeMermaidSize({
    mermaidHeightMode: next?.mode,
    mermaidHeight: next?.height,
    mermaidOverflow: next?.overflow,
    mermaidMaxWidth: next?.maxWidth,
  })
  if (sameSize(current, normalized)) return
  current = normalized
  for (const listener of listeners) listener()
}

/** Follow one host config form: every committed settings change reaches open cards. */
export function bindMermaidSizeConfig(source: MermaidSizeSource): () => void {
  const sync = (): void => { setMermaidSizeConfig(normalizeMermaidSize(source.getSnapshot().value)) }
  const unsubscribe = source.subscribe(sync)
  sync()
  return unsubscribe
}

/** Current sizing; re-renders the card when the host settings change. */
export function useMermaidSizeConfig(): MermaidSizeConfig {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener) },
    () => current,
    () => DEFAULT_MERMAID_SIZE,
  )
}
