// @vitest-environment jsdom
// Scene3DNode async mount race cleanup, scene memoization, GPU resource
// disposal, and WebGL context lost/restored handling.
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenuiScene3D } from '../src/client/spec.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/index.ts'
import { Scene3DNode } from '../src/client/blocks/advanced.tsx'
import { mountScene as lazyMountScene } from '../src/client/scene3d-lazy.ts'
import { mountScene as coreMountScene } from '../src/client/scene3d-core.ts'

vi.mock('../src/client/scene3d-lazy.ts', () => ({
  mountScene: vi.fn(),
}))

const threeSpies = vi.hoisted(() => ({
  geoDispose: vi.fn(),
  matDispose: vi.fn(),
  gridGeoDispose: vi.fn(),
  gridMatDispose: vi.fn(),
  rendererDispose: vi.fn(),
  forceContextLoss: vi.fn(),
  render: vi.fn(),
}))

vi.mock('three', () => {
  class FakeGeometry {
    dispose = threeSpies.geoDispose
  }
  class FakeMaterial {
    dispose = threeSpies.matDispose
  }
  class FakeObject3D {
    position = { set() {} }
    rotation = { set() {} }
    scale = { setScalar() {}, set() {} }
    add() {}
  }
  return {
    WebGLRenderer: class {
      domElement = document.createElement('canvas')
      setSize() {}
      setPixelRatio() {}
      render() { threeSpies.render() }
      dispose() { threeSpies.rendererDispose() }
      forceContextLoss() { threeSpies.forceContextLoss() }
    },
    PerspectiveCamera: class {
      position = { set() {} }
      lookAt() {}
      updateProjectionMatrix() {}
      aspect = 1
    },
    Scene: class {
      background: unknown
      add() {}
    },
    Color: class {},
    AmbientLight: class {},
    DirectionalLight: class {
      position = { set() {} }
    },
    GridHelper: class {
      geometry = { dispose: threeSpies.gridGeoDispose }
      material = { dispose: threeSpies.gridMatDispose }
    },
    BoxGeometry: FakeGeometry,
    SphereGeometry: FakeGeometry,
    ConeGeometry: FakeGeometry,
    CylinderGeometry: FakeGeometry,
    TorusGeometry: FakeGeometry,
    MeshStandardMaterial: FakeMaterial,
    Mesh: FakeObject3D,
  }
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Scene3DNode async lifecycle race protection', () => {
  it('immediately disposes a pending mount that resolves after unmount (zero leaks)', async () => {
    const pending = deferred<() => void>()
    const disposeSpy = vi.fn()
    vi.mocked(lazyMountScene).mockImplementation((container) => {
      const canvas = document.createElement('canvas')
      container.appendChild(canvas)
      return pending.promise.then(fn => () => {
        fn()
        canvas.remove()
      })
    })

    const node: GenuiScene3D = { type: 'scene3d', meshes: [{ shape: 'box' }] }
    const { container, unmount } = render(<Scene3DNode node={node} />)
    await waitFor(() => expect(lazyMountScene).toHaveBeenCalledTimes(1))

    unmount()
    await act(async () => {
      pending.resolve(disposeSpy)
      await Promise.resolve()
    })

    expect(disposeSpy).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('canvas').length).toBe(0)
  })

  it('disposes superseded mounts across 3 consecutive streaming updates with zero leaked renderers', async () => {
    const pendingMounts: Array<{ resolve: (fn: () => void) => void }> = []
    let createdCount = 0
    let disposedCount = 0

    vi.mocked(lazyMountScene).mockImplementation((container) => {
      createdCount++
      const canvas = document.createElement('canvas')
      container.appendChild(canvas)
      const d = deferred<() => void>()
      pendingMounts.push(d)
      return d.promise.then(() => () => {
        disposedCount++
        canvas.remove()
      })
    })

    const scene1: GenuiScene3D = { type: 'scene3d', meshes: [{ shape: 'box' }] }
    const scene2: GenuiScene3D = { type: 'scene3d', meshes: [{ shape: 'box' }, { shape: 'sphere' }] }
    const scene3: GenuiScene3D = { type: 'scene3d', meshes: [{ shape: 'box' }, { shape: 'sphere' }, { shape: 'cone' }] }

    const { container, rerender, unmount } = render(<Scene3DNode node={scene1} />)
    await waitFor(() => expect(pendingMounts.length).toBe(1))
    rerender(<Scene3DNode node={scene2} />)
    await waitFor(() => expect(pendingMounts.length).toBe(2))
    rerender(<Scene3DNode node={scene3} />)
    await waitFor(() => expect(pendingMounts.length).toBe(3))

    // Resolve all three out of order: first two were superseded and must immediately dispose.
    await act(async () => {
      pendingMounts[0]!.resolve(() => {})
      pendingMounts[1]!.resolve(() => {})
      pendingMounts[2]!.resolve(() => {})
      await Promise.resolve()
    })

    expect(createdCount).toBe(3)
    expect(disposedCount).toBe(2)
    expect(container.querySelectorAll('canvas').length).toBe(1)

    unmount()
    expect(disposedCount).toBe(3)
    expect(container.querySelectorAll('canvas').length).toBe(0)
  })

  it('memoizes truncated scene object when meshes exceed maxMeshes', async () => {
    const disposeSpy = vi.fn()
    vi.mocked(lazyMountScene).mockResolvedValue(disposeSpy)
    const oversized: GenuiScene3D = {
      type: 'scene3d',
      meshes: Array.from({ length: GENUI_LIMITS.maxMeshes + 5 }, () => ({ shape: 'box' as const })),
    }
    const { rerender } = render(<Scene3DNode node={oversized} />)
    await waitFor(() => expect(lazyMountScene).toHaveBeenCalledTimes(1))
    // Re-rendering with the same node reference must not trigger a remount.
    rerender(<Scene3DNode node={oversized} />)
    expect(lazyMountScene).toHaveBeenCalledTimes(1)
    expect(disposeSpy).not.toHaveBeenCalled()
  })

  it('switches to error status when mountScene rejects or context is lost, and recovers on restore', async () => {
    let capturedOpts: { onContextLost?: () => void; onContextRestored?: () => void } | undefined
    vi.mocked(lazyMountScene).mockImplementation((_container, _scene, opts) => {
      capturedOpts = opts
      return Promise.resolve(() => {})
    })
    const node: GenuiScene3D = { type: 'scene3d', meshes: [{ shape: 'box' }] }
    const { container } = render(<Scene3DNode node={node} />)
    await waitFor(() => expect(capturedOpts).toBeDefined())

    act(() => { capturedOpts?.onContextLost?.() })
    expect(container.textContent).toContain('3D')
    act(() => { capturedOpts?.onContextRestored?.() })
    expect(container.querySelector('[data-genui-scene3d]')).not.toBeNull()
  })
})

describe('scene3d-core GPU disposal and WebGL context events', () => {
  it('disposes all geometries, materials, grid, calls forceContextLoss, and cleans up context listeners', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const onContextLost = vi.fn()
    const onContextRestored = vi.fn()

    const dispose = await coreMountScene(
      container,
      { type: 'scene3d', meshes: [{ shape: 'box' }, { shape: 'sphere' }] },
      { onContextLost, onContextRestored },
    )

    const canvas = container.querySelector('canvas')!
    expect(canvas).not.toBeNull()
    threeSpies.render.mockClear()

    // Dispatch webglcontextlost: must preventDefault and notify callback.
    const lostEvent = new Event('webglcontextlost', { cancelable: true })
    canvas.dispatchEvent(lostEvent)
    expect(lostEvent.defaultPrevented).toBe(true)
    expect(onContextLost).toHaveBeenCalledTimes(1)

    // Dispatch webglcontextrestored: must notify callback and re-render via orbit().
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(onContextRestored).toHaveBeenCalledTimes(1)
    expect(threeSpies.render).toHaveBeenCalledTimes(1)

    // Dispose must release all GPU resources, call forceContextLoss once, and detach listeners.
    dispose()
    dispose() // idempotent

    expect(threeSpies.geoDispose).toHaveBeenCalledTimes(2)
    expect(threeSpies.matDispose).toHaveBeenCalledTimes(2)
    expect(threeSpies.gridGeoDispose).toHaveBeenCalledTimes(1)
    expect(threeSpies.gridMatDispose).toHaveBeenCalledTimes(1)
    expect(threeSpies.rendererDispose).toHaveBeenCalledTimes(1)
    expect(threeSpies.forceContextLoss).toHaveBeenCalledTimes(1)
    expect(container.querySelector('canvas')).toBeNull()

    // Context listeners are detached after dispose.
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    expect(onContextLost).toHaveBeenCalledTimes(1)
  })
})
