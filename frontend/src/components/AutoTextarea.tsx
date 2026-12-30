import { useLayoutEffect, useRef, type CSSProperties, type TextareaHTMLAttributes } from 'react'

const GROWS_BY_ITSELF = CSS.supports('field-sizing', 'content')

interface AutoTextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string
  onValue: (value: string) => void
  /** A long line wraps, but there are no line breaks: Enter sends the form, as in an input. */
  oneLine?: boolean
}

/** A field that is as high as its text; `rows` is its smallest height. It is never resized by hand. */
export function AutoTextarea({
  value,
  onValue,
  oneLine = false,
  rows = 1,
  className = '',
  style,
  onKeyDown,
  ...rest
}: AutoTextareaProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null)

  useLayoutEffect(() => {
    const field = ref.current
    if (GROWS_BY_ITSELF || !field) return
    const fit = () => {
      field.style.height = 'auto'
      const borders = field.offsetHeight - field.clientHeight
      field.style.height = `${field.scrollHeight + borders}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [value])

  return (
    <textarea
      {...rest}
      ref={ref}
      rows={rows}
      className={`auto-textarea ${className}`}
      style={{ ...style, '--rows': rows } as CSSProperties}
      value={value}
      onChange={(e) => onValue(oneLine ? e.target.value.replace(/\s*\n\s*/g, ' ') : e.target.value)}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        if (e.defaultPrevented) return
        if (!oneLine || e.key !== 'Enter' || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.currentTarget.form?.requestSubmit()
      }}
    />
  )
}
