/**
 * Shared Mermaid card size configuration. Host-trusted settings only: the
 * renderer never reads sizing from a model-authored spec.
 */
export const MERMAID_HEIGHT_MODES = ['auto', 'fixed'] as const
export type MermaidHeightMode = (typeof MERMAID_HEIGHT_MODES)[number]

export const MERMAID_OVERFLOW_MODES = ['scroll', 'scale'] as const
export type MermaidOverflowMode = (typeof MERMAID_OVERFLOW_MODES)[number]

export const DEFAULT_MERMAID_HEIGHT_MODE: MermaidHeightMode = 'auto'
export const DEFAULT_MERMAID_HEIGHT = 520
export const MIN_MERMAID_HEIGHT = 200
export const MAX_MERMAID_HEIGHT = 2000
export const DEFAULT_MERMAID_OVERFLOW: MermaidOverflowMode = 'scroll'
export const DEFAULT_MERMAID_MAX_WIDTH = 720
export const MIN_MERMAID_MAX_WIDTH = 240
export const MAX_MERMAID_MAX_WIDTH = 1600

/** Resolved display sizing for Mermaid cards. */
export interface MermaidSizeConfig {
  /** auto: the card wraps the whole diagram (no clipping/scrolling); fixed: viewport height. */
  readonly mode: MermaidHeightMode
  /** auto: maximum displayed height (scaled down to fit); fixed: viewport height. */
  readonly height: number
  /** fixed mode only: scroll inside the viewport or scale the whole diagram to fit. */
  readonly overflow: MermaidOverflowMode
  /** Maximum displayed width; narrower diagrams keep their natural size. */
  readonly maxWidth: number
}

export const DEFAULT_MERMAID_SIZE: MermaidSizeConfig = {
  mode: DEFAULT_MERMAID_HEIGHT_MODE,
  height: DEFAULT_MERMAID_HEIGHT,
  overflow: DEFAULT_MERMAID_OVERFLOW,
  maxWidth: DEFAULT_MERMAID_MAX_WIDTH,
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

/** Normalize raw settings/config values; invalid or missing values fall back to defaults. */
export function normalizeMermaidSize(raw: Record<string, unknown> | undefined): MermaidSizeConfig {
  const mode = (MERMAID_HEIGHT_MODES as readonly unknown[]).includes(raw?.mermaidHeightMode)
    ? raw!.mermaidHeightMode as MermaidHeightMode
    : DEFAULT_MERMAID_HEIGHT_MODE
  const overflow = (MERMAID_OVERFLOW_MODES as readonly unknown[]).includes(raw?.mermaidOverflow)
    ? raw!.mermaidOverflow as MermaidOverflowMode
    : DEFAULT_MERMAID_OVERFLOW
  return {
    mode,
    height: inRange(raw?.mermaidHeight, MIN_MERMAID_HEIGHT, MAX_MERMAID_HEIGHT)
      ? Math.round(raw!.mermaidHeight as number)
      : DEFAULT_MERMAID_HEIGHT,
    overflow,
    maxWidth: inRange(raw?.mermaidMaxWidth, MIN_MERMAID_MAX_WIDTH, MAX_MERMAID_MAX_WIDTH)
      ? Math.round(raw!.mermaidMaxWidth as number)
      : DEFAULT_MERMAID_MAX_WIDTH,
  }
}

/** Validation for editable settings drafts (invalid values block saving). */
export function isValidMermaidSize(value: Pick<MermaidSizeConfig, 'height' | 'maxWidth'>): boolean {
  return inRange(value.height, MIN_MERMAID_HEIGHT, MAX_MERMAID_HEIGHT)
    && inRange(value.maxWidth, MIN_MERMAID_MAX_WIDTH, MAX_MERMAID_MAX_WIDTH)
}
