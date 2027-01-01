import { Component, type ErrorInfo, type ReactNode } from 'react'

import { reportCrash } from '../lib/crash'
import { t } from '../lib/i18n'

interface CrashGuardProps {
  /** Another page gets another try. */
  place: unknown
  children: ReactNode
}

/** A page that breaks while it is drawn becomes this message and not an empty window. */
export class CrashGuard extends Component<CrashGuardProps, { broken: boolean; place: unknown }> {
  state = { broken: false, place: this.props.place }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  static getDerivedStateFromProps(props: CrashGuardProps, state: { broken: boolean; place: unknown }) {
    return props.place === state.place ? null : { broken: false, place: props.place }
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    reportCrash(error)
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className="page-state" role="alert">
        <h1 className="page-state__title">{t('Something broke on this page')}</h1>
        <p className="page-state__copy">{t('What you have saved is safe. Load the page again to go on.')}</p>
        <button type="button" className="onb-continue-btn" onClick={() => window.location.reload()}>
          {t('Load again')}
        </button>
        <a className="text-btn" href="/app">
          {t('Open Dump')}
        </a>
      </main>
    )
  }
}
