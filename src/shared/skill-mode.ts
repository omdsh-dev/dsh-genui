/** Bundled skill variants selectable from configuration. */
export const SKILL_MODES = ['full', 'compact'] as const

export type SkillMode = (typeof SKILL_MODES)[number]

/** Load the full bundled reference by default; existing installations keep the same behavior. */
export const DEFAULT_SKILL_MODE: SkillMode = 'full'
