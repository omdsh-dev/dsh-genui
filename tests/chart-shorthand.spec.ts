import { describe, expect, it } from 'vitest'
import { isRenderableProcess, processGenuiSpec } from '../src/client/guard.ts'
import { normalizeGenuiSpec } from '../src/client/genui-runtime/normalize.ts'

describe('chart & echart shared labels and tuple shorthands', () => {
  it('expands multi-series chart (bars/line/stacked) with shared labels and $computed identically to object arrays', () => {
    const labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']
    const compactSpec = {
      computed: [{ id: 'junProj', expr: '100+20' }],
      items: [{
        type: 'chart',
        kind: 'line',
        stacked: true,
        labels,
        series: [
          { label: 'North', data: [12, 18, 22, 25, 30, { $computed: 'junProj' }] },
          { label: 'South', data: [10, 14, 16, 19, 24, 28] },
          { label: 'West', data: [8, 11, 13, 15, 17, 21] },
        ],
      }],
    }
    const canonicalSpec = {
      computed: [{ id: 'junProj', expr: '100+20' }],
      items: [{
        type: 'chart',
        kind: 'line',
        stacked: true,
        series: [
          {
            label: 'North',
            data: [
              { label: 'Jan', value: 12 }, { label: 'Feb', value: 18 }, { label: 'Mar', value: 22 },
              { label: 'Apr', value: 25 }, { label: 'May', value: 30 }, { label: 'Jun', value: { $computed: 'junProj' } },
            ],
          },
          {
            label: 'South',
            data: labels.map((label, i) => ({ label, value: [10, 14, 16, 19, 24, 28][i] })),
          },
          {
            label: 'West',
            data: labels.map((label, i) => ({ label, value: [8, 11, 13, 15, 17, 21][i] })),
          },
        ],
      }],
    }
    expect(normalizeGenuiSpec(compactSpec).value).toEqual(normalizeGenuiSpec(canonicalSpec).value)
    const processed = processGenuiSpec(compactSpec)
    expect(processed.errors).toEqual([])
    expect(processed.warnings).toEqual([])
    expect(isRenderableProcess(processed)).toBe(true)

    // Verify compression ratio (~61.6% on 3x6 chart)
    const plainCompact = JSON.stringify({
      type: 'chart', kind: 'bars', labels,
      series: [
        { label: 'A', data: [12, 18, 22, 25, 30, 35] },
        { label: 'B', data: [10, 14, 16, 19, 24, 28] },
        { label: 'C', data: [8, 11, 13, 15, 17, 21] },
      ],
    })
    const plainCanonical = JSON.stringify({
      type: 'chart', kind: 'bars',
      series: [
        { label: 'A', data: labels.map((label, i) => ({ label, value: [12, 18, 22, 25, 30, 35][i] })) },
        { label: 'B', data: labels.map((label, i) => ({ label, value: [10, 14, 16, 19, 24, 28][i] })) },
        { label: 'C', data: labels.map((label, i) => ({ label, value: [8, 11, 13, 15, 17, 21][i] })) },
      ],
    })
    const reduction = 1 - plainCompact.length / plainCanonical.length
    expect(reduction).toBeGreaterThan(0.55)
  })

  it('expands echart presets (bar/line/area/radar/heatmap) with shared labels and tuples with 0 errors and 0 warnings', () => {
    const labels = ['Q1', 'Q2', 'Q3', 'Q4']
    for (const preset of ['bar', 'line', 'area', 'radar', 'heatmap'] as const) {
      const compact = {
        items: [{
          type: 'echart',
          preset,
          labels,
          series: [
            { label: 'S1', data: [10, 20, 30, 40] },
            { label: 'S2', data: [15, 25, 35, 45] },
          ],
        }],
      }
      const canonical = {
        items: [{
          type: 'echart',
          preset,
          series: [
            { label: 'S1', data: labels.map((label, i) => ({ label, value: [10, 20, 30, 40][i] })) },
            { label: 'S2', data: labels.map((label, i) => ({ label, value: [15, 25, 35, 45][i] })) },
          ],
        }],
      }
      expect(normalizeGenuiSpec(compact).value).toEqual(normalizeGenuiSpec(canonical).value)
      const processed = processGenuiSpec(compact)
      expect(processed.errors, preset).toEqual([])
      expect(processed.warnings, preset).toEqual([])
      expect(isRenderableProcess(processed), preset).toBe(true)
    }
  })

  it('expands single-series [label, value] and [label, value, color] tuples on chart and echart with 0 warnings', () => {
    for (const kind of ['bars', 'line', 'donut'] as const) {
      const compact = {
        items: [{
          type: 'chart',
          kind,
          data: [['Alpha', 40], ['Beta', 60, '#22c55e']],
        }],
      }
      const canonical = {
        items: [{
          type: 'chart',
          kind,
          data: [{ label: 'Alpha', value: 40 }, { label: 'Beta', value: 60, color: '#22c55e' }],
        }],
      }
      expect(normalizeGenuiSpec(compact).value).toEqual(normalizeGenuiSpec(canonical).value)
      const processed = processGenuiSpec(compact)
      expect(processed.errors, kind).toEqual([])
      expect(processed.warnings, kind).toEqual([])
      expect(isRenderableProcess(processed), kind).toBe(true)
    }

    const echartTuple = { items: [{ type: 'echart', preset: 'pie', data: [['A', 30], ['B', 70, '#3b82f6']] }] }
    const echartRes = processGenuiSpec(echartTuple)
    expect(echartRes.errors).toEqual([])
    expect(echartRes.warnings).toEqual([])
    expect(isRenderableProcess(echartRes)).toBe(true)
  })

  it('keeps keyvalue tuple and object arrays deep-equal with 0 errors and 0 warnings', () => {
    const compact = { items: [{ type: 'keyvalue', pairs: [['Env', 'Prod'], ['Region', 'US'], ['Port', '8080']] }] }
    const canonical = { items: [{ type: 'keyvalue', pairs: [{ key: 'Env', value: 'Prod' }, { key: 'Region', value: 'US' }, { key: 'Port', value: '8080' }] }] }
    expect(normalizeGenuiSpec(compact).value).toEqual(normalizeGenuiSpec(canonical).value)
    const processed = processGenuiSpec(compact)
    expect(processed.errors).toEqual([])
    expect(processed.warnings).toEqual([])
    expect(isRenderableProcess(processed)).toBe(true)
  })

  it('reports explicit diagnostics for missing labels, length mismatches, non-string labels, and malformed tuples', () => {
    const missingLabels = processGenuiSpec({ items: [{ type: 'chart', kind: 'line', data: [1, 2, 3] }] })
    expect(missingLabels.errors.some(e => e.includes('labels'))).toBe(true)

    const lengthMismatch = processGenuiSpec({
      items: [{ type: 'chart', kind: 'bars', labels: ['A', 'B'], series: [{ label: 'S', data: [1, 2, 3] }] }],
    })
    expect(lengthMismatch.errors.some(e => e.includes('must match labels length'))).toBe(true)

    const badLabelsType = processGenuiSpec({
      items: [{ type: 'chart', kind: 'bars', labels: ['A', 123], data: [1, 2] }],
    })
    expect(badLabelsType.errors.some(e => e.includes('labels must be an array of strings'))).toBe(true)

    const badTupleLen = processGenuiSpec({
      items: [{ type: 'chart', kind: 'bars', data: [['A', 1, '#fff', 'extra']] }],
    })
    expect(badTupleLen.errors.some(e => e.includes('tuple must have 2 or 3 elements'))).toBe(true)

    const badTupleTypes = processGenuiSpec({
      items: [{ type: 'chart', kind: 'bars', data: [[123, 'nope']] }],
    })
    expect(badTupleTypes.errors.some(e => e.includes('[0] label must be a string'))).toBe(true)
    expect(badTupleTypes.errors.some(e => e.includes('[1] value must be a finite number'))).toBe(true)

    const echartMismatch = processGenuiSpec({
      items: [{ type: 'echart', preset: 'bar', labels: ['A'], data: [1, 2] }],
    })
    expect(echartMismatch.errors.some(e => e.includes('must match labels length'))).toBe(true)
  })

  it('does not touch echart native option mode', () => {
    const native = {
      items: [{
        type: 'echart',
        option: {
          xAxis: { type: 'category', data: ['Mon', 'Tue'] },
          yAxis: { type: 'value' },
          series: [{ type: 'line', data: [120, 200] }],
        },
      }],
    }
    const processed = processGenuiSpec(native)
    expect(processed.errors).toEqual([])
    expect(processed.warnings).toEqual([])
    expect(isRenderableProcess(processed)).toBe(true)
  })
})
