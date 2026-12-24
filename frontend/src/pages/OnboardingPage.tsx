import { useEffect, useState } from 'react'

import folioIcon from '../assets/brand/folio-mark.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import { getPillarGlyphSrc } from '../components/WorkspaceNav'
import { Modal } from '../components/Modal'
import type { FolioUser } from '../lib/authApi'
import { toastError } from '../lib/feedback'
import {
  completeOnboarding,
  fetchPillars,
  loadDemoNotebook,
  savePillarsBulk,
  type PillarTheme,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'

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
  // Back from Google the pillars are already saved, so the setup goes on from the last step.
  const [step, setStep] = useState<1 | 2 | 3>(user.google_calendar_connected ? 3 : 1)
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
  const [customOpen, setCustomOpen] = useState(false)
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
      .catch(() => {
        // The default pillars above stay; saving them reports a real outage.
      })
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

  const handleAddCustomPillar = () => {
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
    setCustomOpen(false)
  }

  const handleSaveStep1 = async () => {
    setSaving(true)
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
      toastError(err, 'Unable to save pillars.')
    } finally {
      setSaving(false)
    }
  }

  const handleConnectCalendar = async () => {
    setSaving(true)
    try {
      await goToGoogle('/onboarding')
    } catch (err) {
      toastError(err, 'Unable to open Google sign-in.')
      setSaving(false)
    }
  }

  const handleFinish = async (loadSample = false) => {
    setSaving(true)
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
      toastError(err, 'Unable to finish setup.')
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
                    onClick={() => setCustomOpen(true)}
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
                    <li>Your notes become up to 12 items a day.</li>
                    <li>
                      The first 7 days show only points while Folio learns your rhythm.
                    </li>
                    <li>
                      Your baseline is the average of your last 7 normal days. Rest &amp; sick days
                      never count against you.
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
              Folio adds each day to its own <strong>“Folio — Daily Log”</strong> calendar. It cannot
              see or change your other calendars.
            </p>

            <div className="onb-gcal-preview">
              <div className="onb-gcal-preview__badge">
                <span className="asset-box asset-box--15" aria-hidden="true">
                  <img src={iconCalendarSync} alt="" />
                </span>
                <span>Folio — Daily Log</span>
                <span className="onb-gcal-preview__status">
                  {user.google_calendar_connected
                    ? `Connected${user.google_connected_email ? ` · ${user.google_connected_email}` : ''}`
                    : user.google_available
                      ? 'Not connected yet'
                      : 'Not set up on this server'}
                </span>
              </div>
              {!user.google_available && (
                <p className="settings-card__copy">
                  This Folio server has no Google credentials yet, so this step can wait. You can
                  connect a calendar later in Settings.
                </p>
              )}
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
                {user.google_available && !user.google_calendar_connected ? (
                  <>
                    <button
                      type="button"
                      className="btn-secondary-outline"
                      onClick={() => setStep(3)}
                    >
                      Skip for now
                    </button>
                    <button
                      type="button"
                      className="onb-continue-btn"
                      disabled={saving}
                      onClick={() => void handleConnectCalendar()}
                    >
                      {saving ? 'Opening Google…' : 'Connect Google Calendar →'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="onb-continue-btn" onClick={() => setStep(3)}>
                    Continue →
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="onb-step-card">
            <p className="onb-eyebrow">STEP 3 OF 3 · READY FOR TONIGHT</p>
            <h1 className="onb-title">Your notebook is ready{user.first_name && `, ${user.first_name}`}</h1>
            <p className="onb-subtitle">
              Start with a blank page, or look around a filled notebook first. Sample days can be
              removed in Settings.
            </p>

            <div className="onb-finish-choices">
              <div className="onb-choice-card">
                <span className="eyebrow-mono">FRESH NOTEBOOK</span>
                <h2 className="onb-choice-card__title">Start writing tonight&apos;s dump</h2>
                <p className="onb-choice-card__copy">
                  Folio shows points from day one and your pace after 7 normal days.
                </p>
                <button
                  type="button"
                  className="onb-continue-btn"
                  disabled={saving}
                  onClick={() => void handleFinish(false)}
                >
                  Open Folio →
                </button>
              </div>

              <div className="onb-choice-card onb-choice-card--subtle">
                <span className="eyebrow-mono">EXPLORE POPULATED DATA</span>
                <h2 className="onb-choice-card__title">Load sample notebook &amp; devlogs</h2>
                <p className="onb-choice-card__copy">
                  20 example days, articles with photos and 3 projects.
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

      <Modal
        open={customOpen}
        title="Add a Focus Pillar"
        onClose={() => setCustomOpen(false)}
        onSubmit={handleAddCustomPillar}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => setCustomOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="onb-continue-btn" disabled={!customName.trim()}>
              Add pillar
            </button>
          </>
        }
      >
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
            data-autofocus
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
      </Modal>
    </div>
  )
}
