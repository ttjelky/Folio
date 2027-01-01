import { useEffect, useRef, type CSSProperties } from 'react'

import iconPillars from '../assets/figma/icon-pillars.svg'
import type { ChecklistItem, Pillar } from '../lib/folioApi'
import { many, pts, t, times } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { MenuCard, useMenuCard } from './MenuCard'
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
  const menu = useMenuCard()
  const { open, setOpen } = menu
  const buttonRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  const sorted = [...pillars].sort((a, b) => b.weight - a.weight)
  const earned = (pillar: Pillar) =>
    items.reduce((sum, item) => (item.pillar_id === pillar.id ? sum + item.points : sum), 0)

  return (
    <div className="dump-pillars-popover-wrap">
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

      {menu.shown && (
        <MenuCard
          state={menu}
          buttonRef={buttonRef}
          side="left"
          className="pillar-menu"
          role="region"
          aria-label={t('Active Focus Pillars')}
          aria-hidden={!open || undefined}
        >
          <button type="button" className="pillar-menu__head" title={t('Close')} onClick={() => setOpen(false)}>
            <img className="icon" src={iconPillars} alt="" />
            <span>{many(pillars.length, '{n} Pillar', '{n} Pillars')}</span>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="m2.2 6.6 2.8-2.8 2.8 2.8" />
            </svg>
          </button>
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
        </MenuCard>
      )}
    </div>
  )
}
