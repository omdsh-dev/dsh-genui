import { useCallback, useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'

export interface UseRovingTabIndexOptions {
  count: number
  activeIndex: number
  onSelect: (index: number) => void
  orientation?: 'horizontal' | 'vertical' | 'both'
  loop?: boolean
  getItemId?: (index: number) => string
  focusItem?: (index: number) => void
}

/**
 * 共享漫游焦点（Roving Tabindex）Hook。
 * 统一处理方向键、Home/End 键循环遍历与焦点同步，适用于 tablist 与原生图表数据项。
 */
export function useRovingTabIndex({
  count,
  activeIndex,
  onSelect,
  orientation = 'horizontal',
  loop = true,
  getItemId,
  focusItem,
}: UseRovingTabIndexOptions): {
  safeIndex: number
  getTabIndex: (index: number) => 0 | -1
  onKeyDown: (event: KeyboardEvent<HTMLElement | SVGElement>) => void
  moveTo: (next: number) => void
} {
  const safeIndex = count <= 0 ? 0 : Math.min(Math.max(activeIndex, 0), count - 1)

  const moveTo = useCallback((next: number) => {
    if (count <= 0) return
    const target = loop
      ? ((next % count) + count) % count
      : Math.min(Math.max(next, 0), count - 1)
    onSelect(target)
    if (focusItem !== undefined) {
      focusItem(target)
    } else if (getItemId !== undefined) {
      document.getElementById(getItemId(target))?.focus()
    }
  }, [count, focusItem, getItemId, loop, onSelect])

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement | SVGElement>) => {
    if (count <= 0 || event.altKey || event.ctrlKey || event.metaKey) return
    const horizontal = orientation === 'horizontal' || orientation === 'both'
    const vertical = orientation === 'vertical' || orientation === 'both'

    if ((horizontal && event.key === 'ArrowRight') || (vertical && event.key === 'ArrowDown')) {
      event.preventDefault()
      moveTo(safeIndex + 1)
    } else if ((horizontal && event.key === 'ArrowLeft') || (vertical && event.key === 'ArrowUp')) {
      event.preventDefault()
      moveTo(safeIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveTo(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveTo(count - 1)
    }
  }, [count, moveTo, orientation, safeIndex])

  const getTabIndex = useCallback((index: number): 0 | -1 => (index === safeIndex ? 0 : -1), [safeIndex])

  return { safeIndex, getTabIndex, onKeyDown, moveTo }
}

export interface UseMenuKeyboardOptions {
  open: boolean
  onClose: () => void
  menuRef: RefObject<HTMLElement | null>
  triggerRef: RefObject<HTMLElement | null>
}

function enabledMenuItems(menu: HTMLElement | null): HTMLElement[] {
  if (menu === null) return []
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')).filter(
    item => !(item as HTMLButtonElement).disabled && item.getAttribute('aria-disabled') !== 'true',
  )
}

/**
 * 共享 WAI-ARIA Menu 键盘交互原语：
 * - 菜单打开时自动入焦首个可用菜单项
 * - 支持 ArrowDown / ArrowUp 循环遍历与 Home / End 跳转
 * - 支持 Escape 关闭并将焦点归还触发按钮
 */
export function useMenuKeyboard({
  open,
  onClose,
  menuRef,
  triggerRef,
}: UseMenuKeyboardOptions): {
  onMenuKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onTriggerKeyDown: (event: KeyboardEvent<HTMLElement>, onOpen: () => void) => void
  closeAndRestoreFocus: () => void
} {
  const wasOpen = useRef(false)
  const focusLastOnOpen = useRef(false)

  const closeAndRestoreFocus = useCallback(() => {
    onClose()
    triggerRef.current?.focus()
  }, [onClose, triggerRef])

  useEffect(() => {
    if (open && !wasOpen.current) {
      const items = enabledMenuItems(menuRef.current)
      const target = focusLastOnOpen.current ? items.at(-1) : items[0]
      focusLastOnOpen.current = false
      target?.focus()
    }
    wasOpen.current = open
  }, [menuRef, open])

  const onMenuKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    const items = enabledMenuItems(menuRef.current)
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeAndRestoreFocus()
      return
    }
    if (event.key === 'Tab') {
      onClose()
      return
    }
    if (items.length === 0) return
    const current = items.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = current < 0 ? 0 : (current + 1) % items.length
      items[next]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const next = current <= 0 ? items.length - 1 : current - 1
      items[next]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      items[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1]?.focus()
    }
  }, [closeAndRestoreFocus, menuRef, onClose])

  const onTriggerKeyDown = useCallback((event: KeyboardEvent<HTMLElement>, onOpen: () => void) => {
    if (open) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusLastOnOpen.current = false
      onOpen()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusLastOnOpen.current = true
      onOpen()
    }
  }, [open])

  return { onMenuKeyDown, onTriggerKeyDown, closeAndRestoreFocus }
}

export interface UseViewportKeyboardOptions {
  onPanX?: (direction: -1 | 1) => void
  onPanY?: (direction: -1 | 1) => void
  onZoomIn?: () => void
  onZoomOut?: () => void
  onReset?: () => void
  disabled?: boolean
}

/**
 * 共享视口键盘导航 Hook：
 * 统一绑定方向键平移/旋转、`+`/`=` 放大、`-` 缩小、`0`/`Home` 重置，
 * 并阻止默认滚动避免误滚外层页面。
 */
export function useViewportKeyboard({
  onPanX,
  onPanY,
  onZoomIn,
  onZoomOut,
  onReset,
  disabled = false,
}: UseViewportKeyboardOptions): (event: KeyboardEvent<Element>) => void {
  return useCallback((event: KeyboardEvent<Element>) => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return
    switch (event.key) {
      case 'ArrowLeft':
        if (onPanX !== undefined) {
          event.preventDefault()
          onPanX(-1)
        }
        break
      case 'ArrowRight':
        if (onPanX !== undefined) {
          event.preventDefault()
          onPanX(1)
        }
        break
      case 'ArrowUp':
        if (onPanY !== undefined) {
          event.preventDefault()
          onPanY(-1)
        }
        break
      case 'ArrowDown':
        if (onPanY !== undefined) {
          event.preventDefault()
          onPanY(1)
        }
        break
      case '+':
      case '=':
        if (onZoomIn !== undefined) {
          event.preventDefault()
          onZoomIn()
        }
        break
      case '-':
      case '_':
        if (onZoomOut !== undefined) {
          event.preventDefault()
          onZoomOut()
        }
        break
      case '0':
      case 'Home':
        if (onReset !== undefined) {
          event.preventDefault()
          onReset()
        }
        break
      default:
        break
    }
  }, [disabled, onPanX, onPanY, onReset, onZoomIn, onZoomOut])
}
