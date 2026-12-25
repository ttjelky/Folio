import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'

import articlePhotoPreview from '../assets/figma/article-photo-preview.png'
import dotGrowth from '../assets/figma/dot-growth.svg'
import folioIcon from '../assets/brand/folio-mark.svg'
import folioMarkBare from '../assets/brand/folio-mark-bare.svg'
import glyphEngSm from '../assets/figma/glyph-eng-sm.svg'
import glyphHealthSm from '../assets/figma/glyph-health-sm.svg'
import glyphStudySm from '../assets/figma/glyph-study-sm.svg'
import type { FolioUser } from '../lib/authApi'

interface LandingPageProps {
  user: FolioUser | null
  onNavigate: (path: string) => void
}

type NavSectionId = 'how-it-works' | 'pace-math' | 'projects' | 'calendar'

interface NavSectionItem {
  id: NavSectionId
  label: string
  accent: string
  onAccent: string
}

const NAV_SECTIONS: NavSectionItem[] = [
  {
    id: 'how-it-works',
    label: 'How it works',
    accent: 'var(--nav-sun-bg)',
    onAccent: 'var(--nav-sun-ink)',
  },
  {
    id: 'pace-math',
    label: 'Pace math',
    accent: 'var(--nav-mint-bg)',
    onAccent: 'var(--nav-mint-ink)',
  },
  {
    id: 'projects',
    label: 'Projects',
    accent: 'var(--nav-lavender-bg)',
    onAccent: 'var(--nav-lavender-ink)',
  },
  {
    id: 'calendar',
    label: 'Calendar',
    accent: 'var(--nav-sky-bg)',
    onAccent: 'var(--nav-sky-ink)',
  },
]

const SECTION_IDS: NavSectionId[] = NAV_SECTIONS.map((section) => section.id)

function isNavSectionId(value: string): value is NavSectionId {
  return (SECTION_IDS as string[]).includes(value)
}

function sectionAccentStyle(accent: string, onAccent: string): CSSProperties {
  return {
    '--accent': accent,
    '--on-accent': onAccent,
  } as CSSProperties
}

export default function LandingPage({ user, onNavigate }: LandingPageProps) {
  const [activeSection, setActiveSection] = useState<NavSectionId | null>(() => {
    const initialHash = window.location.hash.replace(/^#/, '')
    return isNavSectionId(initialHash) ? initialHash : null
  })

  const navRef = useRef<HTMLElement | null>(null)
  const indicatorRef = useRef<HTMLSpanElement | null>(null)

  // Portfolio-style sliding pill indicator & per-section accent tinting
  useEffect(() => {
    const nav = navRef.current
    const indicator = indicatorRef.current
    if (!nav || !indicator) return undefined

    const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('[data-nav-link]'))
    const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-section]'))

    const moveTo = (link: HTMLAnchorElement | undefined) => {
      links.forEach((l) => l.classList.toggle('is-active', l === link))
      nav.classList.toggle('has-active', Boolean(link))
      if (link) {
        indicator.style.width = `${link.offsetWidth}px`
        indicator.style.transform = `translateX(${link.offsetLeft}px)`
      }
      const nextId = link?.dataset.navLink
      setActiveSection(nextId && isNavSectionId(nextId) ? nextId : null)
    }

    let ticking = false
    const update = () => {
      ticking = false
      const probe = window.innerHeight * 0.45
      // Active section is the one crossing the 45% viewport probe line
      let current = sections.find((s) => {
        const r = s.getBoundingClientRect()
        return r.top <= probe && r.bottom > probe
      })

      // If user scrolled to the very bottom, keep the last section active
      if (
        !current &&
        window.scrollY > 120 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 40
      ) {
        current = sections[sections.length - 1]
      }

      const activeLink = links.find(
        (l) => l.dataset.navLink === current?.id && getComputedStyle(l).display !== 'none',
      )
      moveTo(activeLink)

      if (current) {
        const cs = getComputedStyle(current)
        nav.style.setProperty('--nav-accent', cs.getPropertyValue('--accent').trim() || '#f3f2ee')
        nav.style.setProperty(
          '--nav-on-accent',
          cs.getPropertyValue('--on-accent').trim() || '#0b0b0b',
        )
      }
    }

    const onScroll = () => {
      if (!ticking) {
        ticking = true
        window.requestAnimationFrame(update)
      }
    }

    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    document.fonts?.ready.then(update)
    const rafId = window.requestAnimationFrame(update)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  // Reveal animations for scroll sections
  useEffect(() => {
    const revealEls = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (revealEls.length === 0) return undefined

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReducedMotion || typeof IntersectionObserver === 'undefined') {
      revealEls.forEach((el) => el.classList.add('is-revealed'))
      return undefined
    }

    const revealObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed')
            revealObserver.unobserve(entry.target)
          }
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.05 },
    )

    revealEls.forEach((el) => revealObserver.observe(el))
    return () => revealObserver.disconnect()
  }, [])

  const scrollToSection = useCallback((sectionId: NavSectionId) => {
    const el = document.getElementById(sectionId)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      el.focus({ preventScroll: true })
      window.history.replaceState(null, '', `#${sectionId}`)
    }
  }, [])

  const scrollToTop = useCallback(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', '/')
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  return (
    <div className="landing-page" id="top" data-node-id="62:92">
      {/* Floating pill navbar — top on desktop, bottom on mobile */}
      <nav className="folio-nav" aria-label="Primary" ref={navRef} data-node-id="63:92">
        <span className="folio-nav__indicator" aria-hidden="true" ref={indicatorRef} />
        <a
          href={user ? '/app' : '#top'}
          className="folio-nav__mark"
          aria-label={user ? 'Folio — open Dump' : 'Folio — back to top'}
          data-node-id="63:93"
          onClick={(e) => {
            e.preventDefault()
            if (user) onNavigate('/app')
            else scrollToTop()
          }}
        >
          <img src={folioMarkBare} alt="" width={18} height={18} />
        </a>

        {NAV_SECTIONS.map((section) => {
          const isActive = activeSection === section.id
          return (
            <a
              key={section.id}
              href={`#${section.id}`}
              className={`folio-nav__link ${isActive ? 'is-active' : ''}`}
              data-nav-link={section.id}
              aria-current={isActive ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault()
                scrollToSection(section.id)
              }}
            >
              {section.label}
            </a>
          )
        })}

        <a
          href={user ? '/app' : '/login'}
          className="folio-nav__link folio-nav__link--wide"
          onClick={(e) => {
            e.preventDefault()
            onNavigate(user ? '/app' : '/login')
          }}
        >
          {user ? user.first_name || 'Workspace' : 'Sign in'}
        </a>

        <a
          href={user ? '/app' : '/register'}
          className="folio-nav__action"
          data-node-id="63:110"
          onClick={(e) => {
            e.preventDefault()
            onNavigate(user ? '/app' : '/register')
          }}
        >
          {user ? 'OPEN' : 'START'}
        </a>
      </nav>

      <main className="landing-main">
        {/* ================================================================
            HERO — Editorial Opening & Live Brain-Dump Showcase
           ================================================================ */}
        <section className="landing-hero" data-node-id="62:109">
          <div className="hero-meta-bar animate-hero-1">
            <span className="eyebrow-mono">FOLIO · RETROSPECTIVE EXECUTION LOG</span>
            <span className="eyebrow-mono">CALM 7-DAY PACE · GOOGLE CALENDAR SYNC</span>
          </div>

          <div className="hero-editorial-head animate-hero-1">
            <h1 className="landing-hero-title" data-node-id="62:113">
              <span className="hero-title-strong">Stop planning tomorrow.</span>{' '}
              <span className="hero-title-muted">Log what you actually did.</span>
            </h1>
          </div>

          <div className="hero-editorial-grid animate-hero-2">
            <p className="hero-lead-col" data-node-id="62:114">
              Write a 60-second evening brain-dump. Folio organizes it into a readable journal
              article and a structured accomplishment checklist.
            </p>
            <p className="hero-lead-col">
              Weighted points show whether today was stronger than yesterday and this week stronger
              than the last. No streak guilt, and every day can go to Google Calendar.
            </p>
            <div className="hero-cta-col" data-node-id="62:115">
              <a
                href={user ? '/app' : '/register'}
                className="btn-primary-dark"
                onClick={(e) => {
                  e.preventDefault()
                  onNavigate(user ? '/app' : '/register')
                }}
              >
                <span>{user ? 'Open your Folio' : 'Start writing free'}</span>
                <span className="cta-arrow" aria-hidden="true">
                  →
                </span>
              </a>
              <a
                href="#how-it-works"
                className="btn-secondary-outline"
                onClick={(e) => {
                  e.preventDefault()
                  scrollToSection('how-it-works')
                }}
              >
                See how it works
              </a>
            </div>
          </div>

          <div className="hero-stage-backdrop animate-hero-4">
            <div className="hero-showcase-card" data-node-id="62:120">
              <div className="showcase-panel showcase-panel--raw" data-node-id="62:121">
                <div className="showcase-raw-body">
                  <p className="eyebrow-mono">01 · EVENING BRAIN-DUMP (60 SEC)</p>
                  <p className="showcase-raw-quote">
                    “Shipped the DRF serializer tests for DailyLog and caught two edge cases on the
                    rolling baseline. Also knocked out 35 NMT math problems without checking
                    answers, then ran 5km right before the rain started.”
                  </p>
                </div>
                <div className="showcase-raw-footer">
                  <span className="meta-mono">35 words · Natural language</span>
                  <button
                    type="button"
                    className="pill-sun-action"
                    onClick={() => onNavigate(user ? '/app' : '/register')}
                  >
                    <span>✦ Parse &amp; Organize</span>
                    <span className="cta-arrow" aria-hidden="true">
                      →
                    </span>
                  </button>
                </div>
              </div>

              <div className="showcase-panel showcase-panel--structured" data-node-id="62:129">
                <div className="showcase-structured-header">
                  <p className="eyebrow-mono">02 · STRUCTURED JOURNAL &amp; CALENDAR SYNC</p>
                  <span className="growth-pill">
                    <span className="asset-box asset-box--6" aria-hidden="true">
                      <img src={dotGrowth} alt="" />
                    </span>
                    <span>17.5 pts · +16.7% vs yesterday</span>
                  </span>
                </div>

                <h2 className="showcase-entry-title">Tests Before Rain</h2>

                <div className="showcase-task-list">
                  <div className="showcase-task-row">
                    <span className="showcase-task-text">
                      Shipped DRF serializer tests for DailyLog
                    </span>
                    <div className="showcase-task-meta">
                      <span className="pillar-pill pillar-pill--eng pillar-pill--sm">
                        <span className="asset-box asset-box--6" aria-hidden="true">
                          <img src={glyphEngSm} alt="" />
                        </span>
                        <span>Engineering 2.0x</span>
                      </span>
                      <span className="task-pts">10.0 pts</span>
                    </div>
                  </div>

                  <div className="showcase-task-row">
                    <span className="showcase-task-text">Solved 35 NMT mathematics problems</span>
                    <div className="showcase-task-meta">
                      <span className="pillar-pill pillar-pill--study pillar-pill--sm">
                        <span className="asset-box asset-box--6" aria-hidden="true">
                          <img src={glyphStudySm} alt="" />
                        </span>
                        <span>Study 1.5x</span>
                      </span>
                      <span className="task-pts">4.5 pts</span>
                    </div>
                  </div>

                  <div className="showcase-task-row">
                    <span className="showcase-task-text">5km evening run before the rain</span>
                    <div className="showcase-task-meta">
                      <span className="pillar-pill pillar-pill--health pillar-pill--sm">
                        <span className="asset-box asset-box--6" aria-hidden="true">
                          <img src={glyphHealthSm} alt="" />
                        </span>
                        <span>Health 1.0x</span>
                      </span>
                      <span className="task-pts">3.0 pts</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================
            01 · HOW IT WORKS (matches navbar #1 — sun)
           ================================================================ */}
        <section
          id="how-it-works"
          tabIndex={-1}
          data-section=""
          style={sectionAccentStyle(NAV_SECTIONS[0].accent, NAV_SECTIONS[0].onAccent)}
          className="chapter-section reveal-block"
          data-reveal=""
          data-node-id="62:161"
        >
          <div className="chapter-header">
            <div className="chapter-title-wrap">
              <span className="chapter-index chapter-index--sun">01 / 04</span>
              <h2 className="chapter-display-title">How it works</h2>
            </div>
            <p className="chapter-summary">
              The inverse of a to-do list. Capture raw notes at the end of the day and let Folio
              turn them into an archive you’ll actually want to reread.
            </p>
          </div>

          <div className="how-grid">
            <article className="how-card reveal-stagger-1" data-node-id="62:164">
              <div className="how-card-top">
                <span className="how-step-num">01</span>
                <span className="meta-mono">CAPTURE</span>
              </div>
              <h3 className="how-card-title">Dump or write freely</h3>
              <p className="how-card-copy">
                End your day with an unstructured 60-second brain-dump — or switch to the
                full-screen manual editor with subtopics, pull-quotes, and inline photos.
              </p>
            </article>

            <article className="how-card reveal-stagger-2" data-node-id="62:168">
              <div className="how-card-top">
                <span className="how-step-num">02</span>
                <span className="meta-mono">SYNTHESIZE</span>
              </div>
              <h3 className="how-card-title">Article + accomplishment list</h3>
              <p className="how-card-copy">
                AI crafts a short Day Title, edits your notes into a calm journal narrative, and
                extracts grouped accomplishments (max 12/day) mapped to your Focus Pillars.
              </p>
            </article>

            <article className="how-card reveal-stagger-3" data-node-id="62:172">
              <div className="how-card-top">
                <span className="how-step-num">03</span>
                <span className="meta-mono">COMPARE</span>
              </div>
              <h3 className="how-card-title">Score &amp; stamp to Calendar</h3>
              <p className="how-card-copy">
                Folio scores your day, shows how it compares with yesterday, then syncs the title
                and summary to a dedicated Google Calendar.
              </p>
            </article>
          </div>

          <div className="chapter-stage">
            <article className="editorial-feature-card" data-node-id="62:234">
              <div className="editorial-feature-copy">
                <p className="bento-eyebrow bento-eyebrow--study">TIMELESS JOURNAL ENTRIES</p>
                <h3 className="stage-card-title">Entries you’ll actually want to reread.</h3>
                <p className="stage-card-copy">
                  Switch seamlessly between AI-structured recaps and manual rich articles with
                  subtopics, pull-quotes, and inline photos. Your raw brain-dump stays preserved
                  right beside the finished entry.
                </p>
                <div className="editorial-meta-strip">
                  <div className="spec-item">
                    <span className="spec-label">MODES</span>
                    <span className="spec-value">AI Dump &amp; Manual Rich Text</span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">MEDIA</span>
                    <span className="spec-value">Inline photos &amp; pull-quotes</span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">ARCHIVE</span>
                    <span className="spec-value">Full searchable Log history</span>
                  </div>
                </div>
              </div>

              <div className="editorial-feature-photo" data-node-id="62:239">
                <img
                  src={articlePhotoPreview}
                  alt="Red tulips in a glass jar on a dark desk, illustrating inline journal photos"
                />
              </div>
            </article>
          </div>
        </section>

        {/* ================================================================
            02 · PACE MATH (matches navbar #2 — mint)
           ================================================================ */}
        <section
          id="pace-math"
          tabIndex={-1}
          data-section=""
          style={sectionAccentStyle(NAV_SECTIONS[1].accent, NAV_SECTIONS[1].onAccent)}
          className="chapter-section reveal-block"
          data-reveal=""
          data-node-id="62:222"
        >
          <div className="chapter-header">
            <div className="chapter-title-wrap">
              <span className="chapter-index chapter-index--mint">02 / 04</span>
              <h2 className="chapter-display-title">Pace math</h2>
            </div>
            <p className="chapter-summary">
              Built for sustainable momentum — no guilt, no streak anxiety. Deterministic scoring
              weights what matters and ignores rest or sick days.
            </p>
          </div>

          <div className="chapter-stage">
            <div className="pace-stage-grid">
              <article className="pace-primary-card">
                <div className="pace-card-head">
                  <p className="bento-eyebrow bento-eyebrow--growth">
                    NO GUILT · NO STREAK ANXIETY
                  </p>
                  <h3 className="stage-card-title">Compared only with yourself.</h3>
                  <p className="stage-card-copy">
                    Each day is compared with the one before it, each week with the week before. After
                    7 days Folio also knows your usual level. Rest and sick days are skipped, so
                    recovery never counts against you.
                  </p>
                </div>

                <div className="pace-states-row">
                  <span className="pace-state-pill pace-state-pill--above">
                    <span className="pace-dot pace-dot--above" aria-hidden="true" />
                    Above usual
                  </span>
                  <span className="pace-state-pill">
                    <span className="pace-dot pace-dot--steady" aria-hidden="true" />
                    Steady pace
                  </span>
                  <span className="pace-state-pill">
                    <span className="pace-dot pace-dot--light" aria-hidden="true" />
                    Lighter day
                  </span>
                </div>

                <div className="pace-spec-strip">
                  <div className="spec-item">
                    <span className="spec-label">DAY</span>
                    <span className="spec-value">Against your previous day</span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">WEEK</span>
                    <span className="spec-value">Average per day vs last week</span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">PROTECTION</span>
                    <span className="spec-value">Rest &amp; sick excluded</span>
                  </div>
                </div>
              </article>

              <aside className="pace-breakdown-card" aria-label="Example weighted score breakdown">
                <div className="pace-breakdown-top">
                  <span className="eyebrow-mono">WEIGHTED PILLAR FORMULA</span>
                  <span className="growth-pill">
                    <span className="asset-box asset-box--6" aria-hidden="true">
                      <img src={dotGrowth} alt="" />
                    </span>
                    <span>17.5 pts · +16.7%</span>
                  </span>
                </div>

                <div className="pillar-weight-list">
                  <div className="pillar-weight-row">
                    <span className="pillar-pill pillar-pill--eng">
                      <span className="asset-box asset-box--6" aria-hidden="true">
                        <img src={glyphEngSm} alt="" />
                      </span>
                      <span>Engineering</span>
                    </span>
                    <span className="pillar-weight-calc">5 × 2.0x</span>
                    <span className="task-pts">10.0 pts</span>
                  </div>

                  <div className="pillar-weight-row">
                    <span className="pillar-pill pillar-pill--study">
                      <span className="asset-box asset-box--6" aria-hidden="true">
                        <img src={glyphStudySm} alt="" />
                      </span>
                      <span>Study</span>
                    </span>
                    <span className="pillar-weight-calc">3 × 1.5x</span>
                    <span className="task-pts">4.5 pts</span>
                  </div>

                  <div className="pillar-weight-row">
                    <span className="pillar-pill pillar-pill--health">
                      <span className="asset-box asset-box--6" aria-hidden="true">
                        <img src={glyphHealthSm} alt="" />
                      </span>
                      <span>Health</span>
                    </span>
                    <span className="pillar-weight-calc">3 × 1.0x</span>
                    <span className="task-pts">3.0 pts</span>
                  </div>
                </div>

                <div className="pace-formula-bar">
                  <span className="meta-mono">Yesterday: 15.0 pts</span>
                  <span className="pace-formula-value">+2.5 pts → Stronger day</span>
                </div>
              </aside>
            </div>
          </div>
        </section>

        {/* ================================================================
            03 · PROJECTS (matches navbar #3 — lavender)
           ================================================================ */}
        <section
          id="projects"
          tabIndex={-1}
          data-section=""
          style={sectionAccentStyle(NAV_SECTIONS[2].accent, NAV_SECTIONS[2].onAccent)}
          className="chapter-section reveal-block"
          data-reveal=""
          data-node-id="62:207"
        >
          <div className="chapter-header">
            <div className="chapter-title-wrap">
              <span className="chapter-index chapter-index--lavender">03 / 04</span>
              <h2 className="chapter-display-title">Projects</h2>
            </div>
            <p className="chapter-summary">
              Patch notes for your own work. Track the life of every project with game-dev style
              changelogs — independent from your daily dumps.
            </p>
          </div>

          <div className="chapter-stage">
            <div className="projects-stage-card">
              <div className="projects-stage-header">
                <div className="projects-stage-intro">
                  <p className="bento-eyebrow bento-eyebrow--eng">PROJECTS &amp; DEVLOGS</p>
                  <h3 className="stage-card-title">
                    Two ways to ship a devlog: brain-dump or direct Markdown.
                  </h3>
                  <p className="stage-card-copy">
                    Paste rough notes and let AI organize them into Added / Improved / Fixed
                    sections — or write structured release notes directly with headings and lists.
                  </p>
                </div>

                <div className="projects-mode-pills">
                  <span className="mode-badge mode-badge--active">✦ AI Brain-dump → Changelog</span>
                  <span className="mode-badge">Manual Markdown editor</span>
                </div>
              </div>

              <div className="changelog-timeline">
                <div className="project-changelog-snippet">
                  <div className="changelog-snippet-top">
                    <span className="version-badge">v0.4.2</span>
                    <span className="changelog-snippet-title">
                      Calendar Heatmap &amp; Serializer Hardening
                    </span>
                    <span className="meta-mono changelog-date">Dec 11 · 4 min read</span>
                  </div>
                  <div className="changelog-entries-list">
                    <div className="changelog-snippet-bottom">
                      <span className="added-badge">ADDED</span>
                      <span className="changelog-snippet-detail">
                        Heatmap cells, weekly sparklines &amp; shape glyphs for Focus Pillars
                      </span>
                    </div>
                    <div className="changelog-snippet-bottom">
                      <span className="fixed-badge">FIXED</span>
                      <span className="changelog-snippet-detail">
                        Rolling baseline edge cases when marking consecutive rest days
                      </span>
                    </div>
                  </div>
                </div>

                <div className="project-changelog-snippet project-changelog-snippet--muted">
                  <div className="changelog-snippet-top">
                    <span className="version-badge">v0.4.1</span>
                    <span className="changelog-snippet-title">
                      Structured LLM Output &amp; Day Titles
                    </span>
                    <span className="meta-mono changelog-date">Dec 06 · 3 min read</span>
                  </div>
                  <div className="changelog-entries-list">
                    <div className="changelog-snippet-bottom">
                      <span className="added-badge">ADDED</span>
                      <span className="changelog-snippet-detail">
                        Short AI-generated Day Titles synced directly to Calendar &amp; Log views
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================
            04 · CALENDAR (matches navbar #4 — sky)
           ================================================================ */}
        <section
          id="calendar"
          tabIndex={-1}
          data-section=""
          style={sectionAccentStyle(NAV_SECTIONS[3].accent, NAV_SECTIONS[3].onAccent)}
          className="chapter-section reveal-block"
          data-reveal=""
          data-node-id="62:181"
        >
          <div className="chapter-header">
            <div className="chapter-title-wrap">
              <span className="chapter-index chapter-index--sky">04 / 04</span>
              <h2 className="chapter-display-title">Calendar</h2>
            </div>
            <p className="chapter-summary">
              Read your entire month in one glance. Connect Google Calendar to keep every entry
              in a separate calendar of its own, and open any day as a full article.
            </p>
          </div>

          <div className="chapter-stage">
            <div className="calendar-stage-card">
              <div className="calendar-stage-top">
                <div>
                  <p className="bento-eyebrow bento-eyebrow--sky">
                    GOOGLE CALENDAR SYNC · HEATMAP VIEW
                  </p>
                  <h3 className="stage-card-title">Turn your calendar into proof of momentum.</h3>
                </div>
                <div className="calendar-week-rollup">
                  <span className="meta-mono">WEEK 50 ROLLUP</span>
                  <span className="growth-pill">
                    <span className="asset-box asset-box--6" aria-hidden="true">
                      <img src={dotGrowth} alt="" />
                    </span>
                    <span>15.4 pts/day · +10.0% vs last week</span>
                  </span>
                </div>
              </div>

              <div className="calendar-preview-strip">
                <div className="cal-day-card cal-day-card--high">
                  <div className="cal-day-top">
                    <span className="cal-day-num">8</span>
                    <span className="cal-day-pts">21.0 pts</span>
                  </div>
                  <p className="cal-day-title">LLM Parser Deep Dive</p>
                </div>

                <div className="cal-day-card cal-day-card--light">
                  <div className="cal-day-top">
                    <span className="cal-day-num">9</span>
                    <span className="cal-day-pts">8.0 pts</span>
                  </div>
                  <p className="cal-day-title">Quiet Reading &amp; Walk</p>
                </div>

                <div className="cal-day-card cal-day-card--med">
                  <div className="cal-day-top">
                    <span className="cal-day-num">10</span>
                    <span className="cal-day-pts">15.0 pts</span>
                  </div>
                  <p className="cal-day-title">Strict JSON Output</p>
                </div>

                <div className="cal-day-card cal-day-card--med cal-day-card--selected">
                  <div className="cal-day-top">
                    <span className="cal-day-num">11</span>
                    <span className="cal-day-pts">17.5 pts</span>
                  </div>
                  <p className="cal-day-title">Tests Before Rain</p>
                </div>

                <button
                  type="button"
                  className="cal-day-card cal-day-card--today"
                  onClick={() => onNavigate(user ? '/app' : '/register')}
                >
                  <div className="cal-day-top">
                    <span className="cal-day-num">12</span>
                    <span className="cal-day-today-label">TODAY</span>
                  </div>
                  <p className="cal-day-title">Log today →</p>
                </button>
              </div>

              <div className="calendar-spec-strip">
                <div className="spec-item">
                  <span className="spec-label">SYNC TARGET</span>
                  <span className="spec-value">Dedicated secondary Google Calendar</span>
                </div>
                <div className="spec-item">
                  <span className="spec-label">EACH DAY CELL</span>
                  <span className="spec-value">Day title &amp; daily points</span>
                </div>
                <div className="spec-item">
                  <span className="spec-label">NAVIGATION</span>
                  <span className="spec-value">Any day opens its full article</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================
            FINAL CTA BANNER
           ================================================================ */}
        <section
          className="final-cta-banner reveal-block"
          data-reveal=""
          data-node-id="62:240"
        >
          <span className="final-cta-eyebrow">READY IN 30 SECONDS</span>
          <h2 className="final-cta-title">Your calendar should remember what you built.</h2>
          <p className="final-cta-subtitle">
            Set up your Focus Pillars in 30 seconds and write your first evening dump tonight.
          </p>
          <a
            href={user ? '/app' : '/register'}
            className="btn-sun-large"
            onClick={(e) => {
              e.preventDefault()
              onNavigate(user ? '/app' : '/register')
            }}
          >
            <span>{user ? 'Open your Folio' : 'Create your Folio free'}</span>
            <span className="cta-arrow" aria-hidden="true">
              →
            </span>
          </a>
        </section>
      </main>

      <footer className="landing-footer" data-node-id="62:245">
        <div className="landing-footer-left">
          <a
            href="#top"
            className="brand-mark"
            onClick={(e) => {
              e.preventDefault()
              scrollToTop()
            }}
          >
            <span className="asset-box asset-box--28" aria-hidden="true">
              <img src={folioIcon} alt="" />
            </span>
            <span className="brand-mark-text">Folio</span>
          </a>
          <span className="landing-footer-tagline">A quiet retrospective execution log.</span>
        </div>

        <nav className="landing-footer-nav" aria-label="Footer sections">
          {NAV_SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="landing-footer-link"
              onClick={(e) => {
                e.preventDefault()
                scrollToSection(section.id)
              }}
            >
              {section.label}
            </a>
          ))}
          <span className="landing-footer-copy">© 2026 Folio</span>
        </nav>
      </footer>
    </div>
  )
}
