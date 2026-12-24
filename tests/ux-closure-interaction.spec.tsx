// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { setLocale } from '../src/client/i18n/index.ts'
import { serializeStandaloneSvg } from '../src/client/blocks/chart-export.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

beforeEach(() => {
  setLocale('zh-CN')
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    })
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('social post one-click copy', () => {
  it('copies individual X post and full X thread cleanly', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const spec: GenuiSpec = {
      items: [
        {
          type: 'x-post',
          author: { name: 'GenUI', handle: 'dsh_genui', verified: true },
          posts: [
            { text: 'First post in thread' },
            { text: 'Second post in thread' },
          ],
        },
      ],
    }

    render(<GenuiBlock spec={spec} />)
    const postCopyButtons = screen.getAllByRole('button', { name: '复制正文' })
    expect(postCopyButtons).toHaveLength(2)

    fireEvent.click(postCopyButtons[0]!)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('First post in thread'))

    const threadBtn = screen.getByRole('button', { name: '复制整串' })
    fireEvent.click(threadBtn)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('First post in thread\n\nSecond post in thread'))
  })

  it('copies full LinkedIn post text even while collapsed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const longText = `${'Paragraph one with rich details. '.repeat(14)}FINAL_SENTENCE_VISIBLE_ON_COPY`
    const spec: GenuiSpec = {
      items: [
        {
          type: 'linkedin-post',
          author: { name: 'Alice', headline: 'Staff Engineer' },
          text: longText,
        },
      ],
    }

    render(<GenuiBlock spec={spec} />)
    const copyBtn = screen.getByRole('button', { name: '复制正文' })
    fireEvent.click(copyBtn)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(longText))
  })
})

describe('chart zoom and SVG/PNG export', () => {
  it('offers SVG/PNG inside the chart dialog, outside the data area', () => {
    const spec: GenuiSpec = {
      items: [
        {
          type: 'chart',
          kind: 'line',
          title: 'Monthly Revenue',
          data: [
            { label: 'Jan', value: 120 },
            { label: 'Feb', value: 180 },
          ],
        },
      ],
    }

    const { container } = render(<GenuiBlock spec={spec} />)
    const zoomButtons = container.querySelectorAll('button[aria-label="放大查看图表"]')
    expect(zoomButtons.length).toBe(1)
    expect(screen.queryByRole('button', { name: '导出 SVG' })).toBeNull()

    fireEvent.click(zoomButtons[0]!)
    expect(screen.getAllByRole('button', { name: '导出 SVG' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByRole('button', { name: '导出 PNG' }).length).toBeGreaterThanOrEqual(1)
  })

  it('serializes standalone SVG with xmlns and explicit background rect', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 320 180')
    svg.setAttribute('width', '320')
    svg.setAttribute('height', '180')
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('width', '40')
    rect.setAttribute('height', '40')
    svg.appendChild(rect)

    const result = serializeStandaloneSvg(svg, '#ffffff')
    expect(result.width).toBe(320)
    expect(result.height).toBe(180)
    expect(result.markup).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(result.markup).toContain('fill="#ffffff"')
  })
})

describe('multi-quiz wrong-answer summary & AI explain', () => {
  const twoQuizSpec: GenuiSpec = {
    title: 'System Design Check',
    items: [
      {
        type: 'quiz',
        question: 'Which HTTP status indicates Too Many Requests?',
        options: [
          { label: '403' },
          { label: '429', correct: true },
          { label: '503' },
        ],
      },
      {
        type: 'quiz',
        question: 'Which data structure gives O(1) average lookup?',
        options: [
          { label: 'Hash Table', correct: true },
          { label: 'Linked List' },
          { label: 'Binary Tree' },
        ],
      },
    ],
  }

  it('aggregates wrong answers across quizzes and sends structured explain action', () => {
    const onAction = vi.fn()
    render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={twoQuizSpec} />
      </GenuiActionContext.Provider>,
    )

    fireEvent.click(screen.getByText('403'))
    expect(screen.getAllByRole('button', { name: /让 AI 讲解/ })).toHaveLength(1)
    fireEvent.click(screen.getByText('Linked List'))
    const explainAll = screen.getByRole('button', { name: '让 AI 讲解 2 道错题' })
    fireEvent.click(explainAll)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenCalledWith('explain_wrong_answers', expect.objectContaining({
      type: 'quiz-explain',
      wrong: [
        expect.objectContaining({
          question: 'Which HTTP status indicates Too Many Requests?',
          answer: '403',
          correctAnswer: '429',
        }),
        expect.objectContaining({ answer: 'Linked List', correctAnswer: 'Hash Table' }),
      ],
    }))

    // Retry Q1 and pick correct answer -> summary updates live and explain button disappears
    const retryButtons = screen.getAllByRole('button', { name: '重新作答' })
    fireEvent.click(retryButtons[0]!)
    fireEvent.click(screen.getByText('429'))
    expect(screen.queryByRole('button', { name: /让 AI 讲解.*道错题/ })).toBeNull()
  })

  it('hides explain action button when onAction is absent', () => {
    render(<GenuiBlock spec={twoQuizSpec} />)
    fireEvent.click(screen.getByText('403'))
    expect(screen.queryByRole('button', { name: /让 AI 讲解/ })).toBeNull()
  })
})
