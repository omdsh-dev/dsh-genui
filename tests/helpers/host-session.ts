import { Context } from '@deepseek-ai/cordis'
import * as SessionApi from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import type { Session as SessionType, SessionEvent } from '@deepseek-ai/dsh-session'

// DSH 0.3.0 split Session / SessionStore out of @deepseek-ai/dsh-session into
// @deepseek-ai/dsh-session-store, and introduced @deepseek-ai/dsh-session-data
// for SessionDataService + ArraySessionData. Resolve dynamically so the same
// test suite runs cleanly against both 0.2.x and 0.3.0+ hosts.
const sessionStorePackage = '@deepseek-ai/dsh-session-store'
const sessionStoreMod: Record<string, unknown> = 'Session' in SessionApi
  ? (SessionApi as Record<string, unknown>)
  : (await import(/* @vite-ignore */ sessionStorePackage) as Record<string, unknown>)

export const Session = sessionStoreMod.Session as {
  create?: (id: string) => SessionType
  fromData?: (data: unknown, options?: unknown) => SessionType
}
export const SessionStore = (sessionStoreMod.default ?? sessionStoreMod.SessionStore) as typeof SessionApi.default
export const hasNativeRecords = 'appendPluginRecord' in sessionStoreMod && 'pluginRecordOf' in sessionStoreMod

interface SessionDataModule {
  SessionDataService?: new (ctx: Context) => {
    create(id: string, options?: unknown): Promise<unknown>
    createData?(header: unknown, options?: unknown): Promise<unknown>
  }
  ArraySessionData?: new (log: { header: unknown; events: unknown[]; inheritedEventCount: number }, service: unknown) => unknown
}

let cachedSessionDataMod: SessionDataModule | null | undefined

async function loadSessionDataModule(): Promise<SessionDataModule | null> {
  if (cachedSessionDataMod !== undefined) return cachedSessionDataMod
  try {
    const pkg = '@deepseek-ai/dsh-session-data'
    cachedSessionDataMod = await import(/* @vite-ignore */ pkg) as SessionDataModule
  } catch {
    cachedSessionDataMod = null
  }
  return cachedSessionDataMod
}

/** Mount an in-memory SessionDataService on DSH 0.3.0+; no-op on 0.2.x. */
export async function mountSessionData(ctx: Context): Promise<void> {
  const mod = await loadSessionDataModule()
  if (!mod?.SessionDataService || !mod.ArraySessionData) return
  const Base = mod.SessionDataService
  const ArrayData = mod.ArraySessionData
  class MemorySessionDataService extends Base {
    async createData(header: unknown) {
      return new ArrayData({ header, events: [], inheritedEventCount: 0 }, this)
    }
  }
  await ctx.plugin(MemorySessionDataService as never)
}

/** Mount SessionData (on DSH 0.3.0+) and real SessionProjectionRegistry. */
export async function mountSessionProjections(ctx: Context): Promise<void> {
  await mountSessionData(ctx)
  await ctx.plugin(SessionProjectionRegistry)
}

/** Mount SystemPrompt with a lightweight sessionProjections stub for pure prompt unit tests. */
export async function mountSystemPrompt(ctx: Context): Promise<void> {
  ctx.provide('sessionProjections', {
    register: async () => ({
      stateOf: () => ({}),
      dispose: () => {},
    }),
  } as never)
  await ctx.plugin(SystemPrompt)
}

const standaloneDataService: unknown = await (async () => {
  if (typeof Session.create === 'function') return undefined
  const root = new Context()
  await mountSessionData(root)
  return (root as unknown as { sessionData?: unknown }).sessionData
})()

/** Create a standalone in-memory Session synchronously on both 0.2.x and 0.3.0+. */
export function createStandaloneSession(id: string, seed?: readonly SessionEvent[]): SessionType {
  if (typeof Session.create === 'function') {
    return (Session.create as (id: string, seed?: readonly SessionEvent[]) => SessionType)(id, seed)
  }
  const mod = cachedSessionDataMod
  if (!mod?.ArraySessionData || !standaloneDataService || typeof Session.fromData !== 'function') {
    throw new Error('Unable to construct standalone Session for installed host version')
  }
  const buildHeader = (SessionApi as Record<string, unknown>).buildSessionHeader as (id: string) => unknown
  const data = new mod.ArraySessionData(
    { header: buildHeader(id), events: seed ? [...seed] : [], inheritedEventCount: 0 },
    standaloneDataService,
  )
  return Session.fromData(data, { mode: 'live' })
}

/** Create and register a Session in ctx.sessions on both 0.2.x and 0.3.0+. */
export async function createStoredSession(
  ctx: Context,
  id: string,
  options?: { seed?: readonly SessionEvent[] },
): Promise<SessionType> {
  const sessions = ctx.sessions as unknown as {
    create?: (id: string, options?: { seed?: readonly SessionEvent[] }) => SessionType
    prepare?: (data: unknown, options: { mode: 'live' | 'readonly' }) => SessionType
    enter?: (session: SessionType) => void
    announce?: (session: SessionType) => Promise<void>
  }
  if (typeof sessions.create === 'function') {
    return sessions.create(id, options)
  }
  const mod = await loadSessionDataModule()
  const sessionData = (ctx as unknown as { sessionData?: { create(id: string): Promise<unknown> } }).sessionData
  if (!mod?.ArraySessionData || !sessionData || !sessions.prepare || !sessions.enter || !sessions.announce) {
    throw new Error('Unable to create stored Session for installed host version')
  }
  let data: unknown
  if (options?.seed && options.seed.length > 0) {
    const buildHeader = (SessionApi as Record<string, unknown>).buildSessionHeader as (id: string) => unknown
    data = new mod.ArraySessionData(
      { header: buildHeader(id), events: [...options.seed], inheritedEventCount: 0 },
      sessionData,
    )
  } else {
    data = await sessionData.create(id)
  }
  const session = sessions.prepare(data, { mode: 'live' })
  sessions.enter(session)
  await sessions.announce(session)
  return session
}
