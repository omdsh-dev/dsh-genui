/**
 * Rendering error boundary: a component render failure inside one GenUI
 * block must never take down the whole chat surface (pre-2026-08-09 builds
 * crashed the entire conversation tree on a missing API). Every fence,
 * toolview card and panel body renders under this boundary; on error the
 * block degrades to a compact inline alert instead of unmounting the tree.
 * @module @changfenhuang/dsh-genui/client
 */

import { ErrorNotice } from './ErrorNotice.tsx'
import { track } from './usage.ts'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { t } from './i18n/index.ts'
import { GENUI_NATIVE_TYPES } from './genui-runtime/schema.ts'

interface ErrorBoundaryProps {
  /** What the block or node is, shown in the fallback alert (fence / tool / panel / component). */
  label?: string
  /** Optional native component type for closed-vocabulary error attribution. */
  componentType?: string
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
    if (this.props.componentType && GENUI_NATIVE_TYPES.has(this.props.componentType)) {
      track('render.error.' + this.props.componentType)
    }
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
      <ErrorNotice
        boundary={compact ? 'node' : ''}
        message={headline}
        detail={error.message}
        retry={this.handleRetry}
      />
    )
  }
}
