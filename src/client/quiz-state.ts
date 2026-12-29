import { fingerprint, type BlockInteractionState } from './interaction-store.ts'
import type { GenuiQuiz } from './spec.ts'

/** The same id may be reused after a patch. Positional answers only apply
 * to one question and ordered set of choices. Feedback edits are harmless. */
export function quizVersion(quiz: GenuiQuiz): string {
  return fingerprint(JSON.stringify([quiz.question, quiz.options.map(o => [o.label, o.correct === true])]))
}

export function currentQuizAnswer(state: BlockInteractionState, key: string, quiz: GenuiQuiz): number | undefined {
  const index = state.quizAnswers?.[key]
  if (index === undefined || !Number.isSafeInteger(index) || index < 0 || index >= quiz.options.length) return
  const version = state.quizVersions?.[key]
  // Older snapshots carry only positional answers.
  if (version === undefined || version === quizVersion(quiz)) return index
}

export function restoreQuizAnswers(
  state: BlockInteractionState | null,
  quizzes: ReadonlyMap<string, GenuiQuiz>,
): Record<string, number> {
  const answers: Record<string, number> = Object.create(null)
  if (state?.quizAnswers) {
    for (const [key, quiz] of quizzes) {
      const index = currentQuizAnswer(state, key, quiz)
      if (index !== undefined) answers[key] = index
    }
  }
  return answers
}

export function quizSnapshot(quizAnswers: Record<string, number>, quizzes: ReadonlyMap<string, GenuiQuiz>) {
  const keys = Object.keys(quizAnswers)
  if (keys.length === 0) return {}
  const quizVersions = Object.fromEntries(keys.map(key => [key, quizVersion(quizzes.get(key)!)]))
  return { quizAnswers, quizVersions }
}
