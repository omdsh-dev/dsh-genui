import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useRovingTabIndex } from './a11y/index.ts'
import { useT } from './i18n/index.ts'
import { renderInline } from './inline.ts'
import css from './GenuiBlock.module.css'

/** Only scroll the label strip. Moving focus must not move the conversation. */
function revealTab(strip: HTMLDivElement, index: number): void {
  const tab = strip.firstElementChild?.children[index]
  if (!tab) return
  const item = tab.getBoundingClientRect()
  const frame = strip.getBoundingClientRect()
  if (item.left < frame.left) strip.scrollLeft += item.left - frame.left
  else if (item.right > frame.right) strip.scrollLeft += item.right - frame.right
}

/** A single row shared by inline tabs and the template browser. The caller
 * owns selection and the matching panel. Paging alone never changes it. */
export function TabStrip({ uid, list, active, onSelect, label }: {
  uid: string
  list: readonly { label: string }[]
  active: number
  onSelect: (index: number) => void
  label?: string
}) {
  const t = useT()
  const strip = useRef<HTMLDivElement>(null)
  const prevBtnRef = useRef<HTMLButtonElement>(null)
  const nextBtnRef = useRef<HTMLButtonElement>(null)
  // Zero keeps natural widths. Only page when the entire row won't fit.
  const [perView, setPerView] = useState(0)
  const [edges, setEdges] = useState({ start: true, end: true })
  const focusActiveTab = useCallback(() => {
    strip.current?.querySelector<HTMLButtonElement>('[role="tab"][tabindex="0"]')?.focus({ preventScroll: true })
  }, [])
  const updateEdges = useCallback((el: HTMLDivElement) => {
    const start = el.scrollLeft <= 1
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    const activeEl = document.activeElement
    if ((start && activeEl === prevBtnRef.current) || (end && activeEl === nextBtnRef.current)) {
      focusActiveTab()
    }
    setEdges(prev => prev.start === start && prev.end === end ? prev : { start, end })
  }, [focusActiveTab])
  const roving = useRovingTabIndex({
    count: list.length,
    activeIndex: active,
    onSelect,
    orientation: 'horizontal',
    focusItem: index => strip.current?.querySelectorAll('button')[index]?.focus({ preventScroll: true }),
  })
  const safeActive = roving.safeIndex
  useLayoutEffect(() => {
    const el = strip.current!
    const shell = el.parentElement!
    const labels = Array.from(el.querySelectorAll<HTMLElement>('button > span'))
    const measure = (): void => {
      if (!labels.length || !shell.clientWidth) return
      // Use the text width, independent of paging and the space taken by arrows.
      const padding = parseFloat(getComputedStyle(labels[0]!.parentElement!).paddingInlineStart)
      const widths = labels.map(label => Math.max(32, label.scrollWidth + padding * 2))
      const total = widths.reduce((sum, w) => sum + w + 2, -2)
      const fits = total <= shell.clientWidth || widths.length === 1
      if (fits && (document.activeElement === prevBtnRef.current || document.activeElement === nextBtnRef.current)) {
        focusActiveTab()
      }
      setPerView(fits ? 0 : Math.max(1, Math.floor((shell.clientWidth - 56) / Math.max(...widths))))
      revealTab(el, safeActive)
      updateEdges(el)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(shell)
    labels.forEach(label => observer.observe(label))
    return () => observer.disconnect()
  }, [safeActive, perView, list, updateEdges, focusActiveTab])
  const arrow = (back: boolean) => perView > 0 && (
    <button ref={back ? prevBtnRef : nextBtnRef} type="button" className={css.tabScrollBtn}
      aria-label={t(back ? 'block.tabs.previous' : 'block.tabs.next')}
      disabled={back ? edges.start : edges.end}
      onClick={() => {
        const el = strip.current!
        el.scrollBy({ left: back ? -el.clientWidth : el.clientWidth })
      }}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={back ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'} />
      </svg>
    </button>
  )
  return (
    <div className={css.tabRow}>
      {arrow(true)}
      <div className={css.tabScroll} ref={strip} data-paged={perView || undefined} onScroll={event => updateEdges(event.currentTarget)}>
        <div className={css.tabBar} role="tablist" aria-label={label} aria-orientation="horizontal" onKeyDown={roving.onKeyDown}>
          {list.map((tab, i) => (
            <button
              key={i}
              id={`${uid}-tab-${i}`}
              type="button"
              role="tab"
              aria-selected={i === safeActive}
              aria-controls={`${uid}-panel`}
              tabIndex={roving.getTabIndex(i)}
              className={`${css.tab} ${i === safeActive ? css.tabActive : ''}`}
              onClick={() => {
                onSelect(i)
                revealTab(strip.current!, i)
              }}
              style={perView ? { flex: `0 0 ${100 / perView}%` } : undefined}
              title={perView || list.length === 1 ? tab.label : undefined}
            >
              <span className={css.tabLabel}>{renderInline(tab.label, false)}</span>
            </button>
          ))}
        </div>
      </div>
      {arrow(false)}
    </div>
  )
}
