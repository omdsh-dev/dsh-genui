import { createContext, useContext } from 'react'

export type LocalResult = 'copy' | 'table_copy' | 'copy_failed' | 'quiz' | 'graded' | 'export'
export const CardResult = createContext<(result: LocalResult) => void>(() => {})
export const useCardResult = () => useContext(CardResult)
