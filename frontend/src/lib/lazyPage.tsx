import { lazy, useState, type ComponentType } from 'react'

import { LoadError } from '../components/PageState'
import { t } from './i18n'

/** A page whose code comes only when it is needed. Once it is here, the page opens at once. */
export interface LazyPage<P extends object> {
  Page: ComponentType<P>
  load: () => Promise<unknown>
}

export function lazyPage<P extends object>(read: () => Promise<{ default: ComponentType<P> }>): LazyPage<P> {
  let ready: ComponentType<P> | null = null
  let loading: Promise<{ default: ComponentType<P> }> | null = null
  const load = () => {
    loading ??= read().then(
      (module) => {
        ready = module.default
        return module
      },
      (err: unknown) => {
        loading = null
        throw err
      },
    )
    return loading
  }
  const Later = lazy(() =>
    // Offline, or Folio was updated since this tab was opened.
    load().catch(() => ({
      default: () => <LoadError message={t('Please try again.')} onRetry={() => window.location.reload()} />,
    })),
  ) as unknown as ComponentType<P>
  function Page(props: P) {
    // Chosen once: another component later would start the open page anew.
    const [Shown] = useState<ComponentType<P>>(() => ready ?? Later)
    return <Shown {...props} />
  }
  return { Page, load }
}
