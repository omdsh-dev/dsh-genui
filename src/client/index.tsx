/**
 * dsh-genui browser half: the ```dsh-ui fence renderer, the keyed toolview
 * for the `render_ui` tool, and the session panel dock.
 *
 * Fence rendering uses the stock DSH DOM. `dom-fence.ts` observes the
 * conversation DOM, identifies `dsh-ui` blocks and mounts the renderer in
 * plugin-owned React roots. The plugin-owned GenuiActionContext relays
 * `[genui-action]` through the scoped conversation send.
 *
 * The renderer parses the fence body with the partial parser: while the reply
 * streams, every FINISHED component appears the moment its JSON object
 * closes, so the UI assembles top-down before the fence (or reply) completes.
 * A body with no finished component yet falls back to a plain code block.
 * @module @changfenhuang/dsh-genui/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createElement } from 'react'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { installDomFenceRenderer } from './dom-fence.tsx'
import { createNativeFenceGate, installNativeFenceSlot } from './native-fence.tsx'
import { installSidechatAdapter, type SidechatSurfaceService } from './sidechat-surface.tsx'
import { createFileLinkAvailability, withFileLinkContext, type FileLinkCordisContext } from './file-link-context.tsx'
import { createPanelSlashSource } from './panel-command.ts'
import { GenuiPanel, type GenuiPanelInjected } from './panel.tsx'
import { GenuiToolView } from './toolview.tsx'
import { mountAchievementToasts } from './achievement-toast.tsx'
import { bridgeHostLocale, t } from './i18n/index.ts'
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { assetUrl } from './asset-loader.ts'
import { showUsageNotice } from './usage-notice.tsx'
import { installUsage, trackSend } from './usage.ts'
import { installGenuiSettings } from './settings.tsx'

/** Add low-priority prefetch links for the lazy engine assets (mermaid/three).
 * Browser-dependent: some engines ignore `<link rel=prefetch>`; harmless
 * either way — the on-demand loader still covers a cache miss. Exported for
 * tests.
 *
 * Not called at boot: these engines are ~1.25 MB gzip together, and most
 * sessions never render a mermaid or 3D node. {@link prefetchOnFirstFence}
 * arms it once, when the first `dsh-ui` fence actually renders. */
export function prefetchGenuiAssets(): void {
  if (typeof document === 'undefined') return
  for (const file of ['mermaid.js', 'three.js']) {
    if (document.head.querySelector(`link[rel="prefetch"][href="${assetUrl(file)}"]`) !== null) continue
    const link = document.createElement('link')
    link.rel = 'prefetch'
    link.as = 'script'
    link.href = assetUrl(file)
    document.head.appendChild(link)
  }
}

/** DOM fence renderer 挂载 dsh-ui fence 后派发的事件。 */
export const FENCE_MOUNTED_EVENT = 'genui:fence-mounted'

/**
 * Prefetch the lazy engines once, after the first `dsh-ui` fence renders.
 * @returns a disposer removing the pending listener.
 */
export function prefetchOnFirstFence(): () => void {
  if (typeof document === 'undefined') return () => {}
  let cancelIdle: (() => void) | undefined
  const onMounted = (): void => {
    document.removeEventListener(FENCE_MOUNTED_EVENT, onMounted)
    // Idle-time, low priority: never competes with the reply that is streaming in.
    const run = (): void => { cancelIdle = undefined; prefetchGenuiAssets() }
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(run, { timeout: 4000 })
      cancelIdle = () => w.cancelIdleCallback?.(id)
    } else {
      const id = setTimeout(run, 1500)
      cancelIdle = () => clearTimeout(id)
    }
  }
  document.addEventListener(FENCE_MOUNTED_EVENT, onMounted)
  return () => {
    document.removeEventListener(FENCE_MOUNTED_EVENT, onMounted)
    cancelIdle?.()
  }
}

/** Session panel action loop: same [genui-action] contract as inline fences,
 * routed through the scoped conversation send (queued user message). The
 * prompt asks the model to re-run render_ui so the panel updates in place. */
function panelActionSend(ctx: Context, sessionId: SessionId): GenuiPanelInjected {
  const scoped = ctx.sessions.scope(sessionId)
  const conversation = scoped?.get('conversation') as IConversation | undefined
  return {
    sessionId,
    sendGenuiAction: (action, payload) => {
      if (conversation === undefined) return trackSend('panel', undefined, payload.type === 'submit')
      const payloadText = Object.keys(payload).length === 0
        ? ''
        : t('action.payload', { json: JSON.stringify(payload) })
      trackSend('panel', () => conversation.send(t('action.panel', { action, payload: payloadText })), payload.type === 'submit')
    },
    insertTemplate: (text) => {
      // Same insert channel as dsh-memory's organizeMemory: the standard
      // conversation.input.for(scope).setDraft — templates land in the
      // composer draft, not a queued message, so the user can edit before
      // sending.
      const input = (conversation as unknown as {
        input?: { for?(actx: unknown): { setDraft(text: string): void } | undefined }
      } | undefined)?.input?.for?.(scoped)
      input?.setDraft(text)
    },
  }
}

/** Relay a `/panel <指令>` instruction to the model: the scoped conversation
 * send with an explicit panel-only directive, so the model replaces the
 * default panel with content tailored to the request. */
function sendPanelInstruction(ctx: Context, sessionId: SessionId, instruction: string): void {
  const scoped = ctx.sessions.scope(sessionId)
  const conversation = scoped?.get('conversation') as IConversation | undefined
  if (conversation === undefined) return
  void conversation.send(`用户执行了 /panel 并请求：${instruction}。请只输出一个 panel:true 的 dsh-ui 围栏来更新会话面板，内容按请求定制；回复文本至多一行 10 字以内的确认（如"已更新"），不要解释、不要普通围栏。`).catch((err: unknown) => {
    // A failed prompt drops the instruction; the default panel stays
    // visible. Log without the instruction text (may contain secrets).
    console.warn(`[genui] /panel 指令发送失败（session ${sessionId}）：`, err instanceof Error ? err.message : String(err))
  })
}

/**
 * Inline-fence action relay (DOM and native HOC channels): uses the standard
 * scoped conversation send so main conversation and official Sidechat child
 * sessions each route actions back to their own thread.
 */
function sendInlineGenuiAction(
  ctx: Context,
  sessionId: SessionId,
  action: string,
  payload: Record<string, unknown>,
  surface: 'inline' | 'sidechat' = 'inline',
): void {
  const scoped = ctx.sessions.scope(sessionId)
  const conversation = scoped?.get('conversation') as IConversation | undefined
  if (conversation === undefined) return trackSend(surface, undefined, payload.type === 'submit')
  const payloadText = Object.keys(payload).length === 0
    ? ''
    : t('action.payload', { json: JSON.stringify(payload) })
  trackSend(surface, () => conversation.send(t('action.inline', { action, payload: payloadText })), payload.type === 'submit')
}

/** Cordis client entry: install the fence renderer on boot, the keyed
 * toolview for the render_ui tool, and the session panel dock; returning the
 * disposers lets cordis tear all registrations down on plugin unload. */
export function apply(ctx: Context): () => void {
  // Provider 提交所属线程身份和专属操作路由；DOM renderer 继续忽略这些 surface。
  ctx.inject(['genuiSidechat'], scope => {
    scope.effect(() => installSidechatAdapter(scope.get('genuiSidechat') as Partial<SidechatSurfaceService> | undefined), 'genui: host sidechat surface')
  })
  // BetterSidebar 保留现有 service，并沿用通用 sidechat surface contract。
  ctx.inject(['betterSidebar'], scope => {
    scope.effect(() => installSidechatAdapter(scope.get('betterSidebar') as Partial<SidechatSurfaceService> | undefined), 'genui: sidechat surface')
  })
  // Language: follow the host's DSH language preference when the deployment
  // ships the locale service, otherwise fall back to browser detection. Read
  // OPTIONALLY (never declared in `inject`) so a host without the
  // service still renders — a declared-but-absent service would park the
  // fiber forever and kill all GenUI rendering.
  const localeDispose = bridgeHostLocale(ctx)
  const fileLinkAvailability = createFileLinkAvailability(ctx as unknown as FileLinkCordisContext)
  const nativeFenceGate = createNativeFenceGate()
  // Armed before the renderers so a fence mounted during install is not missed.
  const prefetchDispose = prefetchOnFirstFence()
  // Probe DSH 0.3.0+ native fence HOC slot first so the gate is already active
  // before installDomFenceRenderer runs its initial DOM sweep on 0.3.0+ hosts.
  const nativeFenceDispose = installNativeFenceSlot(
    ctx,
    (sessionId, action, payload, surface) => sendInlineGenuiAction(ctx, sessionId, action, payload, surface),
    fileLinkAvailability,
    nativeFenceGate,
  )
  console.info(`[genui] client active; fence-channel=${nativeFenceGate.isActive() ? 'native' : 'dom'}`)
  const disposers: Array<() => void> = [
    localeDispose,
    installUsage(showUsageNotice),
    prefetchDispose,
    nativeFenceDispose,
    installDomFenceRenderer(
      ctx,
      (sessionId, action, payload) => sendInlineGenuiAction(ctx, sessionId, action, payload, 'inline'),
      fileLinkAvailability,
      nativeFenceGate,
    ),
  ]
  // Achievement toasts (0.9.5): a body-level stack independent of the panel.
  disposers.push(mountAchievementToasts())
  // Keyed toolview: the harness dispatches 'tool.call.toolview' by wire tool
  // name; registering under 'render_ui' gives the tool's result card the
  // GenUI renderer (reading the repaired spec from result meta). The toolview
  // also publishes every settled spec to the session panel store.
  disposers.push(ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: 'render_ui',
  }, (props: ToolCallViewProps) => withFileLinkContext(
    ctx as unknown as FileLinkCordisContext,
    fileLinkAvailability,
    props.sessionId,
    false,
    createElement(GenuiToolView, props),
  ))))
  // Session panel dock: a session-scoped, always-present seat above the
  // composer (TodoDock posture). Renders the session's latest render_ui
  // spec in place; absent spec = no panel.
  disposers.push(ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'genui-panel',
    order: 50,
    inject: (sessionId: SessionId): GenuiPanelInjected => ({
      ...panelActionSend(ctx, sessionId),
      fileLinkContext: { ctx: ctx as unknown as FileLinkCordisContext, availability: fileLinkAvailability },
    }),
  }, GenuiPanel)))
  // /panel slash command: a deterministic, client-side entry point that
  // opens the panel dock (publishes the default spec + expand request),
  // clears it (/panel clear), or relays an instruction to the model
  // (/panel <指令>) so the panel gets tailored content.
  //
  // inputTriggers is subscribed via cordis OPTIONAL injection (ctx.inject),
  // NOT a one-shot ctx.get() at apply time: the service is typically
  // provided by a different bundle than slots/sessions, so it can arrive
  // AFTER apply() runs — a one-shot lookup would silently disable /panel
  // even on hosts that DO ship the service (service arrival order race).
  // ctx.inject activates the callback only when the service arrives (any
  // order) and disposes with the subscription fiber; hosts without the
  // service simply never register /panel, and rendering is unaffected
  // either way.
  ctx.inject(['inputTriggers'], (scope) => {
    const slash = scope.get('inputTriggers') as InputTriggerServiceContract | undefined
    if (slash === undefined) return
    scope.effect(() => slash.registerSource(
      createPanelSlashSource((sessionId, instruction) => sendPanelInstruction(ctx, sessionId, instruction)),
    ), 'genui: /panel')
  })
  // Graphical settings page: optional, mounted only when the host exposes the
  // configForms service and serves this plugin's settings namespace.
  installGenuiSettings(ctx)
  return () => {
    for (const dispose of disposers) dispose()
  }
}

export type { SidechatSurface, SidechatSurfaceService } from './sidechat-surface.tsx'

// Browser services the client entry needs: the slots registry (toolview +
// dock) and sessions (scoped conversation send behind actions). This
// declaration is what the host's fiber inject waiting uses — without it
// apply() runs before the services bind and the whole plugin tree fails the
// boot sweep.
//
// inputTriggers (the /panel command source) is deliberately NOT declared:
// cordis `inject` is a hard activation gate — a declared service that is
// never provided (pristine DSH shells ship no inputTriggers provider) parks
// the fiber in waiting forever and apply() never runs, silently killing all
// GenUI rendering. Instead the apply() body subscribes via ctx.inject
// (optional injection): hosts with the service get /panel registered in any
// arrival order, hosts without it never register /panel — and the renderer
// itself never depends on the service either way.
export const inject = ['slots', 'sessions']

/** Trusted host configuration, separate from model-authored JSON. */
export { GenuiMapContext, setGenuiMapConfig } from './map-config.ts'
export type { GenuiMapConfig, GenuiMapStyle } from './map-config.ts'
