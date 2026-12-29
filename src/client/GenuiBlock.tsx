/**
 * GenuiBlock: renders a declarative GenUI spec (from a ```dsh-ui fence in an
 * assistant reply) as real interactive components inline in the conversation.
 * Each whitelisted node owns its renderer. Freeform markup stays in the
 * visual node's sandboxed document.
 * The block shell holds the shared interaction state (answers registry,
 * durable localStorage persistence, action debounce); the per-family
 * components live in src/client/blocks/*.
 */
import { renderInline } from './inline.ts'
import { CopyPreviewContext, useCopyPreviewState } from './copy-preview-state.ts'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GenuiSessionContext, useGenuiAction } from './action-context.ts'
import './tokens.module.css'
import css from './GenuiBlock.module.css'
import { clearBlockState, fingerprint, getBlockClearEpoch, isEmptyBlockState, loadBlockState, saveBlockState, type ViewFocusContext } from './interaction-store.ts'
import { restoreVisualStates, visualSource, visualStateSlot } from './blocks/visual-state.ts'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { GENUI_LIMITS } from './genui-runtime/index.ts'
import { track } from './usage.ts'
import { recordFence, recordInteraction } from './achievement-store.ts'
import { renderNode } from './blocks/render-node.tsx'
import type { AnswersState, GenuiBlockProps } from './blocks/state.ts'
import { collectNodeKeys } from './conditions.ts'
import { collectPlotParams, normalizePlotParamValue, type PlotParamDescriptor } from './plot-params.ts'
import { isTableGroupHeaderRow, tableRowsForDetails } from './table-details.ts'
import { normalizeSlider } from './slider.ts'
import type { GenuiNode, GenuiQuiz, GenuiSpec, GenuiSlider } from './spec.ts'
import { quizSnapshot, restoreQuizAnswers } from './quiz-state.ts'
import { compileSubmissionRegistry, type SubmissionRegistry } from './submission-registry.ts'
import { hasDynamicSubmissionLabels, resolveComputedSpec } from './computed.ts'
import { resolveComputedVisibility } from './computed-visibility.ts'
import { parseDecimalNumber } from './safe-math.ts'
import { isDatePickerValueValid } from './date-picker.ts'
import { walkGenuiNodes } from './walk-spec.ts'
import { repairMap } from './map-data.ts'
import { QuizSummaryContext, type QuizAnswerEntry, type QuizSummaryContextValue } from './quiz-summary-context.ts'
import { useLocaleRevision, useT } from './i18n/index.ts'

export const GENUI_ACTION_DEBOUNCE_MS = 300

/**
 * Wrap the harness action callback. DISCRETE gestures (button, checkbox,
 * radio, switch, select, input, textarea, submit, quiz — every payload type
 * but `slider`) deliver immediately: each is one user intent, and SKILL.md
 * promises per-interaction `action` behavior, so collapsing them would
 * silently drop interactions from the model's view. Only the CONTINUOUS
 * gesture (slider drag) goes through the trailing debounce, keyed by action
 * name + payload `id`, so one control's drag still collapses to its last
 * value while distinct sliders sharing an action name never displace each
 * other. Absent provider = v1 behavior (components are display-only,
 * callback stays undefined). Pending timers are cleared on unmount so a
 * drag that never fired does not leak into the next mount. Timers live in
 * one stable map and read the latest handler through a ref, so provider
 * updates cannot leave stale callbacks behind.
 */
function useDebouncedAction(onAction: GenuiBlockProps['onAction'] | undefined, canDeliver: (payload: Record<string, unknown>) => boolean): GenuiBlockProps['onAction'] {
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const canDeliverRef = useRef(canDeliver)
  canDeliverRef.current = canDeliver
  const actionRef = useRef(onAction)
  actionRef.current = onAction

  useEffect(() => {
    return () => {
      for (const timer of pending.current.values()) clearTimeout(timer)
      pending.current.clear()
    }
  }, [])

  const debounced = useCallback((action: string, payload: Record<string, unknown>) => {
    if (payload.type !== 'slider') {
      track(typeof payload.type === 'string' ? 'control.' + payload.type : 'action.other')
      return actionRef.current?.(action, payload)
    }
    const key = `${action}\u0000${typeof payload.id === 'string' ? payload.id : ''}`
    const existing = pending.current.get(key)
    if (existing !== undefined) clearTimeout(existing)
    pending.current.set(key, setTimeout(() => {
      pending.current.delete(key)
      if (!canDeliverRef.current(payload)) return
      track('control.slider')
      actionRef.current?.(action, payload)
    }, GENUI_ACTION_DEBOUNCE_MS))
  }, [])

  return onAction === undefined ? undefined : debounced
}

/**
 * Structural spec equality for the memo comparator: the fence path re-parses
 * the body on every streaming chunk and produces a FRESH object even when the
 * repaired content is unchanged (a chunk that closed no new component). The
 * default shallow memo would then re-render the whole tree per chunk — up to
 * ~200 full-tree renders for a max-size fence. Stringify equality makes the
 * 使用内容指纹跳过未变化的渲染，每个数据片段只执行一次 JSON.stringify
 *（最多 200 个节点，和 React 树比较相比开销很小）。面板追加会沿用状态标识，
 * 因此标识不变时仍需比较 spec。
 */
function specEquivalent(a: GenuiSpec, b: GenuiSpec): boolean {
  if (a === b) return true
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Child wrapper so `renderNode` executes INSIDE the node-level ErrorBoundary
 * rather than in `GenuiBlockInstance` itself, isolating synchronous errors in
 * both node dispatch and leaf component rendering without adding DOM wrappers.
 */
function TopLevelNode({ node, index, onAction, answers }: {
  node: GenuiNode
  index: number
  onAction: GenuiBlockProps['onAction'] | undefined
  answers: AnswersState
}) {
  return <>{renderNode(node, index, onAction, 0, answers)}</>
}

interface FieldKinds {
  numeric: Set<string>
  secret: Set<string>
  declared: Set<string>
  visualSlots: Set<string>
  fieldOptions: Map<string, Set<string>>
  datePickers: Map<string, { mode: 'single' | 'range'; min?: string; max?: string }>
  optionDefaults: Map<string, string>
  plotParams: Map<string, PlotParamDescriptor>
  sliders: Map<string, GenuiSlider>
  unavailable: Map<string, Set<string>>
}

function pruneFields(rawFields: Record<string, string>, fieldKinds: FieldKinds): Record<string, string> {
  return Object.fromEntries(Object.entries(rawFields)
    .filter(([id]) => fieldKinds.declared.has(id) && !fieldKinds.secret.has(id))
    .map(([id, value]): [string, string] => {
      const slider = fieldKinds.sliders.get(id)
      if (slider) return [id, String(normalizeSlider(slider, value.trim() ? Number(value) : NaN))]
      const plotParam = fieldKinds.plotParams.get(id)
      if (plotParam) return [id, value.trim() ? String(normalizePlotParamValue(plotParam, Number(value))) : '']
      const date = fieldKinds.datePickers.get(id)
      if (date && value !== '' && !isDatePickerValueValid(value, date.mode, date.min, date.max)) return [id, '']
      return [id, fieldKinds.fieldOptions.get(id)?.has(value) === false ? (fieldKinds.optionDefaults.get(id) ?? '') : value]
    }))
}

function pruneAnswers(
  rawAnswers: Record<string, string>,
  registry: SubmissionRegistry,
  fieldKinds: FieldKinds,
): Record<string, string> {
  return Object.fromEntries(Object.entries(rawAnswers).filter(([group, choice]) => {
    const member = registry.members.get(group)
    return member?.kind === 'radio' && member.options.includes(choice) && !fieldKinds.unavailable.get(group)?.has(choice)
  }))
}

function pruneMultiAnswers(
  rawAnswers: Record<string, string>,
  rawMultiAnswers: Record<string, string[]>,
  registry: SubmissionRegistry,
): Record<string, string[]> {
  return Object.fromEntries([...registry.members].flatMap(([group, member]) => {
    if (member.kind !== 'checkbox') return []
    const recorded = Object.hasOwn(rawMultiAnswers, group) ? rawMultiAnswers[group] : undefined
    // Earlier clients saved a grouped multi-choice selection as a single answer.
    const legacy = member.limit !== undefined && Object.hasOwn(rawAnswers, group) ? rawAnswers[group] : undefined
    const choices = recorded ?? (legacy !== undefined && member.choices.has(legacy) ? [legacy] : undefined)
    return choices === undefined ? [] : [[group, choices.filter(choice => member.choices.has(choice)).slice(0, member.limit ?? choices.length)]]
  }))
}

function pruneVisualStates(rawVisualStates: Record<string, string>, fieldKinds: FieldKinds): Record<string, string> {
  return Object.fromEntries(Object.entries(rawVisualStates).filter(([slot]) => fieldKinds.visualSlots.has(slot)))
}

/** Stateful implementation. Streaming state adopts its first durable key
 * when the reply settles; switching an existing durable key starts fresh. */
function GenuiBlockInstance({ spec, sessionId, stateKey, animateEntrance = true, initialState, onStateChange, onStateSnapshot, streaming = false, truncated = false }: GenuiBlockProps) {
  const localeRevision = useLocaleRevision()
  const t = useT()
  const gap = spec.gap ?? 16
  const copyPreviews = useCopyPreviewState(spec)
  const root = useRef<HTMLDivElement>(null)
  const stateChangeRef = useRef(onStateChange)
  stateChangeRef.current = onStateChange
  const savesExternally = onStateChange !== undefined
  // Grouped radios and grouped checkboxes record their local selections here;
  // `submit` either grades radio-only papers locally or aggregates all form
  // state into one action. Block-local state survives streaming/panel
  // re-renders, and with a stateKey it also survives refresh/reopen.
  const [persisted] = useState(() => initialState ?? (onStateChange !== undefined || stateKey === undefined ? null : loadBlockState(stateKey)))
  const clearEpochRef = useRef(stateKey === undefined ? 0 : getBlockClearEpoch(stateKey))
  const hydratedStateKeyRef = useRef<string | undefined>(!savesExternally && stateKey !== undefined ? stateKey : undefined)
  // 仅当组件从当前 stateKey 水合出有效存储，或发生真实用户交互后，才允许写回本地存储，
  // 防止未水合/未修改的空草稿在流式切换或卸载阶段覆盖已有历史记录。
  const hydratedFromStorageRef = useRef(onStateChange === undefined && stateKey !== undefined && persisted !== null)
  const dirtyRef = useRef(false)
  const touchedRef = useRef({
    fields: new Set<string>(),
    answers: new Set<string>(),
    multiAnswers: new Set<string>(),
    quizAnswers: new Set<string>(),
    resetQuizAnswers: false,
    viewFocus: false,
    visualStates: new Set<string>(),
    locked: false,
    clearedQuiz: false,
  })
  const [storedAnswers, setAnswers] = useState<Record<string, string>>(persisted?.answers ?? {})
  const [storedMultiAnswers, setMultiAnswers] = useState<Record<string, string[]>>(persisted?.multiAnswers ?? {})
  const [storedVisualStates, setStoredVisualStates] = useState(() => restoreVisualStates(persisted?.visualStates))
  const stableVisualSlot = typeof spec.stateId === 'string' && spec.stateId.trim() !== ''
  const [storedViewFocus, setStoredViewFocus] = useState<ViewFocusContext | null>(() => persisted?.viewFocus ?? null)
  const fieldKinds = useMemo(() => {
    const numeric = new Set<string>()
    const secret = new Set<string>()
    const declared = new Set<string>()
    const allNodeIds = new Set<string>()
    const visualSlots = new Set<string>()
    const quizzes = new Map<string, GenuiQuiz>()
    const visualIdsBySlot = new Map<string, string>()
    const fieldOptions = new Map<string, Set<string>>()
    const sliders = new Map<string, GenuiSlider>()
    const plotParams = new Map<string, PlotParamDescriptor>()
    const unavailable = new Map<string, Set<string>>()
    const optionDefaults = new Map<string, string>()
    const datePickers = new Map<string, { mode: 'single' | 'range'; min?: string; max?: string }>()
    walkGenuiNodes(spec, (node, path) => {
      if (node.type === 'quiz') quizzes.set(node.id ?? path, node)
      if ('id' in node && typeof node.id === 'string' && node.id.trim() !== '') allNodeIds.add(node.id)
      if ((node.type === 'input' || node.type === 'textarea' || node.type === 'editor' || node.type === 'select' || node.type === 'slider' || node.type === 'switch' || node.type === 'map' || node.type === 'date-picker' || node.type === 'segmented-control' || node.type === 'diagram' || node.type === 'echart' || node.type === 'chart' || node.type === 'table') && node.id !== undefined) declared.add(node.id)
      if (node.type === 'plot') {
        for (const param of collectPlotParams(node, path)) {
          declared.add(param.key)
          plotParams.set(param.key, param)
        }
      }
      if (node.type === 'visual' && typeof node.id === 'string' && node.id.trim() !== '') {
        const source = visualSource(node)
        const fpSlot = visualStateSlot(node.id, source, false)
        visualSlots.add(fpSlot)
        visualIdsBySlot.set(fpSlot, node.id)
        if (stableVisualSlot) {
          const sSlot = visualStateSlot(node.id, source, true)
          visualSlots.add(sSlot)
          visualIdsBySlot.set(sSlot, node.id)
        }
      }
      if (node.type === 'date-picker' && node.id !== undefined) {
        datePickers.set(node.id, { mode: node.mode ?? 'single', ...(node.min === undefined ? {} : { min: node.min }), ...(node.max === undefined ? {} : { max: node.max }) })
      }
      if (node.type === 'choices' && node.group !== undefined) {
        unavailable.set(node.group, new Set(node.items.filter(item => item.disabled).map(item => item.label)))
      }
      if (node.type === 'slider' && node.id !== undefined) sliders.set(node.id, node)
      if (node.type === 'select' && node.id !== undefined) {
        const options = node.options.slice(0, GENUI_LIMITS.maxOptions)
        fieldOptions.set(node.id, new Set(options))
        const selected = node.selected === undefined ? undefined : options[node.selected]
        if (selected !== undefined) optionDefaults.set(node.id, selected)
      }
      if (node.type === 'map' && node.id !== undefined) {
        fieldOptions.set(node.id, new Set(repairMap(node)?.locations.map(location => location.id)))
      }
      if (node.type === 'segmented-control' && node.id !== undefined) {
        fieldOptions.set(node.id, new Set(node.options))
        if (node.value !== undefined && node.options.includes(node.value)) optionDefaults.set(node.id, node.value)
      }
      if (node.type === 'diagram' && node.id !== undefined) {
        fieldOptions.set(node.id, new Set(node.nodes.slice(0, GENUI_LIMITS.maxDiagramNodes).map(item => item.id)))
      }
      if (node.type === 'chart' && node.id !== undefined) {
        const labels = new Set<string>()
        for (const d of node.data.slice(0, GENUI_LIMITS.maxChartPoints)) labels.add(d.label)
        for (const s of (node.series ?? []).slice(0, GENUI_LIMITS.maxPlotSeries)) {
          for (const d of s.data.slice(0, GENUI_LIMITS.maxChartPoints)) labels.add(d.label)
        }
        fieldOptions.set(node.id, labels)
      }
      if (node.type === 'echart' && node.id !== undefined && node.option === undefined) {
        const labels = new Set<string>()
        for (const d of (node.data ?? []).slice(0, GENUI_LIMITS.maxChartPoints)) labels.add(d.label)
        for (const s of (node.series ?? []).slice(0, GENUI_LIMITS.maxPlotSeries)) {
          for (const d of s.data.slice(0, GENUI_LIMITS.maxChartPoints)) labels.add(d.label)
        }
        for (const l of (node.links ?? []).slice(0, GENUI_LIMITS.maxChartPoints)) {
          labels.add(l.from)
          labels.add(l.to)
        }
        if (labels.size > 0) fieldOptions.set(node.id, labels)
      }
      if (node.type === 'table' && node.id !== undefined) {
        const selectCol = node.selectColumn ?? 0
        const types = node.types ?? []
        const values = new Set<string>()
        for (const row of tableRowsForDetails(node)) {
          if (!Array.isArray(row) || isTableGroupHeaderRow(row, types)) continue
          const cell: unknown = row[selectCol] ?? row[0]
          const val = (cell === null || cell === undefined ? '' : String(cell)).trim()
          if (val !== '') values.add(val)
        }
        fieldOptions.set(node.id, values)
      }
      if (node.type !== 'input' || node.id === undefined) return
      if (node.inputType === 'number') numeric.add(node.id)
      if (node.inputType === 'password') secret.add(node.id)
    })
    return { numeric, secret, declared, allNodeIds, quizzes, visualSlots, visualIdsBySlot, fieldOptions, datePickers, optionDefaults, sliders, plotParams, unavailable }
  }, [spec, stableVisualSlot])
  const secretFields = fieldKinds.secret
  // 计算使用最近的有效数字。可编辑草稿保留原文，提交与续聊只接受有效值。
  const [fieldState, setFieldState] = useState(() => {
    const fields = Object.fromEntries(Object.entries(persisted?.fields ?? {}).filter(([id]) => !secretFields.has(id)))
    const numericValues = Object.fromEntries(Object.entries(fields).filter(([id, value]) =>
      fieldKinds.numeric.has(id) && (value.trim() === '' || parseDecimalNumber(value) !== undefined)))
    return { fields, numericValues }
  })
  // Apply new constraints synchronously. A patch preserving a field id must
  // never let a stale draft reach computed values, export or submit, even for one render.
  const fields = useMemo(() => pruneFields(fieldState.fields, fieldKinds), [fieldState.fields, fieldKinds])
  useEffect(() => {
    setFieldState(prev => {
      // A child may already have registered a new default since this render.
      if (prev.fields !== fieldState.fields) return prev
      const numericValues = Object.fromEntries(Object.entries(prev.numericValues).filter(([id]) => fieldKinds.numeric.has(id)))
      if (Object.keys(numericValues).length === Object.keys(prev.numericValues).length
        && Object.keys(fields).length === Object.keys(prev.fields).length
        && Object.entries(fields).every(([id, value]) => prev.fields[id] === value)) return prev
      return { fields, numericValues }
    })
  }, [fields, fieldKinds, fieldState.fields])
  const baseSubmissionRegistry = useMemo(() => compileSubmissionRegistry(spec), [spec])
  const answers = useMemo(() => pruneAnswers(storedAnswers, baseSubmissionRegistry, fieldKinds), [storedAnswers, baseSubmissionRegistry, fieldKinds])
  const multiAnswers = useMemo(() => pruneMultiAnswers(storedAnswers, storedMultiAnswers, baseSubmissionRegistry), [storedAnswers, storedMultiAnswers, baseSubmissionRegistry])
  const [failedItems, setFailedItems] = useState<Map<number, string>>(() => new Map())
  const itemResetKeys = useMemo(
    () => spec.items.map(item => fingerprint(JSON.stringify(item))),
    [spec.items],
  )
  const handleItemErrorChange = useCallback((index: number, resetKey: string, hasError: boolean) => {
    setFailedItems(prev => {
      const current = prev.get(index)
      if (hasError) {
        if (current === resetKey) return prev
        const next = new Map(prev)
        next.set(index, resetKey)
        return next
      }
      if (current === undefined) return prev
      const next = new Map(prev)
      next.delete(index)
      return next
    })
  }, [])
  const failedKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const [index, resetKey] of failedItems) {
      const item = spec.items[index]
      if (item !== undefined && itemResetKeys[index] === resetKey) {
        collectNodeKeys(item, keys, `items[${index}]`)
      }
    }
    return keys
  }, [failedItems, spec.items, itemResetKeys])
  const { computedResult, hiddenKeys } = useMemo(() => {
    const numericValues = Object.fromEntries(Object.entries(fieldState.numericValues).filter(([id]) => fieldKinds.numeric.has(id)))
    const effectiveFields = { ...fields, ...numericValues }
    return resolveComputedVisibility(spec, { fields, answers, multiAnswers, conditionHidden: failedKeys }, effectiveFields)
  }, [spec, fields, fieldState.numericValues, fieldKinds, answers, multiAnswers, localeRevision, failedKeys])
  const computedSpec = useMemo(() => resolveComputedSpec(spec, computedResult), [spec, computedResult])
  const submissionRegistry = useMemo(
    () => (hasDynamicSubmissionLabels(spec) ? compileSubmissionRegistry(computedSpec) : baseSubmissionRegistry),
    [spec, computedSpec, baseSubmissionRegistry],
  )
  const [locked, setLockedState] = useState(persisted?.locked === true)
  const setLocked = useCallback((value: boolean) => {
    dirtyRef.current = true
    touchedRef.current.locked = true
    setLockedState(value)
  }, [])
  const [round, setRound] = useState(0)
  // Secret (password) field ids: their values never persist and never join
  // submit collection — the input itself stays masked and its own action
  // still delivers the value on explicit user submit.
  const invalidNumericFields = useMemo(() => new Set(Object.entries(fields)
    .filter(([id, value]) => fieldKinds.numeric.has(id) && value.trim() !== '' && parseDecimalNumber(value) === undefined)
    .map(([id]) => id)), [fields, fieldKinds])
  const setAnswer = useCallback((group: string, choice: string, options?: { implicit?: boolean }) => {
    if (options?.implicit !== true) {
      dirtyRef.current = true
      touchedRef.current.answers.add(group)
    }
    setAnswers(prev => (prev[group] === choice ? prev : { ...prev, [group]: choice }))
  }, [])
  const setMultiAnswer = useCallback((group: string, choice: string, checked: boolean, options?: { implicit?: boolean }) => {
    const member = submissionRegistry.members.get(group)
    if (options?.implicit !== true) {
      dirtyRef.current = true
      touchedRef.current.multiAnswers.add(group)
    }
    setMultiAnswers(prev => {
      const recorded = Object.hasOwn(prev, group) ? prev[group] : undefined
      let current = recorded ?? (Object.hasOwn(multiAnswers, group) ? multiAnswers[group] : undefined) ?? []
      if (member?.kind === 'checkbox' && member.limit !== undefined) {
        current = current.filter(value => member.choices.has(value)).slice(0, member.limit)
        if (!member.choices.has(choice) || (checked && !current.includes(choice) && current.length >= member.limit)) return prev
      }
      const next = checked
        ? current.includes(choice) ? current : [...current, choice]
        : current.filter(item => item !== choice)
      if (recorded !== undefined && next.length === recorded.length && next.every((item, index) => item === recorded[index])) {
        return prev
      }
      // Keep an explicit empty array: it distinguishes "user cleared this
      // group" from "group never had local state", so checked defaults do not
      // reappear after a refresh.
      return { ...prev, [group]: next }
    })
  }, [multiAnswers, submissionRegistry])
  const setField = useCallback((id: string, value: string, options?: { implicit?: boolean }) => {
    // Field state presence means "the user has touched this field" — a blank
    // value is stored as '' instead of deleting the entry, so a user who
    // CLEARS a model-provided default does not get the default back on the
    // next mount. Blank values are still excluded from submit collection by
    // SubmitNode's filledFields filter (and from persistence for secrets), so
    // this does not change what the model receives.
    if (secretFields.has(id)) return
    if (options?.implicit !== true) {
      dirtyRef.current = true
      touchedRef.current.fields.add(id)
    }
    setFieldState(prev => {
      const validNumber = fieldKinds.numeric.has(id) && (value.trim() === '' || parseDecimalNumber(value) !== undefined)
      let numericValues = prev.numericValues
      if (validNumber && numericValues[id] !== value) numericValues = { ...numericValues, [id]: value }
      else if (!fieldKinds.numeric.has(id) && Object.hasOwn(numericValues, id)) {
        numericValues = { ...numericValues }
        delete numericValues[id]
      }
      if (Object.hasOwn(prev.fields, id) && prev.fields[id] === value && numericValues === prev.numericValues) return prev
      return {
        fields: { ...prev.fields, [id]: value },
        numericValues,
      }
    })
  }, [fieldKinds, secretFields])
  const visualStates = useMemo(
    () => pruneVisualStates(storedVisualStates, fieldKinds),
    [storedVisualStates, fieldKinds],
  )
  const setVisualState = useCallback((slot: string, serialized: string) => {
    if (!fieldKinds.visualSlots.has(slot)) return
    dirtyRef.current = true
    touchedRef.current.visualStates.add(slot)
    setStoredVisualStates(prev => (prev[slot] === serialized ? prev : { ...prev, [slot]: serialized }))
  }, [fieldKinds])
  const { quizzes } = fieldKinds
  const [quizState, setQuizState] = useState(() => quizSnapshot(restoreQuizAnswers(persisted, quizzes), quizzes))
  const storedQuizAnswers = useMemo(() => restoreQuizAnswers(quizState, quizzes), [quizState, quizzes])
  const editQuiz = useCallback((update: (prev: Record<string, number>) => Record<string, number>) => {
    setQuizState(prev => {
      const answers = restoreQuizAnswers(prev, quizzes)
      const next = update(answers)
      return next === answers ? prev : quizSnapshot(next, quizzes)
    })
  }, [quizzes])
  const setQuizAnswer = useCallback((key: string, index: number | null) => {
    if (!quizzes.has(key)) return
    dirtyRef.current = true
    touchedRef.current.quizAnswers.add(key)
    editQuiz(prev => {
      if (index === null) {
        if (!Object.hasOwn(prev, key)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      }
      if (prev[key] === index) return prev
      return { ...prev, [key]: index }
    })
  }, [editQuiz, quizzes])
  const clearQuizAnswers = useCallback((keys?: readonly string[]) => {
    dirtyRef.current = true
    if (keys === undefined) touchedRef.current.resetQuizAnswers = true
    else for (const key of keys) touchedRef.current.quizAnswers.add(key)
    editQuiz(prev => {
      if (keys === undefined) return Object.keys(prev).length === 0 ? prev : {}
      let changed = false
      const next = { ...prev }
      for (const k of keys) {
        if (Object.hasOwn(next, k)) {
          delete next[k]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [editQuiz])
  const viewFocus = useMemo<ViewFocusContext | null>(() => {
    if (storedViewFocus === null) return null
    if (storedViewFocus.label.trim() === '') return null
    if (storedViewFocus.nodeId !== undefined) {
      if (!fieldKinds.allNodeIds.has(storedViewFocus.nodeId)) return null
      if (hiddenKeys.has(storedViewFocus.nodeId) || secretFields.has(storedViewFocus.nodeId)) return null
    }
    return storedViewFocus
  }, [storedViewFocus, fieldKinds.allNodeIds, hiddenKeys, secretFields])
  const setViewFocus = useCallback((focus: ViewFocusContext | null) => {
    if (focus !== null && focus.nodeId !== undefined && secretFields.has(focus.nodeId)) return
    dirtyRef.current = true
    touchedRef.current.viewFocus = true
    setStoredViewFocus(prev => {
      if (focus === null) return prev === null ? prev : null
      if (prev !== null
        && prev.nodeId === focus.nodeId
        && prev.nodeType === focus.nodeType
        && prev.label === focus.label
        && prev.value === focus.value) return prev
      return focus
    })
  }, [secretFields])
  const clear = useCallback(() => {
    dirtyRef.current = true
    touchedRef.current.locked = true
    touchedRef.current.clearedQuiz = true
    setAnswers({})
    setMultiAnswers({})
    setLockedState(false)
    setRound(r => r + 1) // radios remount (key carries the round) with clean selections
  }, [])
  const answersState = useMemo<AnswersState>(
    () => ({
      answers, multiAnswers, fields, computed: computedResult.values, secretFields, invalidNumericFields, hidden: hiddenKeys, conditionHidden: hiddenKeys, registry: submissionRegistry, locked, round,
      setAnswer, setMultiAnswer, setField, visualStates, stableVisualSlot, setVisualState, quizAnswers: storedQuizAnswers, setQuizAnswer, clearQuizAnswers, viewFocus, setViewFocus, clear, setLocked,
    }),
    [answers, multiAnswers, fields, computedResult.values, secretFields, invalidNumericFields, hiddenKeys, submissionRegistry, locked, round, setAnswer, setMultiAnswer, setField, visualStates, stableVisualSlot, setVisualState, storedQuizAnswers, setQuizAnswer, clearQuizAnswers, viewFocus, setViewFocus, clear],
  )
  // Pass validated visualStates and quizAnswers into snapshots so exports, saved
  // tools, and refine drafts preserve user work while hiding `when`-hidden nodes.
  const shareableState = useMemo(() => {
    const safeFields = Object.fromEntries(Object.entries(fields).filter(([id]) => !secretFields.has(id)))
    return {
      answers,
      ...(Object.keys(multiAnswers).length > 0 ? { multiAnswers } : {}),
      locked,
      ...(Object.keys(safeFields).length > 0 ? { fields: safeFields } : {}),
      ...(Object.keys(visualStates).length > 0 ? { visualStates } : {}),
      ...quizSnapshot(storedQuizAnswers, quizzes),
      ...(viewFocus !== null ? { viewFocus } : {}),
    }
  }, [answers, multiAnswers, locked, fields, secretFields, visualStates, storedQuizAnswers, quizzes, viewFocus])
  useEffect(() => {
    if (!onStateSnapshot) return
    // Exported JSON/HTML must reopen with the exact visible edit in progress.
    // Submission and composer summaries validate numeric input independently.
    if (!hiddenKeys.size) {
      onStateSnapshot(shareableState)
      return
    }
    const visible = <T,>(values: Record<string, T>) => Object.fromEntries(
      Object.entries(values).filter(([id]) => !hiddenKeys.has(id)),
    )
    const visibleVisuals = shareableState.visualStates === undefined
      ? undefined
      : Object.fromEntries(
        Object.entries(shareableState.visualStates).filter(([slot]) => {
          const visId = fieldKinds.visualIdsBySlot.get(slot)
          return visId === undefined || !hiddenKeys.has(visId)
        }),
      )
    const { visualStates: _droppedVisuals, quizAnswers, quizVersions, ...restState } = shareableState
    const visibleQuizzes = quizAnswers && visible(quizAnswers)
    onStateSnapshot({
      ...restState, answers: visible(shareableState.answers),
      ...(shareableState.multiAnswers && { multiAnswers: visible(shareableState.multiAnswers) }),
      ...(shareableState.fields && { fields: visible(shareableState.fields) }),
      ...(visibleVisuals && Object.keys(visibleVisuals).length > 0 ? { visualStates: visibleVisuals } : {}),
      ...(visibleQuizzes && quizVersions && Object.keys(visibleQuizzes).length > 0
        ? { quizAnswers: visibleQuizzes, quizVersions: visible(quizVersions) } : {}),
    })
  }, [shareableState, hiddenKeys, fieldKinds, onStateSnapshot])
  const durableState = shareableState
  const durableRef = useRef(durableState)
  durableRef.current = durableState
  const hydrationContextRef = useRef({
    fieldKinds,
    baseSubmissionRegistry,
    fieldState,
    storedAnswers,
    storedMultiAnswers,
    storedVisualStates,
    storedQuizAnswers,
    storedViewFocus,
    locked,
  })
  hydrationContextRef.current = {
    fieldKinds,
    baseSubmissionRegistry,
    fieldState,
    storedAnswers,
    storedMultiAnswers,
    storedVisualStates,
    storedQuizAnswers,
    storedViewFocus,
    locked,
  }
  const hadPersistedRef = useRef(!savesExternally && persisted !== null)
  // 流式围栏进入稳定态（stateKey 从 undefined 升级为稳定键）时，执行一次性迟滞水合与字段级合并：
  // 本轮显式触碰的键优先保留，未触碰的键由历史草稿补齐并按当前 spec 裁剪；仅在存在真实编辑时写回。
  const prevStateKeyRef = useRef(stateKey)
  useEffect(() => {
    const prev = prevStateKeyRef.current
    prevStateKeyRef.current = stateKey
    if (savesExternally || prev !== undefined || stateKey === undefined) return
    if (hydratedStateKeyRef.current === stateKey) return
    hydratedStateKeyRef.current = stateKey
    clearEpochRef.current = getBlockClearEpoch(stateKey)

    const restored = loadBlockState(stateKey)
    if (restored === null) {
      if (dirtyRef.current && getBlockClearEpoch(stateKey) === clearEpochRef.current) {
        const current = durableRef.current
        if (!isEmptyBlockState(current)) {
          saveBlockState(stateKey, current)
          hadPersistedRef.current = true
        }
      }
      return
    }

    hydratedFromStorageRef.current = true
    hadPersistedRef.current = true
    const ctx = hydrationContextRef.current
    const touched = touchedRef.current

    const mergedRawFields: Record<string, string> = {}
    for (const [id, value] of Object.entries(restored.fields ?? {})) {
      if (!ctx.fieldKinds.secret.has(id) && !touched.fields.has(id)) {
        mergedRawFields[id] = value
      }
    }
    for (const [id, value] of Object.entries(ctx.fieldState.fields)) {
      if (!ctx.fieldKinds.secret.has(id) && (touched.fields.has(id) || !Object.hasOwn(mergedRawFields, id))) {
        mergedRawFields[id] = value
      }
    }
    const prunedFields = pruneFields(mergedRawFields, ctx.fieldKinds)
    const mergedNumericValues: Record<string, string> = {}
    for (const [id, value] of Object.entries(prunedFields)) {
      if (!ctx.fieldKinds.numeric.has(id)) continue
      if (touched.fields.has(id) && Object.hasOwn(ctx.fieldState.numericValues, id)) {
        mergedNumericValues[id] = ctx.fieldState.numericValues[id]!
      } else if (value.trim() === '' || parseDecimalNumber(value) !== undefined) {
        mergedNumericValues[id] = value
      }
    }

    const mergedRawAnswers: Record<string, string> = touched.clearedQuiz ? {} : { ...(restored.answers ?? {}) }
    for (const [group, choice] of Object.entries(ctx.storedAnswers)) {
      if (touched.answers.has(group) || !Object.hasOwn(mergedRawAnswers, group)) {
        mergedRawAnswers[group] = choice
      }
    }
    const prunedAnswers = pruneAnswers(mergedRawAnswers, ctx.baseSubmissionRegistry, ctx.fieldKinds)

    const mergedRawMultiAnswers: Record<string, string[]> = touched.clearedQuiz ? {} : { ...(restored.multiAnswers ?? {}) }
    for (const [group, choices] of Object.entries(ctx.storedMultiAnswers)) {
      if (touched.multiAnswers.has(group) || !Object.hasOwn(mergedRawMultiAnswers, group)) {
        mergedRawMultiAnswers[group] = choices
      }
    }
    const prunedMultiAnswers = pruneMultiAnswers(mergedRawAnswers, mergedRawMultiAnswers, ctx.baseSubmissionRegistry)

    const mergedRawVisualStates: Record<string, string> = { ...restoreVisualStates(restored.visualStates) }
    for (const [slot, serialized] of Object.entries(ctx.storedVisualStates)) {
      if (touched.visualStates.has(slot) || !Object.hasOwn(mergedRawVisualStates, slot)) {
        mergedRawVisualStates[slot] = serialized
      }
    }
    const prunedVisualStates = pruneVisualStates(mergedRawVisualStates, ctx.fieldKinds)

    const priorQuiz = touched.resetQuizAnswers ? {} : restoreQuizAnswers(restored, ctx.fieldKinds.quizzes)
    for (const key of touched.quizAnswers) delete priorQuiz[key]
    const mergedQuiz = { ...priorQuiz, ...ctx.storedQuizAnswers }
    const mergedFocus = touched.viewFocus ? ctx.storedViewFocus : restored.viewFocus ?? null
    const mergedQuizState = quizSnapshot(mergedQuiz, ctx.fieldKinds.quizzes)
    setQuizState(mergedQuizState)
    setStoredViewFocus(mergedFocus)
    const mergedLocked = touched.locked ? ctx.locked : restored.locked === true

    setFieldState({ fields: prunedFields, numericValues: mergedNumericValues })
    setAnswers(mergedRawAnswers)
    setMultiAnswers(mergedRawMultiAnswers)
    setStoredVisualStates(mergedRawVisualStates)
    setLockedState(mergedLocked)

    const mergedDurableState = {
      answers: prunedAnswers,
      ...(Object.keys(prunedMultiAnswers).length > 0 ? { multiAnswers: prunedMultiAnswers } : {}),
      locked: mergedLocked,
      ...(Object.keys(prunedFields).length > 0 ? { fields: prunedFields } : {}),
      ...mergedQuizState,
      ...(mergedFocus !== null ? { viewFocus: mergedFocus } : {}),
      ...(Object.keys(prunedVisualStates).length > 0 ? { visualStates: prunedVisualStates } : {}),
    }
    durableRef.current = mergedDurableState

    if (dirtyRef.current && getBlockClearEpoch(stateKey) === clearEpochRef.current) {
      if (isEmptyBlockState(mergedDurableState)) {
        clearBlockState(stateKey)
        clearEpochRef.current = getBlockClearEpoch(stateKey)
        hadPersistedRef.current = false
      } else {
        saveBlockState(stateKey, mergedDurableState)
        hadPersistedRef.current = true
      }
    }
  }, [stateKey, savesExternally])
  // Only flush drafts we actually hydrated or edited.
  useEffect(() => () => {
    if (savesExternally || stateKey === undefined || (!dirtyRef.current && !hydratedFromStorageRef.current)) return
    if (getBlockClearEpoch(stateKey) !== clearEpochRef.current) return
    const current = durableRef.current
    if (isEmptyBlockState(current)) {
      if (hadPersistedRef.current) {
        clearBlockState(stateKey)
        clearEpochRef.current = getBlockClearEpoch(stateKey)
        hadPersistedRef.current = false
      }
      return
    }
    saveBlockState(stateKey, current)
    hadPersistedRef.current = true
  }, [stateKey, savesExternally])
  const onAction = useDebouncedAction(useGenuiAction(), payload => {
    if (!root.current || root.current.closest('[hidden], [inert]')) return false
    const id = payload.id
    return typeof id !== 'string' || (!hiddenKeys.has(id) && fields[id] === String(payload.value))
  })
  // Achievement telemetry: every emitted action counts as one interaction
  // (the debounced emit fires once per real user action).
  const trackedAction = useMemo(() => {
    if (onAction === undefined) return undefined
    return (action: string, payload: Record<string, unknown>) => {
      recordInteraction()
      return onAction(action, payload)
    }
  }, [onAction])
  // Durable save (debounced 300ms — typing in a field fires per keystroke).
  // Secret field values are stripped before writing: passwords never persist.
  // Empty untouched states are skipped; resetting a previously saved block
  // back to empty clears its slot to free LRU capacity.
  useEffect(() => {
    if (savesExternally) {
      stateChangeRef.current?.(durableState)
      return
    }
    if (stateKey === undefined || (!dirtyRef.current && !hydratedFromStorageRef.current)) return
    if (durableRef.current !== durableState) return
    if (isEmptyBlockState(durableState)) {
      if (!hadPersistedRef.current) return
      const timer = setTimeout(() => {
        if (getBlockClearEpoch(stateKey) !== clearEpochRef.current) return
        clearBlockState(stateKey)
        clearEpochRef.current = getBlockClearEpoch(stateKey)
        hadPersistedRef.current = false
      }, 300)
      return () => clearTimeout(timer)
    }
    const timer = setTimeout(() => {
      if (getBlockClearEpoch(stateKey) !== clearEpochRef.current) return
      saveBlockState(stateKey, durableState)
      hadPersistedRef.current = true
    }, 300)
    return () => clearTimeout(timer)
  }, [stateKey, durableState, savesExternally])
  // Achievement telemetry (0.9.5): the store dedupes by spec fingerprint, so
  // streaming re-renders and replays count once per distinct content.
  // Gate on `!streaming` so incremental streaming chunks do not flood
  // localStorage or inflate counts before the block settles.
  useEffect(() => {
    if (streaming) return
    recordFence(spec)
  }, [spec, streaming])
  const [quizKeys, setQuizKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [quizEntries, setQuizEntries] = useState<Readonly<Record<string, QuizAnswerEntry>>>({})
  const quizSummary = useMemo<QuizSummaryContextValue>(() => ({
    register: (key: string) => {
      setQuizKeys(prev => {
        if (prev.has(key)) return prev
        const next = new Set(prev)
        next.add(key)
        return next
      })
      return () => {
        setQuizKeys(prev => {
          if (!prev.has(key)) return prev
          const next = new Set(prev)
          next.delete(key)
          return next
        })
        setQuizEntries(prev => {
          if (!Object.hasOwn(prev, key)) return prev
          const next = { ...prev }
          delete next[key]
          return next
        })
      }
    },
    report: (key: string, entry: QuizAnswerEntry | null) => {
      setQuizEntries(prev => {
        if (entry === null) {
          if (!Object.hasOwn(prev, key)) return prev
          const next = { ...prev }
          delete next[key]
          return next
        }
        const existing = prev[key]
        if (existing?.question === entry.question && existing.answer === entry.answer && existing.correct === entry.correct) {
          return prev
        }
        return { ...prev, [key]: entry }
      })
    },
  }), [])
  const answeredQuizPairs = Object.entries(quizEntries)
  const answeredQuizzes = answeredQuizPairs.map(([, entry]) => entry)
  const correctQuizzes = answeredQuizzes.filter(entry => entry.correct).length
  const wrongQuizPairs = answeredQuizPairs.filter(([, entry]) => !entry.correct)
  const wrongQuizzes = wrongQuizPairs.map(([, entry]) => entry)

  return (
    <GenuiSessionContext.Provider value={sessionId}>
      <CopyPreviewContext.Provider value={copyPreviews}>
        <QuizSummaryContext.Provider value={quizSummary}>
        <div ref={root} className={css.block} data-genui>
        {computedSpec.title !== undefined && <div className={css.banner}>{renderInline(computedSpec.title)}</div>}
        <div className={css.col} style={{ gap: `${gap}px` }}>
          {computedSpec.items.map((c, i) => (
            // Keep a trace of rhythm, cap the wait: 90ms per item but never
            // more than 160ms of it, so the last root item is fully visible at
            // ~410ms instead of 1.17s. The uncapped 720ms version made a ready
            // component sit invisible while its predecessors faded in.
            <div
              key={i}
              className={css.reveal}
              style={{
                animationDelay: `${Math.min(i * 90, 160)}ms`,
                ...(!animateEntrance || persisted !== null ? { animation: 'none' } : {}),
              }}
              onAnimationEnd={event => {
                // Reattaching this DOM node must not replay its completed entrance.
                if (event.target === event.currentTarget) event.currentTarget.style.animation = 'none'
              }}
            >
              <ErrorBoundary
                compact
                label={t('err.boundary.nodeWithType', { type: c.type })}
                resetKey={itemResetKeys[i]}
                onErrorChange={hasError => handleItemErrorChange(i, itemResetKeys[i]!, hasError)}
              >
                <TopLevelNode node={c} index={i} onAction={trackedAction} answers={answersState} />
              </ErrorBoundary>
            </div>
          ))}
        </div>
        {streaming ? (
          <div className={css.streamingFooter} data-genui-streaming-hint="" role="status" aria-live="polite">
            <span className={css.streamingDot} aria-hidden="true" />
            <span>{t('streaming.generating')}</span>
          </div>
        ) : truncated ? (
          <div className={css.truncatedFooter} data-genui-truncated-notice="" role="status">
            <svg className={css.truncatedIcon} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
              <path d="M8 4.75V8.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <circle cx="8" cy="11.25" r="0.85" fill="currentColor" />
            </svg>
            <span>{t('streaming.truncated')}</span>
          </div>
        ) : null}
          {quizKeys.size >= 2 && answeredQuizzes.length > 0 && (
            <div className={css.quizSummaryBar} data-genui-quiz-summary role="status" aria-live="polite">
              <span className={css.quizSummaryText}>
                {t('block.quizSummary', {
                  answered: answeredQuizzes.length,
                  total: quizKeys.size,
                  correct: correctQuizzes,
                  wrong: wrongQuizzes.length,
                })}
              </span>
              {wrongQuizzes.length > 0 && (
                <button
                  type="button"
                  className={css.quizExplain}
                  data-genui-quiz-retry-wrong
                  onClick={() => {
                    const keys = wrongQuizPairs.map(([k]) => k)
                    clearQuizAnswers(keys)
                    setQuizEntries(prev => {
                      const next = { ...prev }
                      for (const k of keys) delete next[k]
                      return next
                    })
                  }}
                >
                  {t('block.quizRetryWrong')}
                </button>
              )}
              <button
                type="button"
                className={css.quizExplain}
                data-genui-quiz-reset-all
                onClick={() => {
                  clearQuizAnswers()
                  setQuizEntries({})
                }}
              >
                {t('block.quizResetAll')}
              </button>
              {wrongQuizzes.length > 1 && trackedAction !== undefined && (
                <button
                  type="button"
                  className={css.quizExplain}
                  data-genui-quiz-explain-all
                  onClick={() => {
                    trackedAction('explain_wrong_answers', {
                      type: 'quiz-explain',
                      wrong: wrongQuizzes.map(item => ({
                        question: item.question,
                        answer: item.answer,
                        ...(item.correctAnswer !== undefined ? { correctAnswer: item.correctAnswer } : {}),
                      })),
                    })
                  }}
                >
                  {t('block.quizExplainWrongAll', { count: wrongQuizzes.length })}
                </button>
              )}
            </div>
          )}
          </div>
        </QuizSummaryContext.Provider>
      </CopyPreviewContext.Provider>
    </GenuiSessionContext.Provider>
  )
}

/**
 * Render a GenUI spec as an inline block. `stateKey` is also the durable
 * component identity. A streaming instance adopts its first durable key so
 * inputs and pending actions survive settling. Leaving an existing durable
 * key remounts, keeping different blocks' interaction state isolated.
 */
export const GenuiBlock = memo(function GenuiBlock(props: GenuiBlockProps) {
  const [identity, setIdentity] = useState({ stateKey: props.stateKey, generation: 0 })
  if (identity.stateKey !== props.stateKey) {
    setIdentity({
      stateKey: props.stateKey,
      generation: identity.generation + (identity.stateKey === undefined ? 0 : 1),
    })
  }
  return <GenuiBlockInstance key={identity.generation} {...props} />
}, (prev, next) => prev.stateKey === next.stateKey
  && prev.sessionId === next.sessionId
  && prev.animateEntrance === next.animateEntrance && prev.onStateChange === next.onStateChange
  && prev.onStateSnapshot === next.onStateSnapshot
  && prev.streaming === next.streaming
  && prev.truncated === next.truncated
  && specEquivalent(prev.spec, next.spec))
