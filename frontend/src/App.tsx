import { Fragment, Suspense, useCallback, useEffect, useRef, useState } from 'react'

import { CrashGuard } from './components/CrashGuard'
import { FeedbackHost } from './components/FeedbackHost'
import { JumpDialog } from './components/JumpDialog'
import { NotFound } from './components/NotFound'
import { PageSkeleton } from './components/PageState'
import { fetchSession, logoutAccount, type FolioUser } from './lib/authApi'
import { loadLastUser, saveLastUser } from './lib/draftStore'
import { setUserTimezone, writingDay } from './lib/dates'
import { forgetDays } from './lib/dayMemory'
import { getLeaveGuard, toastError } from './lib/feedback'
import { fetchDumpDayEarly } from './lib/folioApi'
import { reportGoogleResult } from './lib/google'
import { setLanguage, t, useLanguage, type Text } from './lib/i18n'
import { lazyPage } from './lib/lazyPage'
import { keepLogView } from './lib/logView'
import { sendWaiting } from './lib/outbox'
import { forgetPush } from './lib/push'

// Every page is a file of its own, so that opening one does not wait for the code of the others.
// vite.config.ts names them in index.html by these file names.
const article = lazyPage(() => import('./pages/ArticleReadPage'))
const auth = lazyPage(() => import('./pages/AuthPage'))
const calendar = lazyPage(() => import('./pages/CalendarPage'))
const confirm = lazyPage(() => import('./pages/ConfirmPage'))
const dump = lazyPage(() => import('./pages/DumpPage'))
const landing = lazyPage(() => import('./pages/LandingPage'))
const log = lazyPage(() => import('./pages/LogPage'))
const onboarding = lazyPage(() => import('./pages/OnboardingPage'))
const privacy = lazyPage(() => import('./pages/PrivacyPage'))
const projects = lazyPage(() => import('./pages/ProjectsPage'))
const settings = lazyPage(() => import('./pages/SettingsPage'))
const publicProject = lazyPage(() => import('./pages/PublicProjectPage'))
const editor = lazyPage(() => import('./pages/ManualEditorPage'))

const ArticleReadPage = article.Page
const AuthPage = auth.Page
const CalendarPage = calendar.Page
const ConfirmPage = confirm.Page
const DumpPage = dump.Page
const LandingPage = landing.Page
const LogPage = log.Page
const OnboardingPage = onboarding.Page
const PrivacyPage = privacy.Page
const ProjectsPage = projects.Page
const SettingsPage = settings.Page
const PublicProjectPage = publicProject.Page
const ManualEditorPage = editor.Page

/** What someone who is signed in opens next; the editor is large and comes last. */
const NEXT_PAGES = [dump, calendar, log, projects, article, settings, editor]

const BACK_TABS = { Calendar: 'calendar', Log: 'log', Dump: 'dump' } as const

export interface ParsedLocation {
  pathname: string
  search: string
}

function readLocation(): ParsedLocation {
  const trimmed = window.location.pathname.replace(/\/+$/, '') || '/'
  return {
    pathname: trimmed,
    search: window.location.search || '',
  }
}

function parseTargetUrl(rawTarget: string): ParsedLocation {
  const [rawPath, rawQuery] = rawTarget.split('?')
  const pathname = (rawPath || '/').replace(/\/+$/, '') || '/'
  const search = rawQuery ? `?${rawQuery}` : ''
  return { pathname, search }
}

function titleFor(pathname: string): string {
  if (pathname.startsWith('/app/articles/')) return `${t('Article')} · Folio`
  if (pathname.startsWith('/app/editor')) return `${t('Editor')} · Folio`
  const titles: Record<string, Text> = {
    '/app': 'Dump',
    '/app/calendar': 'Calendar',
    '/app/log': 'Log',
    '/app/projects': 'Projects',
    '/app/settings': 'Settings',
    '/onboarding': 'Set up',
    '/login': 'Sign in',
    '/register': 'Create account',
    '/forgot': 'New password',
    '/reset': 'New password',
    '/confirm': 'Confirm your email',
    '/privacy': 'Privacy',
  }
  const title = titles[pathname]
  return title ? `${t(title)} · Folio` : t('Folio — A quiet notebook for what you actually did')
}

/** The page plus the parts that outlive it: toasts and the confirmation dialog. */
export default function App() {
  return (
    <>
      <CrashGuard place={null}>
        <Pages />
      </CrashGuard>
      <FeedbackHost />
    </>
  )
}

function Pages() {
  // Every text is chosen while drawing, so a new language only needs the page drawn again.
  const language = useLanguage()
  const [loc, setLoc] = useState<ParsedLocation>(() => readLocation())
  const [prevWorkspace, setPrevWorkspace] = useState<{
    label: 'Calendar' | 'Log' | 'Dump'
    path: string
  }>({
    label: 'Calendar',
    path: '/app/calendar',
  })
  // Whoever was here last sees their page at once. The server is asked meanwhile, and when it says
  // that nobody is signed in, the form takes its place; until then it gives no data either.
  const [user, setUserState] = useState<FolioUser | null>(() => {
    const last = loadLastUser()
    if (last) {
      setUserTimezone(last.timezone_name)
      setLanguage(last.language)
    }
    return last
  })
  // Whether the setup is over only the server knows for sure: it may have been finished elsewhere.
  const [sessionLoaded, setSessionLoaded] = useState(user !== null && user.onboarding_completed !== false)
  const userIdRef = useRef(user?.id)
  const setUser = useCallback((next: FolioUser | null) => {
    if (next?.id !== userIdRef.current) forgetDays()
    userIdRef.current = next?.id
    setUserTimezone(next?.timezone_name)
    setLanguage(next?.language)
    setUserState(next)
    saveLastUser(next)
  }, [])

  /** `beforeLeaving` runs only when the open page lets go. */
  const navigate = useCallback(
    async (nextUrl: string, beforeLeaving?: () => void) => {
      const guard = getLeaveGuard()
      if (guard && !(await guard())) return
      beforeLeaving?.()
      const next = parseTargetUrl(nextUrl)
      // Read from the address: a page may have noted there what it was showing.
      const { search } = window.location
      if (loc.pathname === '/app/calendar') {
        setPrevWorkspace({ label: 'Calendar', path: `/app/calendar${search}` })
      } else if (loc.pathname === '/app/log') {
        setPrevWorkspace({ label: 'Log', path: `/app/log${search}` })
      } else if (loc.pathname === '/app' || loc.pathname === '/app/dump') {
        setPrevWorkspace({ label: 'Dump', path: `/app${search}` })
      }

      const full = `${next.pathname}${next.search}`
      if (`${window.location.pathname}${window.location.search}` !== full) {
        window.history.pushState({}, '', full)
      }
      setLoc(next)
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    },
    [loc.pathname],
  )

  useEffect(() => {
    const onPopState = async () => {
      const guard = getLeaveGuard()
      if (guard) {
        // The address has already changed: put it back until the user decides.
        const target = `${window.location.pathname}${window.location.search}`
        window.history.pushState({}, '', `${loc.pathname}${loc.search}`)
        if (!(await guard())) return
        window.history.replaceState({}, '', target)
      }
      setLoc(readLocation())
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [loc])

  useEffect(() => {
    document.title = titleFor(loc.pathname)
  }, [loc.pathname, language])

  useEffect(reportGoogleResult, [])

  // The setup runs once: running it again would replace the pillars of a filled notebook.
  useEffect(() => {
    if (user?.onboarding_completed && loc.pathname === '/onboarding') void navigate('/app')
  }, [user, loc.pathname, navigate])

  // Someone who is signed in already has nothing to do on these pages.
  useEffect(() => {
    if (!user || (loc.pathname !== '/login' && loc.pathname !== '/register')) return
    window.history.replaceState({}, '', '/app')
    setLoc({ pathname: '/app', search: '' })
  }, [user, loc.pathname])

  // Asked again when the connection is back: only then can the notes written offline leave.
  useEffect(() => {
    const controller = new AbortController()
    const { pathname, search } = readLocation()
    if (userIdRef.current !== undefined && pathname === '/app' && !search) fetchDumpDayEarly(writingDay())
    const check = () =>
      fetchSession(controller.signal)
        .then((data) => {
          setUser(data.authenticated ? data.user : null)
          if (data.user) void sendWaiting(data.user.id)
        })
        .catch(() => {
          // No connection, or a server that is only waking up: neither means that they signed out.
          if (!controller.signal.aborted) setUser(loadLastUser())
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSessionLoaded(true)
          }
        })
    const checkAgain = () => void check()
    checkAgain()
    window.addEventListener('online', checkAgain)
    return () => {
      controller.abort()
      window.removeEventListener('online', checkAgain)
    }
  }, [setUser])

  const handleAuthenticated = useCallback(
    (authenticatedUser: FolioUser) => {
      setUser(authenticatedUser)
      // The form also stands in for a page that needs signing in; that page opens then.
      const { pathname, search } = readLocation()
      const wanted = pathname.startsWith('/app') ? `${pathname}${search}` : '/app'
      void navigate(authenticatedUser.onboarding_completed === false ? '/onboarding' : wanted)
    },
    [navigate, setUser],
  )

  const handleUserUpdated = useCallback((updatedUser: FolioUser) => {
    setUser(updatedUser)
  }, [setUser])

  // The letter may be opened where someone is signed in; they see the new address then.
  const handleConfirmed = useCallback(() => {
    void fetchSession().then((data) => {
      if (data.user) setUser(data.user)
    }, () => undefined)
  }, [setUser])

  const handleLogout = useCallback(async () => {
    await forgetPush()
    try {
      await logoutAccount()
    } catch (err) {
      toastError(err, t('Unable to sign out.'))
      return
    }
    forgetDays()
    keepLogView(null)
    setUser(null)
    void navigate('/')
  }, [navigate, setUser])

  // Then every page opens at once, also without a connection.
  const isSignedIn = user !== null
  useEffect(() => {
    if (!isSignedIn) return
    let gone = false
    const timer = window.setTimeout(async () => {
      for (const next of NEXT_PAGES) {
        if (gone) return
        await next.load().catch(() => undefined)
      }
    }, 1500)
    return () => {
      gone = true
      window.clearTimeout(timer)
    }
  }, [isSignedIn])

  // A search from elsewhere opens the Log anew, also when it is the open page.
  const [logSearches, setLogSearches] = useState(0)
  const searchLog = (words: string) =>
    void navigate('/app/log', () => {
      keepLogView({ query: words, ask: words.endsWith('?') })
      setLogSearches((n) => n + 1)
    })

  const page = choosePage()
  const canJump = sessionLoaded && user && user.onboarding_completed !== false && loc.pathname.startsWith('/app')
  return (
    <>
      <Suspense
        fallback={
          <div className="ws-page">
            <PageSkeleton shape="article" />
          </div>
        }
      >
        <CrashGuard place={loc}>
          <Fragment key={user?.id}>{page}</Fragment>
        </CrashGuard>
      </Suspense>
      {canJump && (
        <JumpDialog
          onNavigate={navigate}
          onSearchLog={searchLog}
          keysAreText={loc.pathname === '/app'}
        />
      )}
    </>
  )

  function choosePage() {
    const { pathname, search } = loc
    const queryParams = new URLSearchParams(search)
    const dateParam = queryParams.get('date') || undefined

    const shared = pathname.match(/^\/p\/([\w-]+)$/)
    if (shared) return <PublicProjectPage token={shared[1]} />

    if (pathname === '/privacy') return <PrivacyPage />

    if (pathname === '/confirm') return <ConfirmPage onConfirmed={handleConfirmed} onNavigate={navigate} />

    if (pathname === '/forgot' || pathname === '/reset') {
      return (
        <AuthPage
          mode={pathname === '/forgot' ? 'forgot' : 'reset'}
          onNavigate={navigate}
          onAuthenticated={handleAuthenticated}
        />
      )
    }

    if (pathname === '/login') {
      return (
        <AuthPage
          mode="login"
          onNavigate={navigate}
          onAuthenticated={handleAuthenticated}
        />
      )
    }

    if (pathname === '/register') {
      return (
        <AuthPage
          mode="register"
          onNavigate={navigate}
          onAuthenticated={handleAuthenticated}
        />
      )
    }

    const isProtectedRoute =
      pathname === '/onboarding' || pathname === '/app' || pathname.startsWith('/app/')

    if (isProtectedRoute) {
      if (!sessionLoaded) {
        return (
          <div className="ws-page">
            <PageSkeleton shape="hero" />
          </div>
        )
      }
      if (!user) {
        return (
          <AuthPage
            mode="login"
            onNavigate={navigate}
            onAuthenticated={handleAuthenticated}
          />
        )
      }

      if (pathname === '/onboarding') {
        return (
          <OnboardingPage
            user={user}
            onUserUpdated={handleUserUpdated}
            onNavigate={navigate}
          />
        )
      }

      if (user.onboarding_completed === false && pathname === '/app' && !dateParam) {
        return (
          <OnboardingPage
            user={user}
            onUserUpdated={handleUserUpdated}
            onNavigate={navigate}
          />
        )
      }

      const articleMatch = pathname.match(/^\/app\/articles\/(\d+)$/)
      if (articleMatch) {
        return (
          <ArticleReadPage
            key={articleMatch[1]}
            user={user}
            logId={Number(articleMatch[1])}
            backLabel={t(prevWorkspace.label)}
            backPath={prevWorkspace.path}
            tab={BACK_TABS[prevWorkspace.label]}
            onNavigate={navigate}
          />
        )
      }

      const editorIdMatch = pathname.match(/^\/app\/editor\/(\d+)$/)
      if (editorIdMatch) {
        return (
          <ManualEditorPage
            user={user}
            logId={Number(editorIdMatch[1])}
            onUserUpdated={handleUserUpdated}
            onNavigate={navigate}
          />
        )
      }

      if (pathname === '/app/editor') {
        return (
          <ManualEditorPage
            user={user}
            targetDate={dateParam}
            onUserUpdated={handleUserUpdated}
            onNavigate={navigate}
          />
        )
      }

      if (pathname === '/app/calendar') {
        return (
          <CalendarPage user={user} onNavigate={navigate} />
        )
      }

      if (pathname === '/app/log') {
        return <LogPage key={logSearches} onUserUpdated={handleUserUpdated} onNavigate={navigate} />
      }

      if (pathname === '/app/projects') {
        return <ProjectsPage userId={user.id} place={loc} onUserUpdated={handleUserUpdated} onNavigate={navigate} />
      }

      if (pathname === '/app/settings') {
        return (
          <SettingsPage
            user={user}
            place={loc}
            onUserUpdated={handleUserUpdated}
            onLogout={handleLogout}
            onNavigate={navigate}
          />
        )
      }

      if (pathname !== '/app' && pathname !== '/app/dump') return <NotFound onNavigate={navigate} />

      return (
        <DumpPage
          key={dateParam ?? 'today'}
          user={user}
          targetDate={dateParam}
          onUserUpdated={handleUserUpdated}
          onNavigate={navigate}
        />
      )
    }

    if (pathname !== '/') return <NotFound onNavigate={navigate} />
    return <LandingPage user={user} onNavigate={navigate} onUserUpdated={handleUserUpdated} />
  }
}
