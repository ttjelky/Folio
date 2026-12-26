import { useEffect, useRef } from 'react'

import { num } from '../lib/i18n'


interface AnimatedNumberProps {
  value: number
  digits?: number
  /** Shows a plus in front of positive numbers. */
  signed?: boolean
}

function format(value: number, digits: number, signed: boolean): string {
  return `${signed && value >= 0 ? '+' : ''}${num(value, digits)}`
}

/** Counts from the previous value to the new one, so a changed score is noticed. */
export function AnimatedNumber({ value, digits = 1, signed = false }: AnimatedNumberProps) {
  const ref = useRef<HTMLSpanElement | null>(null)
  const shownRef = useRef(value)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const from = shownRef.current
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (from === value || calm) {
      shownRef.current = value
      node.textContent = format(value, digits, signed)
      return
    }
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 420)
      const eased = 1 - (1 - progress) ** 3
      shownRef.current = progress === 1 ? value : from + (value - from) * eased
      node.textContent = format(shownRef.current, digits, signed)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    // Animation frames stop in a background tab; the number must still end up right.
    const settle = window.setTimeout(() => {
      shownRef.current = value
      node.textContent = format(value, digits, signed)
    }, 600)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(settle)
    }
  }, [value, digits, signed])

  return <span ref={ref} />
}
