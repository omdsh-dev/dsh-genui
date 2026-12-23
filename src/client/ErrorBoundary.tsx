/**
 * Rendering error boundary: a component render failure inside one GenUI
 * block must never take down the whole chat surface (pre-2026-08-09 builds
 * crashed the entire conversation tree on a missing API). Every fence,
 * toolview card and panel body renders under this boundary; on error the
 * block degrades to a compact inline alert instead of unmounting the tree.
 * @module @changfenhuang/dsh-genui/client
 */

import { track } from './usage.ts'
import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react'
import { t } from './i18n/index.ts'

interface ErrorBoundaryProps {
  /** What the block or node is, shown in the fallback alert (fence / tool / panel / component). */
  label?: string
  /** When this value changes while in an error state, the boundary clears its error and retries rendering. */
  resetKey?: unknown
  /** Compact node-level fallback styling for isolated top-level items inside a GenUI card. */
  compact?: boolean
  /** Notifies the parent when this boundary enters or leaves an error state. */
  onErrorChange?: (hasError: boolean) => void
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

const fallbackStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  padding: '8px 12px',
  margin: '4px 0',
  borderRadius: '8px',
  border: '1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.35))',
  borderInlineStart: '3px solid var(--dsw-alias-state-error-primary, #d94848)',
  background: 'var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08))',
  color: 'var(--dsw-alias-label-primary, inherit)',
  fontSize: '12px',
  lineHeight: 1.5,
  fontFamily: 'inherit',
}

const compactFallbackStyle: CSSProperties = {
  ...fallbackStyle,
  gap: '4px',
  padding: '6px 10px',
  margin: 0,
  borderRadius: '6px',
}

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  flexWrap: 'wrap',
}

const retryButtonStyle: CSSProperties = {
  appearance: 'none',
  border: '1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.4))',
  background: 'var(--dsw-alias-bg-layer-1, transparent)',
  color: 'var(--dsw-alias-label-primary, inherit)',
  borderRadius: '6px',
  padding: '2px 8px',
  fontSize: '12px',
  lineHeight: 1.4,
  fontFamily: 'inherit',
  cursor: 'pointer',
  flexShrink: 0,
}

/**
 * Class boundary because function components cannot catch their own subtree
 * errors. `getDerivedStateFromError` flips to the fallback render; the error
 * itself is logged (and its message surfaced in the alert) so the user sees
 * a hint instead of a silent white region. Changing `resetKey` or clicking
 * Retry clears `state.error` without remounting healthy trees.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    track('render.error')
    console.error('[dsh-genui] render failed:', error, info.componentStack ?? '')
    this.props.onErrorChange?.(true)
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps, prevState: ErrorBoundaryState): void {
    const hadError = prevState.error !== null
    const hasError = this.state.error !== null
    if (hadError && !hasError) {
      this.props.onErrorChange?.(false)
    }
    if (hasError && !Object.is(prevProps.resetKey, this.props.resetKey)) {
      this.setState({ error: null })
    }
  }

  override componentWillUnmount(): void {
    if (this.state.error !== null) {
      this.props.onErrorChange?.(false)
    }
  }

  private handleRetry = (): void => {
    this.setState({ error: null })
  }

  override render(): ReactNode {
    const { error } = this.state
    if (error === null) return this.props.children
    const compact = this.props.compact === true
    const headline = compact
      ? t('err.boundary.nodeBody', { label: this.props.label ?? t('err.boundary.node') })
      : t('err.boundary.body', { label: this.props.label ?? t('err.boundary.generic') })
    return (
      <div
        style={compact ? compactFallbackStyle : fallbackStyle}
        role="alert"
        data-genui-error={compact ? 'node' : ''}
      >
        <div style={headerStyle}>
          <span style={{ fontWeight: 600 }}>{headline}</span>
          <button
            type="button"
            style={retryButtonStyle}
            data-genui-error-retry=""
            onClick={this.handleRetry}
          >
            {t('err.boundary.retry')}
          </button>
        </div>
        {error.message !== '' && (
          <span style={{ color: 'var(--dsw-alias-label-secondary, inherit)', opacity: 0.85, overflowWrap: 'anywhere' }}>
            {error.message}
          </span>
        )}
      </div>
    )
  }
}
