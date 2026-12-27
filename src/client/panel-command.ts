import { track } from './usage.ts'
/**
 * /panel slash command + the default panel spec.
 *
 * The session panel dock is an always-present seat, but it only becomes
 * visible once a spec has been published — both existing publish paths
 * (render_ui tool result, panel:true fence) are model-driven. The /panel
 * command gives a deterministic, client-side entry point:
 * - `/panel` — publishes the default spec and requests the dock to expand
 *   instantly, with zero model round-trip;
 * - `/panel clear` (off/close) — empties the panel so the dock retracts;
 * - `/panel <instruction>` — shows the default spec for immediate feedback,
 *   then relays the instruction to the model, which replaces the panel with
 *   content tailored to the request (panel:true fence).
 * Panel updates afterwards still flow through the model (say "update the
 * panel", or re-run render_ui) or through another /panel.
 */
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { extractActionError, isPromiseLike, normalizeActionResult, type GenuiActionResult } from './action-context.ts'
import { GENUI_NATIVE_TYPES } from './genui-runtime/schema.ts'
import type { GenuiSpec } from './spec.ts'
import { getPanelSpec, requestPanelDrawer, requestPanelExpand, setLocalPanel, setPanelNotice } from './panel-store.ts'
import { listSavedTools, type SavedGenuiTool } from './tool-store.ts'
import { summarizeSpecComponents } from './state-summary.ts'
import { t } from './i18n/index.ts'

type PanelInputTriggerSource = InputTriggerSource & {
  matchClaim: (
    session: Parameters<InputTriggerSource['onPick']>[0]['session'],
    token: string,
    signal: AbortSignal,
  ) => Promise<ReturnType<typeof panelClaim> | undefined>
}

// Derive totals and membership from the same set the parser accepts. A new
// type stays discoverable in Advanced until it gets a more specific group.
const PANEL_GROUPS = [
  ['single', 'text button link badge stat progress divider avatar spacer icon arrow'],
  ['composite', 'row col grid card list tabs accordion hero blocks carousel popover'],
  ['data', 'table chart echart plot callout steps timeline keyvalue diff json code gantt schedule entity-card'],
  ['interactive', 'input checkbox select radio switch textarea slider choices date-picker segmented-control submit copy editor quiz'],
  ['media', 'image image-group compare audio video qrcode svg x-post linkedin-post'],
] as const

export function defaultPanelSpec(): GenuiSpec {
  const remaining = new Set(GENUI_NATIVE_TYPES)
  function group(key: typeof PANEL_GROUPS[number][0] | 'advanced', types: string[]) {
    return { title: t(`panel.default.group.${key}`, { count: types.length }), desc: types.join(' ') }
  }
  const groups = PANEL_GROUPS.map(([key, members]) => group(key, members.split(' ').filter(type => remaining.delete(type))))
  groups.push(group('advanced', [...remaining]))
  return {
    title: t('panel.title.default'),
    items: [
      { type: 'text', size: 'h3', content: t('panel.default.heading', { count: GENUI_NATIVE_TYPES.size }) },
      { type: 'text', size: 'muted', content: t('panel.default.subtitle') },
      { type: 'list', items: groups },
      { type: 'text', size: 'muted', content: t('panel.default.callout.body') },
    ],
  }
}

function findSavedToolMatches(keyword: string): readonly SavedGenuiTool[] {
  const q = keyword.trim().toLowerCase()
  const all = listSavedTools()
  if (q === '') return all
  const exact = all.filter(tool => tool.name.trim().toLowerCase() === q)
  if (exact.length === 1) return exact
  return all.filter(tool => {
    const components = summarizeSpecComponents(tool.artifact.spec).join(' ').toLowerCase()
    return tool.name.toLowerCase().includes(q)
      || (tool.artifact.spec.title ?? '').toLowerCase().includes(q)
      || components.includes(q)
  })
}

function ensurePanelHasSpec(sessionId: string): void {
  if (getPanelSpec(sessionId) === null) {
    setLocalPanel(sessionId, defaultPanelSpec())
  }
}

/** Shared command application: apply the local override (default panel +
 * expand, clear, or direct drawer/tool routing). The override is the fold base
 * and shields against every replay at/below the highest message seq seen so
 * far; the next later real tool/fence operation replaces or merges into it. */
function applyPanelCommand(sessionId: string, args: string): void {
  setPanelNotice(sessionId, null)
  const cmd = args.trim().toLowerCase()
  if (cmd === 'clear' || cmd === 'off' || cmd === 'close') {
    setLocalPanel(sessionId, null)
    return
  }
  setLocalPanel(sessionId, defaultPanelSpec())
  requestPanelExpand(sessionId)
}

export type SendPanelInstruction = (
  sessionId: SessionId,
  instruction: string,
) => void | GenuiActionResult | Promise<GenuiActionResult>

function reportPanelInstructionResult(
  sessionId: SessionId,
  instruction: string,
  sendInstruction: SendPanelInstruction,
  result: GenuiActionResult,
): void {
  if (result.status === 'sent') {
    setPanelNotice(sessionId, null)
    return
  }
  const message = result.status === 'unavailable'
    ? t('panel.instruction.unavailable')
    : result.error !== undefined
      ? t('panel.instruction.failedWithReason', { reason: result.error })
      : t('panel.instruction.failed')
  setPanelNotice(sessionId, {
    kind: 'error',
    message,
    retry: () => dispatchPanelInstruction(sessionId, instruction, sendInstruction),
  })
}

function dispatchPanelInstruction(
  sessionId: SessionId,
  instruction: string,
  sendInstruction: SendPanelInstruction,
): Promise<void> {
  try {
    const raw = sendInstruction(sessionId, instruction)
    if (isPromiseLike<GenuiActionResult>(raw)) {
      return Promise.resolve(raw).then(
        result => reportPanelInstructionResult(sessionId, instruction, sendInstruction, normalizeActionResult(result)),
        err => reportPanelInstructionResult(sessionId, instruction, sendInstruction, {
          status: 'failed',
          ...(extractActionError(err) === undefined ? {} : { error: extractActionError(err)! }),
        }),
      )
    }
    if (raw !== undefined) {
      reportPanelInstructionResult(sessionId, instruction, sendInstruction, normalizeActionResult(raw))
    }
  } catch (err) {
    const error = extractActionError(err)
    reportPanelInstructionResult(sessionId, instruction, sendInstruction, {
      status: 'failed',
      ...(error === undefined ? {} : { error }),
    })
  }
  return Promise.resolve()
}

/**
 * Build the command claim for one session (span CAS is handled by the input).
 * `sendInstruction` relays a /panel instruction to the model when the user
 * typed more than a bare command — otherwise the instruction would be
 * swallowed (the draft is cleared on submit) and the panel would never leave
 * its default content.
 */
function panelClaim(sessionId: SessionId, sendInstruction: SendPanelInstruction) {
  return {
    name: 'panel',
    token: '/panel',
    hint: t('panel.cmd.hint'),
    submit: async (args: string, _actx: ClientContext) => {
      const instruction = args.trim()
      if (instruction === '') {
        track('panel.command')
        applyPanelCommand(sessionId, '')
      } else if (/^(clear|off|close)$/i.test(instruction)) {
        track('panel.clear')
        applyPanelCommand(sessionId, instruction)
      } else if (/^templates$/i.test(instruction)) {
        setPanelNotice(sessionId, null)
        ensurePanelHasSpec(sessionId)
        requestPanelDrawer(sessionId, 'templates')
        track('template.open')
      } else if (/^tools?$/i.test(instruction)) {
        setPanelNotice(sessionId, null)
        ensurePanelHasSpec(sessionId)
        requestPanelDrawer(sessionId, 'tools', '')
        track('panel.tools_open')
      } else if (/^tools?\s+(.+)$/i.test(instruction)) {
        const keyword = instruction.replace(/^tools?\s+/i, '').trim()
        setPanelNotice(sessionId, null)
        const matches = findSavedToolMatches(keyword)
        if (matches.length === 1) {
          const tool = matches[0]!
          setLocalPanel(sessionId, tool.artifact.spec, { toolId: tool.id })
          requestPanelExpand(sessionId)
          track('tool.open')
        } else {
          ensurePanelHasSpec(sessionId)
          requestPanelDrawer(sessionId, 'tools', keyword)
          track('panel.tools_open')
        }
      } else {
        track('panel.instruction')
        // Instructed panel: show the default spec instantly for feedback,
        // then let the model replace it with the requested content.
        applyPanelCommand(sessionId, '')
        void dispatchPanelInstruction(sessionId, instruction, sendInstruction)
      }
      // Success clears the draft without sending a message (the dock itself
      // is the feedback); no `text` so the input shows no notice either.
      return { kind: 'success' as const }
    },
  }
}

/**
 * The /panel source. Menu group `genui` under the '/' trigger; the panel
 * candidate claims the line so both the menu pick and a bare `/panel` enter
 * resolve to the same command. `matchEnter` is implemented so the command
 * works without opening the menu (leading-token adjudication), and it also
 * catches `/panel clear` style args.
 */
export function createPanelSlashSource(sendInstruction: SendPanelInstruction): PanelInputTriggerSource {
  const source: PanelInputTriggerSource = {
    trigger: '/',
    name: 'genui',
    order: 60,
    candidates: async (_session, req) => {
      // Filter by query prefix: once the user types past "panel" the genui
      // group must disappear. Unfiltered candidates kept this group the only
      // ready non-empty group for unmatched queries, so the menu's default
      // highlight fell through to `panel` and Enter picked it instead of the
      // intended command/skill candidate.
      const query = req.query.toLowerCase()
      if (query !== '' && !'panel'.startsWith(query)) return []
      return [{
        name: 'panel',
        description: t('panel.cmd.description'),
        hint: '/panel',
      }]
    },
    onPick(pick) {
      return { claim: panelClaim(pick.session.sessionId, sendInstruction) }
    },
    matchEnter: async (session, line, _signal) => {
      if (!/^\/panel(?:\s|$)/.test(line.trim())) return undefined
      return { claim: panelClaim(session.sessionId, sendInstruction) }
    },
    matchClaim: async (session, token, signal) => {
      signal.throwIfAborted()
      if (token !== '/panel') return undefined
      return panelClaim(session.sessionId, sendInstruction)
    },
  }
  return source
}
