/**
 * 使用浏览器 renderer 与 Node 侧最终回复反馈守卫共用的流程解析 dsh-ui 围栏正文。
 * @module @changfenhuang/dsh-genui/shared/fence-resolve
 */

import { partialRepairGenuiSpec, processGenuiSpec, type GenuiProcessResult } from '../client/guard.ts'
import { parsePartialGenuiSpec, parsePartialGenuiSpecWithMeta, type StreamingPartialScanner } from '../client/parse-partial.ts'
import type { GenuiSpec } from '../client/spec.ts'
import { completeFenceJson, repairFenceJson } from './fence-repair.ts'

/** 控制是否允许采用结构化 JSON 修复的选项。 */
export interface FenceResolveOptions {
  /** 回合结束后的回复允许使用 tier-2 补全修复。 */
  readonly settled: boolean
  /** 可选的每围栏增量解析会话状态，用于流式阶段 O(N) 增量扫描与结果复用。 */
  readonly scanner?: StreamingPartialScanner
}

/** 一次围栏候选正文经过规格守卫后的结果。 */
export interface FenceResolution {
  /** Original text that a prefix-only rendering would hide. */
  readonly unconsumedText?: string
  /** 参与本次规格处理的解析值；没有可解析值时为 null。 */
  readonly value: unknown | null
  /** 规格守卫输出的诊断；没有可解析值时为 null。 */
  readonly processed: GenuiProcessResult | null
  /** 可渲染的 spec；无法渲染时为 null。 */
  readonly spec: GenuiSpec | null
  /** 稳定态依赖前缀截断恢复或 tier-2 补全未闭合尾部时为 true。 */
  readonly truncated?: boolean
}

/**
 * 对已经解析的值执行规格守卫和坏节点清理。
 *
 * @param value - 已解析或部分解析的围栏值。
 * @param truncated - 是否经由截断恢复或补全产出。
 * @returns 当前候选正文的规格处理结果。
 */
function resolveParsedFence(value: unknown, truncated = false): FenceResolution {
  const processed = processGenuiSpec(value, { deferPanelReferences: true })
  return { value, processed, spec: partialRepairGenuiSpec(processed), truncated }
}

/** 返回没有可解析正文的围栏处理结果。 */
function unresolvedFence(): FenceResolution {
  return { value: null, processed: null, spec: null, truncated: false }
}

/**
 * 使用 renderer 的统一流程解析原始 dsh-ui 正文。
 *
 * 流式生成期间仅在根结构可能闭合时使用 tier-1 修复，避免未闭合流式帧反复触发
 * 全量引号回溯扫描。tier-2 补全修复只允许用于回合结束后的回复，防止未完成的正文提前渲染。
 *
 * @param raw - dsh-ui 围栏标记之间的原始正文。
 * @param options - 流式或回合结束后的解析策略。
 * @returns 通过规格守卫的渲染 spec；正文无法渲染时返回 null。
 */
export function resolveFence(raw: string, options: FenceResolveOptions): FenceResolution {
  // Streaming fast path: reuse incremental scanner state and cached resolution
  // reference when no new closure candidate arrived, and gate tier-1 quote
  // repair on structural root closure so unclosed frames never run 32-pass scans.
  if (!options.settled) {
    const scanner = options.scanner
    const parsed = parsePartialGenuiSpecWithMeta(raw, scanner)
    if (scanner !== undefined && !parsed.changed && scanner.cachedResolution !== undefined) {
      return scanner.cachedResolution as FenceResolution
    }
    let resolution = parsed.spec === null ? unresolvedFence() : resolveParsedFence(parsed.spec, false)
    if (resolution.spec === null && parsed.rootClosed) {
      const repaired = repairFenceJson(raw)
      if (repaired !== null) {
        const reparsed = parsePartialGenuiSpec(repaired.text)
        const candidate = reparsed === null ? unresolvedFence() : resolveParsedFence(reparsed, false)
        if (candidate.spec !== null || resolution.spec === null) resolution = candidate
      }
    }
    if (scanner !== undefined) scanner.cachedResolution = resolution
    return resolution
  }

  // Settled path: completeFenceJson checks unconsumed trailing content and
  // handles tier-2 structural completion when needed.
  const completed = completeFenceJson(raw)
  if (completed?.unconsumedText !== undefined) {
    return { ...unresolvedFence(), unconsumedText: completed.unconsumedText }
  }
  const parsed = parsePartialGenuiSpecWithMeta(raw)
  const partialTruncated = parsed.isPartialPrefix
  let resolution = parsed.spec === null ? unresolvedFence() : resolveParsedFence(parsed.spec, partialTruncated)
  // A settled body can have a renderable prefix before an invalid escape or
  // a repairable later component. Prefer a whole repair so later components are
  // not lost; valid JSON (completed === null) still takes the fast path.
  if (resolution.spec !== null && completed === null) return resolution

  const repaired = repairFenceJson(raw)
  if (repaired !== null) {
    const reparsed = parsePartialGenuiSpec(repaired.text)
    const candidate = reparsed === null ? unresolvedFence() : resolveParsedFence(reparsed, false)
    if (candidate.spec !== null) return candidate
    if (resolution.spec === null) resolution = candidate
  }

  if (completed !== null) {
    const reparsed = parsePartialGenuiSpec(completed.text)
    const candidate = reparsed === null ? unresolvedFence() : resolveParsedFence(reparsed, Boolean(completed.completedTail))
    if (candidate.spec !== null || resolution.spec === null) return candidate
  }
  return resolution
}

/**
 * 只返回统一围栏解析流程的可渲染 spec。
 *
 * @param raw - dsh-ui 围栏标记之间的原始正文。
 * @param options - 流式或回合结束后的解析策略。
 * @returns 通过规格守卫的渲染 spec；正文无法渲染时返回 null。
 */
export function resolveFenceSpec(raw: string, options: FenceResolveOptions): GenuiSpec | null {
  return resolveFence(raw, options).spec
}
