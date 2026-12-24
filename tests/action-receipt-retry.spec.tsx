// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GenuiActionContext, type GenuiActionResult } from '../src/client/action-context.ts'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { t } from '../src/client/i18n/index.ts'
import { createPanelSlashSource } from '../src/client/panel-command.ts'
import { clearSessionPanel } from '../src/client/panel-store.ts'
import { GenuiPanel } from '../src/client/panel.tsx'
import type { GenuiSpec } from '../src/client/spec.ts'
import { trackSend } from '../src/client/usage.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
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

describe('trackSend delivery receipts', () => {
  it('returns sent, unavailable, and failed receipts without rejecting', async () => {
    await expect(trackSend('inline', async () => {})).resolves.toEqual({ status: 'sent' })
    await expect(trackSend('panel', undefined)).resolves.toEqual({ status: 'unavailable' })
    await expect(trackSend('sidechat', async () => {
      throw new Error('Agent busy')
    })).resolves.toEqual({ status: 'failed', error: 'Agent busy' })
    await expect(trackSend('inline', () => {
      throw new Error('Sync failure')
    })).resolves.toEqual({ status: 'failed', error: 'Sync failure' })
  })
})

describe('ClickFeedbackButton 3-state delivery, lock, and retry', () => {
  const spec: GenuiSpec = {
    items: [{ type: 'button', label: '确认发布', action: 'deploy' }],
  }

  it('locks during delayed send to block duplicate clicks, then shows sent receipt', async () => {
    const req = deferred<GenuiActionResult>()
    const onAction = vi.fn(() => req.promise)
    render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} />
      </GenuiActionContext.Provider>,
    )

    const button = screen.getByRole('button', { name: /确认发布/ }) as HTMLButtonElement
    fireEvent.click(button)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.textContent).toContain(t('block.action.sending'))

    // Rapid duplicate clicks while in-flight must not trigger a second send.
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onAction).toHaveBeenCalledTimes(1)

    await act(async () => {
      req.resolve({ status: 'sent' })
      await req.promise
    })

    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(button.textContent).toContain(t('block.action.sent'))
    expect(screen.getByRole('status').textContent).toBe(t('block.action.sentPlain'))
  })

  it('shows failure alert and retries the same action on one click', async () => {
    let attempt = 0
    const onAction = vi.fn(async (): Promise<GenuiActionResult> => {
      attempt += 1
      if (attempt === 1) return { status: 'failed', error: '网络超时' }
      return { status: 'sent' }
    })

    render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} />
      </GenuiActionContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /确认发布/ }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('网络超时')

    const retryBtn = screen.getByRole('button', { name: t('block.action.retry') })
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(onAction).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('button', { name: /确认发布/ }).textContent).toContain(t('block.action.sent'))
    })
  })

  it('shows unavailable alert when session is missing', async () => {
    const onAction = vi.fn(async (): Promise<GenuiActionResult> => ({ status: 'unavailable' }))
    render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} />
      </GenuiActionContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /确认发布/ }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(t('block.action.unavailable'))
    expect(screen.getByRole('button', { name: t('block.action.retry') })).toBeTruthy()
  })
})

describe('ChoicesNode 3-state delivery, lock, and retry', () => {
  const spec: GenuiSpec = {
    items: [{
      type: 'choices',
      title: '选择发布策略',
      submit: '确认选择',
      action: 'pick-strategy',
      items: [
        { label: '灰度发布', hint: '先放 10% 流量' },
        { label: '全量发布', hint: '一次性切换' },
      ],
    }],
  }

  it('locks options and submit while sending, preserves selection on failure, and recovers on retry', async () => {
    const first = deferred<GenuiActionResult>()
    let calls = 0
    const onAction = vi.fn(() => {
      calls += 1
      return calls === 1 ? first.promise : Promise.resolve({ status: 'sent' as const })
    })

    const { container } = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} />
      </GenuiActionContext.Provider>,
    )

    const radios = container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    fireEvent.click(radios[0]!)
    const submitBtn = screen.getByRole('button', { name: /确认选择/ }) as HTMLButtonElement
    fireEvent.click(submitBtn)

    // In-flight: button and options are locked.
    expect(submitBtn.disabled).toBe(true)
    expect(radios[0]!.disabled).toBe(true)
    expect(radios[1]!.disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain(t('block.action.sending'))
    fireEvent.click(submitBtn)
    expect(onAction).toHaveBeenCalledTimes(1)

    // Fail: unlocks, keeps selected option, shows alert + retry.
    await act(async () => {
      first.resolve({ status: 'failed', error: 'Agent 繁忙' })
      await first.promise
    })

    expect(submitBtn.disabled).toBe(false)
    expect(radios[0]!.disabled).toBe(false)
    expect(radios[0]!.checked).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('Agent 繁忙')

    // Retry resends exact same selection and settles as sent.
    fireEvent.click(screen.getByRole('button', { name: t('block.action.retry') }))
    await waitFor(() => {
      expect(onAction).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('status').textContent).toBe(t('block.choices.sent'))
    })
    expect(onAction).toHaveBeenLastCalledWith('pick-strategy', {
      question: '选择发布策略',
      selected: ['灰度发布'],
      mode: 'single',
    })
  })
})

describe('SubmitNode 3-state delivery, lock, and retry', () => {
  const spec: GenuiSpec = {
    items: [
      { type: 'input', id: 'project', label: '项目名' },
      { type: 'radio', group: 'env', label: '环境', options: ['staging', 'prod'] },
      { type: 'submit', label: '提交配置', action: 'submit-config' },
    ],
  }

  it('locks submit during delayed send, keeps filled form on failure, and retries cleanly', async () => {
    const first = deferred<GenuiActionResult>()
    let calls = 0
    const onAction = vi.fn(() => {
      calls += 1
      return calls === 1 ? first.promise : Promise.resolve({ status: 'sent' as const })
    })

    const { container } = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} />
      </GenuiActionContext.Provider>,
    )

    const input = container.querySelector<HTMLInputElement>('input[type="text"]')!
    const radios = container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    fireEvent.change(input, { target: { value: 'genui-core' } })
    fireEvent.click(radios[1]!)

    const submitBtn = screen.getByRole('button', { name: /提交配置/ }) as HTMLButtonElement
    expect(submitBtn.disabled).toBe(false)
    fireEvent.click(submitBtn)

    expect(submitBtn.disabled).toBe(true)
    expect(submitBtn.getAttribute('aria-busy')).toBe('true')
    expect(screen.getByRole('status').textContent).toBe(t('block.action.sending'))
    fireEvent.click(submitBtn)
    expect(onAction).toHaveBeenCalledTimes(1)

    await act(async () => {
      first.resolve({ status: 'failed', error: '会话连接断开' })
      await first.promise
    })

    // User input & selection remain intact on failure.
    expect(input.value).toBe('genui-core')
    expect(radios[1]!.checked).toBe(true)
    expect(submitBtn.disabled).toBe(false)
    expect(screen.getByRole('alert').textContent).toContain('会话连接断开')

    fireEvent.click(screen.getByRole('button', { name: t('block.action.retry') }))
    await waitFor(() => {
      expect(onAction).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('status').textContent).toBe(t('block.action.submitted'))
    })
    expect(onAction).toHaveBeenLastCalledWith('submit-config', expect.objectContaining({
      type: 'submit',
      answers: { env: 'prod' },
      fields: { project: 'genui-core' },
    }))
  })
})

describe('/panel instruction failure notice and retry', () => {
  const SID = 'panel-retry-notice-test'

  afterEach(() => {
    clearSessionPanel(SID)
  })

  it('surfaces a visible error alert with one-click retry in GenuiPanel when /panel <instruction> fails', async () => {
    let calls = 0
    const sendInstruction = vi.fn(async (): Promise<GenuiActionResult> => {
      calls += 1
      if (calls === 1) return { status: 'failed', error: '会话繁忙' }
      return { status: 'sent' }
    })

    const source = createPanelSlashSource(sendInstruction)
    const outcome = await source.matchEnter!({ sessionId: SID } as never, '/panel 生成项目看板', new AbortController().signal)
    const claim = (outcome as { claim: { submit: (a: string) => Promise<unknown> } }).claim

    render(
      <GenuiPanel
        sessionId={SID}
        sendGenuiAction={vi.fn()}
        insertTemplate={vi.fn()}
        {...({} as never)}
      />,
    )

    await act(async () => {
      await claim.submit('生成项目看板')
    })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('会话繁忙')

    const retryBtn = screen.getByRole('button', { name: t('block.action.retry') })
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(sendInstruction).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })
})

it('invalidates in-flight receipts and retry when the reader edits a field', async () => {
  const first = deferred<GenuiActionResult>()
  const send = vi.fn().mockReturnValueOnce(first.promise).mockReturnValue({ status: 'sent' })
  render(
    <GenuiActionContext.Provider value={send}>
      <GenuiBlock spec={{ items: [
        { type: 'input', id: 'city', label: '申请城市' },
        { type: 'submit', label: '提交申请', action: 'apply' },
      ] }} />
    </GenuiActionContext.Provider>,
  )
  const city = screen.getByRole('textbox')
  const button = screen.getByRole('button', { name: '提交申请' }) as HTMLButtonElement
  fireEvent.change(city, { target: { value: '上海' } })
  fireEvent.click(button)
  expect(screen.getAllByText(t('block.action.sending'))).toHaveLength(1)
  fireEvent.change(city, { target: { value: '北京' } })
  expect(button.disabled).toBe(true)
  await act(async () => first.resolve({ status: 'failed' }))
  expect(screen.queryByRole('button', { name: t('block.action.retry') })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(button)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenLastCalledWith('apply', expect.objectContaining({ fields: { city: '北京' } }))
})
