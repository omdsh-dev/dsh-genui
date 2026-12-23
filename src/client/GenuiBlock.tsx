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
import css from './GenuiBlock.module.css'
import { loadBlockState, saveBlockState } from './interaction-store.ts'
import { GENUI_LIMITS } from './genui-runtime/index.ts'
import { track } from './usage.ts'
import { recordFence, recordInteraction } from './achievement-store.ts'
import { renderNode } from './blocks/render-node.tsx'
import type { AnswersState, GenuiBlockProps } from './blocks/state.ts'
import { collectHiddenKeys } from './conditions.ts'
import type { GenuiSpec } from './spec.ts'
import { compileSubmissionRegistry } from './submission-registry.ts'
import { evaluateComputed, resolveComputedSpec } from './computed.ts'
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
function useDebouncedAction(onAction: GenuiBlockProps['onAction'] | undefined): GenuiBlockProps['onAction'] {
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const actionRef = useRef(onAction)
  actionRef.current = onAction

  useEffect(() => {
    return () => {
      for (const timer of pending.current.values()) clearTimeout(timer)
      pending.current.clear()
    }
  }, [])

  const debounced = useCallback((action: string, payload: Record<string, unknown>): void => {
    if (payload.type !== 'slider') {
      track(typeof payload.type === 'string' ? 'control.' + payload.type : 'action.other')
      actionRef.current?.(action, payload)
      return
    }
    const key = `${action}\u0000${typeof payload.id === 'string' ? payload.id : ''}`
    const existing = pending.current.get(key)
    if (existing !== undefined) clearTimeout(existing)
    pending.current.set(key, setTimeout(() => {
      pending.current.delete(key)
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

/** Stateful implementation. Streaming state adopts its first durable key
 * when the reply settles; switching an existing durable key starts fresh. */
function GenuiBlockInstance({ spec, sessionId, stateKey, animateEntrance = true, initialState, onStateChange, onStateSnapshot }: GenuiBlockProps) {
  const t = useT()
  const localeRevision = useLocaleRevision()
  const gap = spec.gap ?? 16
  const copyPreviews = useCopyPreviewState(spec)
  const onAction = useDebouncedAction(useGenuiAction())
  const stateChangeRef = useRef(onStateChange)
  stateChangeRef.current = onStateChange
  const savesExternally = onStateChange !== undefined
  // Grouped radios and grouped checkboxes record their local selections here;
  // `submit` either grades radio-only papers locally or aggregates all form
  // state into one action. Block-local state survives streaming/panel
  // re-renders, and with a stateKey it also survives refresh/reopen.
  const [persisted] = useState(() => initialState ?? (onStateChange !== undefined || stateKey === undefined ? null : loadBlockState(stateKey)))
  const [storedAnswers, setAnswers] = useState<Record<string, string>>(persisted?.answers ?? {})
  const [storedMultiAnswers, setMultiAnswers] = useState<Record<string, string[]>>(persisted?.multiAnswers ?? {})
  const fieldKinds = useMemo(() => {
    const numeric = new Set<string>()
    const secret = new Set<string>()
    const declared = new Set<string>()
    const fieldOptions = new Map<string, Set<string>>()
    const segmentedDefaults = new Map<string, string>()
    const datePickers = new Map<string, { mode: 'single' | 'range'; min?: string; max?: string }>()
    walkGenuiNodes(spec, node => {
      if ((node.type === 'input' || node.type === 'textarea' || node.type === 'editor' || node.type === 'select' || node.type === 'slider' || node.type === 'map' || node.type === 'date-picker' || node.type === 'segmented-control' || node.type === 'diagram') && node.id !== undefined) declared.add(node.id)
      if (node.type === 'date-picker' && node.id !== undefined) {
        datePickers.set(node.id, { mode: node.mode ?? 'single', ...(node.min === undefined ? {} : { min: node.min }), ...(node.max === undefined ? {} : { max: node.max }) })
      }
      if (node.type === 'map' && node.id !== undefined) {
        fieldOptions.set(node.id, new Set(repairMap(node)?.locations.map(location => location.id)))
      }
      if (node.type === 'segmented-control' && node.id !== undefined) {
        fieldOptions.set(node.id, new Set(node.options))
        if (node.value !== undefined && node.options.includes(node.value)) segmentedDefaults.set(node.id, node.value)
      }
      if (node.type === 'diagram' && node.id !== undefined) {
        fieldOptions.set(node.id, new Set(node.nodes.slice(0, GENUI_LIMITS.maxDiagramNodes).map(item => item.id)))
      }
      if (node.type !== 'input' || node.id === undefined) return
      if (node.inputType === 'number') numeric.add(node.id)
      if (node.inputType === 'password') secret.add(node.id)
    })
    return { numeric, secret, declared, fieldOptions, datePickers, segmentedDefaults }
  }, [spec])
  const secretFields = fieldKinds.secret
  // 输入草稿始终归属于字段；计算使用最近的有效数字，提交与保存使用草稿值。
  const [fieldState, setFieldState] = useState(() => {
    const fields = Object.fromEntries(Object.entries(persisted?.fields ?? {}).filter(([id]) => !secretFields.has(id)))
    const numericValues = Object.fromEntries(Object.entries(fields).filter(([id, value]) =>
      fieldKinds.numeric.has(id) && (value.trim() === '' || parseDecimalNumber(value) !== undefined)))
    return { fields, numericValues }
  })
  const fields = useMemo(() => Object.fromEntries(Object.entries(fieldState.fields)
    .filter(([id]) => fieldKinds.declared.has(id) && !secretFields.has(id))
    .map(([id, value]) => {
      const datePicker = fieldKinds.datePickers.get(id)
      if (datePicker !== undefined && value !== '' && !isDatePickerValueValid(value, datePicker.mode, datePicker.min, datePicker.max)) return [id, '']
      return [id, fieldKinds.fieldOptions.get(id)?.has(value) === false ? (fieldKinds.segmentedDefaults.get(id) ?? '') : value]
    })), [fieldState.fields, fieldKinds, secretFields])
  // 替换内容可能沿用表单标识并移除字段；已移除字段不能进入草稿、导出或后续提交。
  useEffect(() => {
    setFieldState(prev => {
      const entries = Object.entries(prev.fields).filter(([id]) => fieldKinds.declared.has(id) && !secretFields.has(id))
        .map(([id, value]): [string, string] => {
          const datePicker = fieldKinds.datePickers.get(id)
          if (datePicker !== undefined && value !== '' && !isDatePickerValueValid(value, datePicker.mode, datePicker.min, datePicker.max)) return [id, '']
          return [id, fieldKinds.fieldOptions.get(id)?.has(value) === false ? (fieldKinds.segmentedDefaults.get(id) ?? '') : value]
        })
      if (entries.length === Object.keys(prev.fields).length && entries.every(([id, value]) => prev.fields[id] === value)) return prev
      return { fields: Object.fromEntries(entries), numericValues: Object.fromEntries(Object.entries(prev.numericValues)
        .filter(([id]) => fieldKinds.numeric.has(id) && !secretFields.has(id))) }
    })
  }, [fieldKinds, secretFields])
  const computedSpec = useMemo(() => {
    const numericValues = Object.fromEntries(Object.entries(fieldState.numericValues).filter(([id]) => fieldKinds.numeric.has(id)))
    return resolveComputedSpec(spec, evaluateComputed(spec, { ...fields, ...numericValues }))
  }, [spec, fields, fieldState.numericValues, fieldKinds, localeRevision])
  const prevComputedKey = useRef<string | null>(null)
  useEffect(() => {
    if (!spec.computed?.length) return
    const key = JSON.stringify([fields, fieldState.numericValues])
    if (prevComputedKey.current !== null && prevComputedKey.current !== key) {
      track('local.computed_update')
    }
    prevComputedKey.current = key
  }, [spec.computed, fields, fieldState.numericValues])
  const submissionRegistry = useMemo(() => compileSubmissionRegistry(computedSpec), [computedSpec])
  const answers = useMemo(() => Object.fromEntries(Object.entries(storedAnswers).filter(([group, choice]) => {
    const member = submissionRegistry.members.get(group)
    return member?.kind === 'radio' && member.options.includes(choice)
  })), [storedAnswers, submissionRegistry])
  const multiAnswers = useMemo(() => Object.fromEntries([...submissionRegistry.members].flatMap(([group, member]) => {
    if (member.kind !== 'checkbox') return []
    const recorded = Object.hasOwn(storedMultiAnswers, group) ? storedMultiAnswers[group] : undefined
    // Earlier clients saved a grouped multi-choice selection as a single answer.
    const legacy = member.limit !== undefined && Object.hasOwn(storedAnswers, group) ? storedAnswers[group] : undefined
    const choices = recorded ?? (legacy !== undefined && member.choices.has(legacy) ? [legacy] : undefined)
    return choices === undefined ? [] : [[group, choices.filter(choice => member.choices.has(choice)).slice(0, member.limit ?? choices.length)]]
  })), [storedAnswers, storedMultiAnswers, submissionRegistry])
  const [locked, setLocked] = useState(persisted?.locked === true)
  const [round, setRound] = useState(0)
  // Secret (password) field ids: their values never persist and never join
  // submit collection — the input itself stays masked and its own action
  // still delivers the value on explicit user submit.
  const invalidNumericFields = useMemo(() => new Set(Object.entries(fields)
    .filter(([id, value]) => fieldKinds.numeric.has(id) && value.trim() !== '' && parseDecimalNumber(value) === undefined)
    .map(([id]) => id)), [fields, fieldKinds])
  // Field ids / answer groups hidden by a `when` condition right now. Submit
  // uses this to drop their values and their required-status: a hidden control
  // must not submit a stale value, nor block submission by looking unanswered.
  const hiddenKeys = useMemo(
    () => collectHiddenKeys(computedSpec.items, { fields, answers, multiAnswers }),
    [computedSpec, fields, answers, multiAnswers],
  )
  const prevHiddenKey = useRef<string | null>(null)
  useEffect(() => {
    const key = [...hiddenKeys].sort().join('\0')
    if (prevHiddenKey.current !== null && prevHiddenKey.current !== key) {
      track('local.when_toggle')
    }
    prevHiddenKey.current = key
  }, [hiddenKeys])
  const setAnswer = useCallback((group: string, choice: string) => {
    setAnswers(prev => (prev[group] === choice ? prev : { ...prev, [group]: choice }))
  }, [])
  const setMultiAnswer = useCallback((group: string, choice: string, checked: boolean) => {
    const member = submissionRegistry.members.get(group)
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
  const setField = useCallback((id: string, value: string) => {
    // Field state presence means "the user has touched this field" — a blank
    // value is stored as '' instead of deleting the entry, so a user who
    // CLEARS a model-provided default does not get the default back on the
    // next mount. Blank values are still excluded from submit collection by
    // SubmitNode's filledFields filter (and from persistence for secrets), so
    // this does not change what the model receives.
    if (secretFields.has(id)) return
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
  const clear = useCallback(() => {
    setAnswers({})
    setMultiAnswers({})
    setLocked(false)
    setRound(r => r + 1) // radios remount (key carries the round) with clean selections
  }, [])
  const answersState = useMemo<AnswersState>(
    () => ({
      answers, multiAnswers, fields, secretFields, invalidNumericFields, hidden: hiddenKeys, conditionHidden: hiddenKeys, registry: submissionRegistry, locked, round,
      setAnswer, setMultiAnswer, setField, clear, setLocked,
    }),
    [answers, multiAnswers, fields, secretFields, invalidNumericFields, hiddenKeys, submissionRegistry, locked, round, setAnswer, setMultiAnswer, setField, clear],
  )
  const durableState = useMemo(() => {
    const safeFields = Object.fromEntries(Object.entries(fields).filter(([id]) => !secretFields.has(id)))
    return {
      answers,
      ...(Object.keys(multiAnswers).length > 0 ? { multiAnswers } : {}),
      locked,
      ...(Object.keys(safeFields).length > 0 ? { fields: safeFields } : {}),
    }
  }, [answers, multiAnswers, locked, fields, secretFields])
  useEffect(() => {
    onStateSnapshot?.(durableState)
  }, [durableState, onStateSnapshot])
  const durableRef = useRef(durableState)
  durableRef.current = durableState
  // 收起面板会卸载表单；卸载时立即保存草稿，避免丢失防抖等待期间的修改。
  useEffect(() => () => {
    if (!savesExternally && stateKey !== undefined) saveBlockState(stateKey, durableRef.current)
  }, [stateKey, savesExternally])
  // Achievement telemetry: every emitted action counts as one interaction
  // (the debounced emit fires once per real user action).
  const trackedAction = useMemo(() => {
    if (onAction === undefined) return undefined
    return (action: string, payload: Record<string, unknown>): void => {
      recordInteraction()
      onAction(action, payload)
    }
  }, [onAction])
  // Durable save (debounced 300ms — typing in a field fires per keystroke).
  // Secret field values are stripped before writing: passwords never persist.
  useEffect(() => {
    if (savesExternally) {
      stateChangeRef.current?.(durableState)
      return
    }
    if (stateKey === undefined) return
    const timer = setTimeout(() => saveBlockState(stateKey, durableState), 300)
    return () => clearTimeout(timer)
  }, [stateKey, durableState, savesExternally])
  // Achievement telemetry (0.9.5): the store dedupes by spec fingerprint, so
  // streaming re-renders and replays count once per distinct content.
  useEffect(() => {
    recordFence(spec)
  }, [spec])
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
  const answeredQuizzes = Object.values(quizEntries)
  const correctQuizzes = answeredQuizzes.filter(entry => entry.correct).length
  const wrongQuizzes = answeredQuizzes.filter(entry => !entry.correct)

  return (
    <GenuiSessionContext.Provider value={sessionId}>
      <CopyPreviewContext.Provider value={copyPreviews}>
        <QuizSummaryContext.Provider value={quizSummary}>
          <div className={css.block} data-genui>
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
                {renderNode(c, i, trackedAction, 0, answersState)}
              </div>
            ))}
          </div>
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
              {wrongQuizzes.length > 0 && trackedAction !== undefined && (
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
  && specEquivalent(prev.spec, next.spec))
