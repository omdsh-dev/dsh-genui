import { ErrorNotice } from '../ErrorNotice.tsx'
import { useCardResult } from '../card-result.ts'
/**
 * Form family: radio aggregation + submit grading, switch, slider, IME-safe
 * input/select/textarea. All state flows through the shared AnswersState.
 * @module @changfenhuang/dsh-genui/client/blocks/forms
 */
import { renderInline } from '../inline.ts'
import { useEffect, useId, useRef, useState } from 'react'
import css from '../GenuiBlock.module.css'
import { GENUI_LIMITS } from '../genui-runtime/index.ts'
import { useT } from '../i18n/index.ts'
import { parseDecimalNumber } from '../safe-math.ts'
import { isDatePickerValueValid } from '../date-picker.ts'
import { useAccessibleField } from '../a11y/index.ts'
import { resolveSubmitState } from '../submission-registry.ts'
import type { RadioSubmissionMember } from '../submission-registry.ts'
import type { AnswersState, GenuiBlockProps } from './state.ts'
import type { GenuiInput, GenuiRadio, GenuiSelect, GenuiSlider, GenuiSubmit, GenuiSwitch, GenuiTextarea } from '../spec.ts'
import { normalizeSlider } from '../slider.ts'
import { useActionDelivery } from './use-action-delivery.ts'

export function RadioNode({ node, onAction, answers }: {
  node: GenuiRadio
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const action = node.action
  const group = node.group
  const grouped = group !== undefined
  const options = node.options.slice(0, GENUI_LIMITS.maxOptions)
  // No default selection unless the model explicitly sets `selected` — a
  // pre-checked first option silently swallows the user's "keep the default"
  // answer (the interaction state only records selected values). A DURABLE answer
  // (restored from localStorage) wins over both. The parent key includes the
  // reset round, so 重新作答 remounts this radio with a clean selection —
  // no sync effect needed.
  const restoredIndex = group !== undefined && answers?.answers[group] !== undefined
    ? options.indexOf(answers!.answers[group]!)
    : -1
  const [localSelected, setSelected] = useState<number | null>(node.selected ?? null)
  const selected = grouped && answers ? (restoredIndex >= 0 ? restoredIndex : node.selected ?? null) : localSelected
  const uid = useId()
  const locked = grouped && answers?.locked === true
  useEffect(() => {
    if (group === undefined) return
    // A model-provided default selection IS the answer — but only when the
    // group has no durable answer yet (a restored user choice must win).
    if (node.selected !== undefined && options[node.selected] !== undefined && answers?.answers[group] === undefined) {
      answers?.setAnswer(group, options[node.selected]!, { implicit: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, node.label, node.answer, node.explanation, node.options, node.selected])
  return (
    <div className={css.fieldGroup} role="radiogroup" aria-label={node.label}>
      {node.label !== undefined && <span className={css.fieldLabel}>{renderInline(node.label, false)}</span>}
      {options.map((opt, i) => (
        <label key={i} className={css.radio}>
          <input
            type="radio"
            name={`genui-radio-${uid}`}
            checked={selected === i}
            disabled={locked}
            onChange={() => {
              setSelected(i)
              if (grouped) {
                // Aggregation mode: record, do NOT round-trip per click.
                answers?.setAnswer(group, opt)
              } else if (action !== undefined && onAction !== undefined) {
                onAction(action, { type: 'radio', value: opt })
              }
            }}
          />
          <span>{renderInline(opt, false)}</span>
        </label>
      ))}
    </div>
  )
}

/** 根据静态 radio member 获取正确选项的标签。 */
export function correctLabelOf(m: RadioSubmissionMember): string | undefined {
  if (m.answer === undefined) return undefined
  if (typeof m.answer === 'number') return m.options[m.answer]
  return m.answer
}

const EMPTY_KEYS: ReadonlySet<string> = new Set()

/** 汇总当前 block 的表单状态，并根据 resolver 的结果提交或本地判卷。 */
export function SubmitNode({ node, onAction, answers }: {
  node: GenuiSubmit
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const outcome = useCardResult()
  const t = useT()
  const delivery = useActionDelivery()
  // Values under a false `when` condition are invisible to the reader, so they
  // are invisible to the submit too: excluded from the payload and from the
  // required set (a hidden field must not look unanswered).
  const hidden = answers?.hidden ?? EMPTY_KEYS
  const visible = <T,>(record: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([key]) => !hidden.has(key)))
  const recorded = visible(answers?.answers ?? {})
  const multiRecorded = visible(answers?.multiAnswers ?? {})
  const fields = visible(answers?.fields ?? {})
  const validFields = Object.fromEntries(Object.entries(fields).filter(([id]) => !answers?.invalidNumericFields.has(id)))
  const expected = node.groups?.filter(group => !hidden.has(group))
  // One shared notion of "filled fields" for answered/ready/payload: non-blank
  // values only, secrets (password inputs) never collected into submit.
  const filledFields = Object.fromEntries(
    Object.entries(validFields).filter(([id, v]) => {
      if (v.trim() === '' || answers?.secretFields.has(id)) return false
      const member = answers?.registry.members.get(id)
      return member?.kind !== 'field' || member.fieldType !== 'date-picker'
        || isDatePickerValueValid(v, member.datePicker?.mode ?? 'single', member.datePicker?.min, member.datePicker?.max)
    }),
  )
  const resolved = answers === undefined ? { scope: [], answered: 0, total: expected?.length ?? 0, localGradeEligible: false, hasOutOfScopePayload: false }
    : resolveSubmitState({
      registry: answers.registry,
      ...(expected === undefined ? {} : { groups: expected }),
      state: { answers: recorded, multiAnswers: multiRecorded, fields: validFields, secretFields: answers.secretFields, hidden },
    })
  const { scope, answered, total } = resolved
  const canSendAction = node.action !== undefined && onAction !== undefined
  const shouldGradeLocally = resolved.localGradeEligible && (!resolved.hasOutOfScopePayload || !canSendAction)
  const submitted = answers?.locked === true
  const collectedAnswers: Record<string, string | string[]> = {
    ...recorded,
    ...Object.fromEntries(Object.entries(multiRecorded).flatMap(([group, values]) => {
      const member = answers?.registry.members.get(group)
      if (member?.kind !== 'checkbox') return []
      return [[group, values.flatMap(value => {
        const label = member.choices.get(value)
        return label === undefined ? [] : [label]
      })]]
    })),
  }
  // Ready = enough answers AND the click can do something: either local
  // grading, or a real action name + provider. A submit with neither is a
  // display-only control — honest disabled affordance.
  const ready = answered > 0 && answered >= total
    && (shouldGradeLocally || canSendAction)
  const gradeRef = useRef<HTMLDivElement>(null)
  const submitBtnRef = useRef<HTMLButtonElement>(null)
  const prevSubmitted = useRef(submitted)

  // Editing form values after a previous send/failure clears the stale receipt
  // so the user can submit the updated draft cleanly.
  const payloadSignature = JSON.stringify([node.action, expected, collectedAnswers, filledFields])
  const lastSignatureRef = useRef(payloadSignature)
  useEffect(() => {
    if (lastSignatureRef.current !== payloadSignature) {
      lastSignatureRef.current = payloadSignature
      delivery.reset()
    }
  }, [payloadSignature, delivery])

  useEffect(() => {
    if (submitted && !prevSubmitted.current) {
      gradeRef.current?.focus()
    } else if (!submitted && prevSubmitted.current) {
      const root = submitBtnRef.current?.closest('[data-genui]')
      root?.querySelector<HTMLElement>('input[type="radio"]:enabled, input[type="checkbox"]:enabled, [role="radio"]:not([aria-disabled="true"])')?.focus()
    }
    prevSubmitted.current = submitted
  }, [submitted])

  if (submitted) {
    // ── local grading result ──
    const graded = scope.filter((member): member is RadioSubmissionMember => member.kind === 'radio' && recorded[member.key] !== undefined && member.answer !== undefined)
    const score = graded.filter(member => recorded[member.key] === correctLabelOf(member)).length
    return (
      <div ref={gradeRef} tabIndex={-1} className={css.gradeWrap} data-genui-grade>
        <div className={css.gradeScore} role="status">
          <span className={css.gradeScoreValue}>{score} / {graded.length}</span>
          <span className={css.gradeScoreLabel}>{t('block.score')}{graded.length < scope.length ? t('block.scoreUngraded', { count: scope.length - graded.length }) : ''}</span>
        </div>
        <div className={css.gradeList}>
          {scope.map(m => {
            if (m.kind !== 'radio') return null
            const entry = recorded[m.key]
            if (entry === undefined) return null
            const correct = correctLabelOf(m)
            if (correct === undefined) {

                return (
                  <div key={m.key} className={css.gradeItem}>
                    <span className={css.gradeQ}>{renderInline(m.label)}</span>
                    <span className={css.gradeAns}>{t('block.yourAnswer')}{renderInline(entry)}</span>
                  </div>
                )
              }
              const isCorrect = entry === correct
              return (
                <div key={m.key} className={`${css.gradeItem} ${isCorrect ? css.gradeItemOk : css.gradeItemNo}`}>
                  <span className={css.gradeQ}>{renderInline(m.label)}</span>
                  <span className={css.gradeTag}>{isCorrect ? '✓' : '✗'}</span>
                  <span className={css.gradeAns}>
                    {t('block.yourAnswer')}{renderInline(entry)}
                    {!isCorrect && <span className={css.gradeRight}>{t('block.correctAnswer')}{renderInline(correct ?? '')}</span>}
                  </span>
                  {m.explanation !== undefined && <span className={css.gradeExp}>{renderInline(m.explanation)}</span>}
                </div>
              )
            })}
          </div>
          <button
            type="button"
            className={`${css.button} ${css.ghost} ${css.submit}`}
            onClick={() => {
              answers?.clear()
              if (node.resetAction !== undefined && onAction !== undefined) {
                onAction(node.resetAction, { type: 'submit-reset', groups: expected ?? Object.keys(recorded) })
              }
            }}
          >
            {t('block.quizRetry')}
          </button>
        </div>
    )
  }

  const errorMessage = delivery.phase === 'unavailable'
    ? t('block.action.unavailable')
    : delivery.phase === 'failed'
      ? (delivery.error !== undefined
        ? t('block.action.failedWithReason', { reason: delivery.error })
        : t('block.action.failed'))
      : null

  return (
    <div className={css.submitBlock}>
      <div className={css.submitRow}>
        <button ref={submitBtnRef}
          type="button"
          className={`${css.button} ${css.primary} ${css.submit}`}
          disabled={!ready || delivery.sending}
          aria-busy={delivery.sending || undefined}
          onClick={ready && !delivery.sending ? () => {
            if (shouldGradeLocally) {
              // Local grading: immediate in-place result, no model round trip.
              answers?.setLocked(true)
              if (answers) outcome('graded')
            } else if (node.action !== undefined && onAction !== undefined) {
              // `ready` already guarantees this branch, but the narrow keeps
              // the optional-action type honest.
              const action = node.action
              const payload = {
                type: 'submit',
                answers: collectedAnswers,
                ...(Object.keys(filledFields).length > 0 ? { fields: filledFields } : {}),
                total,
                answered,
              }
              delivery.dispatch(() => onAction(action, payload))
            }
          } : undefined}
        >
          {renderInline(node.label, false)}
        </button>
        {delivery.sending ? (
          <span className={css.submitStatus} role="status" aria-live="polite">{t('block.action.sending')}</span>
        ) : delivery.phase === 'sent' ? (
          <span className={css.submitSent} role="status" aria-live="polite">{t('block.action.submitted')}</span>
        ) : total > 0 ? (
          <span className={css.submitHint} aria-live="polite">{t('block.selectedCount', { answered, total })}</span>
        ) : null}
      </div>
      {errorMessage !== null && (
        <ErrorNotice message={errorMessage} retry={delivery.canRetry ? delivery.retry : undefined} />
      )}
    </div>
  )
}

/** Switch: toggle with local state; when `id` is set, syncs `'true'`/`'false'` into shared block fields. */
export function SwitchNode({ node, onAction, answers }: {
  node: GenuiSwitch
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const id = node.id
  const restored = id !== undefined && answers?.fields !== undefined && Object.hasOwn(answers.fields, id)
    ? answers.fields[id]
    : undefined
  const initial = restored === 'true' ? true : restored === 'false' ? false : node.checked === true
  const [localOn, setLocalOn] = useState(initial)
  const on = id !== undefined && answers !== undefined && Object.hasOwn(answers.fields, id)
    ? answers.fields[id] === 'true'
    : localOn
  const action = node.action
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) return
    mounted.current = true
    if (id !== undefined && restored === undefined) answers?.setField(id, initial ? 'true' : 'false', { implicit: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <label className={css.switchRow}>
      <span className={css.switchLabel}>{renderInline(node.label, false)}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className={`${css.switch} ${on ? css.switchOn : ''}`}
        onClick={() => {
          const next = !on
          setLocalOn(next)
          if (id !== undefined) answers?.setField(id, next ? 'true' : 'false')
          if (action !== undefined && onAction !== undefined) {
            onAction(action, { type: 'switch', checked: next, ...(id !== undefined ? { id } : {}) })
          }
        }}
      >
        <span className={css.switchKnob} />
      </button>
    </label>
  )
}

/** Slider: range input for numeric form values (v2.9). Field-aligned: with an
 * `id` the value persists across refresh and joins the sibling submit's
 * `fields` collection (stored as the numeric string); a model-provided
 * default registers at mount; a restored durable value wins. Dragging fires
 * the action (block-level debounce collapses the drag into one delivery). */
export function SliderNode({ node, onAction, answers }: {
  node: GenuiSlider
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const t = useT()
  const action = node.action
  const id = node.id
  const field = useAccessibleField({ label: node.label, name: id, fallbackLabel: t('block.slider') })
  const restored = id !== undefined && answers?.fields !== undefined && Object.hasOwn(answers.fields, id)
    ? Number(answers!.fields[id]!)
    : NaN
  const initial = normalizeSlider(node, restored)
  const [local, setValue] = useState<number>(initial)
  const value = id !== undefined && answers ? initial : normalizeSlider(node, local)
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) return
    mounted.current = true
    if (id !== undefined) answers?.setField(id, String(initial), { implicit: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const send = (v: number): void => {
    if (action !== undefined && onAction !== undefined) {
      onAction(action, { type: 'slider', value: v, ...(id !== undefined ? { id } : {}) })
    }
  }
  return (
    <label className={css.sliderRow} htmlFor={field.inputId}>
      {node.label !== undefined && <span className={css.fieldLabel}>{renderInline(node.label, false)}</span>}
      <input
        id={field.inputId}
        type="range"
        className={css.sliderInput}
        min={node.min}
        max={node.max}
        step={node.step ?? 1}
        value={value}
        aria-label={node.label ?? field.ariaLabel}
        onChange={e => {
          const v = Number(e.currentTarget.value)
          setValue(v)
          if (id !== undefined) answers?.setField(id, String(v))
          send(v)
        }}
      />
      <span className={css.sliderValue}>{value}</span>
    </label>
  )
}

/** Reuse the DSH main input's three-layer IME protection (verified in the
 *  host InputBar): composition start arms a ref, composition end clears it
 *  10ms later (Safari sends the closing keydown BEFORE compositionend), and
 *  every submit keydown re-checks the ref, the native `isComposing` flag,
 *  and `keyCode === 229`. A Chinese selection Enter must never submit. */
export function useImeComposing(): {
  isComposing: () => boolean
  onCompositionStart: () => void
  onCompositionEnd: () => void
} {
  const composing = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (timer.current !== null) clearTimeout(timer.current)
    }
  }, [])
  return {
    isComposing: () => composing.current,
    onCompositionStart: () => {
      composing.current = true
      if (timer.current !== null) {
        clearTimeout(timer.current)
        timer.current = null
      }
    },
    onCompositionEnd: () => {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        composing.current = false
      }, 10)
    },
  }
}

export function isImeSubmitKeydown(e: React.KeyboardEvent): boolean {
  const native = e.nativeEvent
  return native.isComposing === true || native.keyCode === 229
}

/** Select: single choice from a dropdown, field-aligned (v2.8). With an `id`
 * the chosen option persists across refresh and joins the sibling submit's
 * `fields` collection; a model-provided `selected` default registers at
 * mount; a restored durable value wins over both. Without any default a
 * placeholder option shows — nothing is silently pre-registered (same
 * philosophy as radio). */
export function SelectNode({ node, onAction, answers }: {
  node: GenuiSelect
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const t = useT()
  const action = node.action
  const id = node.id
  const field = useAccessibleField({ label: node.label, name: id, fallbackLabel: t('block.select') })
  const options = node.options.slice(0, GENUI_LIMITS.maxOptions)
  const restored = id !== undefined && answers?.fields !== undefined && Object.hasOwn(answers.fields, id)
    ? options.indexOf(answers!.fields[id]!)
    : -1
  const defaultValue = restored >= 0
    ? options[restored]!
    : node.selected !== undefined && options[node.selected] !== undefined
      ? options[node.selected]!
      : null
  const [local, setValue] = useState<string | null>(defaultValue)
  const value = id !== undefined && answers ? defaultValue : local !== null && options.includes(local) ? local : defaultValue
  // Field invariant: a spec-provided default registers at mount.
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) return
    mounted.current = true
    if (id !== undefined && defaultValue !== null) {
      answers?.setField(id, defaultValue, { implicit: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const send = (v: string): void => {
    if (action !== undefined && onAction !== undefined) {
      onAction(action, { type: 'select', value: v, ...(id !== undefined ? { id } : {}) })
    }
  }
  return (
    <label className={css.field} htmlFor={field.inputId}>
      {node.label !== undefined && <span>{renderInline(node.label, false)}</span>}
      <select
        id={field.inputId}
        className={css.select}
        value={value ?? ''}
        aria-label={field.ariaLabel}
        onChange={e => {
          const v = e.currentTarget.value
          setValue(v)
          if (id !== undefined) answers?.setField(id, v)
          send(v)
        }}
      >
        {value === null && <option value="" hidden disabled>{t('block.selectPlaceholder')}</option>}
        {options.map((o, i) => <option key={i} value={o}>{o}</option>)}
      </select>
    </label>
  )
}

/** Input: single-line field. Controlled (value tracked for persistence and
 *  submit collection when `id` is set). With `action`: Enter submits
 *  immediately (`{type:'input', value, submit:true}`), blur sends too —
 *  the user never has to click elsewhere for the value to reach the model.
 *  Enter during IME composition never submits. `inputType: 'password'`
 *  stays masked; its value is never persisted and never joins submit
 *  collection (secrets stay out of localStorage), while its own `action`
 *  still delivers on explicit user submit. */
export function InputNode({ node, onAction, answers }: {
  node: GenuiInput
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const t = useT()
  const action = node.action
  const id = node.id
  const secret = node.inputType === 'password'
  const numeric = node.inputType === 'number'
  const restored = !secret && id !== undefined && answers?.fields !== undefined && Object.hasOwn(answers.fields, id)
    ? answers.fields[id]
    : undefined
  // Initial value: durable state wins over the spec default. Secrets always
  // restore as blank so a password can never survive a refresh.
  const [value, setValue] = useState<string>(() => {
    const initial = secret ? '' : (restored ?? node.value ?? '')
    // Match the native color input's opaque hex value, including its black default.
    return node.inputType === 'color'
      ? /^#[0-9a-f]{6}$/i.test(initial) ? initial.toLowerCase() : '#000000'
      : initial
  })
  // Last value actually DELIVERED to the model: blur only sends when the
  // value changed since the last delivery (a focus-in/focus-out with no edit
  // used to fire a pointless action round trip). Seeded with the mount value
  // so the very first unedited blur also stays silent.
  const lastSent = useRef<string | null>(value)
  const setField = answers?.setField
  const send = (submit: boolean): void => {
    if (numeric && value.trim() !== '' && parseDecimalNumber(value) === undefined) return
    if (action !== undefined && onAction !== undefined) {
      lastSent.current = value
      onAction(action, { type: 'input', value, ...(id !== undefined ? { id } : {}), ...(submit ? { submit: true } : {}) })
    }
  }
  const ime = useImeComposing()
  const invalidNumeric = numeric && value.trim() !== '' && parseDecimalNumber(value) === undefined
  const field = useAccessibleField({
    label: node.label,
    placeholder: node.placeholder,
    name: id,
    fallbackLabel: t('block.input'),
    hasError: invalidNumeric,
  })
  // renderNode 按字段标识和类型设置输入项身份，流式更新或切换标签页后不会串到其他字段。
  const prevRestoredRef = useRef(restored)
  useEffect(() => {
    if (prevRestoredRef.current === restored) return
    prevRestoredRef.current = restored
    if (secret || restored === undefined) return
    const next = node.inputType === 'color'
      ? (/^#[0-9a-f]{6}$/i.test(restored) ? restored.toLowerCase() : '#000000')
      : restored
    if (next !== value) {
      setValue(next)
      lastSent.current = next
    }
  }, [restored, secret, node.inputType, value])
  useEffect(() => {
    if (!secret && id !== undefined && value.trim() !== '') setField?.(id, value, { implicit: true })
  }, [id, value, secret, setField])
  return (
    <label className={css.field} htmlFor={field.inputId}>
      {node.label !== undefined && <span>{renderInline(node.label, false)}</span>}
      <input
        id={field.inputId}
        className={css.input}
        type={numeric ? 'text' : node.inputType ?? 'text'}
        inputMode={numeric ? 'decimal' : undefined}
        aria-label={field.ariaLabel}
        aria-invalid={field.ariaInvalid}
        aria-describedby={field.ariaDescribedBy}
        style={node.inputType === 'color' ? {
          width: 64,
          height: 40,
          padding: 4,
          boxSizing: 'border-box',
          alignSelf: 'flex-start',
          cursor: 'pointer',
        } : undefined}
        placeholder={node.placeholder}
        value={value}
        onChange={e => {
          const v = e.currentTarget.value
          setValue(v)
          if (!secret && id !== undefined) answers?.setField(id, v)
        }}
        onBlur={() => {
          if (value !== lastSent.current) send(false)
        }}
        onCompositionStart={ime.onCompositionStart}
        onCompositionEnd={ime.onCompositionEnd}
        onKeyDown={e => {
          if (e.key !== 'Enter') return
          if (ime.isComposing() || isImeSubmitKeydown(e)) return
          e.preventDefault()
          send(true)
        }}
      />
      {invalidNumeric && <span id={field.errorId} role="alert">{t('block.invalidNumber')}</span>}
    </label>
  )
}

/** Textarea: multi-line input; with `action`, blurring sends the value and
 *  Ctrl/Cmd+Enter submits immediately. Controlled when `id` is set (durable
 *  value + submit collection). Ctrl/Cmd+Enter during IME composition never
 *  submits. */
export function TextareaNode({ node, onAction, answers }: {
  node: GenuiTextarea
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
}) {
  const t = useT()
  const action = node.action
  const id = node.id
  const field = useAccessibleField({
    label: node.label,
    placeholder: node.placeholder,
    name: id,
    fallbackLabel: t('block.textarea'),
  })
  // Durable state wins over the spec default (same contract as InputNode).
  const restored = id !== undefined && answers?.fields !== undefined && Object.hasOwn(answers.fields, id)
    ? answers.fields[id]
    : undefined
  const [value, setValue] = useState<string>(() => restored ?? node.value ?? '')
  // Last value delivered to the model: blur sends only on change. Seeded
  // with the mount value so an unedited blur stays silent.
  const lastSent = useRef<string | null>(value)
  const send = (submit: boolean): void => {
    if (action !== undefined && onAction !== undefined) {
      lastSent.current = value
      onAction(action, { type: 'textarea', value, ...(id !== undefined ? { id } : {}), ...(submit ? { submit: true } : {}) })
    }
  }
  const ime = useImeComposing()
  const prevRestoredRef = useRef(restored)
  useEffect(() => {
    if (prevRestoredRef.current === restored) return
    prevRestoredRef.current = restored
    if (restored !== undefined && restored !== value) {
      setValue(restored)
      lastSent.current = restored
    }
  }, [restored, value])
  // Field invariant: a non-blank initial value registers at mount. When a
  // durable value was restored, registering it is a no-op (setField dedupes);
  // otherwise the spec default registers — never the other way around.
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) return
    mounted.current = true
    if (id !== undefined && value.trim() !== '') {
      answers?.setField(id, value, { implicit: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <label className={css.field} htmlFor={field.inputId}>
      {node.label !== undefined && <span>{renderInline(node.label, false)}</span>}
      <textarea
        id={field.inputId}
        className={css.textarea}
        placeholder={node.placeholder}
        aria-label={field.ariaLabel}
        rows={node.rows ?? 4}
        value={value}
        onChange={e => {
          const v = e.currentTarget.value
          setValue(v)
          if (id !== undefined) answers?.setField(id, v)
        }}
        onBlur={() => {
          if (value !== lastSent.current) send(false)
        }}
        onCompositionStart={ime.onCompositionStart}
        onCompositionEnd={ime.onCompositionEnd}
        onKeyDown={e => {
          if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return
          if (ime.isComposing() || isImeSubmitKeydown(e)) return
          e.preventDefault()
          send(true)
        }}
      />
    </label>
  )
}

/** Accordion: collapsible sections with local open state. Headings and
 * bodies are wired via useId (`aria-controls`/`aria-labelledby`). */
