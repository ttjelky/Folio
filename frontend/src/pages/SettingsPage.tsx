import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { AutoTextarea } from '../components/AutoTextarea'
import { Segmented } from '../components/Segmented'
import { Switch } from '../components/Switch'
import { WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { browserTimezone, currentZoneName } from '../lib/dates'
import { forgetUser } from '../lib/draftStore'
import { askConfirm, toast, toastError } from '../lib/feedback'
import {
  createPillar,
  deleteAccount,
  deletePillar,
  disconnectGoogleCalendar,
  fetchSettings,
  importNotebook,
  loadDemoNotebook,
  removeSampleNotebook,
  updatePillar,
  updateSettings,
  type Pillar,
  type PillarTheme,
  type SettingsResponse,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'
import { forgetPush, pushState, turnPushOff, turnPushOn, type PushState } from '../lib/push'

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
  | { kind: 'name' | 'email' | 'timezone' | 'ai' | 'github' | 'delete' }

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

function count(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`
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
  const [push, setPush] = useState<PushState>('unavailable')
  const [changingReminder, setChangingReminder] = useState(false)
  const [importing, setImporting] = useState(false)
  const importRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    void pushState().then(setPush, () => {})
  }, [])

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

  const handlePush = async (on: boolean) => {
    setChangingReminder(true)
    try {
      await (on ? turnPushOn(user.push_key) : turnPushOff())
      return true
    } catch (err) {
      toastError(err, 'Unable to change notifications on this device.')
      return false
    } finally {
      setPush(await pushState().catch(() => 'unavailable' as const))
      setChangingReminder(false)
    }
  }

  const handleReminder = async (on: boolean) => {
    // Without email this device is the only way to be reached.
    if (on && !user.email_available && push !== 'on' && !(await handlePush(true))) return
    await saveNow({ reminder_time: on ? '20:30' : null })
  }

  const handleImport = async (file: File) => {
    setImporting(true)
    try {
      const added = await importNotebook(file)
      await refresh()
      const parts = [
        added.days && count(added.days, 'day'),
        added.projects && count(added.projects, 'project'),
        added.updates && count(added.updates, 'update'),
      ].filter(Boolean)
      toast(
        (parts.length ? `Added ${parts.join(', ')}.` : 'Nothing new in this file.') +
          (added.skipped_days ? ` ${count(added.skipped_days, 'day')} you already have stayed as they are.` : ''),
      )
    } catch (err) {
      toastError(err, 'Unable to read this file.')
    } finally {
      setImporting(false)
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
  const canRemind = user.email_available || push === 'on' || push === 'off'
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
                  user.reminder_time
                    ? undefined
                    : canRemind
                      ? 'When the day is still empty.'
                      : push === 'blocked'
                        ? 'Notifications for Folio are blocked in this browser.'
                        : 'On a phone, add Folio to the home screen and open it from there.'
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
                  disabled={changingReminder || (!canRemind && !user.reminder_time)}
                  onChange={(on) => void handleReminder(on)}
                />
              </Row>
              {user.reminder_time && user.email_available && (
                <Row label="Remind by email">
                  <Switch
                    label="Remind by email"
                    checked={user.reminder_by_email}
                    onChange={(reminder_by_email) => void saveNow({ reminder_by_email })}
                  />
                </Row>
              )}
              {user.reminder_time && push !== 'unavailable' && (
                <Row
                  label="Remind on this device"
                  hint={
                    push === 'blocked'
                      ? 'Notifications for Folio are blocked in this browser.'
                      : undefined
                  }
                >
                  <Switch
                    label="Remind on this device"
                    checked={push === 'on'}
                    disabled={changingReminder || push === 'blocked'}
                    onChange={(on) => void handlePush(on)}
                  />
                </Row>
              )}
              <Row
                label="GitHub token"
                hint="Only for commits of private repositories."
                value={user.has_github_token ? 'Saved' : 'Add'}
                onClick={() => edit({ kind: 'github' })}
              />
              <Row label="Your data" hint="All days and projects as Markdown and JSON.">
                <a className="parsed-action-pill" href="/api/settings/export/" download>
                  Download
                </a>
              </Row>
              <Row label="Bring days back" hint="From a file you downloaded here. Nothing you have is replaced.">
                <input
                  ref={importRef}
                  type="file"
                  accept=".zip,application/zip"
                  aria-label="File from Folio"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void handleImport(file)
                  }}
                />
                <button
                  type="button"
                  className="parsed-action-pill"
                  disabled={importing}
                  onClick={() => importRef.current?.click()}
                >
                  {importing ? 'Reading…' : 'Choose file'}
                </button>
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

            <div className="settings-leave">
              <button type="button" className="btn-secondary-outline" onClick={() => void onLogout()}>
                Sign out
              </button>
              <button type="button" className="text-btn" onClick={() => edit({ kind: 'delete' })}>
                Delete account
              </button>
            </div>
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
      {editing?.kind === 'delete' && (
        <DeleteAccountDialog key={dialogKey} {...dialogProps} user={user} />
      )}
      {editing?.kind === 'github' && (
        <FieldDialog
          key={dialogKey}
          {...dialogProps}
          title="GitHub token"
          copy={
            user.has_github_token
              ? 'A token is saved. Paste a new one, or save an empty field to remove it.'
              : 'A fine-grained token that may read Contents of your repositories is enough.'
          }
          initial=""
          onSave={(github_token) => save({ github_token })}
        >
          {(value, setValue) => (
            <input
              type="password"
              className="auth-input"
              aria-label="GitHub token"
              autoComplete="off"
              maxLength={255}
              data-autofocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </FieldDialog>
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

function DeleteAccountDialog({ open, onClose, user }: DialogProps & { user: FolioUser }) {
  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)

  const handleSubmit = async () => {
    setDeleting(true)
    try {
      await deleteAccount(confirm)
    } catch (err) {
      toastError(err, 'Unable to delete the account.')
      setDeleting(false)
      return
    }
    await forgetPush()
    forgetUser(user.id)
    // A fresh page keeps nothing of the account in memory either.
    window.location.assign('/')
  }

  return (
    <Modal
      open={open}
      title="Delete your account?"
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={deleting}
      doneLabel="Deleted"
      actions={
        <>
          <button type="button" className="btn-secondary-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="onb-continue-btn is-danger" disabled={deleting || !confirm}>
            Delete everything
          </button>
        </>
      }
    >
      <p className="folio-dialog__copy">
        All your days, projects and settings will be deleted. This cannot be undone, so{' '}
        <a href="/api/settings/export/" download>
          download a copy
        </a>{' '}
        first. Events in your Google Calendar stay there.
      </p>
      <div className="auth-field">
        <label className="auth-label" htmlFor="delete-confirm">
          {user.has_password ? 'Your password' : 'Type your email to confirm'}
        </label>
        <input
          id="delete-confirm"
          type={user.has_password ? 'password' : 'email'}
          className="auth-input"
          autoComplete={user.has_password ? 'current-password' : 'off'}
          required
          data-autofocus
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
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
