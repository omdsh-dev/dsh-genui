// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
})

beforeEach(() => {
  vi.useFakeTimers()
})

function quizSpec(id: string | undefined, question: string) {
  return {
    items: [
      {
        type: 'quiz',
        ...(id !== undefined ? { id } : {}),
        question,
        options: [{ label: '2' }, { label: '4', correct: true }],
      },
    ],
  }
}

function renderBlock(spec: unknown, stateKey: string) {
  return render(<GenuiBlock spec={spec as never} stateKey={stateKey} />)
}

describe('quiz id reset', () => {
  it('bumping quiz id clears the answered state at the same tree position', () => {
    const stateKey = 'quiz-id-reset'
    const { rerender } = renderBlock(quizSpec('q1', '1+1=?'), stateKey)
    const options = screen.getAllByRole('button')
    expect(options.length).toBe(2)
    fireEvent.click(options[0])
    // WCAG 2.4.3: option buttons lock with aria-disabled="true" (not native disabled)
    // so keyboard focus stays on the selected option instead of dropping to document.body.
    expect(options.every(b => b.getAttribute('aria-disabled') === 'true')).toBe(true)

    rerender(<GenuiBlock spec={quizSpec('q2', '2+2=?') as never} stateKey={stateKey} />)
    const fresh = screen.getAllByRole('button')
    // Reset: the new question renders unanswered (retry button gone).
    expect(fresh.length).toBe(2)
    expect(fresh.every(b => b.getAttribute('aria-disabled') !== 'true')).toBe(true)
  })

  it('a presentation change keeps an answer, but replacing the question under the same id resets it', () => {
    const stateKey = 'quiz-id-reset-same'
    const { rerender } = renderBlock(quizSpec('q1', '1+1=?'), stateKey)
    const options = screen.getAllByRole('button')
    fireEvent.click(options[0])
    expect(options.every(b => b.getAttribute('aria-disabled') === 'true')).toBe(true)

    rerender(<GenuiBlock spec={{ ...quizSpec('q1', '1+1=?'), title: 'Updated' } as never} stateKey={stateKey} />)
    expect(screen.getAllByRole('button').filter(b => b.getAttribute('aria-disabled') !== 'true').length).toBe(1)
    rerender(<GenuiBlock spec={quizSpec('q1', '3+3=?') as never} stateKey={stateKey} />)
    expect(screen.getAllByRole('button')).toHaveLength(2)
    expect(screen.getAllByRole('button').every(b => b.getAttribute('aria-disabled') !== 'true')).toBe(true)
  })
})
