import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import dotSync6 from '../assets/figma/dot-sync-6.svg'
import folioIcon from '../assets/brand/folio-mark.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import { getPillarGlyphSrc } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  completeOnboarding,
  fetchPillars,
  initGoogleCalendar,
  loadDemoNotebook,
  savePillarsBulk,
  type PillarTheme,
} from '../lib/folioApi'

interface OnboardingPageProps {
  user: FolioUser
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

interface DraftPillar {
  key: string
  id?: number
  name: string
  description: string
  weight: number
  theme: PillarTheme
  sticker_slug: string
}

const WEIGHT_OPTIONS = [1.0, 1.5, 2.0, 2.5]

const QUICK_ADD_PRESETS: Array<{
  name: string
  description: string
  weight: number
  theme: PillarTheme
  sticker_slug: string
}> = [
  {
    name: 'Creative',
    description: 'Design, photography, shaders & side experiments',
    weight: 1.5,
    theme: 'lavender',
    sticker_slug: 'mini-desk-synth',
  },
  {
    name: 'Writing',
    description: 'Essays, technical notes, blogging & reflection',
    weight: 1.5,
    theme: 'sun',
    sticker_slug: 'banana-bunch',
  },
  {
    name: 'Fitness',
    description: 'Strength sessions, cardio, hikes & recovery',
    weight: 1.0,
    theme: 'health',
    sticker_slug: 'ceramic-matcha-mug',
  },
]

function roleLabelForWeight(weight: number): string {
  if (weight >= 2.0) return `Primary focus · ${weight.toFixed(1)}x`
  if (weight >= 1.5) return `Core growth · ${weight.toFixed(1)}x`
  return `Daily foundation · ${weight.toFixed(1)}x`
}

export default function OnboardingPage({
  user,
  onUserUpdated,
  onNavigate,
}: OnboardingPageProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [pillars, setPillars] = useState<DraftPillar[]>([
    {
      key: 'eng',
      name: 'Engineering',
      description: 'Coding, architecture, shipping features & debugging',
      weight: 2.0,
      theme: 'eng',
      sticker_slug: 'pixel-cursor',
    },
    {
      key: 'study',
      name: 'Study',
      description: 'Exam prep, math sprints, reading & structured learning',
      weight: 1.5,
      theme: 'study',
      sticker_slug: 'clay-pink-eraser',
    },
    {
      key: 'health',
      name: 'Health',
      description: 'Running, workouts, mobility & physical reset',
      weight: 1.0,
      theme: 'health',
      sticker_slug: 'ceramic-matcha-mug',
    },
  ])
  const [saving, setSaving] = useState(false)
  const [calendarConnected, setCalendarConnected] = useState(Boolean(user.google_calendar_id))
  const [calendarEmail, setCalendarEmail] = useState(user.google_connected_email || user.email)
  const [error, setError] = useState<string | null>(null)

  const customDialogRef = useRef<HTMLDialogElement | null>(null)
  const dialogTitleId = useId()
  const [customName, setCustomName] = useState('')
  const [customDesc, setCustomDesc] = useState('')
  const [customTheme, setCustomTheme] = useState<PillarTheme>('lavender')
  const [customWeight, setCustomWeight] = useState(1.5)

  useEffect(() => {
    const controller = new AbortController()
    fetchPillars(controller.signal)
      .then((existing) => {
        if (existing.length > 0) {
          setPillars(
            existing.map((p) => ({
              key: `p-${p.id}`,
              id: p.id,
              name: p.name,
              description: p.description,
              weight: p.weight,
              theme: p.theme,
              sticker_slug: p.sticker_slug,
            })),
          )
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  const sampleEfforts = [4, 3, 3, 2]
  const sampleRows = pillars.slice(0, 4).map((p, idx) => {
    const effort = sampleEfforts[idx] ?? 3
    const pts = Math.round(p.weight * effort * 10) / 10
    return { ...p, effort, pts }
  })
  const sampleTotal = Math.round(sampleRows.reduce((acc, r) => acc + r.pts, 0) * 10) / 10

  const handleWeightChange = (key: string, weight: number) => {
    setPillars((prev) => prev.map((p) => (p.key === key ? { ...p, weight } : p)))
  }

  const handleRemovePillar = (key: string) => {
    if (pillars.length <= 1) return
    setPillars((prev) => prev.filter((p) => p.key !== key))
  }

  const handleQuickAdd = (preset: (typeof QUICK_ADD_PRESETS)[number]) => {
    if (pillars.some((p) => p.name.toLowerCase() === preset.name.toLowerCase())) return
    setPillars((prev) => [
      ...prev,
      {
        key: `preset-${preset.name}-${Date.now()}`,
        ...preset,
      },
    ])
  }

  const handleAddCustomPillar = (e: FormEvent) => {
    e.preventDefault()
    if (!customName.trim()) return
    setPillars((prev) => [
      ...prev,
      {
        key: `custom-${Date.now()}`,
        name: customName.trim(),
        description: customDesc.trim() || 'Focused daily execution & progress',
        weight: customWeight,
        theme: customTheme,
        sticker_slug: 'banana-bunch',
      },
    ])
    setCustomName('')
    setCustomDesc('')
    customDialogRef.current?.close()
  }

  const handleSaveStep1 = async () => {
    setSaving(true)
    setError(null)
    try {
      const saved = await savePillarsBulk(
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
        saved.map((p) => ({
          key: `p-${p.id}`,
          id: p.id,
          name: p.name,
          description: p.description,
          weight: p.weight,
          theme: p.theme,
          sticker_slug: p.sticker_slug,
        })),
      )
      setStep(2)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save pillars.')
    } finally {
      setSaving(false)
    }
  }

  const handleConnectCalendar = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await initGoogleCalendar(calendarEmail.trim())
      setCalendarConnected(true)
      onUserUpdated(res.user)
      setStep(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize calendar.')
    } finally {
      setSaving(false)
    }
  }

  const handleFinish = async (loadSample = false) => {
    setSaving(true)
    setError(null)
    try {
      if (loadSample) {
        const res = await loadDemoNotebook()
        onUserUpdated(res.user)
      } else {
        await savePillarsBulk(
          pillars.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            weight: p.weight,
            theme: p.theme,
            sticker_slug: p.sticker_slug,
          })),
        )
        const res = await completeOnboarding()
        onUserUpdated(res.user)
      }
      onNavigate('/app')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finish setup.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="onb-page" data-node-id="61:159">
      <header className="onb-topbar" data-node-id="61:160">
        <a
          href="/"
          className="brand-mark"
          data-node-id="61:161"
          onClick={(e) => {
            e.preventDefault()
            onNavigate('/')
          }}
        >
          <span className="asset-box asset-box--28" aria-hidden="true">
            <img src={folioIcon} alt="" />
          </span>
          <span className="brand-mark-text">Folio</span>
        </a>

        <nav className="onb-steps" aria-label="Onboarding progress" data-node-id="61:167">
          <button
            type="button"
            className={`onb-step-pill ${step === 1 ? 'is-active' : step > 1 ? 'is-done' : ''}`}
            aria-current={step === 1 ? 'step' : undefined}
            onClick={() => setStep(1)}
          >
            <span className="onb-step-num">01</span>
            <span>Focus Pillars</span>
          </button>
          <span className="onb-step-arrow" aria-hidden="true">
            →
          </span>
          <button
            type="button"
            className={`onb-step-pill ${step === 2 ? 'is-active' : step > 2 ? 'is-done' : ''}`}
            aria-current={step === 2 ? 'step' : undefined}
            onClick={() => setStep(2)}
          >
            <span className="onb-step-num">02</span>
            <span>Google Calendar</span>
          </button>
          <span className="onb-step-arrow" aria-hidden="true">
            →
          </span>
          <button
            type="button"
            className={`onb-step-pill ${step === 3 ? 'is-active' : ''}`}
            aria-current={step === 3 ? 'step' : undefined}
            onClick={() => setStep(3)}
          >
            <span className="onb-step-num">03</span>
            <span>First Dump</span>
          </button>
        </nav>

        <button
          type="button"
          className="onb-skip-btn"
          data-node-id="61:179"
          disabled={saving}
          onClick={() => void handleFinish(false)}
        >
          Skip for now
        </button>
      </header>

      <main className="onb-shell" data-node-id="61:180">
        {error && (
          <p className="auth-form-error" role="alert">
            {error}
          </p>
        )}

        {step === 1 && (
          <>
            <div className="onb-heading-block" data-node-id="61:181">
              <p className="onb-eyebrow">STEP 1 OF 3 · PERSONALIZE YOUR SCORING</p>
              <h1 className="onb-title">Set up your Focus Pillars</h1>
              <p className="onb-subtitle">
                Choose 3–4 areas you care about most and set how heavily each one counts toward your
                daily pts. You can tweak weights or add pillars anytime in Settings.
              </p>
            </div>

            <div className="onb-columns" data-node-id="61:185">
              <div className="onb-builder-list" data-node-id="61:186">
                {pillars.map((pillar) => (
                  <article
                    key={pillar.key}
                    className="onb-pillar-card"
                    data-node-id="61:187"
                  >
                    <div className="onb-pillar-card__top">
                      <div className="onb-pillar-card__identity">
                        <span
                          className={`onb-pillar-icon onb-pillar-icon--${pillar.theme}`}
                          aria-hidden="true"
                        >
                          <span className="asset-box asset-box--11">
                            <img src={getPillarGlyphSrc(pillar.theme, '11')} alt="" />
                          </span>
                        </span>
                        <div className="onb-pillar-card__copy">
                          <h2 className="onb-pillar-card__name">{pillar.name}</h2>
                          <p className="onb-pillar-card__desc">{pillar.description}</p>
                        </div>
                      </div>

                      <div className="onb-pillar-card__badges">
                        <span className={`onb-role-pill onb-role-pill--${pillar.theme}`}>
                          {roleLabelForWeight(pillar.weight)}
                        </span>
                        {pillars.length > 1 && (
                          <button
                            type="button"
                            className="onb-remove-pillar"
                            aria-label={`Remove ${pillar.name}`}
                            onClick={() => handleRemovePillar(pillar.key)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="onb-pillar-card__bottom">
                      <span className="onb-weight-label">WEIGHT MULTIPLIER</span>
                      <div
                        className="onb-weight-group"
                        role="group"
                        aria-label={`${pillar.name} weight multiplier`}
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
                              onClick={() => handleWeightChange(pillar.key, w)}
                            >
                              {w.toFixed(1)}x
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </article>
                ))}

                <div className="onb-quick-add" data-node-id="61:253">
                  <span className="onb-quick-add__label">Add another:</span>
                  {QUICK_ADD_PRESETS.map((preset) => {
                    const alreadyAdded = pillars.some(
                      (p) => p.name.toLowerCase() === preset.name.toLowerCase(),
                    )
                    return (
                      <button
                        key={preset.name}
                        type="button"
                        disabled={alreadyAdded}
                        className="onb-quick-pill"
                        onClick={() => handleQuickAdd(preset)}
                      >
                        + {preset.name}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    className="onb-quick-pill onb-quick-pill--dashed"
                    onClick={() => customDialogRef.current?.showModal()}
                  >
                    + Custom pillar
                  </button>
                </div>
              </div>

              <aside className="onb-preview-card" data-node-id="61:263">
                <p className="eyebrow-mono">LIVE PREVIEW · HOW YOUR PTS WORK</p>
                <h2 className="onb-preview-title">Sample evening score</h2>

                <div className="onb-preview-rows">
                  {sampleRows.map((row) => (
                    <div key={row.key} className="onb-preview-row">
                      <div className="onb-preview-row__left">
                        <span className="asset-box asset-box--7" aria-hidden="true">
                          <img src={getPillarGlyphSrc(row.theme, '7')} alt="" />
                        </span>
                        <span>
                          {row.name} ({row.weight.toFixed(1)}x) × Effort {row.effort}
                        </span>
                      </div>
                      <span className="onb-preview-row__pts">{row.pts.toFixed(1)} pts</span>
                    </div>
                  ))}
                </div>

                <div className="onb-preview-total">
                  <span className="onb-preview-total__pts">Total: {sampleTotal.toFixed(1)} pts</span>
                  <span className="onb-preview-total__pace">Pace: Above usual</span>
                </div>

                <div className="onb-how-box" data-node-id="61:288">
                  <h3 className="onb-how-box__title">How Folio tracks your pace</h3>
                  <ul className="onb-how-box__list">
                    <li>AI groups similar actions into up to 12 clean items per day.</li>
                    <li>
                      First 14 days show only pts — no percentages while learning your rhythm.
                    </li>
                    <li>
                      Your 28-day baseline uses normal days only — rest &amp; sick days never
                      penalize you.
                    </li>
                  </ul>
                </div>
              </aside>
            </div>

            <footer className="onb-bottom-bar" data-node-id="61:299">
              <span className="meta-mono">
                {pillars.length} {pillars.length === 1 ? 'pillar' : 'pillars'} configured ·
                Recommended: 3–4 pillars
              </span>
              <button
                type="button"
                className="onb-continue-btn"
                disabled={saving}
                onClick={() => void handleSaveStep1()}
              >
                {saving ? 'Saving pillars…' : 'Continue to Google Calendar →'}
              </button>
            </footer>
          </>
        )}

        {step === 2 && (
          <section className="onb-step-card">
            <p className="onb-eyebrow">STEP 2 OF 3 · ISOLATED SECONDARY CALENDAR</p>
            <h1 className="onb-title">Connect Google Calendar</h1>
            <p className="onb-subtitle">
              Folio creates a dedicated secondary calendar named{' '}
              <strong>“Folio — Daily Log”</strong> so your retrospective accomplishments never
              clutter your work meetings, and mirror natively to Apple Calendar.
            </p>

            <div className="onb-gcal-preview">
              <div className="onb-gcal-preview__badge">
                <span className="asset-box asset-box--15" aria-hidden="true">
                  <img src={iconCalendarSync} alt="" />
                </span>
                <span>Folio — Daily Log</span>
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img src={dotSync6} alt="" />
                </span>
                <span className="onb-gcal-preview__status">
                  {calendarConnected ? 'Connected' : 'Isolated secondary calendar'}
                </span>
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="onb-gcal-email">
                  Google Calendar account email
                </label>
                <input
                  id="onb-gcal-email"
                  name="google_email"
                  type="email"
                  className="auth-input"
                  value={calendarEmail}
                  onChange={(e) => setCalendarEmail(e.target.value)}
                  placeholder="oleksii@gmail.com"
                />
              </div>
            </div>

            <div className="onb-step-actions">
              <button
                type="button"
                className="btn-secondary-outline"
                onClick={() => setStep(1)}
              >
                ← Back to Pillars
              </button>
              <div className="onb-step-actions__right">
                <button
                  type="button"
                  className="btn-secondary-outline"
                  onClick={() => setStep(3)}
                >
                  Skip calendar for now
                </button>
                <button
                  type="button"
                  className="onb-continue-btn"
                  disabled={saving}
                  onClick={() => void handleConnectCalendar()}
                >
                  {saving ? ' Provisioning calendar…' : 'Create “Folio — Daily Log” Calendar →'}
                </button>
              </div>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="onb-step-card">
            <p className="onb-eyebrow">STEP 3 OF 3 · READY FOR TONIGHT</p>
            <h1 className="onb-title">Your notebook is ready, {user.first_name || 'friend'}</h1>
            <p className="onb-subtitle">
              Start with a fresh blank page for tonight&apos;s evening brain-dump, or load the
              showcase notebook (20 logged days, calibrated 28-day baseline chart, and 3 project
              devlogs) to explore every view right away.
            </p>

            <div className="onb-finish-choices">
              <div className="onb-choice-card">
                <span className="eyebrow-mono">FRESH NOTEBOOK</span>
                <h2 className="onb-choice-card__title">Start writing tonight&apos;s dump</h2>
                <p className="onb-choice-card__copy">
                  Begin at Day 1 of 14 baseline calibration with your {pillars.length} configured
                  Focus Pillars.
                </p>
                <button
                  type="button"
                  className="onb-continue-btn"
                  disabled={saving}
                  onClick={() => void handleFinish(false)}
                >
                  Open TodayStudio →
                </button>
              </div>

              <div className="onb-choice-card onb-choice-card--subtle">
                <span className="eyebrow-mono">EXPLORE POPULATED DATA</span>
                <h2 className="onb-choice-card__title">Load sample notebook &amp; devlogs</h2>
                <p className="onb-choice-card__copy">
                  Pre-populates historical dumps, December heatmap cells, rich inline photo articles,
                  and 3 Projects.
                </p>
                <button
                  type="button"
                  className="btn-secondary-outline"
                  disabled={saving}
                  onClick={() => void handleFinish(true)}
                >
                  Load sample data &amp; open →
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <dialog
        ref={customDialogRef}
        className="folio-dialog"
        aria-labelledby={dialogTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <form className="folio-dialog__body" onSubmit={handleAddCustomPillar}>
          <h1 id={dialogTitleId} className="folio-dialog__title">
            Add custom Focus Pillar
          </h1>
          <div className="auth-field">
            <label className="auth-label" htmlFor="custom-pillar-name">
              Pillar name
            </label>
            <input
              id="custom-pillar-name"
              name="name"
              type="text"
              className="auth-input"
              placeholder="e.g. Research, Languages, Music"
              required
              autoFocus
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
            />
          </div>
          <div className="auth-field">
            <label className="auth-label" htmlFor="custom-pillar-desc">
              Short description
            </label>
            <input
              id="custom-pillar-desc"
              name="description"
              type="text"
              className="auth-input"
              placeholder="What counts toward this pillar?"
              value={customDesc}
              onChange={(e) => setCustomDesc(e.target.value)}
            />
          </div>
          <div className="folio-dialog__row">
            <div className="auth-field">
              <label className="auth-label" htmlFor="custom-pillar-theme">
                Color &amp; glyph
              </label>
              <select
                id="custom-pillar-theme"
                name="theme"
                className="auth-input"
                value={customTheme}
                onChange={(e) => setCustomTheme(e.target.value as PillarTheme)}
              >
                <option value="eng">Engineering Blue (●)</option>
                <option value="study">Study Rose (◆)</option>
                <option value="health">Health Mint (■)</option>
                <option value="lavender">Creative Lavender</option>
                <option value="sun">Warm Sun</option>
              </select>
            </div>
            <div className="auth-field">
              <label className="auth-label" htmlFor="custom-pillar-weight">
                Weight multiplier
              </label>
              <select
                id="custom-pillar-weight"
                name="weight"
                className="auth-input"
                value={customWeight}
                onChange={(e) => setCustomWeight(Number(e.target.value))}
              >
                {WEIGHT_OPTIONS.map((w) => (
                  <option key={w} value={w}>
                    {w.toFixed(1)}x
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="folio-dialog__actions">
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => customDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="onb-continue-btn">
              Add pillar
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
