import { t } from '../lib/i18n'
import { linkTo } from '../lib/links'

export function NotFound({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <main className="page-state">
      <h1 className="page-state__title">{t('There is no such page')}</h1>
      <p className="page-state__copy">{t('The address may have a mistake in it.')}</p>
      <a className="onb-continue-btn" {...linkTo('/', onNavigate)}>
        {t('Open Folio')}
      </a>
    </main>
  )
}
