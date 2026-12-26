import { useEffect, useState } from 'react'

import folioIcon from '../assets/brand/folio-mark.svg'
import { ChangelogBody } from '../components/ChangelogBody'
import { LoadError, PageSkeleton } from '../components/PageState'
import { PhotoGrid } from '../components/Photos'
import { formatDate } from '../lib/dates'
import { ApiError, fetchPublicProject, type PublicProject } from '../lib/folioApi'
import { t } from '../lib/i18n'

/** What a visitor with the link sees: the published updates of one project. */
export default function PublicProjectPage({ token }: { token: string }) {
  const [project, setProject] = useState<PublicProject | null>(null)
  const [error, setError] = useState<{ message: string; isGone: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchPublicProject(token, controller.signal)
      .then((loaded) => {
        setProject(loaded)
        setError(null)
        document.title = `${loaded.name} · Folio`
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError({
          message: err instanceof Error ? err.message : t('Please try again.'),
          isGone: err instanceof ApiError && err.status === 404,
        })
      })
    return () => controller.abort()
  }, [token, attempt])

  return (
    <div className="public-page">
      <main className="public-page__main">
        {error?.isGone ? (
          <header>
            <h1 className="log-page-title">{t('This page is closed')}</h1>
            <p className="proj-hero-card__desc">{t('Its owner no longer shares it, or the link is incomplete.')}</p>
          </header>
        ) : error ? (
          <LoadError message={error.message} onRetry={() => setAttempt((n) => n + 1)} />
        ) : !project ? (
          <PageSkeleton shape="list" />
        ) : (
          <>
            <header>
              <h1 className="log-page-title">{project.name}</h1>
              {project.description && <p className="proj-hero-card__desc">{project.description}</p>}
            </header>
            {project.changelogs.length === 0 && <p className="proj-changelogs-empty">{t('No updates yet.')}</p>}
            {project.changelogs.map((update) => (
              <article key={update.id} className="public-update">
                <p className="public-update__meta">
                  {update.version_or_tag} ·{' '}
                  {formatDate(update.published_at, { month: 'long', day: 'numeric', year: 'numeric' })}
                </p>
                <h2 className="changelog-card__title">{update.title}</h2>
                {update.summary && <p className="changelog-card__summary">{update.summary}</p>}
                <ChangelogBody changelog={update} />
                <PhotoGrid photos={update.photos} title={update.title} />
              </article>
            ))}
          </>
        )}
      </main>
      <a href="/" className="public-page__mark">
        <img src={folioIcon} alt="" width="18" height="18" /> {t('Made with Folio')}
      </a>
    </div>
  )
}
