import { useT } from './i18n/index.ts'
import css from './ErrorNotice.module.css'

/** Failures share one visual language, including those outside a GenUI card. */
export function ErrorNotice({ id, message, detail, retry, boundary, role = 'alert' }: {
  id?: string
  message: string
  detail?: string
  retry?: (() => void) | undefined
  boundary?: '' | 'node'
  role?: 'alert' | 'status'
}) {
  const t = useT()
  return (
    <div id={id} role={role} className={css.notice} data-genui-error={boundary}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 4.7v4M8 11.15v.1" strokeLinecap="round" />
      </svg>
      <div>
        <div className={css.message}>{message}</div>
        {detail && (
          <details>
            <summary>{t('err.details')}</summary>
            <div dir="auto">{detail}</div>
          </details>
        )}
      </div>
      {retry && (
        <button type="button" onClick={retry} data-genui-error-retry={boundary === undefined ? undefined : ''}>
          {t(boundary === undefined ? 'block.action.retry' : 'err.boundary.retry')}
        </button>
      )}
    </div>
  )
}
