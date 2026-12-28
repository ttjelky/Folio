import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'

import { formatDate } from '../lib/dates'
import type { ProjectChangelog } from '../lib/folioApi'
import { t } from '../lib/i18n'
import { Unfold } from '../lib/unfold'
import { ChangelogBody } from './ChangelogBody'
import { PhotoGrid } from './Photos'

interface UpdateCardProps {
  update: ProjectChangelog
  /** What can be done with the update, at the end of its first line. */
  actions: ReactNode
}

/** One update in the feed. A long one shows its first lines; a click on it opens and folds the rest. */
export function UpdateCard({ update, actions }: UpdateCardProps) {
  const [open, setOpen] = useState(false)
  const [isLong, setIsLong] = useState(false)
  const cardRef = useRef<HTMLElement | null>(null)
  const textRef = useRef<HTMLDivElement | null>(null)
  const unfoldRef = useRef<Unfold | null>(null)

  useLayoutEffect(() => {
    const box = textRef.current
    const text = box?.firstElementChild
    if (!box || !text) return
    const measure = () => {
      const limit = parseFloat(getComputedStyle(box).getPropertyValue('--update-limit'))
      // One more line is shown rather than hidden behind a button of the same height.
      setIsLong(text.scrollHeight > limit + 40)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    return () => observer.disconnect()
  }, [])

  const toggle = () => {
    const box = textRef.current!
    unfoldRef.current ??= new Unfold(box, parseFloat(getComputedStyle(box).getPropertyValue('--update-limit')))
    unfoldRef.current.to(!open, cardRef.current!)
    setOpen(!open)
  }

  useEffect(() => () => unfoldRef.current?.stop(), [])

  const handleClick = (e: MouseEvent) => {
    if (!isLong || (e.target as Element).closest('a, button')) return
    // Selecting a part of the text is not a click on the update.
    if (window.getSelection()?.toString()) return
    toggle()
  }

  return (
    <article
      ref={cardRef}
      className={`changelog-card ${update.is_draft ? 'is-draft' : ''} ${isLong ? 'is-long' : ''}`}
      onClick={handleClick}
      data-update-id={update.id}
      data-node-id="30:161"
    >
      <div className="changelog-card__meta" data-node-id="30:162">
        <div className="changelog-card__left">
          <span className="proj-lavender-version">{update.version_or_tag}</span>
          <span className="changelog-card__date">
            {formatDate(update.published_at, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}
          </span>
          {update.is_draft && <span className="sample-tag">{t('Draft')}</span>}
        </div>
        <div className="changelog-card__right">{actions}</div>
      </div>

      <div className="changelog-card__heading" data-node-id="30:169">
        <h3 className="changelog-card__title">{update.title}</h3>
        {update.summary && <p className="changelog-card__summary">{update.summary}</p>}
      </div>

      <div ref={textRef} className={`changelog-card__text ${isLong && !open ? 'is-folded' : ''}`}>
        <ChangelogBody changelog={update} />
      </div>
      {isLong && (
        <button type="button" className="text-btn changelog-card__more" aria-expanded={open} onClick={toggle}>
          <span key={String(open)} className="changelog-card__more-label">
            {open ? t('Show less') : t('Show the whole update')}
          </span>
        </button>
      )}
      <PhotoGrid photos={update.photos} title={update.title} />
    </article>
  )
}
