// Issue #160：回复中的 ```dsh-ui 围栏无法渲染时，模型应能在同一 turn 内收到可执行的修正要求。
// 这些测试固定了修正边界：精确匹配围栏、共享 correction 上限、每个 fence body 在当前回合最多一次，
// 不处理 subagent 与已中止的 turn，并在调用 steer 前完成记账。
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage, createUserMessage, markAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { SessionStore, createStoredSession, mountSessionData } from './helpers/host-session.ts'
import { sourceFencesOf } from '../src/client/source-fence.ts'
import {
  createFeedbackMessage,
  extractDshUiFences,
  fenceCorrectionText,
  fenceFailures,
  fenceFingerprint,
  installFenceFeedback,
  missingBodyCorrectionText,
  planFenceFeedback,
  FEEDBACK_PLUGIN_NAME,
  FEEDBACK_SOURCE_KIND,
  MAX_CORRECTIONS_PER_TURN,
} from '../src/plugin/fence-feedback.ts'

/** A fence body that renders: one stat carrying a metric list (#172 case A). */
const STAT_GROUP = JSON.stringify({ items: [{
  type: 'stat',
  items: [{ label: '质量门进度', value: '1/5' }, { label: '阻塞项', value: '0' }],
}] })

/** A fence body that renders: bare data-component root (#172 case B). */
const BARE_STEPS = JSON.stringify({ type: 'steps', items: [{ title: '第一层' }] })

/** A fence body that cannot render: required field missing. */
const BROKEN = JSON.stringify({ items: [{ type: 'stat' }] })
const REPAIRABLE = '{"title":"x","items":[{"type":"text","content":"好",},]}'
const REPAIRED_SCHEMA_FAILURE = '{"items":[{"type":"stat","value":"好",},]}'
const ISSUE_200 = '{"type":"keyvalue","items":[{"label":"a","value":"b"}]}'
const CUT = '{"items":[{"type":"text","content":"补全"}'
const TIER2_ONLY = '{"title":"x","items":[{"type":"text","content":"半截'

function reply(...bodies: string[]): string {
  return bodies.map(body => `说明文字\n\`\`\`dsh-ui\n${body}\n\`\`\`\n`).join('\n')
}

interface Harness {
  ctx: Context
  emitSession: (event: unknown) => void
  disposeSession: () => void
  boundary: (payload: unknown) => void
  steer: ReturnType<typeof vi.fn>
  listeners: Map<string, (payload: unknown, ...rest: unknown[]) => unknown>
}

interface StreamHarness {
  emitSession: (event: SessionEvent) => void
  stream: (options: GenerateOptions, chunks: readonly StreamChunk[]) => AsyncIterable<StreamChunk>
}

/** 根据标准 LLM chunk 构造可重复的测试 stream。 */
async function* streamChunks(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  yield* chunks
}

/** 收集 middleware 结果，以检查终止 finish。 */
async function collectChunks(source: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of source) chunks.push(chunk)
  return chunks
}

/** 使用 agent loop 的公开标记标识请求。 */
function agentRequest(overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return markAgentLoopRequest({
    provider: 'test-provider',
    model: 'test-model',
    messages: [],
    sessionId: 'sess-1' as NonNullable<GenerateOptions['sessionId']>,
    ...overrides,
  })
}

/** 使用真实 Cordis Context 注册 session event 与 LLM stream middleware。 */
function streamHarness(options: { parentSession?: string; enabled?: boolean } = {}): StreamHarness {
  const ctx = new Context()
  const session = {
    id: 'sess-1',
    snapshotEvents: () => [],
    header: options.parentSession === undefined
      ? { id: 'sess-1' }
      : { id: 'sess-1', parentSession: options.parentSession },
  }
  installFenceFeedback(ctx, options.enabled ?? true)
  return {
    emitSession: event => ctx.emit('session/event', session as never, event),
    stream: (request, chunks) => ctx.waterfall('llm/stream', request, () => streamChunks(chunks)),
  }
}

function harness(options: { parentSession?: string; enabled?: boolean; count?: Parameters<typeof installFenceFeedback>[3] } = {}): Harness {
  const listeners = new Map<string, (payload: unknown, ...rest: unknown[]) => unknown>()
  const ctx = {
    logger: { warn: vi.fn() },
    reflect: { get: vi.fn() },
    inject: vi.fn(),
    on: (name: string, handler: (payload: unknown, ...rest: unknown[]) => unknown) => {
      listeners.set(name, handler)
      return () => listeners.delete(name)
    },
  } as unknown as Context
  installFenceFeedback(ctx, options.enabled ?? true, true, options.count)
  const session = {
    id: 'sess-1',
    snapshotEvents: () => [],
    header: options.parentSession === undefined ? { id: 'sess-1' } : { id: 'sess-1', parentSession: options.parentSession },
  }
  const steer = vi.fn()
  const agent = { session, steer }
  return {
    ctx,
    steer,
    listeners,
    emitSession: (event: unknown) => {
      listeners.get('session/event')?.(session, event)
    },
    disposeSession: () => {
      listeners.get('session/disposed')?.(session)
    },
    boundary: (payload: unknown) => {
      listeners.get('agent/turn-stopping')?.(payload)
    },
  }
}

const assistantEvent = (text: string): unknown => ({ type: 'assistant/message', seq: 3, time: 1, data: { message: { content: [{ type: 'text', text }] } } }) as unknown as SessionEvent
const userEvent = (): unknown => ({ type: 'user/message', seq: 2, time: 1, data: { content: [{ type: 'text', text: '问题' }], source: { kind: 'user' } } }) as unknown as SessionEvent

/** 用真实宿主会话持久化消息，并通过插件卸载、重新安装验证恢复。 */
async function persistedFeedbackHarness() {
  const ctx = new Context()
  await mountSessionData(ctx)
  const sessionPlugin = await ctx.plugin(SessionStore)
  const session = await createStoredSession(ctx, 'persisted-feedback')
  const applyFeedback = (feedbackCtx: Context) => installFenceFeedback(feedbackCtx, true)
  let feedback = await ctx.plugin(applyFeedback)
  let turn = 7
  const steer = vi.fn((message: ReturnType<typeof createFeedbackMessage>) => {
    session.append('user/message', message, { surfaceOp: 'append' })
  })
  const agent = { session, steer }
  return {
    ctx,
    session,
    steer,
    startTurn: (nextTurn = 7) => {
      turn = nextTurn
      session.append('turn/start', { turn })
      session.append('user/message', createUserMessage({
        content: [{ type: 'text', text: '请展示界面' }], source: { kind: 'user' },
      }), { surfaceOp: 'append' })
    },
    assistant: (body: string) => {
      session.append('assistant/message', {
        turn, step: 1, stream: [],
        message: createAssistantMessage({
          content: [{ type: 'text', text: reply(body) }], source: { provider: 'test', model: 'test' },
        }),
      }, { surfaceOp: 'append' })
    },
    validate: () => {
      session.append('tool/call', {
        turn, step: 1, callId: `validate-${session.seq}` as never, name: 'validate_dsh_ui', arguments: '{}',
      })
    },
    boundary: () => ctx.emit('agent/turn-stopping', { agent: agent as never, turn, signal: new AbortController().signal }),
    reload: async (duringReload?: () => void | Promise<void>) => {
      await feedback.dispose()
      const reloading = ctx.plugin(applyFeedback)
      await Promise.resolve()
      const pendingEvent = duringReload?.()
      feedback = await reloading
      await pendingEvent
    },
    dispose: async () => {
      await feedback.dispose()
      await sessionPlugin.dispose()
    },
  }
}

describe('exact fence matching', () => {
  it.each(['dsh-ui>', 'DSH-UI', 'DSH-UI>'])('uses the renderer language rule for %s feedback', label => {
    const text = `\`\`\`${label}\n${BROKEN}\n\`\`\``
    expect(extractDshUiFences(text)).toEqual([{ raw: BROKEN, closed: true, index: 1 }])
    expect(fenceFailures(text)).toHaveLength(1)
    expect(fenceFailures(`\`\`\`${label}\n${STAT_GROUP}\n\`\`\``)).toEqual([])
  })

  it('extracts only a fence whose info string is exactly dsh-ui', () => {
    const text = [
      '```dsh-ui',
      BROKEN,
      '```',
      '```dsh-ui-dark',
      '{"items":[]}',
      '```',
      '```json',
      '{"items":[]}',
      '```',
      '正文里提到 dsh-ui 但不在围栏里',
    ].join('\n')
    const fences = extractDshUiFences(text)
    expect(fences).toHaveLength(1)
    expect(fences[0]!.raw).toBe(BROKEN)
    expect(fences[0]!.closed).toBe(true)
  })

  it('accepts trailing spaces and up to three spaces of indentation', () => {
    expect(extractDshUiFences('   ```dsh-ui   \n{}\n```')).toHaveLength(1)
    expect(extractDshUiFences('    ```dsh-ui\n{}\n```')).toHaveLength(0)
  })

  it('marks an unterminated fence instead of swallowing it silently', () => {
    const fences = extractDshUiFences('```dsh-ui\n{"items":[{"type":"text","content":"半截')
    expect(fences).toHaveLength(1)
    expect(fences[0]!.closed).toBe(false)
  })

  it('keeps multiple fences in document order with 1-based indices', () => {
    const fences = extractDshUiFences(reply(BROKEN, STAT_GROUP))
    expect(fences.map(fence => fence.index)).toEqual([1, 2])
  })

  it('fingerprints the body, not the surrounding whitespace', () => {
    expect(fenceFingerprint(` ${BROKEN} `)).toBe(fenceFingerprint(BROKEN))
    expect(fenceFingerprint(BROKEN)).not.toBe(fenceFingerprint(STAT_GROUP))
  })
})

describe('fenceFailures: only fences that would stay a code block', () => {
  it('passes the #172 bodies the guard now renders', () => {
    expect(fenceFailures(reply(STAT_GROUP))).toEqual([])
    expect(fenceFailures(reply(BARE_STEPS))).toEqual([])
  })

  it('reports the actionable field diagnosis of a dropped node', () => {
    const failures = fenceFailures(reply(BROKEN))
    expect(failures).toHaveLength(1)
    expect(failures[0]!.detail).toContain("type 'stat' requires label")
    expect(failures[0]!.detail).not.toContain('[genui-validation]')
    expect(failures[0]!.detail).not.toContain('next=fix_and_revalidate')
    expect(failures[0]!.detail).not.toContain('reply_language=conversation')
    expect(failures[0]!.fingerprint).toBe(fenceFingerprint(BROKEN))
  })

  it('reports unparseable and unrenderable unterminated bodies distinctly', () => {
    expect(fenceFailures('```dsh-ui\n{ not json\n```')[0]!.detail).toContain('error=invalid_json')
    expect(fenceFailures(`\`\`\`dsh-ui\n${BROKEN}`)[0]!.detail).toContain('error=unterminated_fence')
  })

  it('accepts bodies repaired by the settled renderer pipeline', () => {
    expect(fenceFailures(reply(REPAIRABLE))).toEqual([])
  })

  it('reports schema errors after tier-1 JSON repair', () => {
    const failures = fenceFailures(reply(REPAIRED_SCHEMA_FAILURE))
    expect(failures).toHaveLength(1)
    expect(failures[0]!.detail).toContain("type 'stat' requires label")
    expect(failures[0]!.detail).not.toContain('不是合法 JSON')
  })

  it('accepts a settled body repaired by tier-2 completion', () => {
    expect(fenceFailures(reply(CUT))).toEqual([])
    expect(fenceFailures(reply(TIER2_ONLY))).toEqual([])
  })

  it.each([
    ['complete JSON', STAT_GROUP],
    ['tier-1 repair', REPAIRABLE],
    ['settled tier-2 completion', TIER2_ONLY],
  ])('does not reject a renderable unclosed fence: %s (#288)', (_name, body) => {
    expect(fenceFailures(`\`\`\`dsh-ui\n${body}`)).toEqual([])
  })

  it('accepts the issue #200 keyvalue alias shape', () => {
    expect(fenceFailures(reply(ISSUE_200))).toEqual([])
  })

  it('ignores JSON fences and prose', () => {
    expect(fenceFailures('```json\n{"items":[{"type":"stat"}]}\n```\n正文 dsh-ui')).toEqual([])
  })
})

describe('planFenceFeedback: the bounds that prevent a retry storm', () => {
  const base = { text: reply(BROKEN), turn: 1, correctedSpec: new Set<string>(), aborted: false }

  it('plans one correction for a rejected fence', () => {
    const plan = planFenceFeedback(base)
    expect(plan).not.toBeNull()
    expect(plan!.turn).toBe(1)
    expect(plan!.kind).toBe('render')
    expect(plan!.fingerprints).toEqual([fenceFingerprint(BROKEN)])
    expect(plan!.text).toContain('next=resend_corrected_fence_only')
  })

  it('only resends the broken fence when another unclosed fence renders (#288)', () => {
    const plan = planFenceFeedback({ ...base, text: `${reply(BROKEN)}\n\`\`\`dsh-ui\n${STAT_GROUP}` })
    expect(plan!.fingerprints).toEqual([fenceFingerprint(BROKEN)])
    expect(plan!.text).toContain('fences=1')
    expect(plan!.text).not.toContain('fence=2')
  })

  it('checks the final reply body even when an earlier validated body was valid', () => {
    expect(fenceFailures(reply(STAT_GROUP))).toEqual([])
    const finalReply = planFenceFeedback({ ...base, text: reply(BROKEN) })
    expect(finalReply).not.toBeNull()
    expect(finalReply!.text).toContain("type 'stat' requires label")
  })

  it('allows a SECOND correction in the same turn, never a third', () => {
    expect(planFenceFeedback({ ...base, correctionsThisTurn: 1, correctionsTurn: 1 })).not.toBeNull()
    expect(planFenceFeedback({ ...base, correctionsThisTurn: 2, correctionsTurn: 1 })).toBeNull()
    // A stale count from an earlier turn never bounds a new one.
    expect(planFenceFeedback({ ...base, correctionsThisTurn: 2, correctionsTurn: 0 })).not.toBeNull()
  })

  it('stays silent for a fence body already corrected', () => {
    expect(planFenceFeedback({ ...base, correctedSpec: new Set([fenceFingerprint(BROKEN)]) })).toBeNull()
  })

  it('corrects only the new fences when a reply repeats an old broken one', () => {
    const plan = planFenceFeedback({ ...base, text: reply(BROKEN, STAT_GROUP), correctedSpec: new Set([fenceFingerprint(BROKEN)]) })
    expect(plan).toBeNull()
    const other = planFenceFeedback({ ...base, text: reply(BROKEN, '{"items":[{"type":"table"}]}'), correctedSpec: new Set([fenceFingerprint(BROKEN)]) })
    expect(other!.fingerprints).toEqual([fenceFingerprint('{"items":[{"type":"table"}]}')])
  })

  it('stays silent when the turn is aborted or the reply renders', () => {
    expect(planFenceFeedback({ ...base, aborted: true })).toBeNull()
    expect(planFenceFeedback({ ...base, text: reply(STAT_GROUP) })).toBeNull()
    expect(planFenceFeedback({ ...base, text: '   ' })).toBeNull()
  })

  it('reminds only after a formal validate call that produced no delivery', () => {
    const idle = { text: '', turn: 2, correctedSpec: new Set<string>(), aborted: false }
    // Nothing formal happened: silence (an empty body alone is not a GenUI turn).
    expect(planFenceFeedback(idle)).toBeNull()
    // validate_dsh_ui ran, nothing was delivered: remind once.
    const plan = planFenceFeedback({ ...idle, validatedThisTurn: true })
    expect(plan).not.toBeNull()
    expect(plan!.kind).toBe('delivery')
    expect(plan!.fingerprints).toEqual([])
    expect(plan!.text).toContain('status=nothing_delivered')
    expect(plan!.text).toContain('attempt=1')
    expect(plan!.text).toContain('channels=dsh-ui_fence,render_ui')
    expect(plan!.text).toContain('fallback=explain_reason_in_body')
    expect(plan!.text).not.toMatch(/[\u4e00-\u9fff]/)
    // The reminder never quotes a draft.
    expect(plan!.text).not.toContain('```')
    // Already reminded in this turn: silence.
    expect(planFenceFeedback({ ...idle, validatedThisTurn: true, deliveryRemindedTurns: new Set([2]) })).toBeNull()
    // A new turn may be reminded again.
    expect(planFenceFeedback({ ...idle, turn: 3, validatedThisTurn: true, deliveryRemindedTurns: new Set([2]) })).not.toBeNull()
  })

  it('says nothing when the turn already delivered something formal', () => {
    const delivered = { text: '', turn: 5, correctedSpec: new Set<string>(), aborted: false, validatedThisTurn: true, deliveredThisTurn: true }
    expect(planFenceFeedback(delivered)).toBeNull()
    // validate_dsh_ui alone is not a delivery; neither is an ordinary tool call.
    expect(planFenceFeedback({ ...delivered, deliveredThisTurn: false })).not.toBeNull()
  })

  it('has no reasoning input at all: the decision is formal-event only', () => {
    // Structural assertion for the #236 boundary: the planner's input carries no
    // reasoning/draft field, so a draft cannot influence publishing or retrying.
    const input = { ...base, validatedThisTurn: true }
    expect(Object.keys(input).some(key => key.toLowerCase().includes('reason') || key.toLowerCase().includes('draft'))).toBe(false)
  })
})


describe('the steered correction message', () => {
  it('uses the producer-owned source kind for Session format v4', () => {
    const failures = fenceFailures(reply(BROKEN))
    const text = fenceCorrectionText(failures)
    expect(text).toContain(`[genui-fence-repair #${failures[0]!.fingerprint}]`)
    expect(text).toContain('[genui-fence-repair]')
    expect(text).toContain('reply_language=conversation')
    expect(text).toContain("type 'stat' requires label")
    expect(text).not.toContain('[genui-validation]')
    expect(text).not.toContain('next=fix_and_revalidate')
    expect(text).not.toContain('围栏没有渲染成界面')
    expect(text).not.toContain('请只重发修正后的')
    const message = createFeedbackMessage(text, 4)
    expect(message.role).toBe('user')
    expect(typeof message.id).toBe('string')
    expect(message.source).toEqual({
      kind: FEEDBACK_SOURCE_KIND,
      form: 'notice',
      summary: 'genui fence repair requested',
    })
    expect(Object.isFrozen(message)).toBe(true)
    // No triple backticks: the notice renders as markdown in the transcript.
    expect(text).not.toContain('```')
  })

  it('uses the legacy plugin source on older Session formats', () => {
    const message = createFeedbackMessage('repair', 0)

    expect(message.source).toEqual({
      kind: 'plugin',
      plugin: FEEDBACK_PLUGIN_NAME,
      form: 'notice',
      summary: 'genui fence repair requested',
    })
  })

  it('numbers each broken fence when a reply has several', () => {
    const failures = fenceFailures(reply(BROKEN, '{"items":[{"type":"table"}]}'))
    expect(failures).toHaveLength(2)
    const text = fenceCorrectionText(failures)
    expect(text).toContain('fence=1')
    expect(text).toContain('fence=2')
  })
})

describe('installFenceFeedback wiring', () => {
  it('counts live top-level assistant bodies once, independently of correction settings', () => {
    const count = vi.fn()
    const h = harness({ enabled: false, count })
    h.listeners.get('session/created')?.({
      id: 'sess-1', header: { id: 'sess-1' }, snapshotEvents: () => [assistantEvent(reply(STAT_GROUP))],
    })
    h.emitSession(assistantEvent('  '))
    h.emitSession(assistantEvent('plain'))
    h.emitSession(assistantEvent(reply(BROKEN, STAT_GROUP)))
    harness({ parentSession: 'parent', count }).emitSession(assistantEvent(reply(STAT_GROUP)))
    expect(count.mock.calls).toEqual([
      ['assistant.message'], ['assistant.message'], ['assistant.with_fence'], ['assistant.fences', 2],
    ])
  })

  it('does not steer the same joined components again after a byte-identical replay (#488)', () => {
    const h = harness()
    h.emitSession(userEvent())
    const text = reply(STAT_GROUP + ',{"type":"callout","content":"keep me"}')
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    for (let attempt = 0; attempt < 2; attempt++) {
      h.emitSession(assistantEvent(text))
      h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    }
    expect(h.steer).toHaveBeenCalledTimes(1)
    const correction = JSON.stringify(h.steer.mock.calls)
    expect(correction).toContain('next=resend_corrected_fence_only')
    expect(correction).toContain('required=put_all_components_in_one_root_items_array')
    expect(correction).not.toContain('keep me')
  })

  it('requests one boundary correction for unconsumed content, without retry loops (#418)', () => {
    const h = harness()
    h.emitSession(userEvent())
    h.emitSession(assistantEvent(`\`\`\`dsh-ui\n${STAT_GROUP}\n<|tool_calls_begin|>\n{"name":"render_ui",`))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(h.steer.mock.calls)).toContain('resend_corrected_fence_and_preserved_text')
    expect(JSON.stringify(h.steer.mock.calls)).toContain('preserve_unconsumed_content=true')
  })

  it('keeps stream recovery active and disables same-turn steering when configured off', () => {
    const h = harness({ enabled: false })
    expect(h.listeners.has('llm/stream')).toBe(true)
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({
      agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer },
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('steers once per turn when the reply has an unrenderable fence', () => {
    const h = harness()
    h.emitSession(userEvent())
    h.emitSession(assistantEvent(reply(BROKEN)))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    const message = h.steer.mock.calls[0]![0] as { source: { kind: string } }
    expect(message.source.kind).toBe(FEEDBACK_SOURCE_KIND)
    // A second boundary of the same turn must not steer again.
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
  })

  const toolCallEvent = (name: string, callId?: string): unknown =>
    ({ type: 'tool/call', seq: 4, time: 2, data: callId === undefined ? { name } : { name, callId } }) as unknown as SessionEvent
  it('asks for a new line when a validated fence starts after prose (#432)', () => {
    const h = harness()
    h.emitSession(userEvent())
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    h.emitSession(assistantEvent('比较如下。```dsh-ui\n' + STAT_GROUP + '\n```'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(h.steer.mock.calls)).toContain('required=fence_opening_on_own_line')
  })

  interface ToolResultOptions {
    internal?: boolean
    blockError?: boolean
    text?: string
    format?: 'legacy' | 'v4'
  }
  const toolResultEvent = (callId: string, options: ToolResultOptions = {}): unknown => {
    const text = options.text ?? '[genui-render]\nstatus=rendered\nrendered=1\nreply_language=conversation'
    const resultContent = [{ type: 'text', text }]
    const message = options.format === 'v4'
      ? { toolCallId: callId, isError: options.blockError === true, content: resultContent }
      : { content: [{ type: 'tool-result', toolCallId: callId, isError: options.blockError === true, content: resultContent }] }
    return {
      type: 'tool/result',
      seq: 6,
      time: 3,
      data: {
        message,
        ...(options.internal === true ? { error: { name: 'ToolError', code: 'render_failed' } } : {}),
      },
    } as unknown as SessionEvent
  }
  const feedbackMessageEvent = (id: string, text: string): unknown => ({
    type: 'user/message',
    seq: 4,
    time: 1,
    data: {
      id,
      content: [{ type: 'text', text }],
      source: { kind: FEEDBACK_SOURCE_KIND, form: 'notice', summary: 'x' },
    },
  }) as unknown as SessionEvent
  const contextMessageEvent = (kind: string): unknown => ({
    type: 'user/message',
    seq: 8,
    time: 4,
    data: { content: [{ type: 'text', text: '文件已变更' }], source: { kind } },
  }) as unknown as SessionEvent
  const turnStartEvent = (turn: number): unknown => ({ type: 'turn/start', seq: 1, time: 0, data: { turn } }) as unknown as SessionEvent
  const reasoningEvent = (text: string): unknown => ({
    type: 'assistant/message',
    seq: 5,
    time: 2,
    data: { message: { content: [{ type: 'reasoning', text }] } },
  }) as unknown as SessionEvent

  it('reminds when a formal validate call produced no delivery', () => {
    const h = harness()
    h.emitSession(userEvent())
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    h.emitSession({ type: 'assistant/message', seq: 6, time: 3, data: { message: { content: [{ type: 'reasoning', text: '草稿' }] } } } as unknown as SessionEvent)
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 7, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    const message = h.steer.mock.calls[0]![0] as { content: Array<{ text: string }> }
    expect(message.content[0]!.text).toContain('status=nothing_delivered')
    expect(message.content[0]!.text).toContain('attempt=1')
    expect(message.content[0]!.text).toContain('channels=dsh-ui_fence,render_ui')
    expect(message.content[0]!.text).toContain('fallback=explain_reason_in_body')
    expect(message.content[0]!.text).not.toMatch(/[\u4e00-\u9fff]/)
    // Only one reminder per turn.
    h.boundary({ agent, turn: 7, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
  })

  it('never lets reasoning content change the decision (only formal events do)', () => {
    // Same formal state (validate called, nothing delivered); the reasoning block
    // differs wildly — including "a complete fence", "several fences" and "a later
    // candidate that negates the first". The decision must be identical because the
    // loop never reads the reasoning block (maintainer requirement on #236).
    const drafts = [
      '',
      '```dsh-ui\n{"items":[{"type":"text","content":"候选一"}]}\n```',
      '```dsh-ui\n{"items":[{"type":"text","content":"候选一"}]}\n```\n推翻它\n```dsh-ui\n{"items":[{"type":"text","content":"候选二"}]}\n```',
    ]
    const decisions = drafts.map(draft => {
      const h = harness()
      h.emitSession(userEvent())
      h.emitSession(toolCallEvent('validate_dsh_ui'))
      if (draft !== '') h.emitSession(reasoningEvent(draft))
      const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
      h.boundary({ agent, turn: 3, signal: new AbortController().signal })
      return h.steer.mock.calls.length
    })
    expect(decisions).toEqual([1, 1, 1])
  })

  it('stays silent when the turn delivered a body or a successful render_ui result', () => {
    const delivered = harness()
    delivered.emitSession(userEvent())
    delivered.emitSession(toolCallEvent('validate_dsh_ui'))
    delivered.emitSession(assistantEvent('就是这些，没有别的要汇报。'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: delivered.steer }
    delivered.boundary({ agent, turn: 8, signal: new AbortController().signal })
    expect(delivered.steer).not.toHaveBeenCalled()

    // render_ui 只由它的 tool/result 决定交付：结果成功才算（此前仅凭调用就算，
    // 失败的渲染卡也被当成已交付 — review 确认的漏补救之一）。
    const card = harness()
    card.emitSession(userEvent())
    card.emitSession(toolCallEvent('validate_dsh_ui'))
    card.emitSession(toolCallEvent('render_ui', 'render-1'))
    card.emitSession({ type: 'assistant/message', seq: 7, time: 4, data: { message: { content: [{ type: 'tool-call', name: 'render_ui', arguments: '{}' }] } } } as unknown as SessionEvent)
    card.emitSession(toolResultEvent('render-1'))
    card.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: card.steer }, turn: 9, signal: new AbortController().signal })
    expect(card.steer).not.toHaveBeenCalled()
  })

  it('does not count a FAILED render_ui result as delivery', () => {
    for (const failure of [{ internal: true }, { blockError: true }]) {
      const h = harness()
      h.emitSession(userEvent())
      h.emitSession(toolCallEvent('validate_dsh_ui'))
      h.emitSession(toolCallEvent('render_ui', 'render-fail'))
      h.emitSession(toolResultEvent('render-fail', failure))
      const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
      h.boundary({ agent, turn: 5, signal: new AbortController().signal })
      expect(h.steer).toHaveBeenCalledTimes(1)
      const message = h.steer.mock.calls[0]![0] as { content: Array<{ text: string }> }
      expect(message.content[0]!.text).toContain('status=nothing_delivered')
    }
  })

  it('counts only explicit rendered status as render_ui delivery in legacy and v4 events', () => {
    for (const format of ['legacy', 'v4'] as const) {
      const h = harness()
      h.emitSession(userEvent())
      h.emitSession(toolCallEvent('validate_dsh_ui'))
      h.emitSession(toolCallEvent('render_ui', `render-${format}`))
      h.emitSession(toolResultEvent(`render-${format}`, { format }))
      h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }, turn: 12, signal: new AbortController().signal })
      expect(h.steer).not.toHaveBeenCalled()
    }
  })

  it('keeps normally returned invalid and unrecognized render_ui results undelivered', () => {
    for (const text of [
      '[genui-render]\nstatus=invalid\nerror=invalid_spec\nnext=fix_and_retry',
      'Tool completed. status=rendered',
      '[genui-render]\nstatus=unknown',
    ]) {
      const h = harness()
      h.emitSession(userEvent())
      h.emitSession(toolCallEvent('validate_dsh_ui'))
      h.emitSession(toolCallEvent('render_ui', 'render-unrecognized'))
      h.emitSession(toolResultEvent('render-unrecognized', { text }))
      h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }, turn: 13, signal: new AbortController().signal })
      expect(h.steer).toHaveBeenCalledTimes(1)
      const correction = h.steer.mock.calls[0]![0] as { content: Array<{ text: string }> }
      expect(correction.content[0]!.text).toContain('status=nothing_delivered')
    }
  })

  it('stays silent while a render_ui result is outstanding, then decides on the result', () => {
    const h = harness()
    h.emitSession(userEvent())
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    h.emitSession(toolCallEvent('render_ui', 'render-late'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    // Result not arrived yet: steering here would race the late result.
    h.boundary({ agent, turn: 6, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
    // The result settles as failed: the next boundary can remind.
    h.emitSession(toolResultEvent('render-late', { blockError: true }))
    h.boundary({ agent, turn: 6, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    const message = h.steer.mock.calls[0]![0] as { content: Array<{ text: string }> }
    expect(message.content[0]!.text).toContain('status=nothing_delivered')
  })

  it('does not let synthetic same-turn context messages clear the turn state', () => {
    // agent.inject() 通知、成员消息等同面上下文走 user/message 但 source.kind
    // 不是 'user'：它们到达于回合中途，不得清掉验证/交付状态（review 确认的
    // 漏补救之二）。真实用户提示（kind 'user'）仍开启干净的新回合。
    for (const kind of ['tool', 'agent', 'member']) {
      const h = harness()
      h.emitSession(userEvent())
      h.emitSession(toolCallEvent('validate_dsh_ui'))
      h.emitSession(contextMessageEvent(kind))
      const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
      h.boundary({ agent, turn: 3, signal: new AbortController().signal })
      expect(h.steer).toHaveBeenCalledTimes(1)
      const message = h.steer.mock.calls[0]![0] as { content: Array<{ text: string }> }
      expect(message.content[0]!.text).toContain('status=nothing_delivered')
    }
  })

  it('resets the turn state on the formal turn/start boundary', () => {
    const h = harness()
    h.emitSession(turnStartEvent(1))
    h.emitSession(userEvent())
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 1, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    // New turn: turn/start wiped the state, so a fresh validate + nothing
    // delivered can be reminded again under a new turn number.
    h.emitSession(turnStartEvent(2))
    h.emitSession(userEvent())
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    h.boundary({ agent, turn: 2, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(2)
  })

  it('keeps the delivery ledger separate from the render-failure ledger', () => {
    const h = harness()
    h.emitSession(userEvent())
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)          // delivery reminder (slot 1)
    h.emitSession(assistantEvent(reply(BROKEN)))      // now a body fence fails to render
    h.boundary({ agent, turn: 4, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(2)          // render correction (slot 2) still fires
    const second = h.steer.mock.calls[1]![0] as { content: Array<{ text: string }> }
    expect(second.content[0]!.text).toContain('next=resend_corrected_fence_only')
  })

  it('blocks a third render correction after two different fingerprints in one turn', () => {
    const h = harness()
    h.emitSession(userEvent())
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    const replies = [
      reply(BROKEN),
      reply('{"items":[{"type":"stat","label":"second"}]}'),
      reply('{"items":[{"type":"stat","label":"third"}]}'),
    ]
    for (const text of replies) {
      h.emitSession(assistantEvent(text))
      h.boundary({ agent, turn: 14, signal: new AbortController().signal })
    }
    expect(h.steer).toHaveBeenCalledTimes(2)
  })



  it('never steers for a subagent session', () => {
    const h = harness({ parentSession: 'parent-1' })
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({
      agent: { session: { id: 'sess-1', header: { id: 'sess-1', parentSession: 'parent-1' } }, steer: h.steer },
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('never steers into an aborted turn', () => {
    const h = harness()
    h.emitSession(assistantEvent(reply(BROKEN)))
    const controller = new AbortController()
    controller.abort()
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 1, signal: controller.signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('adopts the fingerprints of its own correction so a reload cannot repeat it', () => {
    const h = harness()
    const failures = fenceFailures(reply(BROKEN))
    h.emitSession(turnStartEvent(9))
    h.emitSession({
      type: 'user/message',
      seq: 4,
      time: 1,
      data: {
        content: [{ type: 'text', text: fenceCorrectionText(failures) }],
        source: { kind: FEEDBACK_SOURCE_KIND, form: 'notice', summary: 'x' },
      },
    } as unknown as SessionEvent)
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 9, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('restores a replayed delivery reminder, then shares the second slot with render feedback', () => {
    const h = harness()
    h.emitSession(turnStartEvent(7))
    h.emitSession(feedbackMessageEvent('delivery-7', missingBodyCorrectionText(7)))
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 7, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()

    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({ agent, turn: 7, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    h.emitSession(assistantEvent(reply('{"items":[{"type":"stat","label":"third"}]}')))
    h.boundary({ agent, turn: 7, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
  })

  it('restores render correction budget for a replayed turn and allows exactly one new fingerprint', () => {
    const h = harness()
    h.emitSession(turnStartEvent(9))
    h.emitSession(userEvent())
    h.emitSession(feedbackMessageEvent('render-9-a', fenceCorrectionText(fenceFailures(reply(BROKEN)))))
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.boundary({ agent, turn: 9, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()

    h.emitSession(assistantEvent(reply('{"items":[{"type":"stat","label":"second"}]}')))
    h.boundary({ agent, turn: 9, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    h.emitSession(assistantEvent(reply('{"items":[{"type":"stat","label":"third"}]}')))
    h.boundary({ agent, turn: 9, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
  })

  it('does not count a live correction message twice when the session re-observes it', () => {
    const h = harness()
    h.emitSession(userEvent())
    const agent = { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({ agent, turn: 10, signal: new AbortController().signal })
    const message = h.steer.mock.calls[0]![0] as { id: string; content: Array<{ text: string }>; source: { kind: string; form: 'notice'; summary: string } }
    h.emitSession(feedbackMessageEvent(message.id, message.content[0]!.text))

    h.emitSession(assistantEvent(reply('{"items":[{"type":"stat","label":"second"}]}')))
    h.boundary({ agent, turn: 10, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(2)
  })

  it('counts two persisted delivery messages by distinct IDs even when their turn marker matches', () => {
    const h = harness()
    h.emitSession(turnStartEvent(11))
    h.emitSession(feedbackMessageEvent('delivery-11-a', missingBodyCorrectionText(11)))
    h.emitSession(feedbackMessageEvent('delivery-11-b', missingBodyCorrectionText(11)))
    h.emitSession(toolCallEvent('validate_dsh_ui'))
    h.emitSession(assistantEvent(reply('{"items":[{"type":"stat","label":"third"}]}')))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }, turn: 11, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('adopts fingerprints from legacy repair markers', () => {
    const h = harness()
    const fingerprint = fenceFingerprint(BROKEN)
    h.emitSession({
      type: 'user/message',
      seq: 4,
      time: 1,
      data: {
        content: [{ type: 'text', text: `[genui 自修 #${fingerprint}]\nlegacy repair notice` }],
        source: { kind: FEEDBACK_SOURCE_KIND, form: 'notice', summary: 'legacy' },
      },
    } as unknown as SessionEvent)
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 9, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('recognizes original legacy plugin source wrappers', () => {
    const h = harness()
    const failures = fenceFailures(reply(BROKEN))
    h.emitSession({
      type: 'user/message',
      seq: 4,
      time: 1,
      data: {
        content: [{ type: 'text', text: fenceCorrectionText(failures) }],
        source: { kind: 'plugin', plugin: FEEDBACK_PLUGIN_NAME, form: 'notice', summary: 'legacy' },
      },
    } as unknown as SessionEvent)
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 9, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('stays silent when the reply renders', () => {
    const h = harness()
    h.emitSession(assistantEvent(reply(STAT_GROUP, BARE_STEPS)))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 1, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('clears the latest reply when a plain assistant message replaces it', () => {
    const h = harness()
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.emitSession(assistantEvent('普通文本'))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 1, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })

  it('releases session feedback state after session disposal', () => {
    const h = harness()
    h.emitSession(assistantEvent(reply(BROKEN)))
    h.disposeSession()
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1' } }, steer: h.steer }, turn: 1, signal: new AbortController().signal })
    expect(h.steer).not.toHaveBeenCalled()
  })
})

describe('GenUI reasoning-only stream recovery', () => {
  const reasoningOnly: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'private reasoning draft' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private reasoning draft' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]

  const blankBody: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: ' \n ' },
    { type: 'block-end', index: 0, block: { type: 'text', text: ' \n ' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]

  it.each([
    { name: 'reasoning only', stream: reasoningOnly },
    { name: 'blank text only', stream: blankBody },
  ])('rewrites a validated top-level GenUI stop with $name as EMPTY_RESPONSE', async ({ stream }) => {
    const h = streamHarness()
    h.emitSession(userEvent() as SessionEvent)
    h.emitSession({ type: 'tool/call', seq: 3, time: 1, data: { name: 'validate_dsh_ui', callId: 'validate-1' } } as unknown as SessionEvent)
    const chunks = await collectChunks(h.stream(agentRequest(), stream))

    expect(chunks.slice(0, -1)).toEqual(stream.slice(0, -1))
    expect(chunks.at(-1)).toEqual({
      type: 'finish',
      reason: {
        kind: 'error',
        failure: {
          message: 'GenUI turn completed without a deliverable response',
          code: 'EMPTY_RESPONSE',
        },
      },
    })
  })

  it('preserves text, tool-call, max-tokens, empty-stop, and existing error finishes', async () => {
    const h = streamHarness()
    h.emitSession(userEvent() as SessionEvent)
    h.emitSession({ type: 'tool/call', seq: 3, time: 1, data: { name: 'validate_dsh_ui', callId: 'validate-1' } } as unknown as SessionEvent)
    const unchanged: StreamChunk[][] = [
      [
        ...reasoningOnly.slice(0, -1),
        { type: 'block-start', index: 1, blockType: 'text' },
        { type: 'text-delta', index: 1, text: 'final answer' },
        { type: 'block-end', index: 1, block: { type: 'text', text: 'final answer' } },
        { type: 'finish', reason: { kind: 'stop' } },
      ],
      [
        ...reasoningOnly.slice(0, -1),
        { type: 'block-start', index: 1, blockType: 'tool-call' },
        { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'call-1', name: 'render_ui', arguments: '{}' } },
        { type: 'finish', reason: { kind: 'tool-calls' } },
      ],
      [ ...reasoningOnly.slice(0, -1), { type: 'finish', reason: { kind: 'max-tokens' } } ],
      [{ type: 'finish', reason: { kind: 'stop' } }],
      [{ type: 'finish', reason: { kind: 'error', failure: { message: 'provider failed', code: 'SERVER' } } }],
      [{ type: 'finish', reason: { kind: 'aborted', failure: { message: 'cancelled', code: 'ABORTED' } } }],
    ]

    for (const stream of unchanged) {
      expect(await collectChunks(h.stream(agentRequest(), stream))).toEqual(stream)
    }
  })

  it('leaves ordinary turns, unmarked requests, subagents, and auxiliary calls unchanged', async () => {
    const unvalidated = streamHarness()
    unvalidated.emitSession(userEvent() as SessionEvent)
    const ordinaryRequest: GenerateOptions = {
      provider: 'test-provider',
      model: 'test-model',
      messages: [],
      sessionId: 'sess-1' as NonNullable<GenerateOptions['sessionId']>,
    }
    expect(await collectChunks(unvalidated.stream(agentRequest(), reasoningOnly))).toEqual(reasoningOnly)

    const validated = streamHarness()
    validated.emitSession(userEvent() as SessionEvent)
    validated.emitSession({ type: 'tool/call', seq: 3, time: 1, data: { name: 'validate_dsh_ui', callId: 'validate-1' } } as unknown as SessionEvent)
    expect(await collectChunks(validated.stream(ordinaryRequest, reasoningOnly))).toEqual(reasoningOnly)
    expect(await collectChunks(validated.stream(agentRequest({ purpose: 'compaction' }), reasoningOnly))).toEqual(reasoningOnly)

    const subagent = streamHarness({ parentSession: 'parent-1' })
    subagent.emitSession(userEvent() as SessionEvent)
    subagent.emitSession({ type: 'tool/call', seq: 3, time: 1, data: { name: 'validate_dsh_ui', callId: 'validate-1' } } as unknown as SessionEvent)
    expect(await collectChunks(subagent.stream(agentRequest(), reasoningOnly))).toEqual(reasoningOnly)
  })

  it('keeps the validation signal for a host retry that returns a text answer', async () => {
    const h = streamHarness()
    h.emitSession(userEvent() as SessionEvent)
    h.emitSession({ type: 'tool/call', seq: 3, time: 1, data: { name: 'validate_dsh_ui', callId: 'validate-1' } } as unknown as SessionEvent)
    const failedAttempt = await collectChunks(h.stream(agentRequest(), reasoningOnly))
    const answer: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'final answer' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'final answer' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    const retriedAttempt = await collectChunks(h.stream(agentRequest(), answer))

    expect((failedAttempt.at(-1) as Extract<StreamChunk, { type: 'finish' }>).reason.kind).toBe('error')
    expect(retriedAttempt).toEqual(answer)
  })

  it('keeps host retry recovery enabled when same-turn fence corrections are disabled', async () => {
    const h = streamHarness({ enabled: false })
    h.emitSession(userEvent() as SessionEvent)
    h.emitSession({ type: 'tool/call', seq: 3, time: 1, data: { name: 'validate_dsh_ui', callId: 'validate-1' } } as unknown as SessionEvent)

    const chunks = await collectChunks(h.stream(agentRequest(), reasoningOnly))
    expect((chunks.at(-1) as Extract<StreamChunk, { type: 'finish' }>).reason.kind).toBe('error')
  })
})

describe('persisted fence feedback lifecycle', () => {
  it.each([false, true])('allows the same broken fence in a new turn while preserving reload deduplication (reload=%s)', async (reload) => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.assistant(BROKEN)
      h.boundary()
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)

      h.startTurn(8)
      if (reload) await h.reload()
      h.assistant(BROKEN)
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)

      await h.reload()
      h.assistant(BROKEN)
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)
      h.assistant('{"items":[{"type":"stat","label":"second"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(3)
      h.assistant('{"items":[{"type":"stat","label":"third"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(3)
    } finally {
      await h.dispose()
    }
  })

  it('keeps the two-correction cap across a real plugin reload and resets it for the next turn', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.assistant(BROKEN)
      h.boundary()
      h.assistant('{"items":[{"type":"stat","label":"second"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)
      await h.reload()
      h.assistant('{"items":[{"type":"stat","label":"third"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)

      h.startTurn(8)
      h.assistant('{"items":[{"type":"stat","label":"new-turn"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(3)
    } finally {
      await h.dispose()
    }
  })

  it('restores the correction cap before a new message arrives during plugin reload', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.assistant(BROKEN)
      h.boundary()
      h.assistant('{"items":[{"type":"stat","label":"second"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)

      await h.reload(() => h.assistant('{"items":[{"type":"stat","label":"third"}]}'))
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)
    } finally {
      await h.dispose()
    }
  })

  it('restores pending feedback before a turn boundary arrives during plugin reload', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.assistant(BROKEN)
      await h.reload(() => h.boundary())
      expect(h.steer).toHaveBeenCalledTimes(1)
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)
    } finally {
      await h.dispose()
    }
  })

  it('keeps reasoning-only host recovery active for a model request during plugin reload', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.validate()
      // 第一次只有 reasoning：提醒尚可用，放行让 turn-stopping 去 steer。
      const first = await collectChunks(h.ctx.waterfall('llm/stream', agentRequest({ sessionId: h.session.id }), () => streamChunks([
        { type: 'block-start', index: 0, blockType: 'reasoning' },
        { type: 'reasoning-delta', index: 0, text: 'private reasoning draft' },
        { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private reasoning draft' } },
        { type: 'finish', reason: { kind: 'stop' } },
      ])))
      expect((first.at(-1) as Extract<StreamChunk, { type: 'finish' }>).reason.kind).toBe('stop')

      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)

      // reload 后提醒记录被恢复：再次只有 reasoning 时仍交给宿主重试兜底。
      let chunks: StreamChunk[] = []
      await h.reload(async () => {
        chunks = await collectChunks(h.ctx.waterfall('llm/stream', agentRequest({ sessionId: h.session.id }), () => streamChunks([
          { type: 'block-start', index: 0, blockType: 'reasoning' },
          { type: 'reasoning-delta', index: 0, text: 'private reasoning draft' },
          { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private reasoning draft' } },
          { type: 'finish', reason: { kind: 'stop' } },
        ])))
      })
      expect(chunks.at(-1)).toMatchObject({
        type: 'finish',
        reason: { kind: 'error', failure: { code: 'EMPTY_RESPONSE' } },
      })
    } finally {
      await h.dispose()
    }
  })

  it('keeps a persisted delivery reminder silent after reload and shares the remaining slot with render feedback', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.validate()
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)
      await h.reload()
      h.validate()
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)

      h.assistant(BROKEN)
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)
      await h.reload()
      h.assistant('{"items":[{"type":"stat","label":"third"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(2)
    } finally {
      await h.dispose()
    }
  })

  it('adopts correction history when the host restores a session from its stored events', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.assistant(BROKEN)
      h.boundary()
      h.assistant('{"items":[{"type":"stat","label":"second"}]}')
      h.boundary()
      const restored = await createStoredSession(h.ctx, 'restored-feedback', { seed: h.session.snapshotEvents() })
      const steer = vi.fn()
      restored.append('assistant/message', {
        turn: 7, step: 1, stream: [],
        message: createAssistantMessage({
          content: [{ type: 'text', text: reply('{"items":[{"type":"stat","label":"third"}]}') }],
          source: { provider: 'test', model: 'test' },
        }),
      }, { surfaceOp: 'append' })
      h.ctx.emit('agent/turn-stopping', {
        agent: { session: restored, steer } as never, turn: 7, signal: new AbortController().signal,
      })
      expect(steer).not.toHaveBeenCalled()
    } finally {
      await h.dispose()
    }
  })
})

// 端到端路径：只有 reasoning 的回合不再被当场判死，而是正常结束、在 turn-stopping
// 边界 steer 一条交付提醒进会话；那条提醒就是 agent-loop 下一次请求的消息来源。
// 第二次仍然只有 reasoning 时才退回 EMPTY_RESPONSE，交给宿主既有重试策略。
describe('reasoning-only 交付提醒进入下一次模型请求', () => {
  /** 只有 reasoning、没有任何正文与工具调用的流。 */
  const reasoningOnlyStream: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'private reasoning draft' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private reasoning draft' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]

  it('lets the turn finish so turn-stopping can steer the reminder into the conversation', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.validate()

      // 提醒尚未发出：放行原始 stop，回合正常结束，而不是把已产生的整轮输出判死。
      const chunks = await collectChunks(h.ctx.waterfall(
        'llm/stream',
        agentRequest({ sessionId: h.session.id }),
        () => streamChunks(reasoningOnlyStream),
      ))
      expect((chunks.at(-1) as Extract<StreamChunk, { type: 'finish' }>).reason.kind).toBe('stop')

      // 回合边界：交付提醒被 steer 进会话，成为下一次请求的消息来源。
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)

      const lastUserMessage = h.session.snapshotEvents()
        .filter(event => event.type === 'user/message')
        .at(-1)
      const text = JSON.stringify(lastUserMessage)
      expect(text).toContain('status=nothing_delivered')
      expect(text).toContain('channels=dsh-ui_fence,render_ui')
      expect(text).toContain('next=emit_fence_in_body')
    } finally {
      await h.dispose()
    }
  })

  it('falls back to EMPTY_RESPONSE only after the reminder was already sent', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.validate()

      const first = await collectChunks(h.ctx.waterfall(
        'llm/stream',
        agentRequest({ sessionId: h.session.id }),
        () => streamChunks(reasoningOnlyStream),
      ))
      expect((first.at(-1) as Extract<StreamChunk, { type: 'finish' }>).reason.kind).toBe('stop')

      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)

      // 提醒已发仍然只有 reasoning：才交给宿主重试兜底。
      const second = await collectChunks(h.ctx.waterfall(
        'llm/stream',
        agentRequest({ sessionId: h.session.id }),
        () => streamChunks(reasoningOnlyStream),
      ))
      expect(second.at(-1)).toMatchObject({
        type: 'finish',
        reason: { kind: 'error', failure: { code: 'EMPTY_RESPONSE' } },
      })
    } finally {
      await h.dispose()
    }
  })

  it('falls back to EMPTY_RESPONSE when the shared correction budget is exhausted', async () => {
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.validate()

      h.assistant(BROKEN)
      h.boundary()
      h.assistant('{"items":[{"type":"table"}]}')
      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(MAX_CORRECTIONS_PER_TURN)

      const chunks = await collectChunks(h.ctx.waterfall(
        'llm/stream',
        agentRequest({ sessionId: h.session.id }),
        () => streamChunks(reasoningOnlyStream),
      ))

      expect(chunks.at(-1)).toMatchObject({
        type: 'finish',
        reason: { kind: 'error', failure: { code: 'EMPTY_RESPONSE' } },
      })
    } finally {
      await h.dispose()
    }
  })
})

describe('AST fence extraction, unvalidated misplaced fences, JSON diagnostics, and partial-drop self-repair', () => {
  it('matches client sourceFencesOf across 4-backtick, meta info string, tilde, CRLF, and embedded triple-backtick fences', () => {
    const samples = [
      '````dsh-ui\n{"items":[{"type":"code","code":"```js\\nconst a = 1\\n```"}]}\n````',
      '```dsh-ui title=demo\n{"items":[{"type":"text","content":"ok"}]}\n```',
      '~~~dsh-ui\n{"items":[{"type":"stat","label":"k","value":"1"}]}\n~~~',
      '```dsh-ui\r\n{"items":[{"type":"stat"}]}\r\n```\r\n',
    ]
    for (const sample of samples) {
      const extracted = extractDshUiFences(sample)
      const clientFences = sourceFencesOf(sample).filter(fence => fence.lang === 'dsh-ui')
      expect(extracted.map(fence => fence.raw)).toEqual(clientFences.map(fence => fence.value))
      expect(extracted).toHaveLength(1)
      expect(extracted[0]!.closed).toBe(true)
    }
    // CRLF closed broken fence must report schema error rather than unterminated_fence
    const crlfFailures = fenceFailures('```dsh-ui\r\n{"items":[{"type":"stat"}]}\r\n```\r\n')
    expect(crlfFailures).toHaveLength(1)
    expect(crlfFailures[0]!.detail).toContain('node=items[0]')
    expect(crlfFailures[0]!.detail).not.toContain('error=unterminated_fence')
  })

  it('detects misplaced dsh-ui fences even when validate_dsh_ui was not called, without false positives on prose', () => {
    const misplaced = '这里是一段说明```dsh-ui\n{"items":[{"type":"text","content":"hello"}]}\n```'
    const plan = planFenceFeedback({
      text: misplaced,
      turn: 1,
      correctedSpec: new Set<string>(),
      validatedThisTurn: false,
      aborted: false,
    })
    expect(plan).not.toBeNull()
    expect(plan!.kind).toBe('render')
    expect(plan!.text).toContain('error=misplaced_fence_opening')

    // End-to-end observeEvent -> boundary without validate_dsh_ui
    const h = harness()
    h.emitSession(assistantEvent(misplaced))
    h.boundary({ agent: { session: { id: 'sess-1', header: { id: 'sess-1', version: 4 } }, steer: h.steer }, turn: 1, signal: new AbortController().signal })
    expect(h.steer).toHaveBeenCalledTimes(1)
    expect(String(h.steer.mock.calls[0]![0].content[0].text)).toContain('error=misplaced_fence_opening')

    // Ordinary discussion of ```dsh-ui syntax must not trigger self-repair
    const discussion = '你可以用 ```dsh-ui\n这不是 JSON 只是语法示例\n``` 来渲染组件。'
    expect(planFenceFeedback({
      text: discussion,
      turn: 1,
      correctedSpec: new Set<string>(),
      validatedThisTurn: false,
      aborted: false,
    })).toBeNull()
  })

  it('includes describeJsonFailure position, bracket counts/deltas, and likely_causes for unrepairable JSON', () => {
    const failures = fenceFailures('```dsh-ui\n{"title": "x", garbage\n```')
    expect(failures).toHaveLength(1)
    const detail = failures[0]!.detail
    expect(detail).toContain('error=invalid_json')
    expect(detail).toContain('detail=')
    expect(detail).not.toContain('（字符 ')
    expect(detail).toContain('braces_open=1')
    expect(detail).toContain('braces_close=0')
    expect(detail).toContain('brace_delta=1')
    expect(detail).toContain('brace_action=add:1')
    expect(detail).toContain('repair=failed')
    expect(detail).toContain('likely_causes=')
    expect(detail).toContain('unescaped_newline')
    expect(detail).toContain('unescaped_control_char')
  })

  it('triggers bounded self-repair when partial repair drops a broken table or empty-data chart, catches direct-fence block_markdown, and passes unknown-field-only fences', () => {
    const droppedTable = JSON.stringify({
      items: [
        { type: 'text', content: 'Summary' },
        { type: 'table', columns: ['Name'] },
      ],
    })
    const tableFailures = fenceFailures(reply(droppedTable))
    expect(tableFailures).toHaveLength(1)
    expect(tableFailures[0]!.detail).toContain('declared=2')
    expect(tableFailures[0]!.detail).toContain('rendered=1')
    expect(tableFailures[0]!.detail).toContain('dropped=1')
    expect(tableFailures[0]!.detail).toContain('node=items[1]')
    expect(tableFailures[0]!.detail).toContain('type=table')
    expect(tableFailures[0]!.detail).toContain('field=rows')

    const droppedChart = JSON.stringify({
      items: [
        { type: 'text', content: 'Summary' },
        { type: 'chart', data: [] },
      ],
    })
    const chartFailures = fenceFailures(reply(droppedChart))
    expect(chartFailures).toHaveLength(1)
    expect(chartFailures[0]!.detail).toContain('declared=2')
    expect(chartFailures[0]!.detail).toContain('rendered=1')
    expect(chartFailures[0]!.detail).toContain('dropped=1')
    expect(chartFailures[0]!.detail).toContain('node=items[1]')
    expect(chartFailures[0]!.detail).toContain('type=chart')
    expect(chartFailures[0]!.detail).toContain('data must not be empty')

    // Direct fence containing block_markdown (e.g. Markdown table / fenced code) triggers self-repair.
    const blockMarkdownFence = JSON.stringify({
      items: [
        { type: 'callout', content: '| ColA | ColB |\n|---|---|\n| 1 | 2 |' },
      ],
    })
    const bmFailures = fenceFailures(reply(blockMarkdownFence))
    expect(bmFailures).toHaveLength(1)
    expect(bmFailures[0]!.detail).toContain('warning=block_markdown')
    expect(bmFailures[0]!.detail).toContain('replacement=table')

    // Unknown-field-only fence still passes silently without triggering self-repair.
    const unknownFieldOnly = JSON.stringify({
      items: [
        { type: 'text', content: '纯文本正常渲染', extraField: true },
      ],
    })
    expect(fenceFailures(reply(unknownFieldOnly))).toEqual([])
  })

  it('detects misplaced fences in list items, blockquotes, with broken JSON, and with dropped nodes while keeping prose silent', () => {
    const cases = [
      {
        name: 'misplaced_in_list_item',
        text: '- 列表项说明```dsh-ui\n  {"items":[{"type":"text","content":"hello"}]}\n  ```',
        extra: null,
      },
      {
        name: 'misplaced_in_blockquote',
        text: '> 引用说明```dsh-ui\n> {"items":[{"type":"text","content":"hello"}]}\n> ```',
        extra: null,
      },
      {
        name: 'misplaced_with_broken_json',
        text: '说明```dsh-ui\n{"title": "x", garbage\n```',
        extra: 'error=invalid_json',
      },
      {
        name: 'misplaced_with_dropped_node',
        text: '说明```dsh-ui\n{"items":[{"type":"chart","kind":"pie","data":[{"label":"A","value":1}]}]}\n```',
        extra: 'kind must be bars, line, or donut',
      },
    ] as const
    for (const tc of cases) {
      const plan = planFenceFeedback({
        text: tc.text,
        turn: 1,
        correctedSpec: new Set<string>(),
        validatedThisTurn: false,
        aborted: false,
      })
      expect(plan, tc.name).not.toBeNull()
      expect(plan!.kind, tc.name).toBe('render')
      expect(plan!.text, tc.name).toContain('error=misplaced_fence_opening')
      if (tc.extra !== null) expect(plan!.text, tc.name).toContain(tc.extra)
    }

    // Ordinary prose mentioning ```dsh-ui inside list or blockquote stays silent.
    const proseInList = '- 你可以用 ```dsh-ui\n这里只是语法说明，不是 JSON\n``` 来写卡片。'
    expect(planFenceFeedback({
      text: proseInList,
      turn: 1,
      correctedSpec: new Set<string>(),
      validatedThisTurn: false,
      aborted: false,
    })).toBeNull()
  })

  it('triggers delivery reminder and EMPTY_RESPONSE fallback when render_ui fails without prior validate_dsh_ui', async () => {
    const reasoningOnlyStream: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'reasoning' },
      { type: 'reasoning-delta', index: 0, text: 'private reasoning draft' },
      { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private reasoning draft' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    const h = await persistedFeedbackHarness()
    try {
      h.startTurn()
      h.session.append('tool/call', { turn: 7, step: 1, callId: 'render-only-fail', name: 'render_ui', arguments: '{}' } as never)
      h.session.append('tool/result', {
        turn: 7,
        step: 1,
        message: {
          role: 'tool',
          toolCallId: 'render-only-fail',
          isError: false,
          content: [{ type: 'text', text: '[genui-render]\nstatus=invalid\nerror=invalid_chart_fields\nnext=fix_and_retry' }],
        },
      } as never, { surfaceOp: 'append' })

      // First reasoning-only stop lets turn-stopping steer the delivery reminder.
      const first = await collectChunks(h.ctx.waterfall(
        'llm/stream',
        agentRequest({ sessionId: h.session.id }),
        () => streamChunks(reasoningOnlyStream),
      ))
      expect((first.at(-1) as Extract<StreamChunk, { type: 'finish' }>).reason.kind).toBe('stop')

      h.boundary()
      expect(h.steer).toHaveBeenCalledTimes(1)
      const reminderText = JSON.stringify(h.steer.mock.calls[0]![0])
      expect(reminderText).toContain('status=nothing_delivered')

      // Second reasoning-only stop after reminder falls back to host EMPTY_RESPONSE retry.
      const second = await collectChunks(h.ctx.waterfall(
        'llm/stream',
        agentRequest({ sessionId: h.session.id }),
        () => streamChunks(reasoningOnlyStream),
      ))
      expect(second.at(-1)).toMatchObject({
        type: 'finish',
        reason: { kind: 'error', failure: { code: 'EMPTY_RESPONSE' } },
      })
    } finally {
      await h.dispose()
    }
  })

  it('keeps server fenceFailures aligned with client settled resolveFence on multi-component repairs', () => {
    // 多组件包裹键名表格与 Tetris table 在稳定态完整修复为 2 项且无丢弃，不误触发无意义重试
    const wrappedMulti = '{"items":[{"type":"text","content":"概览"},{"type":"table",["columns"]:["项","值"],"rows":[["A","1"]]}]}'
    expect(fenceFailures(reply(wrappedMulti))).toEqual([])

    const tetrisMulti = '{"items":[{"type":"text","content":"概览"},{"type":"table","columns":["项","值"],["rows":[["A","1"]]]}]}'
    expect(fenceFailures(reply(tetrisMulti))).toEqual([])

    // 整份补全后若第 2 项本身违反 schema 守卫（例如 table 缺 rows），服务端仍能准确检出丢弃项
    const brokenTableMulti = '{"items":[{"type":"text","content":"概览"},{"type":"table","columns":["项","值"'
    const failures = fenceFailures(reply(brokenTableMulti))
    expect(failures).toHaveLength(1)
    expect(failures[0]!.detail).toContain('dropped=1')
    expect(failures[0]!.detail).toContain('type=table')
  })
})

describe('prefilter and incremental history restoration', () => {
  it('fast-returns [] for plain Markdown without dsh-ui while still matching case/punctuation variants and prose mentions accurately', () => {
    const plain = '# Heading\n\n```ts\nconst x = 1\n```\n\n' + 'Ordinary markdown paragraph.\n'.repeat(200)
    expect(extractDshUiFences(plain)).toEqual([])

    const variant = '~~~DSH-UI>\n{"items":[{"type":"text","content":"ok"}]}\n~~~'
    const extracted = extractDshUiFences(variant)
    expect(extracted).toHaveLength(1)
    expect(extracted[0]!.closed).toBe(true)

    const proseOnly = 'We mention dsh-ui in prose and `dsh-ui` inline code, plus ```ts\n// dsh-ui\n```.'
    expect(extractDshUiFences(proseOnly)).toEqual([])
  })

  it('restores only the latest turn after turn/start or user prompt and skips finished historical turns', () => {
    const events: Record<string, unknown>[] = []
    // Turn 1: finished turn with broken fence and correction
    events.push({ type: 'turn/start', data: { turn: 1 } })
    events.push({ type: 'user/message', data: { id: 'u1', content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } } })
    events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '```dsh-ui\n{broken-old\n```' }] } } })
    events.push({ type: 'user/message', data: { id: 'c1', content: [{ type: 'text', text: `[genui-fence-repair #${fenceFingerprint('{broken-old')}]` }], source: { kind: FEEDBACK_SOURCE_KIND } } })
    // Turn 2: active turn with a new broken fence
    const currentBroken = '{broken-current'
    events.push({ type: 'turn/start', data: { turn: 2 } })
    events.push({ type: 'user/message', data: { id: 'u2', content: [{ type: 'text', text: 'second' }], source: { kind: 'user' } } })
    events.push({ type: 'tool/call', data: { name: 'validate_dsh_ui', callId: 'v2' } })
    events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: `\`\`\`dsh-ui\n${currentBroken}\n\`\`\`` }] } } })

    const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
    const session = {
      id: 'sess-multi-turn',
      header: { version: 4, parentSession: undefined },
      snapshotEvents: () => events,
    }
    const ctx = {
      on: (name: string, fn: (...args: unknown[]) => unknown) => {
        const list = listeners.get(name) ?? []
        list.push(fn)
        listeners.set(name, list)
      },
      inject: () => {},
      reflect: { get: (name: string) => name === 'sessions' ? { list: () => [session] } : undefined },
      logger: { warn: vi.fn() },
    }

    installFenceFeedback(ctx as never, true)
    const steer = vi.fn()
    const stopping = listeners.get('agent/turn-stopping')![0]!
    stopping({ agent: { session, steer }, turn: 2, signal: { aborted: false } })
    expect(steer).toHaveBeenCalledTimes(1)
    const steeredText = steer.mock.calls[0]![0].content[0].text as string
    expect(steeredText).toContain(fenceFingerprint(currentBroken))
    expect(steeredText).not.toContain(fenceFingerprint('{broken-old'))
  })

  it('skips subagent history restoration and live assistant/message fence parsing', () => {
    const events: Record<string, unknown>[] = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '```dsh-ui\n{broken\n```' }] } } },
    ]
    const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
    const subagentSession = {
      id: 'sess-subagent',
      header: { version: 4, parentSession: 'parent-1' },
      snapshotEvents: () => events,
    }
    const count = vi.fn()
    const ctx = {
      on: (name: string, fn: (...args: unknown[]) => unknown) => {
        const list = listeners.get(name) ?? []
        list.push(fn)
        listeners.set(name, list)
      },
      inject: () => {},
      reflect: { get: (name: string) => name === 'sessions' ? { list: () => [subagentSession] } : undefined },
      logger: { warn: vi.fn() },
    }
    installFenceFeedback(ctx as never, true, true, count)
    const onEvent = listeners.get('session/event')![0]!
    onEvent(subagentSession, {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: '```dsh-ui\n{"items":[{"type":"text","content":"x"}]}\n```' }] } },
    })
    expect(count).not.toHaveBeenCalled()
  })
})
