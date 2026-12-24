import { GENUI_CHECKBOX_VALUE, GENUI_COMPUTED_CELL } from './spec.ts'
import type { GenuiComputed, GenuiComputedCell, GenuiComputedFormat, GenuiNode, GenuiSpec } from './spec.ts'
import { compileMathExprProgram, parseDecimalNumber, type SafeMathProgram } from './safe-math.ts'
import { GENUI_LIMITS } from './genui-runtime/index.ts'
import { isDatePickerValueValid } from './date-picker.ts'
import { t } from './i18n/runtime.ts'
import { walkGenuiNodes } from './walk-spec.ts'

const COMPUTED_ID = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const COMPUTED_REFERENCE_PATTERN = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g
const COMPUTED_REFERENCE_TEST = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/
const MAX_FORMATTER_CACHE = 128
const MS_PER_DAY = 86_400_000
const FORMATTER_CACHE = new Map<string, Intl.NumberFormat>()

const COMPUTED_TEMPLATE_FIELDS: Record<string, ReadonlySet<string>> = {
  text: new Set(['content']),
  button: new Set(['label']),
  input: new Set(['label', 'placeholder']),
  select: new Set(['label']),
  checkbox: new Set(['label']),
  link: new Set(['label']),
  image: new Set(['alt', 'caption']),
  audio: new Set(['alt']),
  video: new Set(['alt']),
  svg: new Set(['title']),
  visual: new Set(['title']),
  badge: new Set(['label']),
  hero: new Set(['title', 'subtitle', 'value', 'label', 'delta']),
  stat: new Set(['label', 'value', 'delta']),
  progress: new Set(['label', 'valueLabel']),
  divider: new Set(['label']),
  arrow: new Set(['label']),
  icon: new Set(['label']),
  avatar: new Set(['name']),
  copy: new Set(['label']),
  breadcrumb: new Set(['items']),
  radio: new Set(['label', 'explanation']),
  card: new Set(['title', 'eyebrow']),
  list: new Set(['items']),
  table: new Set(['columns', 'rows']),
  blocks: new Set(['title', 'caption']),
  accordion: new Set(['items']),
  tabs: new Set(['tabs']),
  plot: new Set(['title']),
  diagram: new Set(['title']),
  scene3d: new Set(['title']),
  echart: new Set(['title']),
  callout: new Set(['title', 'content']),
  steps: new Set(['steps']),
  keyvalue: new Set(['pairs']),
  quiz: new Set(['question', 'explanation']),
  submit: new Set(['label']),
  switch: new Set(['label']),
  slider: new Set(['label']),
  textarea: new Set(['label', 'placeholder']),
  timeline: new Set(['items']),
}

/** 判断规格字段是否用于展示可插值的文字。 */
export function isComputedTemplateField(type: unknown, key: string): boolean {
  return typeof type === 'string' && (COMPUTED_TEMPLATE_FIELDS[type]?.has(key) ?? false)
}

export type ComputedTemplateScope = boolean | 'blocks-row' | 'blocks-cell'
export type ComputedNodeScope = boolean | 'nested-items'

/** 只有组件容器的子节点字段允许再次识别组件；原始数据中的 type 没有组件含义。 */
export function getComputedChildNodeScope(type: unknown, key: string, parentScope: ComputedNodeScope): ComputedNodeScope {
  if (parentScope === 'nested-items') return key === 'items'
  if (parentScope !== true) return false
  if (type === 'tabs') return key === 'tabs' ? 'nested-items' : false
  if (type === 'accordion') return key === 'items' ? 'nested-items' : false
  if (type === 'table') return key === 'details'
  return key === 'items' && ['row', 'col', 'grid', 'card', 'carousel', 'list'].includes(String(type))
}

/** 为嵌套展示数据选择模板范围，并在组件边界重置继承范围。 */
export function getComputedTemplateScope(type: unknown, key: string, parentScope: ComputedTemplateScope): ComputedTemplateScope {
  if (typeof type === 'string') {
    if (type === 'blocks' && key === 'rows') return 'blocks-row'
    return isComputedTemplateField(type, key)
  }
  if (parentScope === 'blocks-row') {
    if (key === 'cells') return 'blocks-cell'
    return key === 'label'
  }
  if (parentScope === 'blocks-cell') return key === 'text' || key === 'sub'
  return parentScope
}

export interface ComputedEvaluation {
  values: Record<string, number>
  formatted: Record<string, string>
  errors: Record<string, string>
}

export interface ComputedGraph {
  order: GenuiComputed[]
  errors: Record<string, string>
}

/** 供 evaluateComputed 读取的可选交互状态（radio/choices/checkbox 与隐藏键）。 */
export interface ComputedInputState {
  answers?: Readonly<Record<string, string>>
  multiAnswers?: Readonly<Record<string, readonly string[]>>
  hidden?: ReadonlySet<string>
}

type ComputedInputDescriptor =
  | { kind: 'field'; defaultValue?: string }
  | { kind: 'segmented-control'; defaultValue?: string; numericValues?: Readonly<Record<string, number>> }
  | { kind: 'switch'; defaultChecked: boolean }
  | { kind: 'date-picker'; mode: 'single' | 'range'; min?: string; max?: string; defaultValue?: string }
  | { kind: 'radio'; defaultValue?: string; numericValues?: Readonly<Record<string, number>> }
  | { kind: 'choices'; multi: boolean; numericValues?: Readonly<Record<string, number>> }
  | { kind: 'checkbox'; defaultCheckedCount: number }

interface CompiledComputedPlan {
  inputIds: ReadonlySet<string>
  duplicateInputIds: ReadonlySet<string>
  inputDescriptors: ReadonlyMap<string, ComputedInputDescriptor>
  graph: ComputedGraph
  programs: ReadonlyMap<string, SafeMathProgram>
  hasTemplatesOrRefs: boolean
  hasDynamicSubmissionLabels: boolean
}

const PLAN_CACHE = new WeakMap<GenuiSpec, CompiledComputedPlan>()

function isChartPointValid(point: unknown): boolean {
  return point !== null && typeof point === 'object' && (point as Record<string, unknown>).value !== null
}

/** 预扫描规格树，判断是否存在模板占位符、$computed 引用或需过滤的空值 chart 数据点。 */
function scanTemplatesOrRefs(
  value: unknown,
  key: string | undefined,
  referenceAllowed = false,
  templateAllowed: ComputedTemplateScope = false,
  nodeScope: ComputedNodeScope = false,
): boolean {
  if (typeof value === 'string') {
    if (!templateAllowed || key === 'id' || key === 'type' || key === 'expr' || key === 'action' || key === 'href' || key === 'src' || key === 'poster') return false
    return value.includes('{{') && COMPUTED_REFERENCE_TEST.test(value)
  }
  if (nodeScope === false && !referenceAllowed && !templateAllowed) return false
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (scanTemplatesOrRefs(value[i], undefined, referenceAllowed, templateAllowed, nodeScope)) return true
    }
    return false
  }
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const nodeType = nodeScope === true ? record.type : undefined
  if (referenceAllowed && Object.keys(record).length === 1 && typeof record.$computed === 'string') {
    return true
  }
  if (nodeType === 'chart' && Array.isArray(record.data) && record.data.some(point => !isChartPointValid(point))) {
    return true
  }
  for (const [entryKey, entryValue] of Object.entries(record)) {
    const childRefAllowed = referenceAllowed
      || (nodeType === 'table' && entryKey === 'rows')
      || ((nodeType === 'chart' || nodeType === 'echart') && (entryKey === 'data' || entryKey === 'series'))
      || (nodeType === 'echart' && entryKey === 'option')
      || (nodeType === 'progress' && entryKey === 'value')
      || (nodeType === 'plot' && entryKey === 'series')
    if (scanTemplatesOrRefs(
      entryValue,
      entryKey,
      childRefAllowed,
      getComputedTemplateScope(nodeType, entryKey, templateAllowed),
      getComputedChildNodeScope(nodeType, entryKey, nodeScope),
    )) {
      return true
    }
  }
  return false
}

/** 内部构建依赖图并返回已编译的 SafeMathProgram，避免重复编译。 */
function buildCompiledComputedGraph(
  definitions: readonly GenuiComputed[],
  inputIds: ReadonlySet<string>,
  duplicateInputIds: ReadonlySet<string> = new Set(),
  allowExternalReferences = false,
): { graph: ComputedGraph; programs: Map<string, SafeMathProgram> } {
  const errors = Object.create(null) as Record<string, string>
  const formulas = new Map<string, GenuiComputed>()
  if (definitions.length > GENUI_LIMITS.maxComputedFields) {
    const firstExcess = definitions[GENUI_LIMITS.maxComputedFields]!
    errors[firstExcess.id] = `计算字段数量超过 ${GENUI_LIMITS.maxComputedFields} 个`
  }
  const declaredFormulaIds = new Set<string>()
  for (const definition of definitions.slice(0, GENUI_LIMITS.maxComputedFields)) {
    if (!COMPUTED_ID.test(definition.id)) {
      errors[definition.id] = '计算字段 ID 格式无效'
      continue
    }
    declaredFormulaIds.add(definition.id)
    if (inputIds.has(definition.id) || formulas.has(definition.id)) {
      errors[definition.id] = '计算字段 ID 重复'
      continue
    }
    formulas.set(definition.id, definition)
  }

  const symbols = Object.fromEntries([...inputIds, ...formulas.keys()].map(id => [id, 0]))
  const deps = new Map<string, string[]>()
  const programs = new Map<string, SafeMathProgram>()
  for (const [id, definition] of formulas) {
    const program = compileMathExprProgram(definition.expr, { vars: symbols, allowImplicitVariables: false, allowUnboundVariables: allowExternalReferences })
    if (program === null) {
      errors[id] = '表达式无效或引用了未声明字段'
      continue
    }
    const duplicateInput = program.variables.find(name => duplicateInputIds.has(name))
    if (duplicateInput !== undefined) errors[id] = `输入字段 ${duplicateInput} ID 重复，无法计算`
    programs.set(id, program)
    deps.set(id, program.variables.filter(name => declaredFormulaIds.has(name)))
  }

  const order: GenuiComputed[] = []
  const state = new Map<string, 'visiting' | 'visited'>()
  const path: string[] = []
  const visit = (id: string): void => {
    if (state.get(id) === 'visited' || errors[id] !== undefined) return
    if (state.get(id) === 'visiting') {
      const start = path.indexOf(id)
      for (const cycleId of path.slice(start)) errors[cycleId] = '存在循环依赖'
      return
    }
    state.set(id, 'visiting')
    path.push(id)
    for (const dependency of deps.get(id) ?? []) {
      visit(dependency)
      if (errors[dependency] !== undefined && errors[id] === undefined) errors[id] = `依赖字段 ${dependency} 无效`
    }
    path.pop()
    state.set(id, 'visited')
    const definition = formulas.get(id)
    if (definition !== undefined && errors[id] === undefined) order.push(definition)
  }
  for (const id of formulas.keys()) visit(id)
  return { graph: { order, errors }, programs }
}

function compileComputedPlan(spec: GenuiSpec): CompiledComputedPlan {
  const inputIds = new Set<string>()
  const duplicateInputIds = new Set<string>()
  const inputDescriptors = new Map<string, ComputedInputDescriptor>()
  let hasDynamicSubmissionLabels = false

  const registerInput = (key: string, descriptor: ComputedInputDescriptor): void => {
    if (!COMPUTED_ID.test(key)) return
    const existing = inputDescriptors.get(key)
    if (existing !== undefined) {
      if (existing.kind === 'checkbox' && descriptor.kind === 'checkbox') {
        existing.defaultCheckedCount += descriptor.defaultCheckedCount
      } else {
        duplicateInputIds.add(key)
      }
      return
    }
    inputIds.add(key)
    inputDescriptors.set(key, descriptor)
  }

  walkGenuiNodes(spec, node => {
    if (node.type === 'checkbox' && typeof node.label === 'string' && node.label.includes('{{') && COMPUTED_REFERENCE_TEST.test(node.label)) {
      hasDynamicSubmissionLabels = true
    } else if (node.type === 'radio'
      && ((typeof node.label === 'string' && node.label.includes('{{') && COMPUTED_REFERENCE_TEST.test(node.label))
        || (typeof node.explanation === 'string' && node.explanation.includes('{{') && COMPUTED_REFERENCE_TEST.test(node.explanation)))) {
      hasDynamicSubmissionLabels = true
    }

    switch (node.type) {
      case 'input':
        if (node.inputType === 'password' || node.id === undefined) return
        registerInput(node.id, { kind: 'field', ...(node.value === undefined ? {} : { defaultValue: node.value }) })
        return
      case 'textarea':
        if (node.id === undefined) return
        registerInput(node.id, { kind: 'field', ...(node.value === undefined ? {} : { defaultValue: node.value }) })
        return
      case 'slider':
        if (node.id === undefined) return
        registerInput(node.id, { kind: 'field', defaultValue: String(node.value ?? node.min ?? 0) })
        return
      case 'select':
        if (node.id === undefined) return
        registerInput(node.id, {
          kind: 'field',
          ...(node.selected !== undefined ? { defaultValue: node.options[node.selected] ?? '' } : {}),
        })
        return
      case 'segmented-control':
        if (node.id === undefined) return
        registerInput(node.id, {
          kind: 'segmented-control',
          ...(node.value !== undefined && node.options.includes(node.value) ? { defaultValue: node.value } : {}),
          ...(node.numericValues === undefined ? {} : { numericValues: node.numericValues }),
        })
        return
      case 'switch':
        if (node.id === undefined) return
        registerInput(node.id, { kind: 'switch', defaultChecked: node.checked === true })
        return
      case 'date-picker':
        if (node.id === undefined) return
        registerInput(node.id, {
          kind: 'date-picker',
          mode: node.mode ?? 'single',
          ...(node.min === undefined ? {} : { min: node.min }),
          ...(node.max === undefined ? {} : { max: node.max }),
          ...(node.value === undefined ? {} : { defaultValue: node.value }),
        })
        return
      case 'radio':
        if (node.group === undefined) return
        registerInput(node.group, {
          kind: 'radio',
          ...(node.selected !== undefined && node.options[node.selected] !== undefined ? { defaultValue: node.options[node.selected]! } : {}),
          ...(node.numericValues === undefined ? {} : { numericValues: node.numericValues }),
        })
        return
      case 'choices':
        if (node.group === undefined) return
        registerInput(node.group, {
          kind: 'choices',
          multi: node.mode === 'multi' && node.answer === undefined,
          ...(node.numericValues === undefined ? {} : { numericValues: node.numericValues }),
        })
        return
      case 'checkbox':
        if (node.group === undefined) return
        registerInput(node.group, { kind: 'checkbox', defaultCheckedCount: node.checked === true ? 1 : 0 })
        return
    }
  })

  const definitions = spec.computed ?? []
  const { graph, programs } = definitions.length > 0
    ? buildCompiledComputedGraph(definitions, inputIds, duplicateInputIds)
    : { graph: { order: [], errors: Object.create(null) as Record<string, string> }, programs: new Map<string, SafeMathProgram>() }

  const hasTemplatesOrRefs = (spec.title !== undefined && scanTemplatesOrRefs(spec.title, undefined, false, true, false))
    || scanTemplatesOrRefs(spec.items, undefined, false, false, true)

  return {
    inputIds,
    duplicateInputIds,
    inputDescriptors,
    graph,
    programs,
    hasTemplatesOrRefs,
    hasDynamicSubmissionLabels,
  }
}

function getCompiledComputedPlan(spec: GenuiSpec): CompiledComputedPlan {
  let plan = PLAN_CACHE.get(spec)
  if (plan === undefined) {
    plan = compileComputedPlan(spec)
    PLAN_CACHE.set(spec, plan)
  }
  return plan
}

/** 判断规格是否存在带模板插值的提交成员文案（checkbox/radio）。 */
export function hasDynamicSubmissionLabels(spec: GenuiSpec): boolean {
  return getCompiledComputedPlan(spec).hasDynamicSubmissionLabels
}

/** 返回预编译计划中的只读输入字段 ID 集合。 */
export function getComputedPlanInputIds(spec: GenuiSpec): ReadonlySet<string> {
  return getCompiledComputedPlan(spec).inputIds
}

/**
 * 收集可供 Computed 表达式读取的非密码字段 ID。
 *
 * @param spec - 已修复的 GenUI 规格。
 * @returns 符合表达式名称规则的字段 ID 集合。
 */
export function getComputedInputIds(spec: GenuiSpec): Set<string> {
  return new Set(getCompiledComputedPlan(spec).inputIds)
}

/** 收集重复声明的数值输入字段 ID。 */
export function getDuplicateComputedInputIds(spec: GenuiSpec): string[] {
  return [...getCompiledComputedPlan(spec).duplicateInputIds]
}

/**
 * 检查计算定义并按字段依赖关系生成执行顺序。
 *
 * @param definitions - 规格声明的计算字段。
 * @param inputIds - 可读取的输入字段 ID。
 * @param duplicateInputIds - 重复声明的输入字段 ID。
 * @returns 有序计算定义及对应错误。
 */
export function buildComputedGraph(
  definitions: readonly GenuiComputed[],
  inputIds: ReadonlySet<string>,
  duplicateInputIds: ReadonlySet<string> = new Set(),
  allowExternalReferences = false,
): ComputedGraph {
  return buildCompiledComputedGraph(definitions, inputIds, duplicateInputIds, allowExternalReferences).graph
}

/** 按字段指定的 Intl.NumberFormat 选项生成显示文本，并复用缓存实例。 */
function formatComputedValue(value: number, format: GenuiComputedFormat | undefined): string {
  if (format === undefined) return String(value)
  const cacheKey = `${format.locale ?? ''}\u0000${format.style ?? 'decimal'}\u0000${format.currency ?? ''}\u0000${format.minimumFractionDigits ?? ''}\u0000${format.maximumFractionDigits ?? ''}`
  let formatter = FORMATTER_CACHE.get(cacheKey)
  if (formatter === undefined) {
    const options: Intl.NumberFormatOptions = {
      style: format.style ?? 'decimal',
      ...(format.currency === undefined ? {} : { currency: format.currency }),
      ...(format.minimumFractionDigits === undefined ? {} : { minimumFractionDigits: format.minimumFractionDigits }),
      ...(format.maximumFractionDigits === undefined ? {} : { maximumFractionDigits: format.maximumFractionDigits }),
    }
    formatter = new Intl.NumberFormat(format.locale, options)
    if (FORMATTER_CACHE.size >= MAX_FORMATTER_CACHE) {
      const oldestKey = FORMATTER_CACHE.keys().next().value
      if (oldestKey !== undefined) FORMATTER_CACHE.delete(oldestKey)
    }
    FORMATTER_CACHE.set(cacheKey, formatter)
  }
  return formatter.format(value)
}

function resolveOptionNumericValue(
  raw: string | undefined,
  numericValues?: Readonly<Record<string, number>>,
): number | undefined {
  if (raw === undefined) return undefined
  if (numericValues !== undefined && Object.hasOwn(numericValues, raw)) {
    const mapped = numericValues[raw]
    if (typeof mapped === 'number' && Number.isFinite(mapped)) return mapped
  }
  return parseDecimalNumber(raw)
}

function resolveDatePickerNumericValue(
  raw: string | undefined,
  mode: 'single' | 'range',
  min?: string,
  max?: string,
): number | undefined {
  if (raw === undefined || raw.trim() === '' || !isDatePickerValueValid(raw, mode, min, max)) return undefined
  if (mode === 'range') {
    const [start, end] = raw.split('/')
    if (start === undefined || end === undefined) return undefined
    const diff = (Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / MS_PER_DAY
    return Number.isFinite(diff) ? diff : undefined
  }
  const days = Date.parse(`${raw}T00:00:00.000Z`) / MS_PER_DAY
  return Number.isFinite(days) ? days : undefined
}

function resolveInputNumericValue(
  name: string,
  descriptor: ComputedInputDescriptor,
  fields: Readonly<Record<string, string>>,
  state?: ComputedInputState,
): number | undefined {
  if (state?.hidden?.has(name)) return undefined
  switch (descriptor.kind) {
    case 'field': {
      const raw = Object.hasOwn(fields, name) ? fields[name] : descriptor.defaultValue
      return raw === undefined ? undefined : parseDecimalNumber(raw)
    }
    case 'switch': {
      if (Object.hasOwn(fields, name)) {
        const raw = fields[name]
        if (raw === 'true') return 1
        if (raw === 'false') return 0
        return raw === undefined ? undefined : parseDecimalNumber(raw)
      }
      return descriptor.defaultChecked ? 1 : 0
    }
    case 'segmented-control': {
      const raw = Object.hasOwn(fields, name) ? fields[name] : descriptor.defaultValue
      return resolveOptionNumericValue(raw, descriptor.numericValues)
    }
    case 'date-picker': {
      const raw = Object.hasOwn(fields, name) ? fields[name] : descriptor.defaultValue
      return resolveDatePickerNumericValue(raw, descriptor.mode, descriptor.min, descriptor.max)
    }
    case 'radio': {
      const raw = state?.answers !== undefined && Object.hasOwn(state.answers, name)
        ? state.answers[name]
        : (Object.hasOwn(fields, name) ? fields[name] : descriptor.defaultValue)
      return resolveOptionNumericValue(raw, descriptor.numericValues)
    }
    case 'choices': {
      if (descriptor.multi) {
        return state?.multiAnswers !== undefined && Object.hasOwn(state.multiAnswers, name)
          ? state.multiAnswers[name]!.length
          : 0
      }
      const raw = state?.answers !== undefined && Object.hasOwn(state.answers, name)
        ? state.answers[name]
        : (Object.hasOwn(fields, name) ? fields[name] : undefined)
      return resolveOptionNumericValue(raw, descriptor.numericValues)
    }
    case 'checkbox': {
      return state?.multiAnswers !== undefined && Object.hasOwn(state.multiAnswers, name)
        ? state.multiAnswers[name]!.length
        : descriptor.defaultCheckedCount
    }
  }
}

/**
 * 读取输入字段并计算所有可用的 Computed 值。
 *
 * @param spec - 已修复的 GenUI 规格。
 * @param fields - 当前交互状态中的字段值。
 * @param state - 可选的答案、多选及隐藏字段状态。
 * @returns 数值结果、格式化结果和计算错误。
 */
export function evaluateComputed(
  spec: GenuiSpec,
  fields: Readonly<Record<string, string>>,
  state?: ComputedInputState,
): ComputedEvaluation {
  const plan = getCompiledComputedPlan(spec)
  const errors = Object.assign(Object.create(null) as Record<string, string>, plan.graph.errors)
  const values = Object.create(null) as Record<string, number>
  const formatted = Object.create(null) as Record<string, string>
  if (plan.graph.order.length === 0) return { values, formatted, errors }

  const numericValues = Object.create(null) as Record<string, number>
  const programVariables = Object.create(null) as Record<string, number>

  for (const definition of plan.graph.order) {
    const program = plan.programs.get(definition.id)
    if (program === undefined) {
      errors[definition.id] = '表达式无效或引用了未声明字段'
      continue
    }
    let invalidInput: string | undefined
    for (const name of program.variables) {
      if (Object.hasOwn(numericValues, name)) {
        programVariables[name] = numericValues[name]!
        continue
      }
      const descriptor = plan.inputDescriptors.get(name)
      if (descriptor === undefined) {
        invalidInput = name
        break
      }
      const value = resolveInputNumericValue(name, descriptor, fields, state)
      if (value === undefined) {
        invalidInput = name
        break
      }
      numericValues[name] = value
      programVariables[name] = value
    }
    if (invalidInput !== undefined) {
      errors[definition.id] = `字段 ${invalidInput} 需要有效数值`
      continue
    }
    const value = program.evaluateWithVars(programVariables, 0)
    if (!Number.isFinite(value)) {
      errors[definition.id] = '计算结果超出有效数值范围'
      continue
    }
    numericValues[definition.id] = value
    values[definition.id] = value
    formatted[definition.id] = formatComputedValue(value, definition.format)
  }

  return { values, formatted, errors }
}

type ComputedRefMode = 'none' | 'chart' | 'table' | 'progress' | 'plot'

/** 写时复制递归解析模板文字与数值对象引用，未变更节点保留原引用。 */
function resolveComputedValue(
  value: unknown,
  key: string | undefined,
  result: ComputedEvaluation,
  refMode: ComputedRefMode = 'none',
  templateAllowed: ComputedTemplateScope = false,
  nodeScope: ComputedNodeScope = false,
): unknown {
  if (typeof value === 'string') {
    if (!templateAllowed || key === 'id' || key === 'type' || key === 'expr' || key === 'action' || key === 'href' || key === 'src' || key === 'poster') return value
    if (!value.includes('{{')) return value
    const replaced = value.replace(COMPUTED_REFERENCE_PATTERN, (_match, id: string) => result.formatted[id] ?? t('computed.invalidValue'))
    return replaced === value ? value : replaced
  }
  if (nodeScope === false && refMode === 'none' && !templateAllowed) return value
  if (Array.isArray(value)) {
    let nextArray: unknown[] | null = null
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i]
      const resolvedItem = resolveComputedValue(item, undefined, result, refMode, templateAllowed, nodeScope)
      if (nextArray !== null) {
        nextArray[i] = resolvedItem
      } else if (!Object.is(resolvedItem, item)) {
        nextArray = value.slice(0, i)
        nextArray[i] = resolvedItem
      }
    }
    return nextArray ?? value
  }
  if (value === null || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const nodeType = nodeScope === true ? record.type : undefined
  if (refMode !== 'none' && Object.keys(record).length === 1 && typeof record.$computed === 'string') {
    if (!Object.hasOwn(result.values, record.$computed)) {
      if (refMode === 'chart') return null
      if (refMode === 'progress' || refMode === 'plot') return 0
      return t('computed.invalidValue')
    }
    const computedValue = result.values[record.$computed]!
    if (refMode === 'table') {
      const cell: GenuiComputedCell = {
        [GENUI_COMPUTED_CELL]: true,
        value: computedValue,
        formatted: result.formatted[record.$computed] ?? String(computedValue),
      }
      return cell
    }
    if (refMode === 'progress') {
      return Number.isFinite(computedValue) ? Math.max(0, Math.min(100, computedValue)) : 0
    }
    if (refMode === 'plot') {
      return Number.isFinite(computedValue) ? computedValue : 0
    }
    return Math.abs(computedValue) > 1e12 ? null : computedValue
  }

  let nextRecord: Record<string, unknown> | null = null
  const entries = Object.entries(record)
  for (let i = 0; i < entries.length; i += 1) {
    const [entryKey, entryValue] = entries[i]!
    let childRefMode: ComputedRefMode = refMode
    if (nodeType === 'table' && entryKey === 'rows') childRefMode = 'table'
    else if ((nodeType === 'chart' || nodeType === 'echart') && (entryKey === 'data' || entryKey === 'series')) childRefMode = 'chart'
    else if (nodeType === 'echart' && entryKey === 'option') childRefMode = 'chart'
    else if (nodeType === 'progress' && entryKey === 'value') childRefMode = 'progress'
    else if (nodeType === 'plot' && entryKey === 'series') childRefMode = 'plot'

    const resolvedEntry = resolveComputedValue(
      entryValue,
      entryKey,
      result,
      childRefMode,
      getComputedTemplateScope(nodeType, entryKey, templateAllowed),
      getComputedChildNodeScope(nodeType, entryKey, nodeScope),
    )
    if (nextRecord !== null) {
      nextRecord[entryKey] = resolvedEntry
    } else if (!Object.is(resolvedEntry, entryValue)) {
      nextRecord = {}
      for (let j = 0; j < i; j += 1) {
        const [prevKey, prevValue] = entries[j]!
        nextRecord[prevKey] = prevValue
      }
      nextRecord[entryKey] = resolvedEntry
    }
  }

  // 选中项使用稳定的原始模板作为身份，仅当显示文案变化时才写入 Symbol。
  if (nodeType === 'checkbox' && typeof record.label === 'string' && nextRecord !== null && nextRecord.label !== record.label) {
    Object.assign(nextRecord, { [GENUI_CHECKBOX_VALUE]: record.label })
  }

  // ECharts 使用位置类别，缺失值需要保留原位置；原生图表只接收完整数据点。
  if (nodeType === 'chart') {
    const target = nextRecord ?? record
    if (Array.isArray(target.data) && target.data.some(point => !isChartPointValid(point))) {
      if (nextRecord === null) nextRecord = { ...record }
      nextRecord.data = target.data.filter(isChartPointValid)
    }
  }

  return nextRecord ?? record
}

/**
 * 将模板引用和数值引用解析到待渲染组件树中；未受影响的节点保持原引用（结构共享）。
 *
 * @param spec - 原始已修复规格。
 * @param result - 当前字段状态对应的计算结果。
 * @returns 已替换引用的规格（无变更时直接返回原 spec 引用）。
 */
export function resolveComputedSpec(spec: GenuiSpec, result: ComputedEvaluation): GenuiSpec {
  const plan = getCompiledComputedPlan(spec)
  if (!plan.hasTemplatesOrRefs) return spec
  const items = resolveComputedValue(spec.items, undefined, result, 'none', false, true) as GenuiNode[]
  const title = spec.title === undefined ? undefined : resolveComputedValue(spec.title, undefined, result, 'none', true) as string
  if (items === spec.items && title === spec.title) return spec
  return { ...spec, ...(title === undefined ? {} : { title }), items }
}
