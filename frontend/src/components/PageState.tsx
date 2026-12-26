import { t } from '../lib/i18n'

interface LoadErrorProps {
  message: string
  onRetry: () => void
}

export function LoadError({ message, onRetry }: LoadErrorProps) {
  return (
    <main className="page-state" role="alert">
      <h2 className="page-state__title">{t('This page did not load')}</h2>
      <p className="page-state__copy">{message}</p>
      <button type="button" className="onb-continue-btn" onClick={onRetry}>
        {t('Try again')}
      </button>
    </main>
  )
}

/** Placeholder in the shape of the page that is loading. */
export function PageSkeleton({ shape }: { shape: 'hero' | 'split' | 'list' | 'article' }) {
  const blocks = { hero: 3, split: 2, list: 4, article: 6 }[shape]
  return (
    <main className={`skeleton skeleton--${shape}`} aria-busy="true">
      <span className="visually-hidden">{t('Loading…')}</span>
      {Array.from({ length: blocks }, (_, i) => (
        <span key={i} className="skeleton__block" />
      ))}
    </main>
  )
}
