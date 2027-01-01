import { useEffect, useRef, useState, type ReactNode } from 'react'

import folioIcon from '../assets/brand/folio-mark.svg'
import { KeyPageLink } from '../components/KeyPageLink'
import { Segmented } from '../components/Segmented'
import { MODEL_PRESETS, PROVIDERS, type Provider } from '../lib/aiProviders'
import type { FolioUser } from '../lib/authApi'
import { toastError } from '../lib/feedback'
import {
  completeOnboarding,
  fetchPillars,
  savePillarsBulk,
  updateSettings,
  type PillarTheme,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'
import { t, type Text } from '../lib/i18n'

interface OnboardingPageProps {
  user: FolioUser
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

interface Area {
  name: string
  /** Its words also help to recognise which area an item belongs to. */
  description: string
  theme: PillarTheme
  sticker_slug: string
}

type Step = 'areas' | 'focus' | 'ai' | 'calendar'

type AiProvider = Exclude<Provider, 'local'>

const isAi = (option: { value: Provider; label: string }): option is { value: AiProvider; label: string } =>
  option.value !== 'local'

const AREAS: Array<Area & { name: Text; description: Text }> = [
  {
    name: 'Study',
    description: 'Exams, lectures, courses & reading',
    theme: 'study',
    sticker_slug: 'clay-pink-eraser',
  },
  {
    name: 'Job',
    description: 'Meetings, clients, reports, emails & planning',
    theme: 'sun',
    sticker_slug: 'retro-camera',
  },
  {
    name: 'Coding',
    description: 'Features, bugs, tests & side projects',
    theme: 'eng',
    sticker_slug: 'pixel-cursor',
  },
  {
    name: 'Health',
    description: 'Workouts, walks, sleep & recovery',
    theme: 'health',
    sticker_slug: 'ceramic-matcha-mug',
  },
  {
    name: 'Creative',
    description: 'Design, music, photography & drawing',
    theme: 'lavender',
    sticker_slug: 'mini-desk-synth',
  },
  {
    name: 'Home',
    description: 'Cooking, cleaning, errands & family',
    theme: 'sun',
    sticker_slug: 'banana-bunch',
  },
]

const THEMES: PillarTheme[] = ['lavender', 'sun', 'eng', 'study', 'health']
const MAX_AREAS = 8
const FOCUS_WEIGHT = 2

/** One question per screen: what fills the days, what matters most, then the first entry. */
export default function OnboardingPage({ user, onUserUpdated, onNavigate }: OnboardingPageProps) {
  const [step, setStep] = useState<Step>('areas')
  const [areas, setAreas] = useState<Area[]>(() =>
    // The names become the user's own pillars, so they are saved in their language.
    AREAS.map((area) => ({ ...area, name: t(area.name), description: t(area.description) })),
  )
  const [picked, setPicked] = useState<string[]>([])
  const [focus, setFocus] = useState<string | null>(null)
  const [customName, setCustomName] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [provider, setProvider] = useState<AiProvider>('gemini')
  const [apiKey, setApiKey] = useState('')
  const titleRef = useRef<HTMLHeadingElement | null>(null)

  // A new question is announced and the keyboard goes on from it.
  useEffect(() => {
    if (step !== 'areas') titleRef.current?.focus()
  }, [step])

  const chosen = areas.filter((area) => picked.includes(area.name))
  // Kept as it was at the start: saving a key must not take the step away.
  const [asksForKey] = useState(!user.ai_ready)
  const steps: Step[] = ['areas', 'focus']
  if (asksForKey) steps.push('ai')
  if (user.google_available) steps.push('calendar')

  const toggleArea = (name: string) => {
    if (focus === name) setFocus(null)
    setPicked((prev) =>
      prev.includes(name) ? prev.filter((other) => other !== name) : [...prev, name],
    )
  }

  const addCustomArea = () => {
    const name = customName?.trim() ?? ''
    setCustomName(null)
    if (!name) return
    const known = areas.find((area) => area.name.toLowerCase() === name.toLowerCase())
    if (known) {
      if (!picked.includes(known.name)) toggleArea(known.name)
      return
    }
    const used = new Set(chosen.map((area) => area.theme))
    const theme = THEMES.find((option) => !used.has(option)) ?? 'lavender'
    setAreas((prev) => [...prev, { name, description: '', theme, sticker_slug: 'mini-desk-synth' }])
    setPicked((prev) => [...prev, name])
  }

  /** Saves the answers, then opens the first page or Google's sign-in. */
  const finish = async (withGoogle: boolean) => {
    setSaving(true)
    try {
      if (chosen.length > 0) {
        const existing = await fetchPillars()
        await savePillarsBulk(
          chosen.map((area) => {
            const index = existing.findIndex((pillar) => pillar.theme === area.theme)
            const id = index === -1 ? undefined : existing.splice(index, 1)[0].id
            return { ...area, id, weight: area.name === focus ? FOCUS_WEIGHT : 1 }
          }),
        )
      }
      const { user: updated } = await completeOnboarding()
      if (withGoogle) {
        try {
          await goToGoogle('/app')
          return
        } catch (err) {
          toastError(err, t('Unable to open Google sign-in. You can connect it later in Settings.'))
        }
      }
      onUserUpdated(updated)
      onNavigate('/app')
    } catch (err) {
      toastError(err, t('Unable to save your setup.'))
      setSaving(false)
    }
  }

  const goOn = (from: Step) => {
    const next = steps[steps.indexOf(from) + 1]
    if (next) setStep(next)
    else void finish(false)
  }

  const saveKey = async () => {
    setSaving(true)
    try {
      const res = await updateSettings({
        llm_provider: provider,
        llm_model: MODEL_PRESETS[provider][0],
        llm_api_key: apiKey.trim(),
      })
      onUserUpdated(res.user)
    } catch (err) {
      toastError(err, t('Unable to save AI settings.'))
      return
    } finally {
      setSaving(false)
    }
    goOn('ai')
  }

  const renderStep = (title: string, copy: ReactNode, body: ReactNode, actions: ReactNode) => (
    <main key={step} className="onb-step panel-swap">
      <h1 ref={titleRef} tabIndex={-1} className="onb-title">
        {title}
      </h1>
      <p className="onb-subtitle">{copy}</p>
      {body}
      <div className="onb-actions">{actions}</div>
    </main>
  )

  return (
    <div className="onb-page">
      <header className="onb-topbar">
        <span className="brand-mark">
          <span className="asset-box asset-box--28" aria-hidden="true">
            <img src={folioIcon} alt="" />
          </span>
          <span className="brand-mark-text">Folio</span>
        </span>
        <div
          className="onb-progress"
          role="img"
          aria-label={t('Step {n} of {all}', { n: steps.indexOf(step) + 1, all: steps.length })}
        >
          {steps.map((name) => (
            <span
              key={name}
              className={steps.indexOf(name) <= steps.indexOf(step) ? 'is-reached' : ''}
            />
          ))}
        </div>
        <button
          type="button"
          className="text-btn"
          disabled={saving}
          onClick={() => void finish(false)}
        >
          {t('Skip')}
        </button>
      </header>

      {step === 'areas' &&
        renderStep(
          t('What fills your days?'),
          t('Pick a few. Folio will sort what you write into these.'),
          <div className="onb-options" role="group" aria-label={t('Areas of your life')}>
            {areas.map((area) => {
              const isPicked = picked.includes(area.name)
              return (
                <button
                  key={area.name}
                  type="button"
                  aria-pressed={isPicked}
                  className={`onb-option onb-option--${area.theme} ${isPicked ? 'is-picked' : ''}`}
                  disabled={!isPicked && picked.length >= MAX_AREAS}
                  onClick={() => toggleArea(area.name)}
                >
                  {area.name}
                </button>
              )
            })}
            {customName === null ? (
              <button
                type="button"
                className="onb-option onb-option--add"
                disabled={picked.length >= MAX_AREAS}
                onClick={() => setCustomName('')}
              >
                {t('+ Something else')}
              </button>
            ) : (
              <input
                type="text"
                className="onb-option onb-option--input"
                aria-label={t('Name of your own area')}
                placeholder={t('Name it, press Enter')}
                autoComplete="off"
                autoFocus
                maxLength={40}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                onBlur={addCustomArea}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) addCustomArea()
                  if (e.key === 'Escape') setCustomName(null)
                }}
              />
            )}
          </div>,
          <button
            type="button"
            className="onb-continue-btn"
            disabled={saving || picked.length === 0}
            onClick={() => (picked.length === 1 ? goOn('focus') : setStep('focus'))}
          >
            {t('Continue')}
          </button>,
        )}

      {step === 'focus' &&
        renderStep(
          t('What matters most right now?'),
          t('It will count double in your daily score.'),
          <div className="onb-options" role="radiogroup" aria-label={t('Main focus')}>
            {[...chosen, null].map((area) => (
              <button
                key={area?.name ?? 'equal'}
                type="button"
                role="radio"
                aria-checked={focus === (area?.name ?? null)}
                className={`onb-option onb-option--${area?.theme ?? 'equal'} ${
                  focus === (area?.name ?? null) ? 'is-picked' : ''
                }`}
                onClick={() => setFocus(area?.name ?? null)}
              >
                {area?.name ?? t('All the same')}
              </button>
            ))}
          </div>,
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              disabled={saving}
              onClick={() => setStep('areas')}
            >
              {t('Back')}
            </button>
            <button
              type="button"
              className="onb-continue-btn"
              disabled={saving}
              onClick={() => goOn('focus')}
            >
              {saving ? t('Saving…') : steps.length > 2 ? t('Continue') : t('Write my first day')}
            </button>
          </>,
        )}

      {step === 'ai' &&
        renderStep(
          t('Who should write your articles?'),
          t('Folio sends your notes to the AI you choose, with your own key. Without one your words stay as you wrote them.'),
          <form
            id="onb-key"
            className="onb-key"
            onSubmit={(e) => {
              e.preventDefault()
              void saveKey()
            }}
          >
            <Segmented
              label={t('Provider')}
              value={provider}
              options={PROVIDERS.filter(isAi)}
              onChange={setProvider}
            />
            <div className="auth-field">
              <label className="auth-label" htmlFor="onb-ai-key">
                {t('API key')}
              </label>
              <input
                id="onb-ai-key"
                type="password"
                className="auth-input"
                autoComplete="off"
                placeholder={t('Paste your key')}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <KeyPageLink provider={provider} />
            </div>
          </form>,
          <>
            <button type="button" className="btn-secondary-outline" disabled={saving} onClick={() => goOn('ai')}>
              {t('Not now')}
            </button>
            <button type="submit" form="onb-key" className="onb-continue-btn" disabled={saving || !apiKey.trim()}>
              {saving ? t('Saving…') : t('Continue')}
            </button>
          </>,
        )}

      {step === 'calendar' &&
        renderStep(
          t('See your days in Google Calendar?'),
          t('Folio adds them to a separate calendar and cannot see your other ones.'),
          null,
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              disabled={saving}
              onClick={() => void finish(false)}
            >
              {t('Not now')}
            </button>
            <button
              type="button"
              className="onb-continue-btn"
              disabled={saving}
              onClick={() => void finish(true)}
            >
              {saving ? t('One moment…') : t('Connect Google Calendar')}
            </button>
          </>,
        )}
    </div>
  )
}
