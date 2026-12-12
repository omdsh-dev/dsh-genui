import { buildSessionHeader, checkSessionLog, type SessionEvent } from '@deepseek-ai/dsh-session'
import { ArraySessionData, type SessionDataService } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

/**
 * DSH 0.3 removed `Session.create`: a Session is now built from `SessionData`.
 * Unit tests need neither persistence nor state registrations, so the data binds
 * a stub `sessionData` service (only `getState`/`getStates` are reached).
 */
const sessionDataStub = {
  register: () => () => {},
  getState: () => undefined,
  getStates: () => ({ entries: [] }),
}

/** A detached Session over fresh data, or over `events` when restoring. */
export function makeSession(id: string, events: readonly SessionEvent[] = []): Session {
  const sessionId = id as never
  const mode = events.length === 0 ? 'create' : 'restore'
  const log = checkSessionLog(sessionId, buildSessionHeader(sessionId), [...events], undefined, mode)
  const data = new ArraySessionData(log, sessionDataStub as unknown as SessionDataService)
  return Session.fromData(data, { mode })
}

/**
 * A store-owned session: 0.3 plugins observe appends through the store's bus
 * events, so a detached Session never reaches them. `prepare` builds it,
 * `enter` + `announce` make it live exactly as the application does.
 */
export function openSession(ctx: { sessions: any }, id: string, events: readonly SessionEvent[] = []) {
  const mode = events.length === 0 ? 'create' : 'restore'
  const log = checkSessionLog(id as never, buildSessionHeader(id as never), [...events], undefined, mode)
  const data = new ArraySessionData(log, sessionDataStub as unknown as SessionDataService)
  const session = ctx.sessions.prepare(data, { mode })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  return session as Session
}
