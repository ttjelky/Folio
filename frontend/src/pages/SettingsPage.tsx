import { useEffect, useState, type FormEvent } from 'react'

import img3DBananaBunch from '../assets/figma/3d-banana-bunch.png'
import img3DCeramicMatchaMug from '../assets/figma/3d-ceramic-matcha-mug.png'
import img3DClayPinkEraser from '../assets/figma/3d-clay-pink-eraser.png'
import img3DMiniDeskSynth from '../assets/figma/3d-mini-desk-synth.png'
import img3DRetro35MmCamera from '../assets/figma/3d-retro-35mm-camera.png'
import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import stickerPixelCursor from '../assets/figma/sticker-pixel-cursor.svg'
import toggleSwitchOn from '../assets/figma/toggle-switch-on.svg'
import { getPillarGlyphSrc, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  disconnectGoogleCalendar,
  fetchSettings,
  initGoogleCalendar,
  loadDemoNotebook,
  savePillarsBulk,
  updateSettings,
  type PillarTheme,
} from '../lib/folioApi'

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
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  openai: ['gpt-4o-mini', 'gpt-4.1'],
  anthropic: ['claude-sonnet-4-5', 'claude-haiku-4-5'],
  local: ['builtin-structured-v1'],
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
  const [llmModel, setLlmModel] = useState(user.llm_model || 'gemini-2.5-flash')
  const [llmApiKey, setLlmApiKey] = useState('')
  const [hasCustomKey, setHasCustomKey] = useState(Boolean(user.has_custom_api_key))
  const [articleTone, setArticleTone] = useState<'editorial' | 'concise' | 'reflective'>(
    user.article_tone || 'editorial',
  )
  const [autoSyncCalendar, setAutoSyncCalendar] = useState<boolean>(
    user.auto_sync_calendar ?? true,
  )

  const [pillars, setPillars] = useState<EditablePillarRow[]>([])
  const [stats, setStats] = useState<{ logs_count: number; projects_count: number }>({
    logs_count: 0,
    projects_count: 0,
  })

  const [savingProfile, setSavingProfile] = useState(false)
  const [savingPillars, setSavingPillars] = useState(false)
  const [savingAi, setSavingAi] = useState(false)
  const [togglingCal, setTogglingCal] = useState(false)
  const [seedingDemo, setSeedingDemo] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchSettings(controller.signal)
      .then((res) => {
        onUserUpdated(res.user)
        setFirstName(res.user.first_name || '')
        setLastName(res.user.last_name || '')
        setEmail(res.user.email || '')
        setTimezoneName(res.user.timezone_name || 'Europe/Kyiv')
        setLlmProvider(res.user.llm_provider || 'gemini')
        setLlmModel(res.user.llm_model || 'gemini-2.5-flash')
        setHasCustomKey(Boolean(res.user.has_custom_api_key))
        setArticleTone(res.user.article_tone || 'editorial')
        setAutoSyncCalendar(res.user.auto_sync_calendar ?? true)
        setStats(res.stats)
        setPillars(
          res.pillars.map((p) => ({
            key: `p-${p.id}`,
            id: p.id,
            name: p.name,
            description: p.description,
            weight: p.weight,
            theme: p.theme,
            sticker_slug: p.sticker_slug || 'pixel-cursor',
          })),
        )
      })
      .catch(() => {})
    return () => controller.abort()
  }, [onUserUpdated])

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    setError(null)
    setNotice(null)
    try {
      const res = await updateSettings({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email: email.trim(),
        timezone_name: timezoneName.trim(),
        auto_sync_calendar: autoSyncCalendar,
      })
      onUserUpdated(res.user)
      setNotice('Profile & workspace preferences saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleSaveAiConfig = async (e: FormEvent, clearKey = false) => {
    e.preventDefault()
    setSavingAi(true)
    setError(null)
    setNotice(null)
    try {
      const res = await updateSettings({
        llm_provider: llmProvider,
        llm_model: llmModel.trim(),
        llm_api_key: clearKey ? '' : llmApiKey.trim() || undefined,
        clear_api_key: clearKey,
        article_tone: articleTone,
      })
      onUserUpdated(res.user)
      setHasCustomKey(Boolean(res.user.has_custom_api_key))
      setLlmApiKey('')
      setNotice(
        clearKey
          ? 'Removed custom API key; falling back to default parser.'
          : 'AI synthesis model configuration updated.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save AI settings.')
    } finally {
      setSavingAi(false)
    }
  }

  const handleSavePillars = async () => {
    setSavingPillars(true)
    setError(null)
    setNotice(null)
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
      setPillars(
        updated.map((p) => ({
          key: `p-${p.id}`,
          id: p.id,
          name: p.name,
          description: p.description,
          weight: p.weight,
          theme: p.theme,
          sticker_slug: p.sticker_slug,
        })),
      )
      setNotice('Focus Pillars & historical weighted scores recalculated.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update Focus Pillars.')
    } finally {
      setSavingPillars(false)
    }
  }

  const handleAddPillarRow = () => {
    setPillars((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}`,
        name: 'New Pillar',
        description: 'Focused work & daily momentum',
        weight: 1.5,
        theme: 'lavender',
        sticker_slug: 'mini-desk-synth',
      },
    ])
  }

  const handleConnectCalendar = async () => {
    setTogglingCal(true)
    setError(null)
    try {
      const res = await initGoogleCalendar(user.email)
      onUserUpdated(res.user)
      setNotice(`Connected isolated secondary calendar "${res.calendar_name}".`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect Google Calendar.')
    } finally {
      setTogglingCal(false)
    }
  }

  const handleDisconnectCalendar = async () => {
    setTogglingCal(true)
    setError(null)
    try {
      const res = await disconnectGoogleCalendar()
      onUserUpdated(res.user)
      setNotice('Google Calendar disconnected.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect calendar.')
    } finally {
      setTogglingCal(false)
    }
  }

  const handleLoadShowcase = async () => {
    setSeedingDemo(true)
    setError(null)
    try {
      const res = await loadDemoNotebook()
      onUserUpdated(res.user)
      const refreshed = await fetchSettings()
      setStats(refreshed.stats)
      setNotice(
        `Loaded showcase notebook (${refreshed.stats.logs_count} entries & ${refreshed.stats.projects_count} projects).`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sample data.')
    } finally {
      setSeedingDemo(false)
    }
  }

  return (
    <div className="ws-page ws-page--settings">
      <WorkspaceNav active="settings" onNavigate={onNavigate} />

      <div className="proj-header-bar">
        <div className="proj-title-group">
          <h1 className="log-page-title">Settings</h1>
          <span className="log-meta-pill">
            {stats.logs_count} dumps · {stats.projects_count} projects · {pillars.length} pillars
          </span>
        </div>

        <button
          type="button"
          className="btn-secondary-outline settings-signout-btn"
          onClick={() => void onLogout()}
        >
          Sign out
        </button>
      </div>

      {error && (
        <p className="studio-alert studio-alert--full" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="studio-toast studio-toast--full" role="status">
          {notice}
        </p>
      )}

      <main className="settings-grid">
        {/* Left Column: Focus Pillars + Google Calendar Integration */}
        <div className="settings-col">
          <section className="settings-card">
            <div className="settings-card__head">
              <div>
                <p className="eyebrow-mono">FOCUS PILLARS · WEIGHTS &amp; STICKERS</p>
                <h2 className="settings-card__title">Personalize your scoring multipliers</h2>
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
              <button
                type="button"
                className="onb-continue-btn"
                disabled={savingPillars}
                onClick={() => void handleSavePillars()}
              >
                {savingPillars ? 'Saving pillars…' : 'Save Focus Pillars'}
              </button>
            </div>
          </section>

          {/* Google Calendar & Demo Notebook */}
          <section className="settings-card">
            <p className="eyebrow-mono">INTEGRATIONS · GOOGLE CALENDAR</p>
            <h2 className="settings-card__title">Isolated “Folio — Daily Log” calendar</h2>
            <p className="settings-card__copy">
              Completed daily checklists stamp into a dedicated secondary Google Calendar so your
              retrospective progress mirrors cleanly to iOS, macOS, and web calendars.
            </p>

            <div className="settings-gcal-row">
              <div className="gcal-sync-pill">
                <span className="asset-box asset-box--15" aria-hidden="true">
                  <img src={iconCalendarSync} alt="" />
                </span>
                <span className="gcal-sync-pill__name">
                  {user.google_calendar_id ? 'Folio — Daily Log' : 'Not connected'}
                </span>
                {user.google_calendar_id && (
                  <>
                    <span className="asset-box asset-box--6" aria-hidden="true">
                      <img src={dotSync6} alt="" />
                    </span>
                    <span className="gcal-sync-pill__state">Synced</span>
                  </>
                )}
              </div>

              {user.google_calendar_id ? (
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
                  disabled={togglingCal}
                  onClick={() => void handleConnectCalendar()}
                >
                  {togglingCal ? 'Connecting…' : 'Connect Google Calendar'}
                </button>
              )}
            </div>

            <div className="publish-options-card__row">
              <span className="publish-options-card__label">
                Auto-enable calendar sync on manual articles
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={autoSyncCalendar}
                aria-label="Auto-enable calendar sync"
                className="folio-switch-btn"
                onClick={() => setAutoSyncCalendar((prev) => !prev)}
              >
                {autoSyncCalendar ? (
                  <span className="asset-box asset-box--switch" aria-hidden="true">
                    <img src={toggleSwitchOn} alt="" />
                  </span>
                ) : (
                  <span className="folio-switch-off-track" aria-hidden="true">
                    <span className="folio-switch-off-thumb" />
                  </span>
                )}
              </button>
            </div>

            <div className="parsed-divider" />

            <div className="settings-demo-row">
              <div>
                <h3 className="settings-demo-title">Showcase sample notebook</h3>
                <p className="settings-demo-sub">
                  Populate 20 historical logs, inline photo essays, and 3 devlog projects.
                </p>
              </div>
              <button
                type="button"
                className="parsed-action-pill"
                disabled={seedingDemo}
                onClick={() => void handleLoadShowcase()}
              >
                {seedingDemo ? 'Loading…' : 'Load sample data'}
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
                <option value="Europe/Kyiv">Europe/Kyiv (EET/EEST)</option>
                <option value="UTC">UTC</option>
                <option value="Europe/London">Europe/London</option>
                <option value="Europe/Berlin">Europe/Berlin</option>
                <option value="America/New_York">America/New_York</option>
                <option value="America/Los_Angeles">America/Los_Angeles</option>
              </select>
            </div>

            <div className="settings-card__footer">
              <button type="submit" className="onb-continue-btn" disabled={savingProfile}>
                {savingProfile ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </form>

          <form className="settings-card" onSubmit={(e) => void handleSaveAiConfig(e, false)}>
            <p className="eyebrow-mono">AI SYNTHESIS · STRUCTURED OUTPUTS</p>
            <h2 className="settings-card__title">LLM model &amp; editorial tone</h2>
            <p className="settings-card__copy">
              Configure which model transforms your evening brain-dumps and project patch notes into
              strict JSON outputs. When no external API key is set, Folio uses its built-in
              bilingual structured parser offline.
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
                    if (suggested) setLlmModel(suggested)
                  }}
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="local">Built-in Structured Parser (Offline)</option>
                </select>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="set-llm-model">
                  Model identifier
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
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="set-api-key">
                Provider API key {hasCustomKey ? '(Custom key active)' : '(Optional)'}
              </label>
              <input
                id="set-api-key"
                name="llm_api_key"
                type="password"
                className="auth-input"
                autoComplete="off"
                placeholder={
                  hasCustomKey ? '•••••••••••••••••••• (stored securely)' : 'Paste API key…'
                }
                value={llmApiKey}
                onChange={(e) => setLlmApiKey(e.target.value)}
              />
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="set-article-tone">
                Journal synthesis style
              </label>
              <select
                id="set-article-tone"
                name="article_tone"
                className="auth-input"
                value={articleTone}
                onChange={(e) => setArticleTone(e.target.value as typeof articleTone)}
              >
                <option value="editorial">Editorial Notebook (Subtopics &amp; Takeaway)</option>
                <option value="concise">Concise Field Notes (Tight summary)</option>
                <option value="reflective">Calm &amp; Reflective (Evening narrative)</option>
              </select>
            </div>

            <div className="settings-card__footer">
              {hasCustomKey && (
                <button
                  type="button"
                  className="parsed-action-pill"
                  disabled={savingAi}
                  onClick={(e) => void handleSaveAiConfig(e, true)}
                >
                  Clear API key
                </button>
              )}
              <button type="submit" className="onb-continue-btn" disabled={savingAi}>
                {savingAi ? 'Saving…' : 'Save AI configuration'}
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  )
}
