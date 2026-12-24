import { createContext } from 'react'

export interface QuizAnswerEntry {
  question: string
  answer: string
  correctAnswer?: string
  correct: boolean
}

export interface QuizSummaryContextValue {
  /** Register or clear a quiz node's latest answer by stable key. */
  report: (key: string, entry: QuizAnswerEntry | null) => void
  /** Register/unregister a quiz instance so the block knows total quiz count. */
  register: (key: string) => () => void
}

/** Optional block-level quiz aggregator for multi-question cards. */
export const QuizSummaryContext = createContext<QuizSummaryContextValue | undefined>(undefined)
