/** Runtime metadata shared by GenUI normalization and diagnostics. */

export type ComponentFieldKind =
  | 'string'
  | 'string-or-null'
  | 'number'
  | 'boolean'
  | 'nodes'
  | 'array'
  | 'object'
  | 'unknown'

/** A conditional rule for fields whose presence depends on another field. */
export interface ComponentConditionalRule {
  readonly kind: 'required-if'
  readonly when: { readonly field: string; readonly equals: unknown }
  readonly required: readonly string[]
  readonly message?: string
}

/** A field rule that requires at least one member of a field group. */
export interface ComponentOneOfRule {
  readonly kind: 'one-of-required'
  readonly fields: readonly string[]
  readonly message?: string
}

/** Runtime metadata naming a component-specific semantic validator. */
export interface ComponentValidatorMetadata {
  readonly name: string
  readonly [key: string]: unknown
}

/** Controlled scalar normalization rules applied deterministically before validation. */
export type ScalarCoercionKind = 'number-to-string' | 'numeric-string-to-number'

/** Runtime schema for an object nested inside a native component field. */
export interface ComponentRecordSchema {
  readonly required: readonly string[]
  readonly fields: Readonly<Record<string, ComponentFieldKind>>
  readonly enums: Readonly<Record<string, readonly string[]>>
  readonly nested: Readonly<Record<string, ComponentRecordSchema>>
  /** Field-name aliases applied to each record before validation/repair. */
  readonly aliases: Readonly<Record<string, string>>
  /** Written enum values deterministically mapped to canonical ones (field → value → canonical). */
  readonly valueAliases: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** Controlled scalar coercions applied to whitelisted fields before validation/repair. */
  readonly scalarCoercions: Readonly<Record<string, ScalarCoercionKind>>
}

export interface ComponentSchema {
  readonly required: readonly string[]
  readonly fields: Readonly<Record<string, ComponentFieldKind>>
  readonly enums: Readonly<Record<string, readonly string[]>>
  /** Explicit optional field kinds; `fields` remains the complete field map. */
  readonly optional: Readonly<Record<string, ComponentFieldKind>>
  readonly aliases: Readonly<Record<string, string>>
  /** Written enum values deterministically mapped to canonical ones (field → value → canonical). */
  readonly valueAliases: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** Controlled scalar coercions applied to whitelisted fields before validation/repair. */
  readonly scalarCoercions: Readonly<Record<string, ScalarCoercionKind>>
  readonly oneOfRequired: readonly (readonly string[])[]
  readonly conditionalRequired: readonly ComponentConditionalRule[]
  readonly rules: readonly (ComponentOneOfRule | ComponentConditionalRule)[]
  readonly nested: Readonly<Record<string, ComponentRecordSchema>>
  readonly validator?: ComponentValidatorMetadata
}


/** Canonical enum domains shared by schema validation and repair. */
/** Comparison operators a `when` condition can use (kept with the other
 * runtime enums: `spec.ts` imports this module, so the list lives here). */
export const WHEN_OPS = ['eq', 'neq', 'in', 'not-in', 'gt', 'gte', 'lt', 'lte', 'empty', 'not-empty', 'checked'] as const

export const TEXT_SIZES = ['display', 'h1', 'h2', 'h3', 'body', 'muted', 'caption'] as const
export const TEXT_ALIGNS = ['left', 'center', 'right'] as const
export const BUTTON_TONES = ['primary', 'danger', 'success', 'ghost'] as const
export const BADGE_TONES = ['success', 'warn', 'danger', 'accent'] as const
export const INPUT_TYPES = ['text', 'email', 'password', 'color', 'number'] as const
export const DATE_PICKER_MODES = ['single', 'range'] as const
export const SCHEDULE_VIEWS = ['week', 'timeline'] as const
export const CALLOUT_TONES = ['info', 'success', 'warning', 'error'] as const
export const CHART_KINDS = ['bars', 'line', 'donut'] as const
export const PLOT_KINDS = ['line', 'area', 'scatter'] as const
export const MEDIA_ASPECT_RATIOS = ['16:9', '4:3', '1:1', '9:16'] as const
export const COMPARE_MODES = ['side', 'stack', 'slider'] as const
export const CHOICE_MODES = ['single', 'multi'] as const
export const POPOVER_TRIGGERS = ['click', 'hover'] as const
export const POPOVER_PLACEMENTS = ['top', 'top-start', 'top-end', 'right', 'right-start', 'right-end', 'bottom', 'bottom-start', 'bottom-end', 'left', 'left-start', 'left-end'] as const
export const MESH_SHAPES = ['box', 'sphere', 'cone', 'cylinder', 'torus'] as const
export const FILE_TYPES = ['file', 'dir'] as const
export const DIAGRAM_KINDS = [
  'architecture', 'it-state', 'flowchart', 'sequence', 'state', 'er', 'timeline',
  'swimlane', 'quadrant', 'radar', 'loop', 'nested', 'tree', 'org-chart', 'layers',
  'venn', 'pyramid', 'bar', 'line', 'gantt', 'scatter', 'high-level', 'process',
  'medallion', 'data-flow', 'dp-integration', 'dp-security-matrix',
] as const
export const DIAGRAM_NODE_TYPES = ['focal', 'backend', 'store', 'external', 'input', 'optional', 'security'] as const
export const DIAGRAM_VARIANTS = ['light', 'dark', 'editorial'] as const
export const DIAGRAM_EDGE_KINDS = ['solid', 'dashed', 'accent', 'link'] as const
export const DIAGRAM_ROUTES = ['auto', 'orthogonal', 'straight'] as const
export const ECHART_PRESETS = [
  'bar', 'line', 'area', 'pie', 'scatter',
  'radar', 'gauge', 'funnel', 'treemap', 'sankey', 'graph', 'heatmap', 'bigline', 'wordCloud',
] as const
/** Oversized single-number stat (one per fence as the visual anchor). */
export const STAT_SIZES = ['hero'] as const
/** Progress shapes: a track (default) or a circular gauge. */
export const PROGRESS_VARIANTS = ['bar', 'ring'] as const
/** Semantic card surfaces. */
export const CARD_TONES = ['info', 'success', 'warning', 'danger'] as const
/** Text run tones (semantic colour without a badge). */
export const TEXT_TONES = ['danger', 'success', 'warning', 'info', 'muted'] as const
/** Arrow directions. */
export const ARROW_DIRS = ['down', 'right'] as const
/** Row main-axis alignment values. */
export const ROW_JUSTIFY = ['start', 'center', 'end', 'between'] as const
/** Block-row paint modes: filled cells, or outlined cells for bit grids. */
export const BLOCKS_VARIANTS = ['fill', 'outline', 'plain'] as const
/** 单格强调的语义档位。 */
export const BLOCK_CELL_TONES = ['accent', 'success', 'warning', 'danger', 'muted'] as const
/** Icon tones: the four semantic roles plus neutral/muted text colours. */
export const ICON_TONES = ['default', 'muted', 'info', 'success', 'warning', 'danger'] as const
/** Hero cover tones. */
export const HERO_TONES = ['accent', 'success', 'warning', 'danger'] as const
/** Table cell renderers (`table.types`, one entry per column). */
/** Feed layouts a LinkedIn preview can emulate. */
export const LINKEDIN_DEVICES = ['desktop', 'mobile'] as const
export const TABLE_CELL_TYPES = ['text', 'num', 'delta', 'bar', 'badge', 'spark', 'ring', 'index', 'group'] as const

const schema = (
  required: readonly string[],
  fields: Readonly<Record<string, ComponentFieldKind>>,
  aliases: Readonly<Record<string, string>> = {},
  options: {
    oneOfRequired?: readonly (readonly string[])[]
    conditionalRequired?: readonly ComponentConditionalRule[]
    nested?: Readonly<Record<string, ComponentRecordSchema>>
    enums?: Readonly<Record<string, readonly string[]>>
    valueAliases?: Readonly<Record<string, Readonly<Record<string, string>>>>
    scalarCoercions?: Readonly<Record<string, ScalarCoercionKind>>
    validator?: ComponentValidatorMetadata
  } = {},
): ComponentSchema => {
  const optional = Object.fromEntries(
    Object.entries(fields).filter(([field]) => field !== 'type' && !required.includes(field)),
  ) as Record<string, ComponentFieldKind>
  const oneOfRequired = options.oneOfRequired ?? []
  const conditionalRequired = options.conditionalRequired ?? []
  const rules: Array<ComponentOneOfRule | ComponentConditionalRule> = [
    ...oneOfRequired.map(fieldsInRule => ({ kind: 'one-of-required' as const, fields: fieldsInRule })),
    ...conditionalRequired,
  ]
  return {
    required,
    fields,
    optional,
    aliases,
    valueAliases: options.valueAliases ?? {},
    scalarCoercions: options.scalarCoercions ?? {},
    oneOfRequired,
    conditionalRequired,
    rules,
    enums: options.enums ?? {},
    nested: options.nested ?? {},
    ...(options.validator === undefined ? {} : { validator: options.validator }),
  }
}

const recordSchema = (
  required: readonly string[],
  fields: Readonly<Record<string, ComponentFieldKind>>,
  nested: Readonly<Record<string, ComponentRecordSchema>> = {},
  enums: Readonly<Record<string, readonly string[]>> = {},
  aliases: Readonly<Record<string, string>> = {},
  options: {
    valueAliases?: Readonly<Record<string, Readonly<Record<string, string>>>>
    scalarCoercions?: Readonly<Record<string, ScalarCoercionKind>>
  } = {},
): ComponentRecordSchema => ({
  required,
  fields,
  enums,
  nested,
  aliases,
  valueAliases: options.valueAliases ?? {},
  scalarCoercions: options.scalarCoercions ?? {},
})

/** Shared unambiguous cross-component tone value aliases aligned to each target enum domain. */
const CALLOUT_TONE_ALIASES = { danger: 'error', warn: 'warning', accent: 'info' } as const
const BADGE_TONE_ALIASES = { warning: 'warn', error: 'danger', info: 'accent' } as const
const INFO_TONE_ALIASES = { warn: 'warning', error: 'danger', accent: 'info' } as const
const ACCENT_TONE_ALIASES = { warn: 'warning', error: 'danger', info: 'accent' } as const

/** Shared symmetric field-name alias groups. */
const CONTAINER_CHILDREN_ALIASES = { children: 'items' } as const
const LABEL_TEXT_TITLE_ALIASES = { text: 'label', title: 'label' } as const
const EDGE_SOURCE_TARGET_ALIASES = { source: 'from', target: 'to' } as const
const TITLE_DESC_RECORD_ALIASES = { label: 'title', description: 'desc' } as const

const nodeFields = {
  type: 'string', id: 'string', span: 'number', when: 'object', enableWhen: 'object', disabledReason: 'string',
} as const

const clockRangeFields = { start: 'string', end: 'string' } as const
const clockRangeSchema = recordSchema(['start', 'end'], clockRangeFields)
const scheduleFields = { ...nodeFields, title: 'string', axis: 'object', rows: 'array' } as const
const scheduleEventFields = {
  ...clockRangeFields, label: 'string', hint: 'string', color: 'string', tone: 'string', action: 'string',
} as const
const scheduleEventEnums = { tone: BLOCK_CELL_TONES }
const scheduleEventValueAliases = { valueAliases: { tone: ACCENT_TONE_ALIASES } }
const scheduleRecordAliases = { title: 'label' } as const
const scheduleEventSchema = recordSchema(['label', 'start', 'end'], scheduleEventFields, {}, scheduleEventEnums, scheduleRecordAliases, scheduleEventValueAliases)
const scheduleRowFields = { ...scheduleEventFields, group: 'string', items: 'array' } as const
const scheduleRowSchema = recordSchema([], scheduleRowFields,
  { items: scheduleEventSchema }, scheduleEventEnums, scheduleRecordAliases, scheduleEventValueAliases)
const ganttEventFields = {
  ...scheduleEventFields, progress: 'number', milestone: 'boolean',
} as const
const ganttEventSchema = recordSchema(['label', 'start'], ganttEventFields, {}, scheduleEventEnums, scheduleRecordAliases, scheduleEventValueAliases)
const ganttRowSchema = recordSchema([], {
  ...ganttEventFields, group: 'string', items: 'array', axis: 'object', now: 'string', nowLabel: 'string',
}, { items: ganttEventSchema, axis: clockRangeSchema }, scheduleEventEnums, scheduleRecordAliases, scheduleEventValueAliases)

/** Conditional visibility carried by any node: atomic `{ field, op, value? }` or compound `{ and|or|not|all|any }`. */
const whenSchema = recordSchema([], {
  field: 'string', op: 'string', value: 'unknown', and: 'array', or: 'array', not: 'object', all: 'array', any: 'array',
}, {}, { op: WHEN_OPS })

const chartDatumSchema = recordSchema(['label', 'value'], {
  label: 'string',
  value: 'unknown',
  color: 'string',
}, {}, {}, { name: 'label' })

const computedFormatSchema = recordSchema([], {
  locale: 'string',
  style: 'string',
  currency: 'string',
  minimumFractionDigits: 'number',
  maximumFractionDigits: 'number',
}, {}, { style: ['decimal', 'currency', 'percent'] })

const computedFieldSchema = recordSchema(['id', 'expr'], {
  id: 'string',
  expr: 'string',
  format: 'object',
}, { format: computedFormatSchema })

const chartSeriesSchema = recordSchema(['label', 'data'], {
  label: 'string',
  color: 'string',
  data: 'array',
}, { data: chartDatumSchema }, {}, { name: 'label' })

const echartLinkSchema = recordSchema(['from', 'to'], {
  from: 'string',
  to: 'string',
  value: 'number',
}, {}, {}, EDGE_SOURCE_TARGET_ALIASES)

const stepsRecordSchema = recordSchema(['title'], { title: 'string', desc: 'string' }, {}, {}, TITLE_DESC_RECORD_ALIASES)
// `label`/`name`/`title` are what models write for the left-hand column (issue #186);
// finite numeric values are safely coerced to strings before validation.
const keyValueRecordSchema = recordSchema(['key', 'value'], { key: 'string', value: 'string' }, {}, {}, { label: 'key', name: 'key', title: 'key' }, { scalarCoercions: { value: 'number-to-string' } })
const timelineRecordSchema = recordSchema(['title'], { title: 'string', desc: 'string', time: 'string' }, {}, {}, { ...TITLE_DESC_RECORD_ALIASES, date: 'time' })
// One `blocks` row. `cells` entries are text-or-null; `null` means "gap".
// `cells` is a UNION (string | null | record), so it cannot hang off
// `nested` — that path assumes every array entry is a record and would demand
// objects for the plain-string cells. The object arm is validated by
// validateNode's `blocks` case instead; the row schema only declares kinds.
const blocksRowSchema = recordSchema(['cells'], { label: 'string', cells: 'array', color: 'string', variant: 'string' }, {}, { variant: BLOCKS_VARIANTS }, { title: 'label' })
const diffRecordSchema = recordSchema(['path', 'newText'], { path: 'string', oldText: 'string-or-null', newText: 'string' }, {}, {}, { file: 'path', old: 'oldText', new: 'newText' })
const plotParamSchema = recordSchema(['name', 'value'], {
  name: 'string', value: 'unknown', min: 'number', max: 'number', step: 'number', animateTo: 'number', durationMs: 'number', loop: 'boolean',
})
const plotSeriesSchema = recordSchema(['expr'], {
  expr: 'string', label: 'string', color: 'string', kind: 'string', params: 'array',
}, { params: plotParamSchema }, { kind: PLOT_KINDS })
const sceneMeshSchema = recordSchema(['shape'], {
  shape: 'string', color: 'string', position: 'array', rotation: 'array', scale: 'unknown', size: 'unknown',
}, {}, { shape: MESH_SHAPES })

function fileTreeRecordSchema(depth: number): ComponentRecordSchema {
  return recordSchema(
    ['name'],
    { name: 'string', type: 'string', children: 'array' },
    depth > 0 ? { children: fileTreeRecordSchema(depth - 1) } : {},
    { type: FILE_TYPES },
    // Tree records read like outline items to models: map `label` → `name`
    // (issue #186). `file-tree` renders names only, so `desc` stays outside
    // the schema boundary rather than being aliased.
    { label: 'name' },
  )
}

const fileTreeNodeSchema = fileTreeRecordSchema(6)

const imageGroupItemSchema = recordSchema(['src'], {
  src: 'string', alt: 'string', caption: 'string',
}, {}, {}, { url: 'src', link: 'src' })

const qrcodeScanSchema = recordSchema(['message'], { message: 'string', once: 'boolean' })

const entityMetadataSchema = recordSchema(['label', 'value'], { label: 'string', value: 'string' }, {}, {}, { key: 'label' })
const entityActionSchema = recordSchema(['label', 'action'], { label: 'string', action: 'string', tone: 'string' }, {}, { tone: BUTTON_TONES })

/** Author of a social post preview (`x-post` / `linkedin-post`). */
const socialAuthorSchema = recordSchema(['name'], {
  name: 'string', handle: 'string', headline: 'string', avatar: 'string', verified: 'boolean',
}, {}, {}, { username: 'handle', image: 'avatar', title: 'headline' })
const xQuoteSchema = recordSchema(['text'], { text: 'string', name: 'string', handle: 'string' }, {}, {}, { content: 'text' })
const xPostItemSchema = recordSchema(['text'], {
  text: 'string', fieldId: 'string', images: 'array', quote: 'object',
}, { quote: xQuoteSchema }, {}, { content: 'text', body: 'text', media: 'images' })

/** One side of a `compare` pair: the same media policy, plus a visible chip. */
/** One option row: label + cost + optional evidence and state. */
const choiceItemSchema = recordSchema(['label'], {
  label: 'string', hint: 'string', meta: 'string',
  recommended: 'boolean', disabled: 'boolean', reason: 'string',
}, {}, {}, { title: 'label', desc: 'hint', description: 'hint' })

const comparePanelSchema = recordSchema(['src'], {
  src: 'string', label: 'string', alt: 'string', caption: 'string',
}, {}, {}, { url: 'src', link: 'src' })

const tabHolderSchema = recordSchema(['label', 'items'], {
  label: 'string',
  items: 'nodes',
  content: 'nodes',
}, {}, {}, { title: 'label', children: 'items' })

const accordionHolderSchema = recordSchema(['title', 'items'], {
  title: 'string',
  items: 'nodes',
}, {}, {}, { label: 'title', content: 'items', children: 'items' })

const diagramNodeSchema = recordSchema(['id', 'label'], {
  id: 'string',
  label: 'string',
  sub: 'string',
  description: 'string',
  type: 'string',
  x: 'number',
  y: 'number',
  w: 'number',
  h: 'number',
  tag: 'string',
}, {}, { type: DIAGRAM_NODE_TYPES }, { title: 'label', name: 'label', desc: 'description' })

const diagramEdgeSchema = recordSchema(['from', 'to'], {
  from: 'string',
  to: 'string',
  label: 'string',
  kind: 'string',
  route: 'string',
}, {}, { kind: DIAGRAM_EDGE_KINDS, route: DIAGRAM_ROUTES }, EDGE_SOURCE_TARGET_ALIASES)

const diagramZoneSchema = recordSchema(['label'], {
  label: 'string',
  x: 'number',
  y: 'number',
  w: 'number',
  h: 'number',
})

const diagramThemeSchema = recordSchema([], {
  paper: 'string',
  'paper-2': 'string',
  ink: 'string',
  muted: 'string',
  soft: 'string',
  rule: 'string',
  accent: 'string',
  'accent-tint': 'string',
  link: 'string',
})

/** Root GenUI specification metadata used by diagnostics. */
export const GENUI_SPEC_SCHEMA = schema(['items'], {
  title: 'string',
  stateId: 'string',
  gap: 'number',
  panel: 'boolean',
  append: 'boolean',
  patch: 'boolean',
  removeIds: 'array',
  computed: 'array',
  items: 'nodes',
}, {}, { nested: { computed: computedFieldSchema } })

/** Backwards-friendly short alias for the root specification schema. */
export const SPEC_SCHEMA = GENUI_SPEC_SCHEMA

/**
 * Native component field metadata.
 *
 * This is intentionally explicit rather than inferred from TypeScript
 * interfaces: the registry is also consumed at runtime by normalization and
 * diagnostics, where erased interfaces are unavailable.
 */
const RAW_COMPONENT_SCHEMAS: Readonly<Record<string, ComponentSchema>> = {
  // Thin connector for figures; the `↓` text glyph was the only option before.
  arrow: schema([], { ...nodeFields, dir: 'string', length: 'number', label: 'string' }, { direction: 'dir' }, { enums: { dir: ARROW_DIRS } }),
  accordion: schema(['items'], { ...nodeFields, items: 'array', multiple: 'boolean' }, { sections: 'items' }, { nested: { items: accordionHolderSchema } }),
  audio: schema(['src'], { ...nodeFields, src: 'string', alt: 'string', loop: 'boolean' }, { url: 'src', link: 'src' }),
  avatar: schema(['name'], { ...nodeFields, name: 'string', color: 'string' }),
  badge: schema(['label'], { ...nodeFields, label: 'string', tone: 'string', icon: 'string' }, { text: 'label', value: 'label' }, { enums: { tone: BADGE_TONES }, valueAliases: { tone: BADGE_TONE_ALIASES }, scalarCoercions: { label: 'number-to-string' } }),
  breadcrumb: schema(['items'], { ...nodeFields, items: 'array' }),
  button: schema(['label'], { ...nodeFields, label: 'string', tone: 'string', full: 'boolean', small: 'boolean', icon: 'string', action: 'string' }, LABEL_TEXT_TITLE_ALIASES, { enums: { tone: BUTTON_TONES } }),
  // `text`/`body`/`desc` are the model's default names for "the callout's
  // prose": a callout missing `content` is dropped by repair, which takes the
  // WHOLE fence down with it (issue: dsh-ui 围栏字段名). Adopt them as aliases.
  // `tone` value aliases: card/hero/badge/button all accept `danger` (and
  // badge uses `warn`), so models cross-write them onto callout — map them
  // onto the closest canonical tone instead of failing the enum (issue #186).
  callout: schema(['content'], { ...nodeFields, title: 'string', content: 'string', tone: 'string' }, { kind: 'tone', text: 'content', body: 'content', desc: 'content' }, { enums: { tone: CALLOUT_TONES }, valueAliases: { tone: CALLOUT_TONE_ALIASES } }),
  // `flat` drops the elevation/shadow: figure panels must read as printed
  // blocks, not as floating cards (the reference diagrams are drawn flat).
  card: schema(['items'], { ...nodeFields, title: 'string', eyebrow: 'string', items: 'nodes', tone: 'string', accent: 'string', flat: 'boolean' }, { label: 'title', content: 'items', body: 'items', ...CONTAINER_CHILDREN_ALIASES }, { enums: { tone: CARD_TONES }, valueAliases: { tone: INFO_TONE_ALIASES } }),
  carousel: schema(['items'], { ...nodeFields, items: 'nodes', title: 'string', itemWidth: 'number', gap: 'number' }, CONTAINER_CHILDREN_ALIASES),
  'image-group': schema(['items'], { ...nodeFields, items: 'array', title: 'string' }, {}, { nested: { items: imageGroupItemSchema } }),
  editor: schema(['id', 'value'], { ...nodeFields, id: 'string', value: 'string', label: 'string', placeholder: 'string', rows: 'number' }),
  'entity-card': schema(['name'], {
    ...nodeFields, name: 'string', image: 'string', imageAlt: 'string', description: 'string', metadata: 'array', href: 'string', sourceLabel: 'string', actions: 'array',
  }, { title: 'name', desc: 'description' }, { nested: { metadata: entityMetadataSchema, actions: entityActionSchema } }),
  // Social post previews: drafts reviewed before publishing. `tweets`/`thread`
  // are what models call the post list; `content`/`body` the LinkedIn text.
  'x-post': schema(['author', 'posts'], {
    ...nodeFields, author: 'object', posts: 'array', timestamp: 'string', limit: 'number',
  }, { tweets: 'posts', thread: 'posts', user: 'author' }, { nested: { author: socialAuthorSchema, posts: xPostItemSchema } }),
  'linkedin-post': schema(['author', 'text'], {
    ...nodeFields, author: 'object', text: 'string', fieldId: 'string', images: 'array', device: 'string', timestamp: 'string',
  }, { content: 'text', body: 'text', media: 'images', user: 'author' }, { nested: { author: socialAuthorSchema }, enums: { device: LINKEDIN_DEVICES } }),
  popover: schema(['label', 'content'], {
    ...nodeFields, label: 'string', content: 'string', trigger: 'string', placement: 'string',
  }, { title: 'label', text: 'content' }, { enums: { trigger: POPOVER_TRIGGERS, placement: POPOVER_PLACEMENTS } }),
  // Both sides are required: a "compare" with one side is a single image, and
  // dropping the pair silently would leave a half-labelled figure.
  // A decision list: options carry a cost, so the reader can choose instead of
  // re-reading a paragraph. `radio` keeps the one-line quiz case.
  choices: schema(['items'], {
    ...nodeFields,
    title: 'string',
    prompt: 'string',
    mode: 'string',
    items: 'array',
    submit: 'string',
    action: 'string',
    max: 'number',
    group: 'string',
    answer: 'unknown',
    explanation: 'string',
    numericValues: 'object',
  }, { options: 'items' }, { nested: { items: choiceItemSchema }, enums: { mode: CHOICE_MODES } }),
  compare: schema(['before', 'after'], {
    ...nodeFields,
    title: 'string',
    before: 'object',
    after: 'object',
    mode: 'string',
    height: 'number',
  }, { left: 'before', right: 'after' }, {
    nested: { before: comparePanelSchema, after: comparePanelSchema },
    enums: { mode: COMPARE_MODES },
  }),
  chart: schema([], {
    ...nodeFields,
    id: 'string',
    kind: 'string',
    labels: 'array',
    data: 'array',
    series: 'array',
    horizontal: 'boolean',
    stacked: 'boolean',
    filter: 'string',
    palette: 'array',
  }, {}, {
    oneOfRequired: [['data', 'series']],
    // `line` may carry its points in `series` (multi-series line); only the
    // donut is a single-series shape that always needs `data`.
    conditionalRequired: [
      { kind: 'required-if', when: { field: 'kind', equals: 'donut' }, required: ['data'] },
    ],
    nested: { data: chartDatumSchema, series: chartSeriesSchema },
    enums: { kind: CHART_KINDS },
    validator: { name: 'chart-renderability' },
  }),
  checkbox: schema(['label'], { ...nodeFields, label: 'string', checked: 'boolean', action: 'string', group: 'string' }, LABEL_TEXT_TITLE_ALIASES),
  code: schema(['code'], { ...nodeFields, lang: 'string', code: 'string' }, { content: 'code', text: 'code', language: 'lang' }),
  col: schema(['items'], { ...nodeFields, items: 'nodes', gap: 'number', width: 'number' }, CONTAINER_CHILDREN_ALIASES),
  copy: schema(['text'], { ...nodeFields, label: 'string', text: 'string', expandable: 'boolean', previewLines: 'number' }, { content: 'text', code: 'text', value: 'text' }),
  diagram: schema(['nodes'], { ...nodeFields, id: 'string', kind: 'string', variant: 'string', title: 'string', nodes: 'array', edges: 'array', zones: 'array', theme: 'object' }, {}, {
    nested: { nodes: diagramNodeSchema, edges: diagramEdgeSchema, zones: diagramZoneSchema, theme: diagramThemeSchema },
    enums: { kind: DIAGRAM_KINDS, variant: DIAGRAM_VARIANTS },
  }),
  // `items` is the container field name every other component uses, so models
  // reach for it here too; without the alias the whole node (and fence) drops.
  diff: schema(['diffs'], { ...nodeFields, diffs: 'array' }, { items: 'diffs', files: 'diffs' }, { nested: { diffs: diffRecordSchema } }),
  // `title`/`text` are what models reach for on a labeled separator; adopt
  // them as aliases so the whole node (and fence) never drops for it.
  divider: schema([], { ...nodeFields, label: 'string' }, { title: 'label', text: 'label' }),
  echart: schema([], { ...nodeFields, id: 'string', title: 'string', height: 'number', preset: 'string', labels: 'array', data: 'array', series: 'array', links: 'array', palette: 'array', filter: 'string', option: 'object' }, {}, {
    // `links` alone is valid: the sankey/graph presets are edge-driven.
    oneOfRequired: [['option', 'data', 'series', 'links']],
    nested: { data: chartDatumSchema, series: chartSeriesSchema, links: echartLinkSchema },
    enums: { preset: ECHART_PRESETS },
  }),
  'file-tree': schema(['items'], { ...nodeFields, items: 'array' }, { nodes: 'items' }, { nested: { items: fileTreeNodeSchema } }),
  grid: schema(['items'], { ...nodeFields, cols: 'number', items: 'nodes' }, { columns: 'cols', ...CONTAINER_CHILDREN_ALIASES }),
  // Figure primitives (v12). `blocks` exists so models stop hand-writing SVG
  // coordinates for block diagrams; `icon` gives them the bundled glyph set
  // instead of reaching for emoji. Both accept the field names models guess
  // (`items`/`data` for rows, `icon` for name) so a near-miss never takes the
  // whole fence down.
  blocks: schema(['rows'], { ...nodeFields, rows: 'array', columns: 'number', caption: 'string', title: 'string' }, { items: 'rows', data: 'rows' }, { nested: { rows: blocksRowSchema } }),
  icon: schema(['name'], { ...nodeFields, name: 'string', label: 'string', tone: 'string', size: 'number', tile: 'boolean' }, { icon: 'name' }, { enums: { tone: ICON_TONES }, valueAliases: { tone: INFO_TONE_ALIASES } }),
  image: schema(['src'], { ...nodeFields, src: 'string', alt: 'string', caption: 'string' }, { url: 'src', link: 'src' }),
  qrcode: schema(['content'], {
    ...nodeFields, content: 'string', size: 'number', caption: 'string', alt: 'string', scan: 'object',
  }, { text: 'content', url: 'content' }, { nested: { scan: qrcodeScanSchema } }),
  input: schema([], { ...nodeFields, label: 'string', placeholder: 'string', value: 'string', inputType: 'string', action: 'string', id: 'string' }, {}, { enums: { inputType: INPUT_TYPES } }),
  'date-picker': schema([], { ...nodeFields, label: 'string', mode: 'string', value: 'string', min: 'string', max: 'string', id: 'string' }, {}, { enums: { mode: DATE_PICKER_MODES } }),
  json: schema(['value'], { ...nodeFields, value: 'unknown' }),
  keyvalue: schema(['pairs'], { ...nodeFields, pairs: 'array' }, { items: 'pairs', rows: 'pairs', entries: 'pairs' }, { nested: { pairs: keyValueRecordSchema } }),
  link: schema(['label'], { ...nodeFields, label: 'string', href: 'string' }, { ...LABEL_TEXT_TITLE_ALIASES, url: 'href' }),
  list: schema(['items'], { ...nodeFields, items: 'array', filter: 'string' }),
  map: schema(['locations'], { ...nodeFields, id: 'string', title: 'string', locations: 'array', routes: 'array', selected: 'string', center: 'array', zoom: 'number', height: 'number' }, {}, { nested: { locations: recordSchema(['id', 'label', 'coordinates'], { id: 'string', label: 'string', coordinates: 'array', description: 'string' }, {}, {}, { name: 'label' }), routes: recordSchema(['id', 'label', 'coordinates'], { id: 'string', label: 'string', coordinates: 'array' }) } }),
  mermaid: schema(['code'], { ...nodeFields, code: 'string' }, { content: 'code', text: 'code' }),
  svg: schema(['code'], { ...nodeFields, code: 'string', title: 'string', height: 'number' }, { content: 'code', text: 'code' }),
  // `file` is the preferred form: a flat `.html`/`.htm` name served from the plugin's visual directory.
  visual: schema([], { ...nodeFields, html: 'string', file: 'string', src: 'string', title: 'string', id: 'string', actions: 'array' }, { allowedActions: 'actions' }, { oneOfRequired: [['html', 'file', 'src']] }),
  plot: schema(['series'], { ...nodeFields, series: 'array', xMin: 'number', xMax: 'number', yMin: 'number', yMax: 'number', title: 'string' }, {}, { nested: { series: plotSeriesSchema } }),
  progress: schema(['value'], { ...nodeFields, value: 'unknown', label: 'string', valueLabel: 'string', variant: 'string', target: 'number' }, { percent: 'value' }, { enums: { variant: PROGRESS_VARIANTS }, scalarCoercions: { value: 'numeric-string-to-number' } }),
  // `items` joins the §175 aliases: it is the field name models reach for when
  // they enumerate a component's choices, and without it the node (and with it
  // the whole fence) is dropped.
  quiz: schema(['question', 'options'], { ...nodeFields, question: 'string', options: 'array', explanation: 'string', id: 'string', action: 'string' }, { title: 'question', text: 'question', choices: 'options', items: 'options' }),
  radio: schema(['options'], { ...nodeFields, label: 'string', options: 'array', selected: 'number', action: 'string', group: 'string', answer: 'unknown', explanation: 'string', numericValues: 'object' }, { items: 'options' }),
  row: schema(['items'], { ...nodeFields, items: 'nodes', wrap: 'boolean', spacer: 'boolean', justify: 'string' }, CONTAINER_CHILDREN_ALIASES, { enums: { justify: ROW_JUSTIFY } }),
  gantt: schema(['rows'], { ...scheduleFields, now: 'string', nowLabel: 'string' }, {}, {
    nested: { axis: clockRangeSchema, rows: ganttRowSchema },
  }),
  schedule: schema(['axis', 'rows'], { ...scheduleFields, view: 'string' }, {}, {
    nested: { axis: clockRangeSchema, rows: scheduleRowSchema },
    enums: { view: SCHEDULE_VIEWS },
  }),
  scene3d: schema(['meshes'], { ...nodeFields, title: 'string', meshes: 'array', ambient: 'number', background: 'string' }, {}, { nested: { meshes: sceneMeshSchema } }),
  select: schema(['options'], { ...nodeFields, label: 'string', options: 'array', action: 'string', selected: 'number', id: 'string' }, { items: 'options', value: 'selected' }),
  'segmented-control': schema(['options'], { ...nodeFields, label: 'string', options: 'array', value: 'string', id: 'string', action: 'string', numericValues: 'object' }, { items: 'options' }),
  slider: schema([], { ...nodeFields, label: 'string', min: 'number', max: 'number', step: 'number', value: 'number', action: 'string', id: 'string' }),
  spacer: schema([], nodeFields),
  hero: schema(['title'], {
    ...nodeFields,
    title: 'string',
    subtitle: 'string',
    value: 'string',
    label: 'string',
    delta: 'string',
    spark: 'array',
    tone: 'string',
  }, {}, { enums: { tone: HERO_TONES }, valueAliases: { tone: ACCENT_TONE_ALIASES }, scalarCoercions: { value: 'number-to-string' } }),
  stat: schema(['label', 'value'], { ...nodeFields, label: 'string', value: 'string', delta: 'string', spark: 'array', size: 'string' }, { title: 'label', name: 'label' }, { enums: { size: STAT_SIZES }, scalarCoercions: { value: 'number-to-string' } }),
  steps: schema(['steps'], { ...nodeFields, steps: 'array', current: 'number' }, { items: 'steps' }, { nested: { steps: stepsRecordSchema } }),
  submit: schema(['label'], { ...nodeFields, label: 'string', action: 'string', resetAction: 'string', groups: 'array' }),
  switch: schema(['label'], { ...nodeFields, label: 'string', checked: 'boolean', action: 'string', id: 'string' }, LABEL_TEXT_TITLE_ALIASES),
  table: schema(['columns', 'rows'], { ...nodeFields, id: 'string', columns: 'array', rows: 'array', types: 'array', total: 'boolean', details: 'array', filter: 'string', filterColumn: 'number', selectColumn: 'number', sortField: 'string', export: 'boolean', wrap: 'boolean' }, { headers: 'columns', data: 'rows', items: 'rows' }),
  tabs: schema(['tabs'], { ...nodeFields, tabs: 'array' }, { items: 'tabs', panels: 'tabs' }, { nested: { tabs: tabHolderSchema } }),
  text: schema(['content'], { ...nodeFields, content: 'string', size: 'string', center: 'boolean', align: 'string', tone: 'string', mono: 'boolean' }, { text: 'content', value: 'content' }, { enums: { size: TEXT_SIZES, align: TEXT_ALIGNS, tone: TEXT_TONES }, valueAliases: { tone: INFO_TONE_ALIASES } }),
  textarea: schema([], { ...nodeFields, label: 'string', placeholder: 'string', rows: 'number', value: 'string', action: 'string', id: 'string' }),
  timeline: schema(['items'], { ...nodeFields, items: 'array' }, { events: 'items', steps: 'items' }, { nested: { items: timelineRecordSchema } }),
  video: schema(['src'], { ...nodeFields, src: 'string', alt: 'string', poster: 'string', loop: 'boolean', muted: 'boolean', aspectRatio: 'string' }, { url: 'src', link: 'src' }, { enums: { aspectRatio: MEDIA_ASPECT_RATIOS } }),
} as const

/**
 * Every node can carry a `when` condition, so the record schema is attached to
 * each component once here instead of being repeated in forty literal entries.
 */
export const COMPONENT_SCHEMAS: Readonly<Record<string, ComponentSchema>> = Object.fromEntries(
  Object.entries(RAW_COMPONENT_SCHEMAS).map(([type, base]) => [type, {
    ...base,
    nested: { ...base.nested, when: whenSchema, enableWhen: whenSchema },
  }]),
)

export const GENUI_NATIVE_TYPES: ReadonlySet<string> = new Set(Object.keys(COMPONENT_SCHEMAS))

/** Look up only registered components, never Object.prototype properties. */
export function getComponentSchema(type: string): ComponentSchema | undefined {
  return Object.hasOwn(COMPONENT_SCHEMAS, type) ? COMPONENT_SCHEMAS[type] : undefined
}
