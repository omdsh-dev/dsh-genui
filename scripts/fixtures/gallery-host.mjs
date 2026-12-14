/** rc.3 smoke 验收使用的 Cordis 插件，接入真实 AgentLoop 与官方 ReplayAdapter。 */
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const name = 'e2e-gallery-host'
export const inject = ['agentLoop', 'agentDefaultModel', 'llm']

export async function apply(ctx, config) {
  const { sessionId, provider, model, replayModule, replayFile, auditFile } = config
  assert.ok(sessionId && provider === 'gallery-e2e-replay' && model === 'gallery-e2e')
  const save = record => appendFileSync(auditFile, `${JSON.stringify(record)}\n`)
  let streams = 0
  const { installLlmReplay } = await import(pathToFileURL(replayModule).href)

  // Only the dsh-go bridge is synthetic. Session ownership, the plugin's
  // dynamic imports and the event log all belong to the installed DSH.
  let panel, invoke
  if (config.checkNative) {
    ctx.provide('dshGo', {
      panel(id, definition) {
        assert.equal(id, 'genui')
        panel = definition
        return () => { panel = undefined }
      },
      on(id, handler) {
        assert.equal(id, 'genui')
        invoke = handler
        return () => { invoke = undefined }
      },
      refresh() {},
    })
  }
  const checkNative = async session => {
    const scope = { sessionId }
    const view = () => panel.view(scope, { locale: 'en', components: [] })
    const control = () => view().children?.find(node => node.type === 'options')
    assert.ok(control()?.id, JSON.stringify(view()))
    assert.deepEqual(control().selected, [])
    await invoke(scope, { action: control().id, value: { value: 'Week' }, locale: 'en' })
    const record = session.snapshotEvents().at(-1)
    assert.equal(record.type, 'plugin:dsh-genui/native-state')
    assert.equal(record.ignorable, true)
    save({ type: 'native-panel', selected: control().selected })
  }

  // This seam runs before prepareCall. Inspect the FINAL selection after inner
  // model middleware, rejecting any route that might prepare a live provider.
  ctx.on('agent/request', async ({ agent, turn, step }, next) => {
    assert.equal(agent.id, sessionId, 'Unexpected agent in synthetic profile')
    assert.ok((turn === 1 || turn === 2 || turn === 3) && step === 1, 'Only three one-step turns are scripted')
    const selection = await next()
    const allowed = selection.provider === provider && selection.model === model
    save({ type: 'agent-route', sessionId: agent.id, turn, step, allowed })
    assert.ok(allowed, 'Refusing a non-replay agent route before preparation')
    return selection
  }, { global: true, prepend: true })
  ctx.on('llm/stream', (options, next) => {
    const allowed = options.sessionId === sessionId && options.provider === provider && options.model === model
    save({ type: 'llm-route', sessionId: options.sessionId, allowed, call: ++streams })
    assert.ok(allowed && streams <= 3, 'Refusing unexpected or extra model calls')
    return next()
  }, { global: true, prepend: true })
  const replay = installLlmReplay(ctx, {
    file: replayFile, overrideFile: replayFile,
    providers: [{ id: provider, name: 'Synthetic gallery replay', models: [{ id: model, contextWindow: 128000 }] }],
  })
  ctx.effect(() => () => replay.dispose(), 'gallery replay lifetime')
  ctx.on('session/event', (session, event) => {
    // Log user inputs from ALL sessions, so misrouting cannot disappear from
    // the oracle. Only real session/event settlements supply these records.
    if (event.type === 'user/message') {
      save({ type: 'user-message', sessionId: session.id, seq: event.seq, message: event.data })
    }
    if (session.id !== sessionId) return
    if (event.type === 'assistant/message') {
      save({ type: 'assistant-message', sessionId, seq: event.seq, turn: event.data.turn, message: event.data.message })
    }
    if (event.type === 'turn/end') {
      save({ type: 'turn-end', sessionId, turn: event.data.turn, reason: event.data.reason })
      if (config.checkNative && event.data.turn === 1) {
        // The store forbids appending a record while it is publishing an event.
        setImmediate(() => checkNative(session).catch(error => save({ type: 'agent-error', error: String(error) })))
      }
      if (event.data.turn === 3) {
        replay.assertConsumed()
        assert.equal(streams, 3)
        save({ type: 'replay-consumed', sessionId, calls: streams })
      }
    }
  }, { global: true })
  ctx.on('agent/error', ({ agent, error }) => {
    save({ type: 'agent-error', sessionId: agent.id, error: String(error) })
  }, { global: true })
  // Default selection comes from this run's --patch overlay. Do not await a
  // config-editor write while async plugin activation holds the profile lock.
  assert.deepEqual(ctx.agentDefaultModel.currentSelection(), { provider, model })
  save({ type: 'ready', sessionId, provider, model })
}
