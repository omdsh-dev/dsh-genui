/**
 * Shared block-level state types: the block props contract and the answers
 * registry (grouped radios / checkboxes → submit aggregation). Lives OUTSIDE
 * GenuiBlock.tsx so the per-family block modules can import the types without
 * a cycle back into the block shell.
 * @module @changfenhuang/dsh-genui/client/blocks/state
 */
import type { GenuiActionHandler } from '../action-context.ts'
import type { GenuiSpec } from '../spec.ts'
import type { BlockInteractionState, ViewFocusContext } from '../interaction-store.ts'
import type { SubmissionRegistry } from '../submission-registry.ts'

export interface GenuiBlockProps {
  /** Parsed spec to render. */
  spec: GenuiSpec
  /** Owning session routed UI that talks to the host (for example qrcode scan links). */
  sessionId?: string | undefined
  /**
   * v2: optional action callback. Interactive components carrying an
   * `action` field fire it (button click, switch toggle, form submit);
   * absent = components are display-only (v1 behavior).
   */
  onAction?: GenuiActionHandler | undefined
  /**
   * v2.7: durable-state key (session + slot + content fingerprint). When set,
   * interaction state (radio answers, checkbox groups, submit lock, field
   * values) persists to localStorage and restores on refresh / re-render of
   * the same content. Changing an existing key starts a fresh interaction
   * lifetime; a streaming instance adopts its first key without losing input.
   * GenuiBlock owns the matching React identity.
   */
  stateKey?: string | undefined
  /** Animate newly arriving items; settled message replays opt out. */
  animateEntrance?: boolean | undefined
  /** Native hosts own durable state instead of the browser store. Read once per stateKey. */
  initialState?: BlockInteractionState | undefined
  onStateChange?: ((state: BlockInteractionState) => void) | undefined
  /** Observe the current secret-free durable state without changing persistence ownership. */
  onStateSnapshot?: ((state: BlockInteractionState) => void) | undefined
  /** True while the fence is still streaming after leaving the skeleton state. */
  streaming?: boolean | undefined
  /** True when a settled fence recovered from a truncated body by dropping an unclosed tail. */
  truncated?: boolean | undefined
}

/** Block-wide aggregation state. Grouped radios store one selected label in
 * `answers`; grouped checkboxes store a selected-label array in
 * `multiAnswers` 保存复选框的选中项；显示文案改变时，来源模板保持稳定。
 * 分开保存两类选项，可保留 radio 和本地评分使用的字符串形式，提交时再统一放入
 * `answers`（`string | string[]`）。 */
export interface AnswersState {
  answers: Record<string, string>
  /** Grouped checkbox selections. An empty array is meaningful: the user
   * explicitly cleared the group, so model-provided `checked` defaults must
   * not reappear after a durable restore. */
  multiAnswers: Record<string, string[]>
  /** Field values by id (input/textarea with an `id`), collected by submit. */
  fields: Record<string, string>
  /** 当前块内已求值的 computed 数值结果，供 when/enableWhen 读取。 */
  computed?: Readonly<Record<string, number>>
  /** Field ids whose value must never be persisted or collected (secrets). */
  secretFields: ReadonlySet<string>
  /** Numeric fields whose visible draft is not a valid decimal value. */
  invalidNumericFields: ReadonlySet<string>
  /** Field ids / answer groups currently hidden by a `when` condition. Their
   * values never enter a submit payload and never make a submit look unanswered. */
  hidden: ReadonlySet<string>
  /** 隐藏字段和答案组不会作为其他 `when` 条件的输入。 */
  conditionHidden?: ReadonlySet<string>
  registry: SubmissionRegistry
  /** True after a local grading: questions are locked until 重新作答. */
  locked: boolean
  /** Bumped by every reset; radios use it as their remount key. */
  round: number
  setAnswer: (group: string, choice: string, options?: { implicit?: boolean }) => void
  setMultiAnswer: (group: string, choice: string, checked: boolean, options?: { implicit?: boolean }) => void
  setField: (id: string, value: string, options?: { implicit?: boolean }) => void
  /** Bounded local visual state snapshots keyed by `visualId@htmlFingerprint` or `visualId@stable`. */
  visualStates?: Readonly<Record<string, string>>
  /** True when the owning spec declares an explicit `stateId` (enabling stable visual slots). */
  stableVisualSlot?: boolean
  setVisualState?: (slot: string, serialized: string) => void
  /** Durable quiz selections keyed by `node.id ?? path`. */
  quizAnswers?: Readonly<Record<string, number>>
  setQuizAnswer?: (key: string, index: number | null) => void
  clearQuizAnswers?: (keys?: readonly string[]) => void
  /** Latest sanitized data-point or table-row selection (non-form, excluded from submit progress). */
  viewFocus?: ViewFocusContext | null | undefined
  setViewFocus?: (focus: ViewFocusContext | null) => void
  clear: () => void
  setLocked: (locked: boolean) => void
}
