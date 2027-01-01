import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import iconPillars from '../assets/figma/icon-pillars.svg'
import type { ChecklistItem, Pillar } from '../lib/folioApi'
import { many, pts, t, times } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { getPillarGlyphSrc } from './WorkspaceNav'

interface PillarMenuProps {
  pillars: Pillar[]
  /** What is done on this day already, to show what each pillar has brought. */
  items: ChecklistItem[]
  onNavigate: (path: string) => void
}

/** Weights go from 1 to 2.5; the lightest pillar still has a bar long enough for its sign. */
const lengthOf = (weight: number) => `${46 + ((Math.min(Math.max(weight, 1), 2.5) - 1) / 1.5) * 54}%`

/** The pillars of the user in the prompt bar: the heaviest first, and a longer bar counts for more. */
export function PillarMenu({ pillars, items, onNavigate }: PillarMenuProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  // In the top layer, so that neither the prompt bar nor the cards under it cut it off.
  useLayoutEffect(() => {
    const card = cardRef.current
    const button = buttonRef.current
    if (!open || !card || !button) return
    card.showPopover()
    const at = button.getBoundingClientRect()
    const below = window.innerHeight - at.bottom - 16
    const isBelow = below >= card.offsetHeight || below >= at.top - 16
    card.dataset.side = isBelow ? 'below' : 'above'
    card.style.maxHeight = `${Math.max(isBelow ? below : at.top - 16, 160)}px`
    card.style.top = `${isBelow ? at.bottom + 8 : at.top - 8 - card.offsetHeight}px`
    card.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - card.offsetWidth - 8))}px`
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onPress = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close()
      buttonRef.current?.focus()
    }
    const onScroll = (e: Event) => {
      if (!cardRef.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', onPress)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onPress)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const sorted = [...pillars].sort((a, b) => b.weight - a.weight)
  const earned = (pillar: Pillar) =>
    items.reduce((sum, item) => (item.pillar_id === pillar.id ? sum + item.points : sum), 0)

  return (
    <div className="dump-pillars-popover-wrap" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="dump-pillars-selector"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-node-id="4:36"
      >
        <span className="asset-box asset-box--16" aria-hidden="true">
          <img className="icon" src={iconPillars} alt="" />
        </span>
        <span>{many(pillars.length, '{n} Pillar', '{n} Pillars')}</span>
        <svg className="dump-pillars-selector__arrow" viewBox="0 0 10 10" aria-hidden="true">
          <path d="m2.2 3.8 2.8 2.8 2.8-2.8" />
        </svg>
      </button>

      {open && (
        <div
          ref={cardRef}
          popover="manual"
          className="pillar-menu"
          role="region"
          aria-label={t('Active Focus Pillars')}
        >
          <p className="pillar-menu__lead">{t('The longer the bar, the more its points count')}</p>
          <ul className="pillar-menu__list">
            {sorted.map((pillar, i) => {
              const points = earned(pillar)
              return (
                <li
                  key={pillar.id}
                  className="pillar-menu__row"
                  style={
                    {
                      '--i': i,
                      '--length': lengthOf(pillar.weight),
                      '--tone': `var(--pillar-${pillar.theme}-bg)`,
                      '--tone-ink': `var(--pillar-${pillar.theme}-ink)`,
                    } as CSSProperties
                  }
                >
                  <span className="pillar-menu__sign" aria-hidden="true">
                    <img className="icon" src={getPillarGlyphSrc(pillar.theme, '11')} alt="" />
                  </span>
                  <span className="pillar-menu__name">{pillar.name}</span>
                  {points > 0 && <span className="pillar-menu__points">{pts(points)}</span>}
                  <span className="pillar-menu__weight">{times(pillar.weight)}</span>
                </li>
              )
            })}
          </ul>
          <a className="pillar-menu__edit" {...linkTo('/app/settings?section=pillars', onNavigate)}>
            {t('Set up pillars')}
          </a>
        </div>
      )}
    </div>
  )
}
