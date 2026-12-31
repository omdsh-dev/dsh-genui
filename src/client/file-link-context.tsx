import { createContext, createElement, useContext, useMemo, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { fileAddressFor } from './file-address.ts'
import { resolveViewedSessionId } from './session-resolver.ts'
import css from './GenuiBlock.module.css'

interface SidebarRightService {
  openResource(address: string, options?: { params: { line: number } }): void
}

interface FileLinkSession {
  workingDirectory?(): string | undefined
  projections?: { faceOf(key: string): { getSnapshot(): unknown } }
}

/** DSH keeps the selected execution host on the open session, outside the list summary. */
function executionHost(session: FileLinkSession | undefined): { id: string; cwd: string } | undefined {
  const host = session?.projections?.faceOf('workingDirectoryHost').getSnapshot()
  if (typeof host !== 'object' || host === null) return undefined
  if (!('id' in host) || typeof host.id !== 'string' || !host.id) return undefined
  if (!('cwd' in host) || typeof host.cwd !== 'string') return undefined
  return { id: host.id, cwd: host.cwd }
}

interface FileLinkHostContext {
  get(name: 'sidebarRight', strict?: false): SidebarRightService | undefined
  sessions: {
    list: { getSnapshot(): {
      ids: SessionId[]
      byId?: Record<string, { cwd?: string; projectionValues?: { workingDirectory?: unknown } } | undefined>
    } }
    binding?(sessionId: SessionId): { session: FileLinkSession } | undefined
    retainInfo(sessionId: SessionId): { getSnapshot(): { retainedBy: { mainView?: number } } }
  }
}

interface FileLinkScope {
  get(name: 'sidebarRight'): SidebarRightService | undefined
  effect(callback: () => void | (() => void), name?: string): unknown
}

export interface FileLinkCordisContext extends FileLinkHostContext {
  inject(services: ['sidebarRight'], callback: (scope: FileLinkScope) => void): unknown
}

export interface FileLinkAvailability {
  subscribe(listener: () => void): () => void
  getSnapshot(): boolean
}

export const FileLinkOpenContext = createContext<((path: string, line?: number) => void) | undefined>(undefined)

/** Read the host file-navigation callback when available (undefined when streaming or standalone). */
export function useFileLinkOpen(): ((path: string, line?: number) => void) | undefined {
  return useContext(FileLinkOpenContext)
}

/** Track an optional host service through arrival, removal, and plugin unload. */
export function createFileLinkAvailability(ctx: FileLinkCordisContext): FileLinkAvailability {
  let available = ctx.get('sidebarRight', false)?.openResource !== undefined
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) listener()
  }
  const setAvailable = (next: boolean): void => {
    if (available === next) return
    available = next
    notify()
  }

  ctx.inject(['sidebarRight'], (scope) => {
    scope.effect(() => {
      setAvailable(scope.get('sidebarRight')?.openResource !== undefined)
      return () => setAvailable(false)
    }, 'genui: file-link sidebarRight')
  })

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => available,
  }
}

/** Provide one fence's session-scoped file opener to descendant components. */
function FileLinkProvider({ ctx, availability, sessionId, streaming, children }: {
  ctx: FileLinkHostContext
  availability: FileLinkAvailability
  sessionId: string | undefined
  streaming: boolean
  children?: ReactNode
}) {
  const available = useSyncExternalStore(availability.subscribe, availability.getSnapshot, () => false)
  const open = useMemo(() => {
    if (!available || streaming || sessionId === undefined) return undefined
    return (path: string, line?: number): void => {
      const snapshot = ctx.sessions.list.getSnapshot()
      const viewed = resolveViewedSessionId(snapshot, id => ctx.sessions.retainInfo(id))
      if (viewed !== sessionId) return
      const session = ctx.sessions.binding?.(viewed)?.session
      const host = executionHost(session)
      const row = snapshot.byId?.[viewed]
      const projected = row?.projectionValues?.workingDirectory
      const cwd = host?.cwd ?? session?.workingDirectory?.() ?? (typeof projected === 'string' ? projected : row?.cwd)
      const address = fileAddressFor(viewed, cwd, path, host?.id)
      const sidebar = ctx.get('sidebarRight', false)
      if (sidebar?.openResource === undefined) return
      if (line === undefined) sidebar.openResource(address)
      else sidebar.openResource(address, { params: { line } })
    }
  }, [available, ctx, sessionId, streaming])

  return createElement(FileLinkOpenContext.Provider, { value: open }, children)
}

/** Render a file link as an accessible host navigation button when available. */
export function FileLink({ path, line, label, children }: { path: string; line?: number; label: string; children?: ReactNode }) {
  const open = useContext(FileLinkOpenContext)
  if (open === undefined) return createElement('span', { title: path }, children)
  return createElement('button', {
    type: 'button',
    className: css.inlineFileLink,
    title: path,
    'aria-label': `${label} (${path})`,
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      open(path, line)
    },
  }, children)
}

/** Add session-scoped file navigation to one fence render tree. */
export function withFileLinkContext(
  ctx: FileLinkHostContext,
  availability: FileLinkAvailability,
  sessionId: string | undefined,
  streaming: boolean,
  children: ReactNode,
): ReactNode {
  return createElement(FileLinkProvider, { ctx, availability, sessionId, streaming, children })
}
