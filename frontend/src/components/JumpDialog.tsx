import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'

import iconSearch from '../assets/figma/icon-search.svg'
import { formatDate, writingDay } from '../lib/dates'
import { findAnything } from '../lib/folioApi'
import { t, type Text } from '../lib/i18n'
import { JUMP } from '../lib/jump'
import { opensElsewhere } from '../lib/links'
import { findNav } from '../lib/navIsland'
import { readDate } from '../lib/readDate'
import { SETTINGS_SECTIONS } from '../lib/settingsSections'
import { isMod, isPlain, MOD, useShortcut } from '../lib/shortcuts'
import { isDark, setTheme } from '../lib/theme'
import { Highlight } from './Highlight'
import { Modal } from './Modal'
import { NavSearch } from './NavSearch'

interface Row {
  id: string
  group: Text
  label: ReactNode
  /** At the end of the row. */
  aside?: string
  /** A line under it. */
  more?: ReactNode
  /** A page: it may also open in another tab. */
  path?: string
  run?: () => void
}

const PAGES: Array<{ label: Text; path: string }> = [
  { label: 'Dump', path: '/app' },
  { label: 'Calendar', path: '/app/calendar' },
  { label: 'Log', path: '/app/log' },
  { label: 'Projects', path: '/app/projects' },
  { label: 'Settings', path: '/app/settings' },
]

const KEYS: Array<{ title: Text; keys: Array<[keys: string[], does: Text]> }> = [
  {
    title: 'Everywhere',
    keys: [
      [[MOD, 'K'], 'Quick search'],
      [[MOD, '/'], 'This list'],
      [['Esc'], 'Close, or stop the AI'],
    ],
  },
  {
    title: 'Dump',
    keys: [
      [[MOD, 'Enter'], 'Send the notes'],
      [[MOD, 'S'], 'Keep as a note'],
    ],
  },
  {
    title: 'Article',
    keys: [[['←', '→'], 'Earlier and later day']],
  },
  {
    title: 'Log',
    keys: [
      [['/'], 'Search'],
      [['?', 'Enter'], 'Ask, when the text ends with a question mark'],
    ],
  },
]

/** What the server found, and for which words. */
type Found = Awaited<ReturnType<typeof findAnything>> & { words: string }
const NOTHING: Found = { words: '', days: [], projects: [] }

const fullDate = (iso: string) =>
  formatDate(iso, { month: 'short', day: 'numeric', year: 'numeric' })

interface JumpDialogProps {
  onNavigate: (path: string) => void
  onSearchLog: (words: string) => void
  /** On Dump every plain key is the beginning of a note. */
  keysAreText: boolean
}

/** The quick search for a day, a project, a page or an action, and the list of shortcuts. */
export function JumpDialog({ onNavigate, onSearchLog, keysAreText }: JumpDialogProps) {
  const [shown, setShown] = useState<'closed' | 'jump' | 'keys'>('closed')
  /** What the card shows while it folds away. */
  const [view, setView] = useState<'jump' | 'keys'>('jump')
  /** The navigation opens into the search; where there is none, as on a phone, it is a card. */
  const [inNav, setInNav] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found>(NOTHING)
  const [activeId, setActiveId] = useState('')
  /** Enter was pressed before the server answered: the best row is opened when it does. */
  const isWaiting = useRef(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const isOpen = shown !== 'closed'

  const open = (what: 'jump' | 'keys') => {
    if (what === 'jump' && !isOpen) {
      setQuery('')
      setActiveId('')
      setInNav(findNav() !== null)
    }
    setView(what)
    setShown(what)
  }
  const close = () => {
    isWaiting.current = false
    setShown('closed')
  }

  useShortcut((e) => {
    const wantsKeys = isMod(e, 'Slash') || (e.key === '?' && isPlain(e) && !keysAreText)
    if (!wantsKeys && !isMod(e, 'KeyK')) return false
    open(wantsKeys ? 'keys' : 'jump')
    return true
  })

  useEffect(() => {
    const onJump = () => {
      setQuery('')
      setActiveId('')
      setInNav(findNav() !== null)
      setView('jump')
      setShown('jump')
    }
    window.addEventListener(JUMP, onJump)
    return () => window.removeEventListener(JUMP, onJump)
  }, [])

  const words = query.trim()
  useEffect(() => {
    if (shown !== 'jump') return
    const controller = new AbortController()
    const timer = window.setTimeout(
      () =>
        findAnything(words, controller.signal)
          .then((res) => setFound({ ...res, words }))
          // Pages and actions are still there without a connection.
          .catch(() => !controller.signal.aborted && setFound({ ...NOTHING, words })),
      words ? 140 : 0,
    )
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [shown, words])

  const isFresh = found.words === words
  // The rows are still seen while the navigation folds back.
  const rows = isOpen || inNav ? collectRows() : []
  const active = rows.find((row) => row.id === activeId) ?? rows[0]

  const openBest = useEffectEvent(() => {
    if (isWaiting.current && isFresh && active) choose(active, false)
  })
  useEffect(() => openBest(), [found])

  function collectRows(): Row[] {
    const wanted = words.toLowerCase().split(/\s+/)
    const fits = (label: string) => wanted.every((word) => label.toLowerCase().includes(word))
    const day = readDate(words)
    // Until the answer is here, what was found for the letters before stays only where it still fits.
    const stillFits = (text: string) => isFresh || text.toLowerCase().includes(words.toLowerCase())
    const actions: Array<{ id: string; label: string; path?: string; run?: () => void; aside?: string }> = [
      { id: 'write', label: t('Write about today'), path: '/app' },
      { id: 'editor', label: t('Write an article by hand'), path: `/app/editor?date=${writingDay()}` },
      isDark()
        ? { id: 'light', label: t('Turn on the light theme'), run: () => setTheme('light') }
        : { id: 'dark', label: t('Turn on the dark theme'), run: () => setTheme('dark') },
      { id: 'keys', label: t('Keyboard shortcuts'), run: () => open('keys'), aside: `${MOD} /` },
    ]
    const pages = [
      ...PAGES.map(({ label, path }) => ({ label: t(label), path })),
      ...SETTINGS_SECTIONS.map(({ id, title }) => ({
        label: `${t('Settings')}: ${t(title)}`,
        path: `/app/settings?section=${id}`,
      })),
    ]
    const days: Row[] = found.days.filter((log) => stillFits(`${log.day_title}\n${log.found?.text ?? ''}`)).map((log) => ({
      id: `day-${log.id}`,
      group: words ? 'Days' : 'Latest days',
      label: <Highlight text={log.day_title || t('Evening Entry')} words={words} />,
      aside: fullDate(log.date),
      more: log.found && <Highlight text={log.found.text} words={words} />,
      path: `/app/articles/${log.id}`,
    }))
    const projects: Row[] = found.projects.filter((project) => stillFits(project.name)).map((project) => ({
      id: `project-${project.id}`,
      group: 'Projects',
      label: (
        <>
          <span className={`jump-dot proj-monogram--${project.color_theme}`} aria-hidden="true" />
          <Highlight text={project.name} words={words} />
        </>
      ),
      path: `/app/projects?project=${project.id}`,
    }))
    const does: Row[] = actions
      .filter((action) => fits(action.label))
      .map((action) => ({ ...action, id: `do-${action.id}`, group: 'Actions' }))
    if (!words) return [...days, ...projects, ...does]
    return [
      ...(day
        ? [{ id: 'date', group: 'Days' as const, label: t('Open {date}', { date: fullDate(day) }), path: `/app?date=${day}` }]
        : []),
      ...pages
        .filter((page) => fits(page.label))
        .slice(0, 5)
        .map((page): Row => ({ id: page.path, group: 'Pages', label: page.label, path: page.path })),
      ...does,
      ...projects,
      ...days,
      {
        id: 'search',
        group: 'Log',
        label: words.endsWith('?') ? t('Ask the Log: {words}', { words }) : t('Search the Log: {words}', { words }),
        run: () => onSearchLog(words),
      },
    ]
  }

  function choose(row: Row, elsewhere: boolean) {
    isWaiting.current = false
    if (row.path && elsewhere) {
      window.open(row.path, '_blank', 'noopener')
      return
    }
    if (row.id !== 'do-keys') close()
    if (row.path) onNavigate(row.path)
    else row.run?.()
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step && rows.length) {
      e.preventDefault()
      const next = rows[(rows.indexOf(active) + step + rows.length) % rows.length]
      setActiveId(next.id)
      listRef.current?.querySelector(`[data-row="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const mayGetBetter = !isFresh && !activeId && active?.id === 'search' && !words.endsWith('?')
      if (mayGetBetter) isWaiting.current = true
      else if (active) choose(active, e.ctrlKey || e.metaKey)
    } else if (isMod(e.nativeEvent, 'KeyK')) {
      e.preventDefault()
      // While the card still folds away, the field has the focus: the key opens it again.
      if (isOpen) close()
      else open('jump')
    }
  }

  const isKeys = view === 'keys' || inNav
  const search = (
    <>
      <div className="jump-field">
        <img className="icon" src={iconSearch} alt="" />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="jump-rows"
          aria-activedescendant={active && `jump-${active.id}`}
          aria-label={t('A day, a project, a page or an action')}
          placeholder={t('A day, a project, a page or an action')}
          autoComplete="off"
          spellCheck={false}
          data-autofocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveId('')
            isWaiting.current = false
            listRef.current?.scrollTo({ top: 0 })
          }}
          onKeyDown={handleKeyDown}
        />
      </div>
      <div ref={listRef} id="jump-rows" className="jump-rows" role="listbox" aria-label={t('Quick search')}>
        {rows.map((row, i) => (
          <div key={row.id} role="presentation">
            {row.group !== rows[i - 1]?.group && <p className="jump-group">{t(row.group)}</p>}
            <a
              id={`jump-${row.id}`}
              data-row={row.id}
              role="option"
              aria-selected={row === active}
              tabIndex={-1}
              className={`jump-row ${row === active ? 'is-active' : ''}`}
              href={row.path}
              onPointerMove={() => setActiveId(row.id)}
              onClick={(e: MouseEvent) => {
                if (row.path && opensElsewhere(e)) return
                e.preventDefault()
                choose(row, false)
              }}
            >
              <span className="jump-row__label">{row.label}</span>
              {row.aside && <span className="jump-row__aside">{row.aside}</span>}
              {row.more && <span className="jump-row__more">{row.more}</span>}
            </a>
          </div>
        ))}
      </div>
    </>
  )
  return (
    <>
      <NavSearch open={shown === 'jump' && inNav} label={t('Quick search')} onClose={close}>
        {inNav && search}
      </NavSearch>
      <Modal
        open={isOpen && (shown === 'keys' || !inNav)}
        view={view}
        className={isKeys ? '' : 'jump-dialog'}
        title={isKeys ? t('Keyboard shortcuts') : t('Quick search')}
        titleHidden={!isKeys}
        onClose={close}
        actions={
          isKeys && (
            <button type="button" className="onb-continue-btn" data-autofocus onClick={close}>
              {t('Done')}
            </button>
          )
        }
      >
        {isKeys ? (
          KEYS.map((part) => (
            <section key={part.title}>
              <h3 className="year-review__title">{t(part.title)}</h3>
              <dl className="keys-list">
                {part.keys.map(([keys, does]) => (
                  <div key={does}>
                    <dt>{t(does)}</dt>
                    <dd>
                      {keys.map((key) => (
                        <kbd key={key}>{key}</kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))
        ) : (
          search
        )}
      </Modal>
    </>
  )
}
