/**
 * templates.ts — template center data.
 *
 * Each template = a natural-language `instruction` (inserted into the
 * composer on "try it", so the model generates the matching interface via the
 * genui skill) + a VALID `demo` spec (rendered directly by GenuiBlock in the
 * preview, so the user sees the result before deciding). Fields track the
 * real schema in spec.ts / guard.ts (tests/templates.spec.ts validates each
 * one with validateGenuiSpec).
 *
 * Templates double as documentation: they cover layout, data, charts,
 * interaction, quizzes and the advanced families.
 *
 * All display text resolves through the i18n dictionaries, so the list is
 * built PER CALL from the active locale rather than frozen at module load.
 */
import type { GenuiSpec } from './spec.ts'
import { t } from './i18n/index.ts'

/** Stable, locale-independent category ids. */
export const TEMPLATE_CATEGORIES = [
  'dashboard', 'data', 'flow', 'chart', 'interactive', 'quiz', 'advanced',
] as const

export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number]

/** Dictionary key carrying a category's display name. */
export function categoryLabelKey(category: TemplateCategory | 'all'): string {
  return `tpl.category.${category}`
}

export interface GenuiTemplate {
  id: string
  /** Stable id; the display name comes from {@link categoryLabelKey}. */
  category: TemplateCategory
  name: string
  description: string
  /** Natural-language instruction inserted into the composer on "try it". */
  instruction: string
  /** Valid preview spec (≤200 nodes, ≤8 levels deep). */
  demo: GenuiSpec
}

/**
 * Build the template list in the ACTIVE locale.
 *
 * A function rather than a constant: the user can switch language at runtime,
 * and a module-level array would pin whatever locale happened to be active
 * when the bundle first loaded.
 */
export function genuiTemplates(): readonly GenuiTemplate[] {
  return [
    {
      id: 'tpl-dashboard',
      category: 'dashboard',
      name: t('tpl.dashboard.name'),
      description: t('tpl.dashboard.desc'),
      instruction: t('tpl.dashboard.instruction'),
      demo: {
        title: t('tpl.dashboard.demo.title'),
        gap: 12,
        items: [
          { type: 'card', title: t('tpl.dashboard.demo.metrics'), items: [
            { type: 'grid', cols: 2, items: [
              { type: 'stat', label: t('tpl.dashboard.demo.done'), value: '12 / 18', delta: '+4' },
              { type: 'stat', label: t('tpl.dashboard.demo.blocked'), value: '2', delta: '-1' },
              { type: 'stat', label: t('tpl.dashboard.demo.duration'), value: '3.2h', delta: '-8%' },
              { type: 'stat', label: t('tpl.dashboard.demo.coverage'), value: '86%' },
            ] },
          ] },
          { type: 'card', title: t('tpl.dashboard.demo.progress'), items: [
            { type: 'progress', label: t('tpl.dashboard.demo.milestone'), value: 68, valueLabel: '68 / 100' },
          ] },
          { type: 'card', title: t('tpl.dashboard.demo.todo'), items: [
            { type: 'list', items: [
              t('tpl.dashboard.demo.todo1'),
              t('tpl.dashboard.demo.todo2'),
              t('tpl.dashboard.demo.todo3'),
            ] },
          ] },
        ],
      },
    },
    {
      id: 'tpl-compare',
      category: 'data',
      name: t('tpl.compare.name'),
      description: t('tpl.compare.desc'),
      instruction: t('tpl.compare.instruction'),
      demo: {
        title: t('tpl.compare.demo.title'),
        items: [
          { type: 'callout', tone: 'info', title: t('tpl.compare.demo.conclusion'), content: t('tpl.compare.demo.body') },
          { type: 'table', columns: [
            t('tpl.compare.demo.dimension'),
            t('tpl.compare.demo.optionA'),
            t('tpl.compare.demo.optionB'),
            t('tpl.compare.demo.optionC'),
          ], rows: [
            [t('tpl.compare.demo.cost'), t('tpl.compare.demo.high'), t('tpl.compare.demo.medium'), t('tpl.compare.demo.low')],
            [t('tpl.compare.demo.complexity'), t('tpl.compare.demo.high'), t('tpl.compare.demo.medium'), t('tpl.compare.demo.low')],
            [t('tpl.compare.demo.risk'), t('tpl.compare.demo.low'), t('tpl.compare.demo.low'), t('tpl.compare.demo.high')],
            [t('tpl.compare.demo.payoff'), t('tpl.compare.demo.large'), t('tpl.compare.demo.medium'), t('tpl.compare.demo.small')],
          ] },
        ],
      },
    },
    {
      id: 'tpl-steps',
      category: 'flow',
      name: t('tpl.steps.name'),
      description: t('tpl.steps.desc'),
      instruction: t('tpl.steps.instruction'),
      demo: {
        title: t('tpl.steps.demo.title'),
        items: [
          { type: 'badge', label: t('tpl.steps.demo.badge'), tone: 'accent' },
          { type: 'steps', current: 2, steps: [
            { title: t('tpl.steps.demo.s1'), desc: t('tpl.steps.demo.s1desc') },
            { title: t('tpl.steps.demo.s2'), desc: t('tpl.steps.demo.s2desc') },
            { title: t('tpl.steps.demo.s3'), desc: t('tpl.steps.demo.s3desc') },
            { title: t('tpl.steps.demo.s4'), desc: t('tpl.steps.demo.s4desc') },
            { title: t('tpl.steps.demo.s5'), desc: t('tpl.steps.demo.s5desc') },
          ] },
        ],
      },
    },
    {
      id: 'tpl-quiz',
      category: 'quiz',
      name: t('tpl.quiz.name'),
      description: t('tpl.quiz.desc'),
      instruction: t('tpl.quiz.instruction'),
      demo: {
        title: t('tpl.quiz.demo.title'),
        gap: 10,
        items: [
          { type: 'text', content: t('tpl.quiz.demo.hint'), size: 'muted' },
          { type: 'quiz', id: 'q-dsh', question: t('tpl.quiz.demo.q1'), options: [
            { label: t('tpl.quiz.demo.q1a') },
            { label: t('tpl.quiz.demo.q1b'), correct: true, feedback: t('tpl.quiz.demo.q1bfx') },
            { label: t('tpl.quiz.demo.q1c') },
          ], explanation: t('tpl.quiz.demo.q1exp') },
          { type: 'quiz', id: 'q-fence', question: t('tpl.quiz.demo.q2'), options: [
            { label: t('tpl.quiz.demo.q2a') },
            { label: t('tpl.quiz.demo.q2b'), correct: true, feedback: t('tpl.quiz.demo.q2bfx') },
            { label: t('tpl.quiz.demo.q2c') },
          ], explanation: t('tpl.quiz.demo.q2exp') },
          { type: 'quiz', id: 'q-panel', question: t('tpl.quiz.demo.q3'), options: [
            { label: t('tpl.quiz.demo.q3a') },
            { label: t('tpl.quiz.demo.q3b'), correct: true, feedback: t('tpl.quiz.demo.q3bfx') },
            { label: t('tpl.quiz.demo.q3c') },
          ] },
        ],
      },
    },
    {
      id: 'tpl-computed',
      category: 'interactive',
      name: t('tpl.computed.name'),
      description: t('tpl.computed.desc'),
      instruction: t('tpl.computed.instruction'),
      demo: {
        title: t('tpl.computed.demo.title'),
        computed: [
          { id: 'total', expr: 'seats * price' },
          { id: 'final', expr: 'round(total * (1 - discount / 100))' },
        ],
        items: [
          { type: 'slider', id: 'seats', label: t('tpl.computed.demo.seats'), min: 1, max: 50, step: 1, value: 10 },
          { type: 'slider', id: 'price', label: t('tpl.computed.demo.price'), min: 10, max: 200, step: 10, value: 50 },
          { type: 'slider', id: 'discount', label: t('tpl.computed.demo.discount'), min: 0, max: 40, step: 5, value: 10 },
          { type: 'grid', cols: 2, items: [
            { type: 'stat', label: t('tpl.computed.demo.subtotal'), value: '{{total}}' },
            { type: 'stat', label: t('tpl.computed.demo.final'), value: '{{final}}' },
          ] },
        ],
      },
    },
    {
      id: 'tpl-echart',
      category: 'chart',
      name: t('tpl.echart.name'),
      description: t('tpl.echart.desc'),
      instruction: t('tpl.echart.instruction'),
      demo: {
        title: t('tpl.echart.demo.title'),
        items: [
          { type: 'text', content: t('tpl.echart.demo.conclusion') },
          { type: 'echart', title: t('tpl.echart.demo.caption'), height: 240, option: {
            tooltip: { trigger: 'axis' },
            legend: { data: [t('tpl.echart.demo.seriesA'), t('tpl.echart.demo.seriesB')] },
            xAxis: { type: 'category', data: ['W21', 'W22', 'W23', 'W24', 'W25', 'W26'] },
            yAxis: { type: 'value' },
            series: [
              { name: t('tpl.echart.demo.seriesA'), type: 'bar', data: [8, 10, 9, 12, 15, 18] },
              { name: t('tpl.echart.demo.seriesB'), type: 'line', smooth: true, data: [6, 9, 11, 13, 14, 19] },
            ],
          } },
        ],
      },
    },
    {
      id: 'tpl-tabs',
      category: 'interactive',
      name: t('tpl.tabs.name'),
      description: t('tpl.tabs.desc'),
      instruction: t('tpl.tabs.instruction'),
      demo: {
        title: t('tpl.tabs.demo.title'),
        items: [
          { type: 'tabs', tabs: [
            { label: t('tpl.tabs.demo.overview'), items: [{ type: 'text', content: t('tpl.tabs.demo.overviewBody') }] },
            { label: t('tpl.tabs.demo.details'), items: [{ type: 'list', items: [
              t('tpl.tabs.demo.d1'),
              t('tpl.tabs.demo.d2'),
              t('tpl.tabs.demo.d3'),
            ] }] },
            { label: 'FAQ', items: [{ type: 'text', content: t('tpl.tabs.demo.faqBody') }] },
          ] },
        ],
      },
    },
    {
      id: 'tpl-choices',
      category: 'interactive',
      name: t('tpl.choices.name'),
      description: t('tpl.choices.desc'),
      instruction: t('tpl.choices.instruction'),
      demo: {
        title: t('tpl.choices.demo.title'),
        items: [
          { type: 'text', content: t('tpl.choices.demo.prompt'), size: 'muted' },
          { type: 'choices', items: [
            { label: t('tpl.choices.demo.opt1'), hint: t('tpl.choices.demo.opt1Desc'), recommended: true },
            { label: t('tpl.choices.demo.opt2'), hint: t('tpl.choices.demo.opt2Desc') },
            { label: t('tpl.choices.demo.opt3'), hint: t('tpl.choices.demo.opt3Desc') },
          ] },
        ],
      },
    },
    {
      id: 'tpl-gantt',
      category: 'flow',
      name: t('tpl.gantt.name'),
      description: t('tpl.gantt.desc'),
      instruction: t('tpl.gantt.instruction'),
      demo: {
        title: t('tpl.gantt.demo.title'),
        items: [
          { type: 'gantt', title: t('tpl.gantt.demo.caption'), rows: [
            { group: t('tpl.gantt.demo.g1'), items: [
              { label: t('tpl.gantt.demo.t1'), start: '2026-04-01', end: '2026-04-05', progress: 100 },
              { label: t('tpl.gantt.demo.t2'), start: '2026-04-04', end: '2026-04-12', progress: 70 },
            ] },
            { group: t('tpl.gantt.demo.g2'), items: [
              { label: t('tpl.gantt.demo.t3'), start: '2026-04-11', end: '2026-04-18', progress: 30 },
              { label: t('tpl.gantt.demo.t4'), start: '2026-04-17', end: '2026-04-21', progress: 0 },
            ] },
          ] },
        ],
      },
    },
    {
      id: 'tpl-diagram',
      category: 'advanced',
      name: t('tpl.diagram.name'),
      description: t('tpl.diagram.desc'),
      instruction: t('tpl.diagram.instruction'),
      demo: {
        title: t('tpl.diagram.demo.title'),
        items: [
          { type: 'diagram', kind: 'flowchart', id: 'tpl-diagram-selection', title: t('tpl.diagram.demo.caption'), nodes: [
            { id: 'a', label: t('tpl.diagram.demo.model'), description: t('tpl.diagram.demo.modelDetail'), x: 20, y: 20, w: 120, h: 48 },
            { id: 'b', label: t('tpl.diagram.demo.plugin'), description: t('tpl.diagram.demo.pluginDetail'), x: 20, y: 120, w: 120, h: 48 },
            { id: 'c', label: t('tpl.diagram.demo.host'), description: t('tpl.diagram.demo.hostDetail'), x: 200, y: 70, w: 120, h: 48 },
          ], edges: [
            { from: 'a', to: 'b' },
            { from: 'b', to: 'c' },
          ] },
          { type: 'text', content: t('tpl.diagram.demo.linked'), when: { field: 'tpl-diagram-selection', op: 'eq', value: 'b' } },
        ],
      },
    },
    {
      id: 'tpl-3d',
      category: 'advanced',
      name: t('tpl.3d.name'),
      description: t('tpl.3d.desc'),
      instruction: t('tpl.3d.instruction'),
      demo: {
        title: t('tpl.3d.demo.title'),
        items: [
          { type: 'text', content: t('tpl.3d.demo.note'), size: 'muted' },
          { type: 'scene3d', title: t('tpl.3d.demo.scene'), meshes: [
            { shape: 'box', size: 1, color: '#4FC3F7', position: [-1.2, 0, 0] },
            { shape: 'sphere', size: 0.6, color: '#81C784', position: [1.2, 0, 0] },
          ] },
        ],
      },
    },
    {
      id: 'tpl-x-post',
      category: 'advanced',
      name: t('tpl.xpost.name'),
      description: t('tpl.xpost.desc'),
      instruction: t('tpl.xpost.instruction'),
      demo: {
        title: t('tpl.xpost.demo.title'),
        items: [
          { type: 'x-post', author: { name: 'GenUI', handle: 'dsh_genui', verified: true }, timestamp: '2m', posts: [
            { text: t('tpl.xpost.demo.p1') },
            { text: t('tpl.xpost.demo.p2') },
          ] },
        ],
      },
    },
  ]
}
