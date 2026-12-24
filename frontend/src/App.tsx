import { useCallback, useEffect, useState } from 'react'

import { fetchSession, logoutAccount, type FolioUser } from './lib/authApi'
import ArticleReadPage from './pages/ArticleReadPage'
import AuthPage from './pages/AuthPage'
import CalendarPage from './pages/CalendarPage'
import DumpPage from './pages/DumpPage'
import LandingPage from './pages/LandingPage'
import LogPage from './pages/LogPage'
import ManualEditorPage from './pages/ManualEditorPage'
import OnboardingPage from './pages/OnboardingPage'
import ProjectsPage from './pages/ProjectsPage'
import SettingsPage from './pages/SettingsPage'

interface ParsedLocation {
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

export default function App() {
  const [loc, setLoc] = useState<ParsedLocation>(() => readLocation())
  const [prevWorkspace, setPrevWorkspace] = useState<{ label: string; path: string }>({
    label: 'Calendar',
    path: '/app/calendar',
  })
  const [user, setUser] = useState<FolioUser | null>(null)
  const [sessionLoaded, setSessionLoaded] = useState(false)

  const navigate = useCallback(
    (nextUrl: string) => {
      const next = parseTargetUrl(nextUrl)
      if (loc.pathname === '/app/calendar') {
        setPrevWorkspace({ label: 'Calendar', path: '/app/calendar' })
      } else if (loc.pathname === '/app/log') {
        setPrevWorkspace({ label: 'Log', path: '/app/log' })
      } else if (loc.pathname === '/app' || loc.pathname === '/app/dump') {
        setPrevWorkspace({ label: 'Dump', path: '/app' })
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
    const onPopState = () => {
      setLoc(readLocation())
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetchSession(controller.signal)
      .then((data) => {
        setUser(data.authenticated ? data.user : null)
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setUser(null)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setSessionLoaded(true)
        }
      })
    return () => controller.abort()
  }, [])

  const handleAuthenticated = useCallback(
    (authenticatedUser: FolioUser) => {
      setUser(authenticatedUser)
      if (authenticatedUser.onboarding_completed === false) {
        navigate('/onboarding')
      } else {
        navigate('/app')
      }
    },
    [navigate],
  )

  const handleUserUpdated = useCallback((updatedUser: FolioUser) => {
    setUser(updatedUser)
  }, [])

  const handleLogout = useCallback(async () => {
    await logoutAccount()
    setUser(null)
    navigate('/')
  }, [navigate])

  const { pathname, search } = loc
  const queryParams = new URLSearchParams(search)
  const dateParam = queryParams.get('date') || undefined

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
        <div className="workspace-welcome-page">
          <p className="eyebrow-mono">LOADING YOUR FOLIO…</p>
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
          logId={Number(articleMatch[1])}
          backLabel={prevWorkspace.label}
          backPath={prevWorkspace.path}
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
        <CalendarPage
          user={user}
          onUserUpdated={handleUserUpdated}
          onNavigate={navigate}
        />
      )
    }

    if (pathname === '/app/log') {
      return <LogPage onUserUpdated={handleUserUpdated} onNavigate={navigate} />
    }

    if (pathname === '/app/projects') {
      return <ProjectsPage onUserUpdated={handleUserUpdated} onNavigate={navigate} />
    }

    if (pathname === '/app/settings') {
      return (
        <SettingsPage
          user={user}
          onUserUpdated={handleUserUpdated}
          onLogout={handleLogout}
          onNavigate={navigate}
        />
      )
    }

    return (
      <DumpPage
        user={user}
        targetDate={dateParam}
        onUserUpdated={handleUserUpdated}
        onNavigate={navigate}
      />
    )
  }

  return <LandingPage user={user} onNavigate={navigate} />
}
