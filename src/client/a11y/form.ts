import { useId } from 'react'

export interface UseAccessibleFieldOptions {
  label?: string | undefined
  placeholder?: string | undefined
  name?: string | undefined
  fallbackLabel: string
  hasError?: boolean
}

export interface AccessibleFieldBindings {
  inputId: string
  errorId: string
  /** 仅在缺少可见 label 时提供回退 aria-label，避免覆盖可见标签。 */
  ariaLabel: string | undefined
  ariaInvalid: true | undefined
  ariaDescribedBy: string | undefined
}

/**
 * 统一表单控件无障碍字段绑定辅助层：
 * - 生成稳定的 inputId 与 errorId
 * - 当可见 label 缺失时按 placeholder → name → 本地化默认名回退 aria-label
 * - 校验出错时统一绑定 aria-invalid="true" 与 aria-describedby
 */
export function useAccessibleField({
  label,
  placeholder,
  name,
  fallbackLabel,
  hasError = false,
}: UseAccessibleFieldOptions): AccessibleFieldBindings {
  const uid = useId()
  const inputId = `${uid}-input`
  const errorId = `${uid}-error`
  const hasVisibleLabel = label !== undefined && label.trim() !== ''
  const fallback = placeholder?.trim() || name?.trim() || fallbackLabel
  return {
    inputId,
    errorId,
    ariaLabel: hasVisibleLabel ? undefined : fallback,
    ariaInvalid: hasError ? true : undefined,
    ariaDescribedBy: hasError ? errorId : undefined,
  }
}
