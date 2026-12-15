import { describe, expect, it } from 'vitest'
// @ts-expect-error Dependency-free Node script shared by acceptance setup.
import { mergeExactVersionExceptions, needsNativeExecutor } from '../scripts/host-dependency-policy.mjs'

describe('exact host dependency age exceptions', () => {
  it('preserves both approved host versions without allowing other versions', () => {
    expect(mergeExactVersionExceptions([
      '@deepseek-ai/dsh-agent@0.2.1-rc.3',
      'esbuild@0.25.0',
      '@deepseek-ai/dsh-agent@0.2.2-alpha.2',
      '@deepseek-ai/dsh-agent@0.2.2-alpha.2',
    ])).toEqual(['@deepseek-ai/dsh-agent@0.2.1-rc.3 || 0.2.2-alpha.2', 'esbuild@0.25.0'])
  })

  it('preserves the order and meaning of existing package patterns', () => {
    expect(mergeExactVersionExceptions(['@trusted/*', 'other', 'pkg@1.0.0 || 1.0.1', 'pkg@1.0.2']))
      .toEqual(['@trusted/*', 'other', 'pkg@1.0.0 || 1.0.1 || 1.0.2'])
  })
})

describe('standalone native executor selection', () => {
  const pipeline = { './pipeline': './pipeline.js' }
  const versions = () => JSON.stringify(['0.2.2-rc.5', '0.2.3-alpha.2'])

  it('does not query the registry for hosts without a pipeline', () => {
    expect(needsNativeExecutor({}, '0.2.1-rc.3', () => { throw new Error('unexpected query') })).toBe(false)
  })

  it.each(['0.2.2-rc.5', '0.2.3-alpha.2'])('keeps the published executor for %s', version => {
    expect(needsNativeExecutor(pipeline, version, versions)).toBe(true)
  })

  it.each(['0.2.3-alpha.3', '0.2.3-alpha.4', '0.3.0-rc.2'])('omits the unpublished executor for %s', version => {
    expect(needsNativeExecutor(pipeline, version, versions)).toBe(false)
  })

  it('propagates registry errors instead of treating them as missing versions', () => {
    const timeout = new Error('ETIMEDOUT')
    expect(() => needsNativeExecutor(pipeline, '0.2.2-rc.5', () => { throw timeout })).toThrow(timeout)
  })

  it.each(['invalid', '{}', '[]', '[null]'])('rejects invalid registry data %s', data => {
    expect(() => needsNativeExecutor(pipeline, '0.2.2-rc.5', () => data)).toThrow()
  })
})
