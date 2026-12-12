import { Context } from '@deepseek-ai/cordis'
import SessionProjection from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'

/**
 * DSH 0.3 boots the prompt through `sessionData → sessionProjections → SystemPrompt`,
 * and `SystemPrompt` declares `inject: ['sessionProjections']`. A bare `new Context()`
 * therefore loads the plugin without activating it and `ctx.systemPrompt` stays
 * undefined. Unit tests need no real session state, so they supply a stub
 * `sessionData` and let the real projection registry provide the service.
 */
const sessionDataStub = {
  register: () => () => {},
  getStates: () => [],
  getStatesFromCache: () => [],
  on: () => () => {},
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
