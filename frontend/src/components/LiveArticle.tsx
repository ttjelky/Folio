import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import type { Draft } from '../lib/folioApi'
import { plainInline } from '../lib/inline'

const isCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Line = { type: 'title' | 'paragraph' | 'h2' | 'quote'; words: string[] }

function linesOf(draft: Draft, whole: boolean): Line[] {
  const lines: Line[] = [
    { type: 'title' as const, text: draft.title },
    { type: 'paragraph' as const, text: draft.lead },
    ...draft.blocks,
  ].map(({ type, text }) => ({ type, words: plainInline(text).split(/\s+/).filter(Boolean) }))
  // The end of the last word is still to come.
  if (!whole) lines.findLast((line) => line.words.length)?.words.pop()
  return lines
}

/** How many words are shown: they come in bursts from the AI and leave at an even pace. */
function useWords(total: number): number {
  const [shown, setShown] = useState(0)
  const goal = useRef(total)
  useEffect(() => {
    goal.current = total
  }, [total])
  useEffect(() => {
    if (isCalm()) return setShown(Infinity)
    let way = 0
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const passed = Math.min(now - last, 100) / 1000
      last = now
      // Faster when more is waiting, so that the page is never far behind.
      way = Math.min(goal.current, way + Math.max(9, (goal.current - way) * 2.4) * passed)
      setShown(Math.floor(way))
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  return shown
}

function LiveWords({ draft, withTitle }: { draft: Draft; withTitle: boolean }) {
  const [whole, setWhole] = useState(false)
  const [seen, setSeen] = useState(draft)
  if (seen !== draft) {
    setSeen(draft)
    setWhole(false)
  }
  useEffect(() => {
    // The article is ready, and the AI goes on with the list of what was done.
    const timer = window.setTimeout(() => setWhole(true), 600)
    return () => window.clearTimeout(timer)
  }, [draft])

  // In its place on the page the title stands above, and the summary is only for the reader.
  const lines = linesOf(draft, whole).slice(withTitle ? 0 : 2)
  const shown = useWords(lines.reduce((sum, line) => sum + line.words.length, 0))
  let before = 0
  return lines.map((line, i) => {
    const words = line.words.slice(0, Math.max(0, shown - before)).map((word, n) => (
      <span key={n} className="live-word">
        {word}{' '}
      </span>
    ))
    before += line.words.length
    return words.length ? <LiveLine key={i} type={line.type} words={words} /> : null
  })
}

function LiveLine({ type, words }: { type: Line['type']; words: ReactNode }) {
  if (type === 'title') return <p className="parsed-day-title">{words}</p>
  if (type === 'h2') return <p className="parsed-article__subhead">{words}</p>
  if (type === 'quote') return <blockquote className="parsed-article__quote">{words}</blockquote>
  return <p className="parsed-article__para">{words}</p>
}

/** The article in its place on the page, while it is being written again. */
export function LiveArticle({ draft, height }: { draft: Draft; height: number }) {
  // The page keeps its height, so what is under the text does not jump up.
  return (
    <div className="parsed-article-body" style={{ minHeight: height }} aria-hidden="true">
      <LiveWords draft={draft} withTitle={false} />
    </div>
  )
}

/**
 * A sheet under the pill of the prompt bar (lib/dumpIsland.ts), where the new article appears word by
 * word. It grows with the text as far as the window lets it; after that the first lines slide away.
 */
export function LiveSheet({ draft, leaving }: { draft: Draft; leaving: boolean }) {
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const textRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const sheet = sheetRef.current!
    const text = textRef.current!
    const bar = sheet.parentElement!.querySelector<HTMLElement>('.dump-composer-card')!
    const place = () => {
      const box = bar.getBoundingClientRect()
      // The pill lies in the middle of the bar; without the animation the bar itself is still there.
      const top = bar.dataset.island ? box.top + box.height / 2 + 44 : box.bottom + 14
      sheet.style.top = `${top - sheet.parentElement!.getBoundingClientRect().top}px`
      const nav = document.querySelector('.ws-mobile-nav')?.getBoundingClientRect()
      const bottom = nav?.height ? nav.top - 12 : window.innerHeight - 28
      sheet.style.display = bottom - top < 90 ? 'none' : ''
      return bottom - top
    }
    let room = place()
    const onResize = () => (room = place())
    window.addEventListener('resize', onResize)

    const calm = isCalm()
    let height = 0
    let away = 0
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const share = calm ? 1 : 1 - Math.exp(-Math.min(now - last, 100) / 130)
      last = now
      const whole = text.offsetHeight
      height += (Math.min(whole, room) - height) * share
      away += (Math.max(0, whole - room) - away) * share
      sheet.style.height = `${height}px`
      text.style.translate = `0 ${-away}px`
      sheet.toggleAttribute('data-scrolled', away > 1)
      frame = requestAnimationFrame(step)
    })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <div ref={sheetRef} className={`live-sheet ${leaving ? 'is-leaving' : ''}`} aria-hidden="true">
      <div ref={textRef} className="live-sheet__text">
        <LiveWords draft={draft} withTitle />
      </div>
    </div>
  )
}
