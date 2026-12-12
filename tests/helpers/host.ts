import { Context } from '@deepseek-ai/cordis'
import SessionProjection from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData, type SessionDataService } from '@deepseek-ai/dsh-session-data'

/**
 * DSH 0.3 boots the prompt through `sessionData → sessionProjections → SystemPrompt`,
 * and `SystemPrompt` declares `inject: ['sessionProjections']`. A bare `new Context()`
 * therefore loads the plugin without activating it and `ctx.systemPrompt` stays
 * undefined. Unit tests need no real session state, so they supply a stub
 * `sessionData` and let the real projection registry provide the service.
 */
const open = new Map<string, InstanceType<typeof ArraySessionData>>()

/** `ArraySessionData` reaches only `register`/`getStates` on its bound service. */
function newData(id: string): InstanceType<typeof ArraySessionData> {
  const log = checkSessionLog(id as never, buildSessionHeader(id as never), [], undefined, 'create')
  const data = new ArraySessionData(log, sessionDataStub as unknown as SessionDataService)
  open.set(id, data)
  return data
}

const sessionDataStub = {
  // Cordis accepts a function effect; the projection layer reads the same
  // object as a state handle, so it is both.
  register: () => Object.assign(() => {}, {
    dispose: async () => {},
    // Projection states start empty; `ending: null` is the only field the agent loop reads.
    stateOf: () => ({ ending: null }),
    readerFor: () => () => ({ ending: null }),
  }),
  getStates: () => [],
  getStatesFromCache: () => [],
  on: () => () => {},
  lifetime: () => () => {},
  async create(id: string) { return newData(id) },
  async open(id: string) {
    const data = open.get(id)
    if (!data) throw new Error(`session "${id}" is not open`)
    return data
  },
}

/** A `Context` wired far enough for harness plugins to activate. */
export function prepareContext(): Context {
  const ctx = new Context()
  ;(ctx as unknown as { provide: (name: string, value: unknown) => void }).provide('sessionData', sessionDataStub)
  return ctx
}

/** Load the prompt stack in its 0.3 order: projection registry, then the prompt service. */
export async function installSystemPrompt(ctx: Context, config?: never): Promise<void> {
  await ctx.plugin(SessionProjection)
  await ctx.plugin(SystemPrompt, config)
}
