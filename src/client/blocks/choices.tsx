/**
 * `choices` node: a decision the reader has to MAKE. Each row carries its own
 * cost, so the trade-off is visible at the point of choosing instead of being
 * reconstructed from a paragraph.
 *
 * Local-first: selection is local state, `action` is optional. Submitting an
 * option is not the same as the work being done — the footer therefore says
 * "已提交" and keeps the rows editable instead of pretending completion.
 * @module @changfenhuang/dsh-genui/client/blocks/choices
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'

import { useGenuiAction, type GenuiActionHandler } from '../action-context.ts'
import { renderInline } from '../inline.ts'
import { useT } from '../i18n/index.ts'
import type { GenuiChoices } from '../spec.ts'
import { isGroupedMultiChoice } from '../submission-registry.ts'
import type { AnswersState } from './state.ts'
import { useActionDelivery } from './use-action-delivery.ts'
import css from './choices.module.css'

/** Cap matches the guard: more than eight options is a table, not a choice. */
const MAX_OPTIONS = 8

export function ChoicesNode({ node, onAction, answers }: {
  node: GenuiChoices
  onAction?: GenuiActionHandler | undefined
  answers?: AnswersState | undefined
}): ReactNode {
  const t = useT()
  const contextAction = useGenuiAction()
  const send = onAction ?? contextAction
  const name = useId()
  const group = node.group
  const grouped = group !== undefined && answers !== undefined
  const localOnly = !grouped && (node.action === undefined || node.action.trim() === '')
  const delivery = useActionDelivery()
  const locked = (grouped && answers.locked) || delivery.sending
  const single = node.mode !== 'multi' || (group !== undefined && !isGroupedMultiChoice(node))
  const max = single ? 1 : Math.max(1, Math.min(node.max ?? node.items.length, node.items.length))
  const items = useMemo(() => node.items.slice(0, MAX_OPTIONS), [node.items])
  const [localSelected, setLocalSelected] = useState<readonly string[]>([])
  const recorded = grouped && Object.hasOwn(answers.answers, group) ? answers.answers[group] : undefined
  const groupedMulti = grouped && Object.hasOwn(answers.multiAnswers, group) ? answers.multiAnswers[group] : undefined
  const selected: readonly string[] = !grouped
    ? localSelected.filter(label => items.some(item => item.label === label && !item.disabled)).slice(0, max)
    : single ? (recorded === undefined ? [] : [recorded]) : groupedMulti ?? []

  const signature = JSON.stringify([node.action, node.prompt, node.title, selected])
  const previous = useRef(signature)
  useEffect(() => {
    if (signature !== previous.current) delivery.reset()
    previous.current = signature
    if (!grouped && selected.length !== localSelected.length) setLocalSelected(selected)
  }, [signature, delivery.reset, grouped, localSelected, selected])

  const toggle = useCallback((label: string): void => {
    if (locked) return
    if (grouped) {
      if (single) answers.setAnswer(group, label)
      else answers.setMultiAnswer(group, label, !selected.includes(label))
      return
    }
    // Editing after submit or failure clears the previous status line: the
    // model acted on the previous answer, so leaving it up would be a lie.
    delivery.reset()
    setLocalSelected(previous => {
      if (previous.includes(label)) return previous.filter(item => item !== label)
      if (single) return [label]
      if (previous.length >= max) return previous
      return [...previous, label]
    })
  }, [answers, delivery, group, grouped, locked, max, selected, single])

  const submit = (): void => {
    if (delivery.sending || selected.length === 0 || node.action === undefined || node.action.trim() === '') return
    const action = node.action
    const payload = {
      question: node.prompt ?? node.title ?? '',
      selected: [...selected],
      mode: single ? 'single' : 'multi',
    }
    delivery.dispatch(() => send?.(action, payload))
  }

  const hint = single
    ? t('block.choices.singleHint')
    : node.max !== undefined
      ? t('block.choices.maxHint', { max: String(max) })
      : t('block.choices.multiHint')

  const errorMessage = delivery.phase === 'unavailable'
    ? t('block.action.unavailable')
    : delivery.phase === 'failed'
      ? (delivery.error !== undefined
        ? t('block.action.failedWithReason', { reason: delivery.error })
        : t('block.action.failed'))
      : null

  return (
    <section className={css.choices} data-genui-choices data-choice-mode={single ? 'single' : 'multi'} aria-labelledby={`${name}-title`}>
      <h3 className={css.title} id={`${name}-title`}>{renderInline(node.title ?? t('block.choices'))}</h3>
      {node.prompt !== undefined && <p className={css.prompt}>{renderInline(node.prompt)}</p>}

      <div className={css.list} role={single ? 'radiogroup' : 'group'} aria-labelledby={`${name}-title`}>
        {items.map((item, index) => {
          const active = selected.includes(item.label)
          const itemDisabled = item.disabled === true
          const unavailable = itemDisabled || locked
          return (
            <label
              key={`${index}-${item.label}`}
              className={[css.row, active ? css.rowActive : '', unavailable ? css.rowDisabled : '']
                .filter(Boolean).join(' ')}
              data-selected={active ? '' : undefined}
            >
              <input
                className={css.control}
                type={single ? 'radio' : 'checkbox'}
                name={single ? `${name}-group` : undefined}
                checked={active}
                disabled={unavailable}
                onChange={() => toggle(item.label)}
              />
              <span className={css.body}>
                <span className={css.labelLine}>
                  <span className={css.label}>{renderInline(item.label)}</span>
                  {item.recommended === true && <span className={css.recommended}>{t('block.choices.recommended')}</span>}
                  {itemDisabled && <span className={css.unavailable}>{t('block.choices.unavailable')}</span>}
                </span>
                {(itemDisabled ? item.reason : item.hint) !== undefined && (
                  <span className={css.hint}>{renderInline(itemDisabled ? item.reason! : item.hint!)}</span>
                )}
              </span>
              {item.meta !== undefined && <span className={css.meta}>{renderInline(item.meta)}</span>}
            </label>
          )
        })}
      </div>

      <div className={css.footer}>
        {!grouped && node.submit !== undefined && node.submit !== '' && (
          <button
            type="button"
            className={css.submit}
            disabled={delivery.sending || selected.length === 0 || localOnly}
            aria-busy={delivery.sending || undefined}
            onClick={submit}
          >
            {node.submit}
          </button>
        )}
        <span className={css.status} role="status" aria-live="polite">
          {delivery.sending
            ? t('block.action.sending')
            : delivery.phase === 'sent'
              ? (node.action === undefined || node.action === ''
                // Older fences can still carry a submit with no action: say what
                // actually happened instead of claiming a delivery that never was.
                ? t('block.choices.localOnly')
                : t('block.choices.sent'))
              : selected.length === 0
                ? hint
                : `${t('block.choices.count', { count: String(selected.length) })} · ${hint}`}
        </span>
        {errorMessage !== null && (
          <div className={css.actionError} role="alert">
            <span>{errorMessage}</span>
            {delivery.canRetry && (
              <button
                type="button"
                className={css.retryBtn}
                onClick={delivery.retry}
              >
                {t('block.action.retry')}
              </button>
            )}
          </div>
        )}
        {localOnly && (
          <span className={css.localWarning} role="note">{t('block.choices.noAction')}</span>
        )}
      </div>
    </section>
  )
}
