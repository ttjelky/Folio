import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: Array<{ value: T; label: ReactNode }>
  onChange: (value: T) => void
  mono?: boolean
  className?: string
}

/** A choice between a few options; the thumb slides like the pill in the main navigation. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  mono = false,
  className = '',
}: SegmentedProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLSpanElement | null>(null)

  useLayoutEffect(() => {
    const list = listRef.current
    const thumb = thumbRef.current
    const active = list?.querySelector<HTMLElement>('[aria-checked="true"]')
    if (!list || !thumb || !active) return
    const place = () => {
      thumb.style.left = `${active.offsetLeft}px`
      thumb.style.width = `${active.offsetWidth}px`
    }
    place()
    // The first placement must not slide in from the left edge.
    const frame = requestAnimationFrame(() => thumb.classList.add('is-ready'))
    const observer = new ResizeObserver(place)
    observer.observe(active)
    observer.observe(list)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [value, options.length])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const index = options.findIndex((option) => option.value === value)
    const next = (index + step + options.length) % options.length
    onChange(options[next].value)
    listRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <div
      ref={listRef}
      className={`segmented ${mono ? 'segmented--mono' : ''} ${className}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={handleKeyDown}
    >
      <span ref={thumbRef} className="segmented__thumb" aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          className="segmented__option"
          onClick={() => {
            if (option.value !== value) onChange(option.value)
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
