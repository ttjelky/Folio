import glyphEng6 from '../assets/figma/glyph-eng-6.svg'
import glyphEng65 from '../assets/figma/glyph-eng-6-5.svg'
import glyphEng7 from '../assets/figma/glyph-eng-7.svg'
import glyphEng11 from '../assets/figma/glyph-eng-11.svg'
import glyphHealth6 from '../assets/figma/glyph-health-6.svg'
import glyphHealth65 from '../assets/figma/glyph-health-6-5.svg'
import glyphHealth7 from '../assets/figma/glyph-health-7.svg'
import glyphHealth11 from '../assets/figma/glyph-health-11.svg'
import glyphStudy6 from '../assets/figma/glyph-study-6.svg'
import glyphStudy65 from '../assets/figma/glyph-study-6-5.svg'
import glyphStudy7 from '../assets/figma/glyph-study-7.svg'
import glyphStudy11 from '../assets/figma/glyph-study-11.svg'
import logoFolioMark from '../assets/brand/folio-mark-bare.svg'
import type { PillarTheme } from '../lib/folioApi'
import { t, times } from '../lib/i18n'
import { NavLinks, type WorkspaceTab } from './NavLinks'

interface WorkspaceNavProps {
  active: WorkspaceTab
  onNavigate: (path: string) => void
  className?: string
}

export function WorkspaceNav({ active, onNavigate, className = '' }: WorkspaceNavProps) {
  return (
    <>
      <header className={`ws-top-nav-wrap ${className}`.trim()}>
        <nav className="ws-top-nav" aria-label={t('Workspace')} data-node-id="13:137">
          <a
            href="/app"
            className="ws-top-nav__brand"
            onClick={(e) => {
              e.preventDefault()
              onNavigate('/app')
            }}
          >
            <span className="asset-box asset-box--18" aria-hidden="true">
              <img src={logoFolioMark} alt="" />
            </span>
            <span className="ws-top-nav__brand-text">Folio</span>
          </a>

          <span className="ws-top-nav__divider" aria-hidden="true" />

          <NavLinks
            active={active}
            linkClass="ws-top-nav__link"
            className="ws-top-nav__links"
            onNavigate={onNavigate}
          />
        </nav>
      </header>

      <nav className="ws-mobile-nav" aria-label={t('Mobile workspace')} data-node-id="46:93">
        <NavLinks
          active={active}
          linkClass="ws-mobile-nav__tab"
          className="ws-mobile-nav__links"
          onNavigate={onNavigate}
        />
      </nav>
    </>
  )
}

export function getPillarGlyphSrc(
  theme: PillarTheme | string,
  size: '6' | '6.5' | '7' | '11' = '6.5',
): string {
  const normalized = theme === 'study' ? 'study' : theme === 'health' ? 'health' : 'eng'
  if (size === '6') {
    return normalized === 'study' ? glyphStudy6 : normalized === 'health' ? glyphHealth6 : glyphEng6
  }
  if (size === '7') {
    return normalized === 'study' ? glyphStudy7 : normalized === 'health' ? glyphHealth7 : glyphEng7
  }
  if (size === '11') {
    return normalized === 'study'
      ? glyphStudy11
      : normalized === 'health'
        ? glyphHealth11
        : glyphEng11
  }
  return normalized === 'study'
    ? glyphStudy65
    : normalized === 'health'
      ? glyphHealth65
      : glyphEng65
}

interface PillarChipProps {
  name: string
  weight?: number
  theme: PillarTheme | string
  size?: 'xs' | 'sm' | 'md'
  shortName?: boolean
  onClick?: () => void
  title?: string
}

export function PillarChip({
  name,
  weight,
  theme,
  size = 'sm',
  shortName = false,
  onClick,
  title,
}: PillarChipProps) {
  const glyphSize = size === 'xs' ? '6' : size === 'md' ? '7' : '6.5'
  const boxClass =
    glyphSize === '6'
      ? 'asset-box--6'
      : glyphSize === '7'
        ? 'asset-box--7'
        : 'asset-box--6-5'
  const displayLabel = shortName && name === 'Engineering' ? 'Eng' : name
  const weightSuffix = typeof weight === 'number' && (
    <span className="pillar-weight"> {times(weight)}</span>
  )

  if (onClick) {
    return (
      <button
        type="button"
        className={`ws-pillar-chip ws-pillar-chip--${theme} ws-pillar-chip--${size} ws-pillar-chip--interactive`}
        onClick={onClick}
        title={title}
      >
        <span className={`asset-box ${boxClass}`} aria-hidden="true">
          <img className="icon" src={getPillarGlyphSrc(theme, glyphSize)} alt="" />
        </span>
        <span>
          {displayLabel}
          {weightSuffix}
        </span>
      </button>
    )
  }

  return (
    <span className={`ws-pillar-chip ws-pillar-chip--${theme} ws-pillar-chip--${size}`}>
      <span className={`asset-box ${boxClass}`} aria-hidden="true">
        <img className="icon" src={getPillarGlyphSrc(theme, glyphSize)} alt="" />
      </span>
      <span>
        {displayLabel}
        {weightSuffix}
      </span>
    </span>
  )
}
