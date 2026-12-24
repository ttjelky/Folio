import { useEffect, useState, type FormEvent } from 'react'

import img3DBananaBunch from '../assets/desk/bananas.webp'
import img3DCeramicMatchaMug from '../assets/desk/mug.webp'
import img3DClayPinkEraser from '../assets/desk/eraser.webp'
import img3DMiniDeskSynth from '../assets/desk/synth.webp'
import img3DRetro35MmCamera from '../assets/desk/camera.webp'
import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import stickerPixelCursor from '../assets/figma/sticker-pixel-cursor.svg'
import { LoadError, PageSkeleton } from '../components/PageState'
import { Switch } from '../components/Switch'
import { getPillarGlyphSrc, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { browserTimezone, currentZoneName } from '../lib/dates'
import { askConfirm, setLeaveGuard, toast, toastError } from '../lib/feedback'
import {
  disconnectGoogleCalendar,
  fetchSettings,
  loadDemoNotebook,
  removeSampleNotebook,
  savePillarsBulk,
  updateSettings,
  type Pillar,
  type PillarTheme,
  type SettingsResponse,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'

interface SettingsPageProps {
  user: FolioUser
  onUserUpdated: (user: FolioUser) => void
  onLogout: () => Promise<void>
  onNavigate: (path: string) => void
}

interface EditablePillarRow {
  key: string
  id?: number
  name: string
  description: string
  weight: number
  theme: PillarTheme
  sticker_slug: string
}

const STICKER_OPTIONS: Array<{ slug: string; label: string; src: string }> = [
  { slug: 'pixel-cursor', label: 'Pixel Cursor', src: stickerPixelCursor },
  { slug: 'clay-pink-eraser', label: 'Clay Pink Eraser', src: img3DClayPinkEraser },
  { slug: 'ceramic-matcha-mug', label: 'Matcha Mug', src: img3DCeramicMatchaMug },
  { slug: 'banana-bunch', label: 'Banana Bunch', src: img3DBananaBunch },
  { slug: 'mini-desk-synth', label: 'Mini Desk Synth', src: img3DMiniDeskSynth },
  { slug: 'retro-camera', label: 'Retro 35mm Camera', src: img3DRetro35MmCamera },
]

const WEIGHT_OPTIONS = [1.0, 1.5, 2.0, 2.5]

const MODEL_PRESETS: Record<string, string[]> = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-carbon'],
  openai: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
  local: [],
}

function timezoneOptions(current: string): string[] {
  const known = Intl.supportedValuesOf('timeZone').map(currentZoneName)
  return [...new Set([current, browserTimezone(), 'UTC', ...known])].sort()
}

function toRow(pillar: Pillar): EditablePillarRow {
  return {
    key: `p-${pillar.id}`,
    id: pillar.id,
    name: pillar.name,
    description: pillar.description,
    weight: pillar.weight,
    theme: pillar.theme,
    sticker_slug: pillar.sticker_slug || 'pixel-cursor',
  }
}

function serializePillars(rows: EditablePillarRow[]): string {
  return JSON.stringify(rows.map(({ key: _key, ...row }) => row))
}

export default function SettingsPage({
  user,
  onUserUpdated,
  onLogout,
  onNavigate,
}: SettingsPageProps) {
  const [firstName, setFirstName] = useState(user.first_name || '')
  const [lastName, setLastName] = useState(user.last_name || '')
  const [email, setEmail] = useState(user.email || '')
  const [timezoneName, setTimezoneName] = useState(user.timezone_name || 'Europe/Kyiv')

  const [llmProvider, setLlmProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'local'>(
    user.llm_provider || 'gemini',
  )
  const [llmModel, setLlmModel] = useState(user.llm_model || '')
  const [llmApiKey, setLlmApiKey] = useState('')
  const [hasCustomKey, setHasCustomKey] = useState(Boolean(user.has_custom_api_key))
  const [articleTone, setArticleTone] = useState<'editorial' | 'concise' | 'reflective'>(
    user.article_tone || 'editorial',
  )
  const [autoSyncCalendar, setAutoSyncCalendar] = useState<boolean>(
    user.auto_sync_calendar ?? true,
  )

  const [pillars, setPillars] = useState<EditablePillarRow[]>([])
  const [savedPillars, setSavedPillars] = useState('')
  const [stats, setStats] = useState<SettingsResponse['stats'] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  const [savingProfile, setSavingProfile] = useState(false)
  const [savingPillars, setSavingPillars] = useState(false)
  const [savingAi, setSavingAi] = useState(false)
  const [togglingCal, setTogglingCal] = useState(false)
  const [seedingDemo, setSeedingDemo] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoadError(null)
    fetchSettings(controller.signal)
      .then((res) => {
        onUserUpdated(res.user)
        setFirstName(res.user.first_name || '')
        setLastName(res.user.last_name || '')
        setEmail(res.user.email || '')
        setTimezoneName(res.user.timezone_name || 'Europe/Kyiv')
        setLlmProvider(res.user.llm_provider || 'gemini')
        setLlmModel(res.user.llm_model || '')
        setHasCustomKey(Boolean(res.user.has_custom_api_key))
        setArticleTone(res.user.article_tone || 'editorial')
        setAutoSyncCalendar(res.user.auto_sync_calendar ?? true)
        setStats(res.stats)
        const rows = res.pillars.map(toRow)
        setPillars(rows)
        setSavedPillars(serializePillars(rows))
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Please try again.')
        }
      })
    return () => controller.abort()
  }, [onUserUpdated, reloadCount])

  const pillarsChanged = stats !== null && serializePillars(pillars) !== savedPillars
  const profileChanged =
    firstName.trim() !== (user.first_name || '') ||
    lastName.trim() !== (user.last_name || '') ||
    email.trim() !== (user.email || '') ||
    timezoneName !== user.timezone_name
  const aiChanged =
    llmProvider !== user.llm_provider ||
    (llmProvider !== 'local' && llmModel.trim() !== user.llm_model) ||
    articleTone !== user.article_tone ||
    Boolean(llmApiKey.trim())
  const hasUnsaved = stats !== null && (pillarsChanged || profileChanged || aiChanged)

  useEffect(() => {
    if (!hasUnsaved) return
    setLeaveGuard(() =>
      askConfirm({
        title: 'Leave without saving?',
        body: 'Some settings on this page are changed but not saved.',
        confirmLabel: 'Leave',
        cancelLabel: 'Stay',
        danger: true,
      }),
    )
    return () => setLeaveGuard(null)
  }, [hasUnsaved])

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    try {
      const res = await updateSettings({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email: email.trim(),
        timezone_name: timezoneName,
      })
      onUserUpdated(res.user)
      toast('Profile saved.')
    } catch (err) {
      toastError(err, 'Unable to save profile.')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleSaveAiConfig = async (clearKey = false) => {
    if (clearKey) {
      const confirmed = await askConfirm({
        title: 'Remove your API key?',
        body: 'Folio will structure your notes with its built-in rules until you add a key again.',
        confirmLabel: 'Remove key',
        danger: true,
      })
      if (!confirmed) return
    }
    setSavingAi(true)
    try {
      const res = await updateSettings({
        llm_provider: llmProvider,
        llm_model: llmModel.trim() || undefined,
        llm_api_key: clearKey ? '' : llmApiKey.trim() || undefined,
        clear_api_key: clearKey,
        article_tone: articleTone,
      })
      onUserUpdated(res.user)
      setHasCustomKey(Boolean(res.user.has_custom_api_key))
      setLlmApiKey('')
      toast(clearKey ? 'API key removed.' : 'AI settings saved.')
    } catch (err) {
      toastError(err, 'Unable to save AI settings.')
    } finally {
      setSavingAi(false)
    }
  }

  const handleSavePillars = async () => {
    setSavingPillars(true)
    try {
      const updated = await savePillarsBulk(
        pillars.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          weight: p.weight,
          theme: p.theme,
          sticker_slug: p.sticker_slug,
        })),
      )
      const rows = updated.map(toRow)
      setPillars(rows)
      setSavedPillars(serializePillars(rows))
      toast('Pillars saved. Past scores are recalculated.')
    } catch (err) {
      toastError(err, 'Unable to update Focus Pillars.')
    } finally {
      setSavingPillars(false)
    }
  }

  const handleAddPillarRow = () => {
    setPillars((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}`,
        name: 'New pillar',
        description: '',
        weight: 1.5,
        theme: 'lavender',
        sticker_slug: 'mini-desk-synth',
      },
    ])
  }

  const handleConnectCalendar = async () => {
    setTogglingCal(true)
    try {
      await goToGoogle('/app/settings')
    } catch (err) {
      toastError(err, 'Unable to open Google sign-in.')
      setTogglingCal(false)
    }
  }

  const handleDisconnectCalendar = async () => {
    const confirmed = await askConfirm({
      title: 'Disconnect Google Calendar?',
      body: 'Events that are already in your calendar stay there. New entries will no longer be added.',
      confirmLabel: 'Disconnect',
      danger: true,
    })
    if (!confirmed) return
    setTogglingCal(true)
    try {
      const res = await disconnectGoogleCalendar()
      onUserUpdated(res.user)
      toast('Google Calendar disconnected.')
    } catch (err) {
      toastError(err, 'Unable to disconnect Google Calendar.')
    } finally {
      setTogglingCal(false)
    }
  }

  const handleAutoSync = async (enabled: boolean) => {
    setAutoSyncCalendar(enabled)
    try {
      const res = await updateSettings({ auto_sync_calendar: enabled })
      onUserUpdated(res.user)
    } catch (err) {
      setAutoSyncCalendar(!enabled)
      toastError(err, 'Unable to save this setting.')
    }
  }

  const refreshStats = async () => setStats((await fetchSettings()).stats)

  const handleLoadSample = async () => {
    setSeedingDemo(true)
    try {
      const res = await loadDemoNotebook()
      onUserUpdated(res.user)
      await refreshStats()
      toast(`Added ${res.logs_created} sample days and ${res.projects_created} projects.`)
    } catch (err) {
      toastError(err, 'Unable to load the sample data.')
    } finally {
      setSeedingDemo(false)
    }
  }

  const handleRemoveSample = async () => {
    const confirmed = await askConfirm({
      title: 'Remove the sample data?',
      body: `${stats?.sample_logs_count ?? 0} sample days and ${
        stats?.sample_projects_count ?? 0
      } sample projects will be deleted. Everything you wrote yourself stays.`,
      confirmLabel: 'Remove samples',
      danger: true,
    })
    if (!confirmed) return
    setSeedingDemo(true)
    try {
      const res = await removeSampleNotebook()
      await refreshStats()
      toast(`Removed ${res.logs_removed} sample days and ${res.projects_removed} projects.`)
    } catch (err) {
      toastError(err, 'Unable to remove the sample data.')
    } finally {
      setSeedingDemo(false)
    }
  }

  const sampleCount = stats ? stats.sample_logs_count + stats.sample_projects_count : 0

  return (
    <div className="ws-page ws-page--settings">
      <WorkspaceNav active="settings" onNavigate={onNavigate} />

      <div className="proj-header-bar">
        <div className="proj-title-group">
          <h1 className="log-page-title">Settings</h1>
          {stats && (
            <span className="log-meta-pill">
              {stats.logs_count} {stats.logs_count === 1 ? 'dump' : 'dumps'} · {stats.projects_count}{' '}
              {stats.projects_count === 1 ? 'project' : 'projects'}
            </span>
          )}
        </div>

        <button
          type="button"
          className="btn-secondary-outline settings-signout-btn"
          onClick={() => void onLogout()}
        >
          Sign out
        </button>
      </div>

      {loadError ? (
        <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
      ) : !stats ? (
        <PageSkeleton shape="split" />
      ) : (
      <main className="settings-grid">
        {/* Left Column: Focus Pillars + Google Calendar Integration */}
        <div className="settings-col">
          <section className="settings-card">
            <div className="settings-card__head">
              <div>
                <p className="eyebrow-mono">FOCUS PILLARS · WEIGHTS &amp; STICKERS</p>
                <h2 className="settings-card__title">What counts, and how much</h2>
              </div>
              <button
                type="button"
                className="checklist-add-btn"
                onClick={handleAddPillarRow}
              >
                + Add pillar
              </button>
            </div>

            <div className="settings-pillars-list">
              {pillars.map((pillar, idx) => {
                const sticker =
                  STICKER_OPTIONS.find((s) => s.slug === pillar.sticker_slug) ??
                  STICKER_OPTIONS[0]
                return (
                  <div key={pillar.key} className="settings-pillar-item">
                    <div className="settings-pillar-item__top">
                      <span
                        className={`onb-pillar-icon onb-pillar-icon--${pillar.theme}`}
                        aria-hidden="true"
                      >
                        <span className="asset-box asset-box--11">
                          <img src={getPillarGlyphSrc(pillar.theme, '11')} alt="" />
                        </span>
                      </span>

                      <input
                        type="text"
                        className="settings-pillar-name-input"
                        aria-label={`Pillar ${idx + 1} name`}
                        value={pillar.name}
                        onChange={(e) =>
                          setPillars((prev) =>
                            prev.map((x) =>
                              x.key === pillar.key ? { ...x, name: e.target.value } : x,
                            ),
                          )
                        }
                      />

                      <img
                        src={sticker.src}
                        alt={sticker.label}
                        className="settings-sticker-thumb"
                      />

                      {pillars.length > 1 && (
                        <button
                          type="button"
                          className="onb-remove-pillar"
                          aria-label={`Remove ${pillar.name}`}
                          onClick={() =>
                            setPillars((prev) => prev.filter((x) => x.key !== pillar.key))
                          }
                        >
                          ×
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      className="auth-input settings-pillar-desc-input"
                      aria-label={`${pillar.name} description`}
                      placeholder="What counts toward this pillar?"
                      value={pillar.description}
                      onChange={(e) =>
                        setPillars((prev) =>
                          prev.map((x) =>
                            x.key === pillar.key
                              ? { ...x, description: e.target.value }
                              : x,
                          ),
                        )
                      }
                    />

                    <div className="settings-pillar-item__controls">
                      <select
                        className="settings-mini-select"
                        aria-label={`${pillar.name} theme`}
                        value={pillar.theme}
                        onChange={(e) =>
                          setPillars((prev) =>
                            prev.map((x) =>
                              x.key === pillar.key
                                ? { ...x, theme: e.target.value as PillarTheme }
                                : x,
                            ),
                          )
                        }
                      >
                        <option value="eng">Blue (●)</option>
                        <option value="study">Rose (◆)</option>
                        <option value="health">Mint (■)</option>
                        <option value="lavender">Lavender</option>
                        <option value="sun">Sun</option>
                      </select>

                      <select
                        className="settings-mini-select"
                        aria-label={`${pillar.name} 3D sticker`}
                        value={pillar.sticker_slug}
                        onChange={(e) =>
                          setPillars((prev) =>
                            prev.map((x) =>
                              x.key === pillar.key
                                ? { ...x, sticker_slug: e.target.value }
                                : x,
                            ),
                          )
                        }
                      >
                        {STICKER_OPTIONS.map((st) => (
                          <option key={st.slug} value={st.slug}>
                            Sticker: {st.label}
                          </option>
                        ))}
                      </select>

                      <div
                        className="onb-weight-group"
                        role="group"
                        aria-label={`${pillar.name} multiplier`}
                      >
                        {WEIGHT_OPTIONS.map((w) => {
                          const selected = Math.abs(pillar.weight - w) < 0.05
                          return (
                            <button
                              key={w}
                              type="button"
                              aria-pressed={selected}
                              className={`onb-weight-btn onb-weight-btn--${pillar.theme} ${
                                selected ? 'is-selected' : ''
                              }`}
                              onClick={() =>
                                setPillars((prev) =>
                                  prev.map((x) =>
                                    x.key === pillar.key ? { ...x, weight: w } : x,
                                  ),
                                )
                              }
                            >
                              {w.toFixed(1)}x
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="settings-card__footer">
              {pillarsChanged && <span className="unsaved-hint">Unsaved changes</span>}
              <button
                type="button"
                className="onb-continue-btn"
                disabled={savingPillars || !pillarsChanged || pillars.some((p) => !p.name.trim())}
                onClick={() => void handleSavePillars()}
              >
                {savingPillars ? 'Saving pillars…' : 'Save Focus Pillars'}
              </button>
            </div>
          </section>

          {/* Google Calendar & Demo Notebook */}
          <section className="settings-card">
            <p className="eyebrow-mono">INTEGRATIONS · GOOGLE CALENDAR</p>
            <h2 className="settings-card__title">Your days in Google Calendar</h2>
            <p className="settings-card__copy">
              {user.google_calendar_connected
                ? 'Entries go to a separate “Folio — Daily Log” calendar. Folio cannot see or change your other calendars.'
                : user.google_available
                  ? 'Folio creates its own “Folio — Daily Log” calendar and cannot see or change your other ones.'
                  : 'This Folio server has no Google credentials yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env; the README explains where to get them.'}
            </p>

            <div className="settings-gcal-row">
              <div className="gcal-sync-pill">
                <span className="asset-box asset-box--15" aria-hidden="true">
                  <img src={iconCalendarSync} alt="" />
                </span>
                <span className="gcal-sync-pill__name">
                  {user.google_calendar_connected
                    ? user.google_connected_email || 'Folio — Daily Log'
                    : 'Not connected'}
                </span>
                {user.google_calendar_connected && (
                  <>
                    <span className="asset-box asset-box--6" aria-hidden="true">
                      <img src={dotSync6} alt="" />
                    </span>
                    <span className="gcal-sync-pill__state">Connected</span>
                  </>
                )}
              </div>

              {user.google_calendar_connected ? (
                <button
                  type="button"
                  className="parsed-action-pill"
                  disabled={togglingCal}
                  onClick={() => void handleDisconnectCalendar()}
                >
                  Disconnect
                </button>
              ) : (
                <button
                  type="button"
                  className="onb-continue-btn"
                  disabled={togglingCal || !user.google_available}
                  onClick={() => void handleConnectCalendar()}
                >
                  {togglingCal ? 'Opening Google…' : 'Connect Google Calendar'}
                </button>
              )}
            </div>

            <div className="publish-options-card__row">
              <span className="publish-options-card__label">
                Sync new entries automatically
              </span>
              <Switch
                label="Sync new entries automatically"
                checked={user.google_calendar_connected && autoSyncCalendar}
                disabled={!user.google_calendar_connected}
                onChange={(enabled) => void handleAutoSync(enabled)}
              />
            </div>

            <div className="parsed-divider" />

            <div className="settings-demo-row">
              <div>
                <h3 className="settings-demo-title">Sample notebook</h3>
                <p className="settings-demo-sub">
                  {sampleCount > 0
                    ? `${stats.sample_logs_count} sample days and ${stats.sample_projects_count} sample projects are mixed into your history and scores.`
                    : 'Adds 20 example days and 3 projects. You can remove them later.'}
                </p>
              </div>
              <button
                type="button"
                className={`parsed-action-pill ${sampleCount > 0 ? 'is-danger' : ''}`}
                disabled={seedingDemo}
                onClick={() => void (sampleCount > 0 ? handleRemoveSample() : handleLoadSample())}
              >
                {seedingDemo ? 'Working…' : sampleCount > 0 ? 'Remove samples' : 'Add samples'}
              </button>
            </div>
          </section>
        </div>

        {/* Right Column: Profile & AI / LLM Model Configuration */}
        <div className="settings-col">
          <form className="settings-card" onSubmit={(e) => void handleSaveProfile(e)}>
            <p className="eyebrow-mono">ACCOUNT &amp; WORKSPACE</p>
            <h2 className="settings-card__title">Profile &amp; locale</h2>

            <div className="folio-dialog__row">
              <div className="auth-field">
                <label className="auth-label" htmlFor="set-first-name">
                  First name
                </label>
                <input
                  id="set-first-name"
                  name="first_name"
                  type="text"
                  className="auth-input"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                />
              </div>
              <div className="auth-field">
                <label className="auth-label" htmlFor="set-last-name">
                  Last name
                </label>
                <input
                  id="set-last-name"
                  name="last_name"
                  type="text"
                  className="auth-input"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                />
              </div>
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="set-email">
                Email address
              </label>
              <input
                id="set-email"
                name="email"
                type="email"
                className="auth-input"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="set-timezone">
                Timezone
              </label>
              <select
                id="set-timezone"
                name="timezone_name"
                className="auth-input"
                value={timezoneName}
                onChange={(e) => setTimezoneName(e.target.value)}
              >
                {timezoneOptions(timezoneName).map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
              <p className="auth-footer-note">Decides when your day ends and what “today” means.</p>
            </div>

            <div className="settings-card__footer">
              {profileChanged && <span className="unsaved-hint">Unsaved changes</span>}
              <button
                type="submit"
                className="onb-continue-btn"
                disabled={savingProfile || !profileChanged}
              >
                {savingProfile ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </form>

          <form className="settings-card" onSubmit={(e) => {
              e.preventDefault()
              void handleSaveAiConfig()
            }}>
            <p className="eyebrow-mono">AI · WHO WRITES THE ARTICLE</p>
            <h2 className="settings-card__title">Model &amp; tone</h2>
            <p className="settings-card__copy">
              {llmProvider === 'local'
                ? 'Folio splits your notes into items with fixed rules and keeps your wording. Nothing leaves this server.'
                : hasCustomKey
                  ? 'Your notes are sent to this provider to write the article and the checklist.'
                  : 'Add an API key to have a model write your articles. Without a key Folio uses its built-in rules.'}
            </p>

            <div className="folio-dialog__row">
              <div className="auth-field">
                <label className="auth-label" htmlFor="set-llm-provider">
                  Provider
                </label>
                <select
                  id="set-llm-provider"
                  name="llm_provider"
                  className="auth-input"
                  value={llmProvider}
                  onChange={(e) => {
                    const next = e.target.value as typeof llmProvider
                    setLlmProvider(next)
                    const suggested = MODEL_PRESETS[next]?.[0]
                    if (suggested) setLlmModel(next === user.llm_provider ? user.llm_model || suggested : suggested)
                  }}
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="local">Built-in rules, no AI</option>
                </select>
              </div>

              {llmProvider !== 'local' && (
              <div className="auth-field">
                <label className="auth-label" htmlFor="set-llm-model">
                  Model
                </label>
                <input
                  id="set-llm-model"
                  name="llm_model"
                  type="text"
                  list="folio-model-suggestions"
                  className="auth-input"
                  value={llmModel}
                  onChange={(e) => setLlmModel(e.target.value)}
                />
                <datalist id="folio-model-suggestions">
                  {(MODEL_PRESETS[llmProvider] ?? []).map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              )}
            </div>

            {llmProvider !== 'local' && (
            <div className="auth-field">
              <label className="auth-label" htmlFor="set-api-key">
                API key {hasCustomKey ? '· saved' : ''}
              </label>
              <input
                id="set-api-key"
                name="llm_api_key"
                type="password"
                className="auth-input"
                autoComplete="off"
                placeholder={
                  hasCustomKey ? 'Paste a new key to replace it' : 'Paste your key…'
                }
                value={llmApiKey}
                onChange={(e) => setLlmApiKey(e.target.value)}
              />
              <p className="auth-footer-note">
                Encrypted in the database and never shown again, not even to you.
              </p>
            </div>
            )}

            <div className="auth-field">
              <label className="auth-label" htmlFor="set-article-tone">
                Article style
              </label>
              <select
                id="set-article-tone"
                name="article_tone"
                className="auth-input"
                value={articleTone}
                onChange={(e) => setArticleTone(e.target.value as typeof articleTone)}
              >
                <option value="editorial">Editorial: headings and a takeaway</option>
                <option value="concise">Concise: short and to the point</option>
                <option value="reflective">Reflective: a calm evening story</option>
              </select>
            </div>

            <div className="settings-card__footer">
              {hasCustomKey && (
                <button
                  type="button"
                  className="parsed-action-pill"
                  disabled={savingAi}
                  onClick={() => void handleSaveAiConfig(true)}
                >
                  Remove key
                </button>
              )}
              {aiChanged && <span className="unsaved-hint">Unsaved changes</span>}
              <button type="submit" className="onb-continue-btn" disabled={savingAi || !aiChanged}>
                {savingAi ? 'Saving…' : 'Save AI settings'}
              </button>
            </div>
          </form>
        </div>
      </main>
      )}
    </div>
  )
}
