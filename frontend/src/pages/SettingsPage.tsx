import { useEffect, useState, type ReactNode } from 'react'

import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { AutoTextarea } from '../components/AutoTextarea'
import { Segmented } from '../components/Segmented'
import { Switch } from '../components/Switch'
import { WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { browserTimezone, currentZoneName } from '../lib/dates'
import { askConfirm, toast, toastError } from '../lib/feedback'
import {
  createPillar,
  deletePillar,
  disconnectGoogleCalendar,
  fetchSettings,
  loadDemoNotebook,
  removeSampleNotebook,
  updatePillar,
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

type Provider = 'gemini' | 'openai' | 'anthropic' | 'local'
type Tone = 'editorial' | 'concise' | 'reflective'

type Editing =
  | { kind: 'pillar'; pillar: Pillar | null }
  | { kind: 'name' | 'email' | 'timezone' | 'ai' }

const MAX_PILLARS = 8

const THEMES: Array<{ value: PillarTheme; label: string }> = [
  { value: 'eng', label: 'Blue' },
  { value: 'study', label: 'Rose' },
  { value: 'health', label: 'Mint' },
  { value: 'lavender', label: 'Lavender' },
  { value: 'sun', label: 'Yellow' },
]

const PROVIDERS: Array<{ value: Provider; label: string }> = [
  { value: 'gemini', label: 'Gemini' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Claude' },
  { value: 'local', label: 'No AI' },
]

const MODEL_PRESETS: Record<Provider, string[]> = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-carbon'],
  openai: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
  local: [],
}

function timezoneOptions(current: string): string[] {
  const known = Intl.supportedValuesOf('timeZone').map(currentZoneName)
  return [...new Set([current, browserTimezone(), 'UTC', ...known])].sort()
}

function zoneLabel(zone: string): string {
  return zone.replaceAll('_', ' ')
}

/** Every setting is one row with its value; pressing the row opens only that setting. */
export default function SettingsPage({
  user,
  onUserUpdated,
  onLogout,
  onNavigate,
}: SettingsPageProps) {
  const [pillars, setPillars] = useState<Pillar[]>([])
  const [stats, setStats] = useState<SettingsResponse['stats'] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  const [editing, setEditing] = useState<Editing | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogKey, setDialogKey] = useState(0)

  const [togglingCal, setTogglingCal] = useState(false)
  const [changingSamples, setChangingSamples] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoadError(null)
    fetchSettings(controller.signal)
      .then((res) => {
        onUserUpdated(res.user)
        setPillars(res.pillars)
        setStats(res.stats)
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Please try again.')
        }
      })
    return () => controller.abort()
  }, [onUserUpdated, reloadCount])

  const edit = (next: Editing) => {
    setEditing(next)
    setDialogKey((n) => n + 1)
    setDialogOpen(true)
  }

  const closeDialog = () => setDialogOpen(false)

  const save = async (input: Parameters<typeof updateSettings>[0]) => {
    const res = await updateSettings(input)
    onUserUpdated(res.user)
  }

  const saveNow = async (input: Parameters<typeof updateSettings>[0]) => {
    try {
      await save(input)
    } catch (err) {
      toastError(err, 'Unable to save this setting.')
    }
  }

  const handlePillarSaved = (saved: Pillar) => {
    setPillars((prev) =>
      prev.some((p) => p.id === saved.id)
        ? prev.map((p) => (p.id === saved.id ? saved : p))
        : [...prev, saved],
    )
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

  const refresh = async () => {
    const res = await fetchSettings()
    setPillars(res.pillars)
    setStats(res.stats)
  }

  const handleAddSamples = async () => {
    setChangingSamples(true)
    try {
      const res = await loadDemoNotebook()
      onUserUpdated(res.user)
      await refresh()
      toast(`Added ${res.logs_created} sample days and ${res.projects_created} projects.`)
    } catch (err) {
      toastError(err, 'Unable to load the sample data.')
    } finally {
      setChangingSamples(false)
    }
  }

  const handleRemoveSamples = async () => {
    const confirmed = await askConfirm({
      title: 'Remove the sample data?',
      body: `${stats?.sample_logs_count ?? 0} sample days and ${
        stats?.sample_projects_count ?? 0
      } sample projects will be deleted. Everything you wrote yourself stays.`,
      confirmLabel: 'Remove samples',
      danger: true,
    })
    if (!confirmed) return
    setChangingSamples(true)
    try {
      const res = await removeSampleNotebook()
      await refresh()
      toast(`Removed ${res.logs_removed} sample days and ${res.projects_removed} projects.`)
    } catch (err) {
      toastError(err, 'Unable to remove the sample data.')
    } finally {
      setChangingSamples(false)
    }
  }

  const hasSamples = stats !== null && stats.sample_logs_count + stats.sample_projects_count > 0
  const provider = PROVIDERS.find((p) => p.value === user.llm_provider) ?? PROVIDERS[0]
  const timezone = user.timezone_name || browserTimezone()
  const dialogProps = { open: dialogOpen, onClose: closeDialog }

  return (
    <div className="ws-page ws-page--settings">
      <WorkspaceNav active="settings" onNavigate={onNavigate} />

      <div className="settings-page">
        <h1 className="log-page-title">Settings</h1>

        {loadError ? (
          <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
        ) : !stats ? (
          <PageSkeleton shape="list" />
        ) : (
          <main className="settings-sections">
            <Section title="Focus pillars" copy="A pillar with 2× adds twice as much to your daily score.">
              {pillars.map((pillar) => (
                <Row
                  key={pillar.id}
                  dot={pillar.theme}
                  label={pillar.name}
                  value={`${pillar.weight}×`}
                  onClick={() => edit({ kind: 'pillar', pillar })}
                />
              ))}
              {pillars.length < MAX_PILLARS && (
                <Row label="+ Add pillar" quiet onClick={() => edit({ kind: 'pillar', pillar: null })} />
              )}
            </Section>

            <Section title="Articles">
              <Row label="Style">
                <Segmented<Tone>
                  label="Article style"
                  value={user.article_tone || 'editorial'}
                  options={[
                    { value: 'editorial', label: 'Editorial' },
                    { value: 'concise', label: 'Short' },
                    { value: 'reflective', label: 'Reflective' },
                  ]}
                  onChange={(article_tone) => void saveNow({ article_tone })}
                />
              </Row>
              <Row
                label="AI"
                value={
                  provider.value === 'local'
                    ? 'Off'
                    : user.has_custom_api_key
                      ? provider.label
                      : 'No key yet'
                }
                onClick={() => edit({ kind: 'ai' })}
              />
            </Section>

            <Section title="Google Calendar">
              {user.google_calendar_connected ? (
                <>
                  <Row label="Connected" hint={user.google_connected_email}>
                    <button
                      type="button"
                      className="parsed-action-pill"
                      disabled={togglingCal}
                      onClick={() => void handleDisconnectCalendar()}
                    >
                      Disconnect
                    </button>
                  </Row>
                  <Row label="Add new days automatically">
                    <Switch
                      label="Add new days automatically"
                      checked={user.auto_sync_calendar ?? true}
                      onChange={(auto_sync_calendar) => void saveNow({ auto_sync_calendar })}
                    />
                  </Row>
                </>
              ) : (
                <Row
                  label="Not connected"
                  hint={
                    user.google_available
                      ? 'Folio only uses its own separate calendar.'
                      : 'This server has no Google keys yet. The README explains how to add them.'
                  }
                >
                  {user.google_available && (
                    <button
                      type="button"
                      className="parsed-action-pill"
                      disabled={togglingCal}
                      onClick={() => void handleConnectCalendar()}
                    >
                      {togglingCal ? 'Opening…' : 'Connect'}
                    </button>
                  )}
                </Row>
              )}
            </Section>

            <Section title="Account">
              <Row
                label="Name"
                value={user.first_name || 'Add'}
                onClick={() => edit({ kind: 'name' })}
              />
              <Row label="Email" value={user.email} onClick={() => edit({ kind: 'email' })} />
              <Row
                label="Time zone"
                value={zoneLabel(timezone)}
                onClick={() => edit({ kind: 'timezone' })}
              />
              <Row
                label="Evening reminder"
                hint={
                  !user.email_available
                    ? 'This server cannot send email yet.'
                    : user.reminder_time
                      ? undefined
                      : 'An email when the day is still empty.'
                }
              >
                {user.reminder_time && (
                  <input
                    key={user.reminder_time}
                    type="time"
                    className="auth-input settings-time"
                    aria-label="Reminder time"
                    required
                    defaultValue={user.reminder_time}
                    onBlur={(e) => {
                      const { value } = e.target
                      if (value && value !== user.reminder_time) void saveNow({ reminder_time: value })
                    }}
                  />
                )}
                <Switch
                  label="Evening reminder"
                  checked={Boolean(user.reminder_time)}
                  disabled={!user.email_available && !user.reminder_time}
                  onChange={(on) => void saveNow({ reminder_time: on ? '20:30' : null })}
                />
              </Row>
              <Row label="Your data" hint="All days and projects as Markdown and JSON.">
                <a className="parsed-action-pill" href="/api/settings/export/" download>
                  Download
                </a>
              </Row>
              <Row
                label="Sample data"
                hint={
                  hasSamples
                    ? `${stats.sample_logs_count} days and ${stats.sample_projects_count} projects`
                    : 'Example days to look around with'
                }
              >
                <button
                  type="button"
                  className="parsed-action-pill"
                  disabled={changingSamples}
                  onClick={() => void (hasSamples ? handleRemoveSamples() : handleAddSamples())}
                >
                  {changingSamples ? 'Working…' : hasSamples ? 'Remove' : 'Add'}
                </button>
              </Row>
            </Section>

            <button
              type="button"
              className="btn-secondary-outline settings-signout-btn"
              onClick={() => void onLogout()}
            >
              Sign out
            </button>
          </main>
        )}
      </div>

      {editing?.kind === 'pillar' && (
        <PillarDialog
          key={dialogKey}
          {...dialogProps}
          pillar={editing.pillar}
          canRemove={pillars.length > 1}
          onSaved={handlePillarSaved}
          onRemoved={(id) => setPillars((prev) => prev.filter((p) => p.id !== id))}
        />
      )}
      {editing?.kind === 'ai' && (
        <AiDialog key={dialogKey} {...dialogProps} user={user} onSave={save} />
      )}
      {editing?.kind === 'name' && (
        <FieldDialog
          key={dialogKey}
          {...dialogProps}
          title="Name"
          initial={user.first_name}
          onSave={(first_name) => save({ first_name })}
        >
          {(value, setValue) => (
            <input
              type="text"
              className="auth-input"
              aria-label="Name"
              autoComplete="given-name"
              maxLength={150}
              data-autofocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </FieldDialog>
      )}
      {editing?.kind === 'email' && (
        <FieldDialog
          key={dialogKey}
          {...dialogProps}
          title="Email"
          copy="You sign in with this address."
          initial={user.email}
          onSave={(email) => save({ email })}
        >
          {(value, setValue) => (
            <input
              type="email"
              className="auth-input"
              aria-label="Email"
              autoComplete="email"
              required
              data-autofocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </FieldDialog>
      )}
      {editing?.kind === 'timezone' && (
        <FieldDialog
          key={dialogKey}
          {...dialogProps}
          title="Time zone"
          copy="Decides when your day ends."
          initial={timezone}
          onSave={(timezone_name) => save({ timezone_name })}
        >
          {(value, setValue) => (
            <select
              className="auth-input"
              aria-label="Time zone"
              data-autofocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            >
              {timezoneOptions(timezone).map((zone) => (
                <option key={zone} value={zone}>
                  {zoneLabel(zone)}
                </option>
              ))}
            </select>
          )}
        </FieldDialog>
      )}
    </div>
  )
}

function Section({ title, copy, children }: { title: string; copy?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="settings-section__title">{title}</h2>
      {copy && <p className="settings-section__copy">{copy}</p>}
      <div className="settings-list">{children}</div>
    </section>
  )
}

interface RowProps {
  label: string
  hint?: string
  value?: string
  dot?: PillarTheme
  quiet?: boolean
  /** With it the whole row is one button. */
  onClick?: () => void
  children?: ReactNode
}

function Row({ label, hint, value, dot, quiet = false, onClick, children }: RowProps) {
  const content = (
    <>
      {dot && <span className={`theme-dot theme-dot--${dot}`} aria-hidden="true" />}
      <span className="settings-row__label">
        {label}
        {hint && <span className="settings-row__hint">{hint}</span>}
      </span>
      {value && <span className="settings-row__value">{value}</span>}
      {children}
    </>
  )
  return onClick ? (
    <button
      type="button"
      className={`settings-row ${quiet ? 'settings-row--quiet' : ''}`}
      onClick={onClick}
    >
      {content}
    </button>
  ) : (
    <div className="settings-row">{content}</div>
  )
}

interface DialogProps {
  open: boolean
  onClose: () => void
}

function DialogActions({
  saving,
  disabled,
  onClose,
}: {
  saving: boolean
  disabled?: boolean
  onClose: () => void
}) {
  return (
    <>
      <button type="button" className="btn-secondary-outline" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" className="onb-continue-btn" disabled={saving || disabled}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </>
  )
}

function FieldDialog({
  open,
  onClose,
  title,
  copy,
  initial,
  onSave,
  children,
}: DialogProps & {
  title: string
  copy?: string
  initial: string
  onSave: (value: string) => Promise<void>
  children: (value: string, setValue: (value: string) => void) => ReactNode
}) {
  const [value, setValue] = useState(initial)
  const [saving, setSaving] = useState(false)

  const handleSubmit = async () => {
    setSaving(true)
    try {
      await onSave(value.trim())
      onClose()
    } catch (err) {
      toastError(err, 'Unable to save this setting.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      actions={<DialogActions saving={saving} onClose={onClose} />}
    >
      {copy && <p className="folio-dialog__copy">{copy}</p>}
      {children(value, setValue)}
    </Modal>
  )
}

function PillarDialog({
  open,
  onClose,
  pillar,
  canRemove,
  onSaved,
  onRemoved,
}: DialogProps & {
  pillar: Pillar | null
  canRemove: boolean
  onSaved: (pillar: Pillar) => void
  onRemoved: (id: number) => void
}) {
  const [name, setName] = useState(pillar?.name ?? '')
  const [description, setDescription] = useState(pillar?.description ?? '')
  const [weight, setWeight] = useState(pillar?.weight ?? 1)
  const [theme, setTheme] = useState<PillarTheme>(pillar?.theme ?? 'lavender')
  const [saving, setSaving] = useState(false)
  /** The same card asks before it removes the pillar. */
  const [asking, setAsking] = useState(false)

  const weights = [...new Set([1, 1.5, 2, 2.5, pillar?.weight ?? 1])].sort((a, b) => a - b)

  const handleSubmit = async () => {
    setSaving(true)
    try {
      const input = { name: name.trim(), description: description.trim(), weight, theme }
      onSaved(pillar ? await updatePillar(pillar.id, input) : await createPillar(input))
      onClose()
    } catch (err) {
      toastError(err, 'Unable to save this pillar.')
    } finally {
      setSaving(false)
    }
  }

  const handleRemove = async () => {
    if (!pillar) return
    setSaving(true)
    try {
      await deletePillar(pillar.id)
      onRemoved(pillar.id)
      onClose()
    } catch (err) {
      toastError(err, 'Unable to remove this pillar.')
    } finally {
      setSaving(false)
    }
  }

  if (pillar && asking) {
    return (
      <Modal
        open={open}
        view="remove"
        title={`Remove “${pillar.name}”?`}
        onClose={() => setAsking(false)}
        onSubmit={() => void handleRemove()}
        saving={saving}
        doneLabel="Removed"
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              data-autofocus
              onClick={() => setAsking(false)}
            >
              Cancel
            </button>
            <button type="submit" className="onb-continue-btn is-danger" disabled={saving}>
              Remove
            </button>
          </>
        }
      >
        <p className="folio-dialog__copy">
          New items can no longer use it. Past items keep it, so older scores stay the same.
        </p>
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      title={pillar ? 'Edit pillar' : 'New pillar'}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      actions={
        <>
          {pillar && canRemove && (
            <button
              type="button"
              className="text-btn settings-remove-btn"
              disabled={saving}
              onClick={() => setAsking(true)}
            >
              Remove
            </button>
          )}
          <DialogActions saving={saving} disabled={!name.trim()} onClose={onClose} />
        </>
      }
    >
      <div className="auth-field">
        <label className="auth-label" htmlFor="pillar-name">
          Name
        </label>
        <input
          id="pillar-name"
          type="text"
          className="auth-input"
          autoComplete="off"
          maxLength={80}
          required
          data-autofocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="auth-field">
        <label className="auth-label" htmlFor="pillar-description">
          What belongs here
        </label>
        <AutoTextarea
          oneLine
          id="pillar-description"
          className="auth-input"
          placeholder="e.g. workouts, walks, sleep"
          maxLength={220}
          value={description}
          onValue={setDescription}
        />
      </div>
      <div className="settings-choice">
        <span className="auth-label">Counts</span>
        <Segmented
          label="How much it counts"
          value={String(weight)}
          options={weights.map((w) => ({ value: String(w), label: `${w}×` }))}
          onChange={(value) => setWeight(Number(value))}
        />
      </div>
      <fieldset className="settings-choice">
        <legend className="visually-hidden">Colour</legend>
        <span className="auth-label" aria-hidden="true">
          Colour
        </span>
        <span className="theme-picker">
          {THEMES.map((option) => (
            <label key={option.value} title={option.label}>
              <input
                type="radio"
                name="pillar-theme"
                className="visually-hidden"
                aria-label={option.label}
                checked={theme === option.value}
                onChange={() => setTheme(option.value)}
              />
              <span className={`theme-dot theme-dot--${option.value}`} aria-hidden="true" />
            </label>
          ))}
        </span>
      </fieldset>
    </Modal>
  )
}

function AiDialog({
  open,
  onClose,
  user,
  onSave,
}: DialogProps & {
  user: FolioUser
  onSave: (input: Parameters<typeof updateSettings>[0]) => Promise<void>
}) {
  const [provider, setProvider] = useState<Provider>(user.llm_provider || 'gemini')
  const [model, setModel] = useState(user.llm_model || '')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)

  const hasKey = Boolean(user.has_custom_api_key)
  const sameProvider = provider === user.llm_provider

  const changeProvider = (next: Provider) => {
    setProvider(next)
    setApiKey('')
    setModel((next === user.llm_provider && user.llm_model) || MODEL_PRESETS[next][0] || '')
  }

  const handleSubmit = async () => {
    setSaving(true)
    try {
      await onSave({
        llm_provider: provider,
        llm_model: model.trim() || undefined,
        llm_api_key: apiKey.trim() || undefined,
      })
      onClose()
    } catch (err) {
      toastError(err, 'Unable to save AI settings.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title="AI"
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      actions={<DialogActions saving={saving} onClose={onClose} />}
    >
      <Segmented
        label="Provider"
        className="settings-providers"
        value={provider}
        options={PROVIDERS}
        onChange={changeProvider}
      />
      <p className="folio-dialog__copy">
        {provider === 'local'
          ? 'Folio lists what you did in your own words. Nothing leaves this server.'
          : 'Your notes are sent to this provider, which writes the article and the list.'}
        {hasKey && !sameProvider && ' Your saved key will be removed.'}
      </p>
      {provider !== 'local' && (
        <>
          <div className="auth-field">
            <label className="auth-label" htmlFor="ai-key">
              API key
            </label>
            <input
              id="ai-key"
              type="password"
              className="auth-input"
              autoComplete="off"
              placeholder={hasKey && sameProvider ? 'Saved. Paste a new one to replace it' : 'Paste your key'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
          <div className="auth-field">
            <label className="auth-label" htmlFor="ai-model">
              Model
            </label>
            <input
              id="ai-model"
              type="text"
              list="ai-model-suggestions"
              className="auth-input"
              autoComplete="off"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            <datalist id="ai-model-suggestions">
              {MODEL_PRESETS[provider].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
        </>
      )}
    </Modal>
  )
}
