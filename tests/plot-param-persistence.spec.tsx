// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import {
  collectPlotParams,
  isPlotParamFieldKey,
  normalizePlotParamValue,
  plotParamFieldKey,
} from '../src/client/plot-params.ts'
import { extractSanitizedStateSummary } from '../src/client/state-summary.ts'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { saveToolFromArtifact, listSavedTools } from '../src/client/tool-store.ts'
import { loadBlockState, type BlockInteractionState } from '../src/client/interaction-store.ts'
import type { GenuiPlot, GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const wavePlotSpec: GenuiSpec = {
  title: '正弦波调参',
  items: [
    {
      type: 'plot',
      title: 'y = a * sin(b * x)',
      xMin: -6,
      xMax: 6,
      yMin: -3,
      yMax: 3,
      series: [
        {
          expr: 'a * sin(b * x)',
          label: '波函数',
          params: [
            { name: 'a', value: 1, min: 0.5, max: 3, step: 0.5 },
            { name: 'b', value: 1, min: 0.5, max: 4, step: 0.5 },
          ],
        },
      ],
    },
  ],
}

describe('plot-params helper utilities', () => {
  it('generates deterministic path-scoped keys and clamps values to min/max/step', () => {
    const plot = wavePlotSpec.items[0] as GenuiPlot
    const params = collectPlotParams(plot, 'items[0]')
    expect(params).toHaveLength(2)
    expect(params[0]?.key).toBe(plotParamFieldKey('items[0]', 0, 'a'))
    expect(isPlotParamFieldKey(params[0]!.key)).toBe(true)
    expect(params[0]?.displayLabel).toBe('波函数 · a')

    expect(normalizePlotParamValue(params[0]!, 99)).toBe(3)
    expect(normalizePlotParamValue(params[0]!, -10)).toBe(0.5)
    expect(normalizePlotParamValue(params[0]!, 1.7)).toBe(1.5)
    expect(normalizePlotParamValue(params[0]!, Number.NaN)).toBe(1)
  })
})

describe('PlotBlock parameter slider persistence, reset, and summary', () => {
  it('does not pollute stateSummary or localStorage when untouched', () => {
    const stateKey = 'plot-untouched-key'
    let latestState: BlockInteractionState | undefined
    render(
      <GenuiBlock
        spec={wavePlotSpec}
        stateKey={stateKey}
        onStateSnapshot={s => { latestState = s }}
      />,
    )
    expect(loadBlockState(stateKey)).toBeNull()
    expect(extractSanitizedStateSummary(wavePlotSpec, latestState).count).toBe(0)
  })

  it('persists tuned slider value across unmount/remount, surfaces readable label in stateSummary, and clears on Reset', () => {
    const stateKey = 'plot-persist-key'
    let latestState: BlockInteractionState | undefined
    const { container, unmount } = render(
      <GenuiBlock
        spec={wavePlotSpec}
        stateKey={stateKey}
        onStateSnapshot={s => { latestState = s }}
      />,
    )

    const sliders = container.querySelectorAll<HTMLInputElement>('input[type="range"]')
    expect(sliders.length).toBe(2)
    expect(sliders[0]!.value).toBe('1')

    // Tune amplitude slider from 1 -> 2.5
    fireEvent.change(sliders[0]!, { target: { value: '2.5' } })
    expect(sliders[0]!.value).toBe('2.5')

    // stateSummary shows readable displayLabel instead of raw __plot__:* key
    const summary = extractSanitizedStateSummary(wavePlotSpec, latestState)
    expect(summary.count).toBe(1)
    expect(summary.text).toContain('波函数 · a=2.5')
    expect(summary.text).not.toContain('__plot__:')

    // Unmount flushes to localStorage under deterministic __plot__:* key
    unmount()
    const saved = loadBlockState(stateKey)
    const keyA = plotParamFieldKey('items[0]', 0, 'a')
    expect(saved?.fields?.[keyA]).toBe('2.5')

    // Remount (simulating page refresh) -> restores 2.5
    const remounted = render(
      <GenuiBlock
        spec={wavePlotSpec}
        stateKey={stateKey}
        onStateSnapshot={s => { latestState = s }}
      />,
    )
    const restoredSliders = remounted.container.querySelectorAll<HTMLInputElement>('input[type="range"]')
    expect(restoredSliders[0]!.value).toBe('2.5')

    // Click Reset -> returns to default 1 and clears summary
    const resetBtn = Array.from(remounted.container.querySelectorAll('button')).find(b => /重置|Reset/.test(b.textContent ?? ''))
    expect(resetBtn).toBeTruthy()
    fireEvent.click(resetBtn!)
    expect(restoredSliders[0]!.value).toBe('1')
    expect(extractSanitizedStateSummary(wavePlotSpec, latestState).count).toBe(0)
  })

  it('reclaims plot param keys when plot is hidden by when and excludes password fields', () => {
    const spec: GenuiSpec = {
      title: '条件与密码共存',
      items: [
        { type: 'select', id: 'show_plot', options: ['显示', '隐藏'], selected: 0 },
        { type: 'input', id: 'pw', inputType: 'password', label: '密码' },
        {
          type: 'plot',
          when: { field: 'show_plot', op: 'eq', value: '显示' },
          series: [
            {
              expr: 'k * x',
              label: '直线',
              params: [{ name: 'k', value: 1, min: 0, max: 5, step: 1 }],
            },
          ],
        },
      ],
    }
    let latestState: BlockInteractionState | undefined
    const { container } = render(
      <GenuiBlock spec={spec} onStateSnapshot={s => { latestState = s }} />,
    )

    const pwInput = container.querySelector<HTMLInputElement>('input[type="password"]')!
    fireEvent.change(pwInput, { target: { value: 'top-secret' } })

    const slider = container.querySelector<HTMLInputElement>('input[type="range"]')!
    fireEvent.change(slider, { target: { value: '4' } })

    const visibleSummary = extractSanitizedStateSummary(spec, latestState)
    expect(visibleSummary.text).toContain('直线 · k=4')
    expect(visibleSummary.text).not.toContain('top-secret')
    expect(visibleSummary.text).not.toContain('pw')

    // Hide the plot via select
    const select = container.querySelector('select')!
    fireEvent.change(select, { target: { value: '隐藏' } })

    const hiddenSummary = extractSanitizedStateSummary(spec, latestState)
    expect(hiddenSummary.text).not.toContain('直线 · k')
  })

  it('excludes a hidden nested plot by its original list index from summary and submit', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'select', id: 'mode', options: ['show', 'hide'], selected: 0 },
        { type: 'list', items: ['Overview', { type: 'card', items: [{
          type: 'plot', when: { field: 'mode', op: 'eq', value: 'show' },
          series: [{ expr: 'k*x', params: [{ name: 'k', value: 1, min: 0, max: 5, step: 1 }] }],
        }] }] },
        { type: 'submit', label: 'Send', action: 'send' },
      ],
    }
    let state: BlockInteractionState | undefined
    let submitted: unknown
    const view = render(
      <GenuiActionContext.Provider value={(_name, payload) => { submitted = payload }}>
        <GenuiBlock spec={spec} onStateSnapshot={snapshot => { state = snapshot }} />
      </GenuiActionContext.Provider>,
    )
    fireEvent.change(view.getByRole('slider'), { target: { value: '4' } })
    expect(extractSanitizedStateSummary(spec, state).text).toContain('k=4')
    fireEvent.change(view.getByRole('combobox'), { target: { value: 'hide' } })
    expect(view.queryByRole('slider')).toBeNull()
    expect(state?.fields).toEqual({ mode: 'hide' })
    expect(extractSanitizedStateSummary(spec, state).text).not.toContain('k=4')
    fireEvent.click(view.getByRole('button', { name: 'Send' }))
    expect(submitted).toEqual({ type: 'submit', answers: {}, fields: { mode: 'hide' }, total: 1, answered: 1 })
  })

  it('clears persisted override when external $computed parameter updates via sibling slider', () => {
    const mixedSpec: GenuiSpec = {
      title: '联动函数图',
      computed: [
        { id: 'amp', expr: 'scale * 1' },
      ],
      items: [
        { type: 'slider', id: 'scale', label: '外部倍率', min: 1, max: 5, step: 1, value: 1 },
        {
          type: 'plot',
          series: [
            {
              expr: 'a * x',
              params: [
                { name: 'a', value: { $computed: 'amp' }, min: 0, max: 10, step: 0.5 },
              ],
            },
          ],
        },
      ],
    }
    const { container } = render(<GenuiBlock spec={mixedSpec} />)
    const sliders = container.querySelectorAll<HTMLInputElement>('input[type="range"]')
    expect(sliders.length).toBe(2)
    const [externalSlider, plotSlider] = [sliders[0]!, sliders[1]!]

    // User manually tweaks plot slider to 3.5
    fireEvent.change(plotSlider, { target: { value: '3.5' } })
    expect(plotSlider.value).toBe('3.5')

    // User changes external slider to 4 -> $computed amp becomes 4 and clears plot override
    fireEvent.change(externalSlider, { target: { value: '4' } })
    expect(plotSlider.value).toBe('4')
  })

  it('preserves tuned plot parameters through createGenuiArtifact and saveToolFromArtifact round-trip', () => {
    let latestState: BlockInteractionState | undefined
    const { container } = render(
      <GenuiBlock spec={wavePlotSpec} onStateSnapshot={s => { latestState = s }} />,
    )
    const slider = container.querySelector<HTMLInputElement>('input[type="range"]')!
    fireEvent.change(slider, { target: { value: '2' } })

    const artifact = createGenuiArtifact(wavePlotSpec, latestState)
    const keyA = plotParamFieldKey('items[0]', 0, 'a')
    expect(artifact.state?.fields?.[keyA]).toBe('2')

    const saved = saveToolFromArtifact(artifact)
    expect(saved.ok).toBe(true)
    const tools = listSavedTools()
    expect(tools[0]?.artifact.state?.fields?.[keyA]).toBe('2')
  })
})
