import { KEY_PAGES, PROVIDERS, type Provider } from '../lib/aiProviders'
import { t } from '../lib/i18n'

/** Where to get a key; opens beside Folio, so that what is typed here stays. */
export function KeyPageLink({ provider }: { provider: Exclude<Provider, 'local'> }) {
  return (
    <a className="text-btn key-page-link" href={KEY_PAGES[provider]} target="_blank" rel="noreferrer">
      {t('Get a key from {name}', { name: PROVIDERS.find((p) => p.value === provider)!.label })}
    </a>
  )
}
