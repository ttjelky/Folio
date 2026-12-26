import { useRef, type MouseEvent, type ReactNode } from 'react'

import folioIcon from '../assets/brand/folio-mark.svg'
import camera from '../assets/desk/camera.webp'
import terrier from '../assets/desk/terrier.webp'
import tulips from '../assets/desk/tulips.webp'
import DeskObjects from '../components/DeskObjects'
import { PillarChip } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { updateSettings } from '../lib/folioApi'
import { LANGUAGES, getLanguage, pts, rich, setLanguage, t, type Text } from '../lib/i18n'

interface LandingPageProps {
  user: FolioUser | null
  onNavigate: (path: string) => void
  onUserUpdated: (user: FolioUser) => void
}

const DONE: { title: Text; pillar: Text; theme: string; points: number }[] = [
  { title: 'Finished the literature essay', pillar: 'Study', theme: 'study', points: 7.5 },
  { title: 'Fixed the sign-in bug', pillar: 'Engineering', theme: 'eng', points: 6 },
  { title: 'Evening run, 5 km', pillar: 'Health', theme: 'health', points: 3 },
]

type Heat = 'soft' | 'med' | 'high' | 'rest' | 'empty'

/** A made-up month that starts on a Tuesday. */
const MONTH: { heat: Heat; title?: Text }[] = [
  { heat: 'soft' },
  { heat: 'med', title: 'Slow start' },
  { heat: 'med' },
  { heat: 'high', title: 'Exam passed' },
  { heat: 'rest' },
  { heat: 'rest', title: 'Rest day' },
  { heat: 'soft' },
  { heat: 'med' },
  { heat: 'high', title: 'First release' },
  { heat: 'soft' },
  { heat: 'med' },
  { heat: 'soft', title: 'Bread and books' },
  { heat: 'rest' },
  { heat: 'med' },
  { heat: 'med', title: 'Back on the bike' },
  { heat: 'high' },
  { heat: 'high' },
  { heat: 'med' },
  { heat: 'soft' },
  { heat: 'rest', title: 'At the lake' },
  { heat: 'med' },
  { heat: 'high', title: 'Essay week' },
  { heat: 'med' },
]
const TODAY = 24
const DAYS = 31
const DAYS_BEFORE = 1

const UPDATES: { version: string; title: Text; notes: { tag: Text; tone: string; text: Text }[] }[] = [
  {
    version: 'v1.2',
    title: 'Recipes for the kitchen table',
    notes: [
      { tag: 'ADDED', tone: 'added', text: 'Steps stay on the screen while you cook.' },
      { tag: 'FIXED', tone: 'fixed', text: 'Half a cup is no longer rounded to a whole one.' },
    ],
  },
  {
    version: 'v1.1',
    title: 'Grandma’s handwriting',
    notes: [{ tag: 'ADDED', tone: 'added', text: 'Photos of the old recipe cards next to the text.' }],
  },
]

/** Monday to Sunday in one or two letters. */
function weekdays(): string[] {
  const format = new Intl.DateTimeFormat(getLanguage() === 'uk' ? 'uk-UA' : 'en-US', {
    weekday: getLanguage() === 'uk' ? 'short' : 'narrow',
    timeZone: 'UTC',
  })
  return Array.from({ length: 7 }, (_, i) => format.format(new Date(Date.UTC(2024, 0, i + 1))))
}

export default function LandingPage({ user, onNavigate, onUserUpdated }: LandingPageProps) {
  const heroRef = useRef<HTMLDivElement | null>(null)

  const link = (path: string, className: string, label: ReactNode) => (
    <a
      href={path}
      className={className}
      onClick={(e: MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        onNavigate(path)
      }}
    >
      {label}
    </a>
  )

  const start = user
    ? link('/app', 'btn-primary-dark land-start', t('Open your notebook'))
    : link('/register', 'btn-primary-dark land-start', t('Start writing'))

  const other = LANGUAGES.find(({ value }) => value !== getLanguage()) ?? LANGUAGES[0]
  const languageButton = (
    <button
      type="button"
      className="land-link"
      lang={other.value}
      onClick={() => {
        setLanguage(other.value)
        if (user) {
          void updateSettings({ language: other.value })
            .then((saved) => onUserUpdated(saved.user))
            .catch(() => {
              // The page is already in the new language; the account keeps the old one.
            })
        }
      }}
    >
      {other.label}
    </button>
  )

  return (
    <div className="land">
      {/* Stays where it is while the sheets below slide over it. */}
      <div className="land-hero">
        <header className="land-bar">
          <span className="brand-mark">
            <img src={folioIcon} alt="" width={28} height={28} />
            <span className="brand-mark-text">Folio</span>
          </span>
          <nav className="land-bar__links" aria-label={t('Account')}>
            {languageButton}
            {!user && link('/login', 'land-link', t('Sign in'))}
          </nav>
        </header>

        <div className="land-hero__text" ref={heroRef}>
          <h1>{t('What did you do today?')}</h1>
          <p>
            {t('Jot down a few rough lines. Folio turns them into the story of your day and a list of what you got done.')}
          </p>
          {start}
        </div>

        <DeskObjects aboveRef={heroRef} contentKey={getLanguage()} held={false} />
      </div>

      <main>
        <section className="land-sheet land-sheet--sun">
          <div className="land-notes">
            <h2>{t('Write it the way it comes to mind')}</h2>
            <p className="land-notes__text">
              {rich('{essay}, two hours, hard but good. then {bug}, it was one line all along. {run}, got home right before the rain', {
                essay: <mark className="land-mark--study">{t('finished the literature essay')}</mark>,
                bug: <mark className="land-mark--eng">{t('fixed the sign-in bug')}</mark>,
                run: <mark className="land-mark--health">{t('ran 5 km')}</mark>,
              })}
            </p>
          </div>

          <article className="land-day">
            <h3>{t('Home before the rain')}</h3>
            <p>
              {t('The essay took two hours of real work, and it was worth it. The sign-in bug turned out to be a single line. In the evening there were five kilometres through the park, and the door closed just as the first drops fell.')}
            </p>
            <ul>
              {DONE.map((item) => (
                <li key={item.title}>
                  <span className="land-day__title">{t(item.title)}</span>
                  <PillarChip name={t(item.pillar)} theme={item.theme} size="sm" />
                  <span className="land-day__points">{pts(item.points)}</span>
                </li>
              ))}
            </ul>
          </article>
        </section>

        <section className="land-sheet land-sheet--sky">
          <div className="land-words">
            <h2>{t('See the whole month at a glance')}</h2>
            <p>
              {t('The fuller the day, the deeper its colour. You are compared only with yourself, and days of rest never count against you.')}
            </p>
            <p>{t('Send your days to Google Calendar if you like them there.')}</p>
          </div>
          <div className="land-month" aria-hidden="true">
            {weekdays().map((day, i) => (
              <span key={i} className="land-month__weekday">
                {day}
              </span>
            ))}
            {Array.from({ length: DAYS }, (_, i) => {
              const day = MONTH[i]
              const today = i + 1 === TODAY
              const title: Text | undefined = today ? 'Home before the rain' : day?.title
              return (
                <span
                  key={`d${i}`}
                  className={`land-month__day ${today ? 'is-today' : `is-${day?.heat ?? 'empty'}`}`}
                  style={i === 0 ? { gridColumnStart: DAYS_BEFORE + 1 } : undefined}
                >
                  {i + 1}
                  {title && <span className="land-month__title">{t(title)}</span>}
                </span>
              )
            })}
          </div>
        </section>

        <section className="land-sheet land-sheet--lavender">
          <div className="land-words">
            <h2>{t('Give every project its own story')}</h2>
            <p>
              {t('What you did for a project gathers into updates. Share the page by a link, and anyone can follow along.')}
            </p>
          </div>
          <div className="land-updates">
            {UPDATES.map((update) => (
              <article key={update.version}>
                <span className="land-updates__version">{update.version}</span>
                <div>
                  <h3>{t(update.title)}</h3>
                  {update.notes.map((note) => (
                    <p key={note.text}>
                      <span className={`land-tag land-tag--${note.tone}`}>{t(note.tag)}</span>
                      {t(note.text)}
                    </p>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="land-sheet land-sheet--paper">
          <div className="land-photos" aria-hidden="true">
            <img src={tulips} alt="" loading="lazy" />
            <img src={terrier} alt="" loading="lazy" />
            <img src={camera} alt="" loading="lazy" />
          </div>
          <h2>{t('Today is already worth a few lines')}</h2>
          {start}
          <p className="land-small">
            {t('Works with your own Claude, ChatGPT or Gemini key, and without AI too. You can download everything you wrote at any time.')}{' '}
            <a href="/privacy">{t('Privacy')}</a>
          </p>
        </section>
      </main>
    </div>
  )
}
