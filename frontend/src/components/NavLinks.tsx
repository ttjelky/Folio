import { useLayoutEffect, useRef } from 'react'

import { t, type Text } from '../lib/i18n'


export type WorkspaceTab = 'dump' | 'calendar' | 'log' | 'projects' | 'settings'

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: Text; path: string }> = [
  { id: 'dump', label: 'Dump', path: '/app' },
  { id: 'calendar', label: 'Calendar', path: '/app/calendar' },
  { id: 'log', label: 'Log', path: '/app/log' },
  { id: 'projects', label: 'Projects', path: '/app/projects' },
  { id: 'settings', label: 'Settings', path: '/app/settings' },
]

interface PillState {
  tab: WorkspaceTab
  left: string
  width: string
  backgroundColor: string
  /** Text colour of the tab the pill was on. */
  color: string
}

// Every page renders its own nav, so the pill's last state has to outlive the component.
const lastState = new Map<string, PillState>()

interface NavLinksProps {
  active: WorkspaceTab
  /** Class name prefix: also tells the desktop and the mobile bar apart. */
  linkClass: string
  className: string
  onNavigate: (path: string) => void
}

/** Workspace links with one pill that slides to the active link and takes on its colour. */
export function NavLinks({ active, linkClass, className, onNavigate }: NavLinksProps) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const pillRef = useRef<HTMLSpanElement | null>(null)

  useLayoutEffect(() => {
    const list = listRef.current
    const pill = pillRef.current
    const link = list?.querySelector<HTMLElement>(`[data-tab="${active}"]`)
    if (!list || !pill || !link) return

    const place = () => {
      pill.style.left = `${link.offsetLeft}px`
      pill.style.width = `${link.offsetWidth}px`
    }
    place()

    const from = lastState.get(linkClass)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (from && link.offsetWidth > 0 && !calm) {
      const timing = { duration: 420, easing: 'cubic-bezier(0.3, 0.9, 0.3, 1)' }
      const { left, width, backgroundColor } = from
      pill.animate([{ left, width, backgroundColor }, {}], timing)
      if (from.tab !== active) {
        const idle = list.querySelector<HTMLElement>(`[data-tab="${from.tab}"]`)
        if (idle) {
          link.animate([{ color: getComputedStyle(idle).color }, {}], timing)
          idle.animate([{ color: from.color }, {}], timing)
        }
      }
    }

    // Fonts and breakpoints change the link's size after the first render.
    const observer = new ResizeObserver(place)
    observer.observe(link)
    observer.observe(list)

    return () => {
      observer.disconnect()
      // Read mid-flight too, so a quick second click continues from where the pill is.
      const { left, width, backgroundColor } = getComputedStyle(pill)
      if (link.offsetWidth > 0) {
        const { color } = getComputedStyle(link)
        lastState.set(linkClass, { tab: active, left, width, backgroundColor, color })
      } else {
        lastState.delete(linkClass)
      }
    }
  }, [active, linkClass])

  return (
    <div ref={listRef} className={className}>
      <span ref={pillRef} className={`nav-pill nav-pill--${active}`} aria-hidden="true" />
      {NAV_ITEMS.map((item) => {
        const isActive = active === item.id
        return (
          <a
            key={item.id}
            href={item.path}
            data-tab={item.id}
            aria-current={isActive ? 'page' : undefined}
            className={`${linkClass} ${linkClass}--${item.id} ${isActive ? 'is-active' : ''}`}
            onClick={(e) => {
              e.preventDefault()
              onNavigate(item.path)
            }}
          >
            {t(item.id === 'settings' && linkClass === 'ws-mobile-nav__tab' ? 'Settings|short' : item.label)}
          </a>
        )
      })}
    </div>
  )
}
