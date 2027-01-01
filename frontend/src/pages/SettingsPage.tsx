import { useEffect, useRef, useState, type ReactNode } from 'react'

import { KeyPageLink } from '../components/KeyPageLink'
import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { AutoTextarea } from '../components/AutoTextarea'
import { Segmented } from '../components/Segmented'
import { Switch } from '../components/Switch'
import { WorkspaceNav } from '../components/WorkspaceNav'
import {
  changeEmail,
  changePassword,
  requestPasswordLink,
  sendConfirmation,
  type FolioUser,
} from '../lib/authApi'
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
import { MODEL_PRESETS, PROVIDERS, type Provider } from '../lib/aiProviders'
import { setTheme, useTheme, type Theme } from '../lib/theme'
import { LANGUAGES, getLanguage, many, num, rich, t, times, type Language, type Text } from '../lib/i18n'
import { SETTINGS_SECTIONS, type SectionId } from '../lib/settingsSections'
import { forgetPush, pushState, turnPushOff, turnPushOn, type PushState } from '../lib/push'

interface SettingsPageProps {
  user: FolioUser
  /** Changes with every link followed, also one to this page. */
  place: object
  onUserUpdated: (user: FolioUser) => void
  onLogout: () => Promise<void>
  onNavigate: (path: string) => void
}

type Tone = 'editorial' | 'concise' | 'reflective'

type Editing =
  | { kind: 'pillar'; pillar: Pillar | null }
  | { kind: 'name' | 'email' | 'password' | 'timezone' | 'ai' | 'github' | 'delete' }

const MAX_PILLARS = 8

/** The section is in the address, so a link can open it and a reload stays there. */
function sectionFromAddress(): SectionId {
  const wanted = new URLSearchParams(window.location.search).get('section')
  return SETTINGS_SECTIONS.find(({ id }) => id === wanted)?.id ?? 'pillars'
}

const TONES: Record<Tone, Text> = { editorial: 'Editorial', concise: 'Short', reflective: 'Reflective' }

const LOOKS: Record<Theme, Text> = { auto: 'Auto|theme', light: 'Light|theme', dark: 'Dark|theme' }

/** One and the same day in every style; an empty title is a style without titles. */
const SAMPLES: Record<Tone, Array<{ title?: Text; text: Text }>> = {
  editorial: [
    { title: 'One line, one morning', text: 'The login bug hid in a single line, and by noon it was gone.' },
    { title: 'Along the river', text: 'Five kilometres, slower than last week and much happier.' },
  ],
  concise: [{ text: 'Fixed the login bug before noon. Ran 5 km in the evening, slower than last week.' }],
  reflective: [
    {
      text: 'Who would have thought that one line could take a whole morning. The run along the river helped me let the day go.',
    },
  ],
}

const THEMES: Array<{ value: PillarTheme; label: Text }> = [
  { value: 'eng', label: 'Blue' },
  { value: 'study', label: 'Rose' },
  { value: 'health', label: 'Mint' },
  { value: 'lavender', label: 'Lavender' },
  { value: 'sun', label: 'Yellow' },
]

function timezoneOptions(current: string): string[] {
  const known = Intl.supportedValuesOf('timeZone').map(currentZoneName)
  return [...new Set([current, browserTimezone(), 'UTC', ...known])].sort()
}

function zoneLabel(zone: string): string {
  return zone.replaceAll('_', ' ')
}

function sampleCounts(days: number, projects: number) {
  return {
    days: many(days, '{n} day', '{n} days'),
    projects: many(projects, '{n} project', '{n} projects'),
  }
}

/** Sections on the left tell what they are set to; the chosen one is a sheet in its own colour. */
export default function SettingsPage({
  user,
  place,
  onUserUpdated,
  onLogout,
  onNavigate,
}: SettingsPageProps) {
  const theme = useTheme()
  const [section, setSection] = useState(sectionFromAddress)
  const [openedAt, setOpenedAt] = useState(place)
  if (openedAt !== place) {
    setOpenedAt(place)
    setSection(sectionFromAddress())
  }
  const navRef = useRef<HTMLElement | null>(null)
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
  const [sendingLetter, setSendingLetter] = useState(false)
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
          setLoadError(err instanceof Error ? err.message : t('Please try again.'))
        }
      })
    return () => controller.abort()
  }, [onUserUpdated, reloadCount])

  const openSection = (id: SectionId) => {
    setSection(id)
    window.history.replaceState({}, '', `/app/settings?section=${id}`)
  }

  // On a phone the sections are a row that scrolls.
  const loaded = stats !== null
  useEffect(() => {
    const nav = navRef.current
    const tab = nav?.querySelector<HTMLElement>('[aria-current]')
    if (nav && tab) nav.scrollTo({ left: tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' })
  }, [section, loaded])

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
      toastError(err, t('Unable to save this setting.'))
    }
  }

  const handlePush = async (on: boolean) => {
    setChangingReminder(true)
    try {
      await (on ? turnPushOn(user.push_key) : turnPushOff())
      return true
    } catch (err) {
      toastError(err, t('Unable to change notifications on this device.'))
      return false
    } finally {
      setPush(await pushState().catch(() => 'unavailable' as const))
      setChangingReminder(false)
    }
  }

  const handleSendLetter = async () => {
    setSendingLetter(true)
    try {
      await sendConfirmation()
      toast(t('The letter is on its way to {email}.', { email: user.email }))
    } catch (err) {
      toastError(err, t('Please try again.'))
    } finally {
      setSendingLetter(false)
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
        added.days && many(added.days, '{n} day', '{n} days'),
        added.projects && many(added.projects, '{n} project', '{n} projects'),
        added.updates && many(added.updates, '{n} update', '{n} updates'),
      ].filter(Boolean)
      toast(
        (parts.length ? t('Added {what}.', { what: parts.join(', ') }) : t('Nothing new in this file.')) +
          (added.skipped_days
            ? ` ${many(
                added.skipped_days,
                '{n} day you already have stayed as it is.',
                '{n} days you already have stayed as they are.',
              )}`
            : ''),
      )
    } catch (err) {
      toastError(err, t('Unable to read this file.'))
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
      await goToGoogle('/app/settings?section=connections')
    } catch (err) {
      toastError(err, t('Unable to open Google sign-in.'))
      setTogglingCal(false)
    }
  }

  const handleDisconnectCalendar = async () => {
    const confirmed = await askConfirm({
      title: t('Disconnect Google Calendar?'),
      body: t('Events that are already in your calendar stay there. New entries will no longer be added.'),
      confirmLabel: t('Disconnect'),
      danger: true,
    })
    if (!confirmed) return
    setTogglingCal(true)
    try {
      const res = await disconnectGoogleCalendar()
      onUserUpdated(res.user)
      toast(t('Google Calendar disconnected.'))
    } catch (err) {
      toastError(err, t('Unable to disconnect Google Calendar.'))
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
      toast(t('Added {days} and {projects}.', sampleCounts(res.logs_created, res.projects_created)))
    } catch (err) {
      toastError(err, t('Unable to load the sample data.'))
    } finally {
      setChangingSamples(false)
    }
  }

  const handleRemoveSamples = async () => {
    const confirmed = await askConfirm({
      title: t('Remove the sample data?'),
      body: t(
        'The sample days and projects ({days}, {projects}) will be deleted. Everything you wrote yourself stays.',
        sampleCounts(stats?.sample_logs_count ?? 0, stats?.sample_projects_count ?? 0),
      ),
      confirmLabel: t('Remove samples'),
      danger: true,
    })
    if (!confirmed) return
    setChangingSamples(true)
    try {
      const res = await removeSampleNotebook()
      await refresh()
      toast(t('Removed {days} and {projects}.', sampleCounts(res.logs_removed, res.projects_removed)))
    } catch (err) {
      toastError(err, t('Unable to remove the sample data.'))
    } finally {
      setChangingSamples(false)
    }
  }

  const hasSamples = stats !== null && stats.sample_logs_count + stats.sample_projects_count > 0
  const provider = PROVIDERS.find((p) => p.value === user.llm_provider) ?? PROVIDERS[0]
  const timezone = user.timezone_name || browserTimezone()
  const canRemind = user.email_available || push === 'on' || push === 'off'
  const tone: Tone = user.article_tone || 'editorial'
  const heaviest = Math.max(1, ...pillars.map((p) => p.weight))
  const aiState =
    provider.value === 'local' ? t('Off') : user.has_custom_api_key || user.ai_ready ? provider.label : t('No key yet')
  /** What a section is set to, in a few words. */
  const states: Record<SectionId, string> = {
    pillars: pillars.map((p) => p.name).join(', '),
    articles: `${t(TONES[tone])} · ${provider.value === 'local' ? t('No AI') : aiState}`,
    day: user.reminder_time ? t('Reminder at {time}', { time: user.reminder_time }) : t('No reminder'),
    look: `${t(LOOKS[theme])} · ${LANGUAGES.find((l) => l.value === getLanguage())?.label ?? ''}`,
    connections:
      [user.google_calendar_connected && t('Google Calendar'), user.has_github_token && 'GitHub']
        .filter(Boolean)
        .join(', ') || t('Nothing connected'),
    account: user.email,
  }
  const dialogProps = { open: dialogOpen, onClose: closeDialog }

  return (
    <div className="ws-page ws-page--settings">
      <WorkspaceNav active="settings" onNavigate={onNavigate} />

      <div className="settings-page">
        <h1 className="log-page-title">{t('Settings')}</h1>

        {loadError ? (
          <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
        ) : !stats ? (
          <PageSkeleton shape="split" />
        ) : (
          <main className="settings-workspace">
            <nav ref={navRef} className="settings-nav" aria-label={t('Sections of the settings')}>
              {SETTINGS_SECTIONS.map(({ id, title, icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`settings-tab settings-tab--${id}`}
                  aria-current={id === section ? 'true' : undefined}
                  onClick={() => openSection(id)}
                >
                  <span className="settings-tab__icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24">
                      <path d={icon} />
                    </svg>
                  </span>
                  <span className="settings-tab__text">
                    <span className="settings-tab__title">{t(title)}</span>
                    <span className="settings-tab__state">{states[id]}</span>
                  </span>
                </button>
              ))}
            </nav>

            {section === 'pillars' && (
              <Sheet id="pillars" copy={t('A pillar with 2× adds twice as much to your daily score.')}>
                <ul className="pillar-bars">
                  {pillars.map((pillar) => (
                    <li key={pillar.id}>
                      <button
                        type="button"
                        className={`pillar-bar theme-dot--${pillar.theme}`}
                        style={{ width: `${(pillar.weight / heaviest) * 100}%` }}
                        onClick={() => edit({ kind: 'pillar', pillar })}
                      >
                        <span className="pillar-bar__name">{pillar.name}</span>
                        <span className="pillar-bar__weight">{times(pillar.weight)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {pillars.length < MAX_PILLARS && (
                  <button
                    type="button"
                    className="parsed-action-pill settings-add"
                    onClick={() => edit({ kind: 'pillar', pillar: null })}
                  >
                    {t('+ Add pillar')}
                  </button>
                )}
              </Sheet>
            )}

            {section === 'articles' && (
              <Sheet id="articles" copy={t('How Folio turns your notes into an entry.')}>
              <Row label={t('Style')}>
                <Segmented<Tone>
                  label={t('Article style')}
                  value={tone}
                  options={(Object.keys(TONES) as Tone[]).map((value) => ({ value, label: t(TONES[value]) }))}
                  onChange={(article_tone) => void saveNow({ article_tone })}
                />
              </Row>
              <StyleSample tone={tone} />
              <Row
                label={t('AI')}
                hint={provider.value !== 'local' && user.has_custom_api_key ? user.llm_model : undefined}
                value={aiState}
                onClick={() => edit({ kind: 'ai' })}
              />
              </Sheet>
            )}

            {section === 'day' && (
              <Sheet id="day" copy={t('When your day ends, and a nudge if it is still empty.')}>
              <Row
                label={t('Time zone')}
                value={zoneLabel(timezone)}
                onClick={() => edit({ kind: 'timezone' })}
              />
              <Row
                label={t('Evening reminder')}
                hint={
                  user.reminder_time
                    ? undefined
                    : canRemind
                      ? t('When the day is still empty.')
                      : push === 'blocked'
                        ? t('Notifications for Folio are blocked in this browser.')
                        : t('On a phone, add Folio to the home screen and open it from there.')
                }
              >
                {user.reminder_time && (
                  <input
                    key={user.reminder_time}
                    type="time"
                    className="auth-input settings-time"
                    aria-label={t('Reminder time')}
                    required
                    defaultValue={user.reminder_time}
                    onBlur={(e) => {
                      const { value } = e.target
                      if (value && value !== user.reminder_time) void saveNow({ reminder_time: value })
                    }}
                  />
                )}
                <Switch
                  label={t('Evening reminder')}
                  checked={Boolean(user.reminder_time)}
                  disabled={changingReminder || (!canRemind && !user.reminder_time)}
                  onChange={(on) => void handleReminder(on)}
                />
              </Row>
              {user.reminder_time && user.email_available && (
                <Row
                  label={t('Remind by email')}
                  hint={user.email_confirmed ? undefined : t('Comes once your email is confirmed, in Account and data.')}
                >
                  <Switch
                    label={t('Remind by email')}
                    checked={user.reminder_by_email}
                    onChange={(reminder_by_email) => void saveNow({ reminder_by_email })}
                  />
                </Row>
              )}
              {user.reminder_time && push !== 'unavailable' && (
                <Row
                  label={t('Remind on this device')}
                  hint={
                    push === 'blocked'
                      ? t('Notifications for Folio are blocked in this browser.')
                      : undefined
                  }
                >
                  <Switch
                    label={t('Remind on this device')}
                    checked={push === 'on'}
                    disabled={changingReminder || push === 'blocked'}
                    onChange={(on) => void handlePush(on)}
                  />
                </Row>
              )}
              </Sheet>
            )}

            {section === 'look' && (
              <Sheet id="look" copy={t('The theme is kept on this device, the language in your account.')}>
              <Row label={t('Language')}>
                <Segmented<Language>
                  label={t('Language')}
                  value={getLanguage()}
                  options={LANGUAGES}
                  onChange={(language) => void saveNow({ language })}
                />
              </Row>
              <Row label={t('Theme')}>
                <Segmented<Theme>
                  label={t('Theme')}
                  value={theme}
                  options={(Object.keys(LOOKS) as Theme[]).map((value) => ({ value, label: t(LOOKS[value]) }))}
                  onChange={setTheme}
                />
              </Row>
              </Sheet>
            )}

            {section === 'connections' && (
              <Sheet id="connections" copy={t('Folio works without them too.')}>
              {user.google_calendar_connected ? (
                <>
                  <Row label={t('Google Calendar')} hint={user.google_connected_email}>
                    <button
                      type="button"
                      className="parsed-action-pill"
                      disabled={togglingCal}
                      onClick={() => void handleDisconnectCalendar()}
                    >
                      {t('Disconnect')}
                    </button>
                  </Row>
                  <Row label={t('Add new days automatically')}>
                    <Switch
                      label={t('Add new days automatically')}
                      checked={user.auto_sync_calendar ?? true}
                      onChange={(auto_sync_calendar) => void saveNow({ auto_sync_calendar })}
                    />
                  </Row>
                </>
              ) : (
                <Row
                  label={t('Google Calendar')}
                  hint={
                    user.google_available
                      ? t('Folio only uses its own separate calendar.')
                      : t('This server has no Google keys yet. The README explains how to add them.')
                  }
                >
                  {user.google_available && (
                    <button
                      type="button"
                      className="parsed-action-pill"
                      disabled={togglingCal}
                      onClick={() => void handleConnectCalendar()}
                    >
                      {togglingCal ? t('Opening…') : t('Connect')}
                    </button>
                  )}
                </Row>
              )}
              <Row
                label={t('GitHub token')}
                hint={t('Only for commits of private repositories.')}
                value={user.has_github_token ? t('Saved') : t('Add')}
                onClick={() => edit({ kind: 'github' })}
              />
              </Sheet>
            )}

            {section === 'account' && (
              <Sheet id="account" copy={t('Everything you write here is yours to take along.')}>
              <Row
                label={t('Name')}
                value={user.first_name || t('Add')}
                onClick={() => edit({ kind: 'name' })}
              />
              <Row label={t('Email')} value={user.email} onClick={() => edit({ kind: 'email' })} />
              {user.email_available && !user.email_confirmed && (
                <Row
                  label={t('Confirm your email')}
                  hint={t('Open the link in our letter. Until then reminders do not come by email.')}
                >
                  <button
                    type="button"
                    className="parsed-action-pill"
                    disabled={sendingLetter}
                    onClick={() => void handleSendLetter()}
                  >
                    {sendingLetter ? t('One moment…') : t('Send it again')}
                  </button>
                </Row>
              )}
              {(user.has_password || user.email_available) && (
                <Row
                  label={t('Password')}
                  value={user.has_password ? t('Change') : t('Add')}
                  onClick={() => edit({ kind: 'password' })}
                />
              )}
              <Row label={t('Your data')} hint={t('All days and projects as Markdown and JSON.')}>
                <a className="parsed-action-pill" href="/api/settings/export/" download>
                  {t('Download')}
                </a>
              </Row>
              <Row label={t('Bring days back')} hint={t('From a file you downloaded here. Nothing you have is replaced.')}>
                <input
                  ref={importRef}
                  type="file"
                  accept=".zip,application/zip"
                  aria-label={t('File from Folio')}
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
                  {importing ? t('Reading…') : t('Choose file')}
                </button>
              </Row>
              <Row
                label={t('Sample data')}
                hint={
                  hasSamples
                    ? t('{days} and {projects}', sampleCounts(stats.sample_logs_count, stats.sample_projects_count))
                    : t('Example days to look around with')
                }
              >
                <button
                  type="button"
                  className="parsed-action-pill"
                  disabled={changingSamples}
                  onClick={() => void (hasSamples ? handleRemoveSamples() : handleAddSamples())}
                >
                  {changingSamples ? t('Working…') : hasSamples ? t('Remove') : t('Add')}
                </button>
              </Row>
            <div className="settings-leave">
              <button type="button" className="btn-secondary-outline" onClick={() => void onLogout()}>
                {t('Sign out')}
              </button>
              <button type="button" className="text-btn" onClick={() => edit({ kind: 'delete' })}>
                {t('Delete account')}
              </button>
            </div>
              </Sheet>
            )}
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
          title={t('GitHub token')}
          copy={
            user.has_github_token
              ? t('A token is saved. Paste a new one, or save an empty field to remove it.')
              : t('A fine-grained token that may read Contents of your repositories is enough.')
          }
          initial=""
          onSave={(github_token) => save({ github_token })}
        >
          {(value, setValue) => (
            <input
              type="password"
              className="auth-input"
              aria-label={t('GitHub token')}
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
          title={t('Name')}
          initial={user.first_name}
          onSave={(first_name) => save({ first_name })}
        >
          {(value, setValue) => (
            <input
              type="text"
              className="auth-input"
              aria-label={t('Name')}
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
        <EmailDialog key={dialogKey} {...dialogProps} user={user} onUserUpdated={onUserUpdated} />
      )}
      {editing?.kind === 'password' && (
        <PasswordDialog key={dialogKey} {...dialogProps} user={user} onUserUpdated={onUserUpdated} />
      )}
      {editing?.kind === 'timezone' && (
        <FieldDialog
          key={dialogKey}
          {...dialogProps}
          title={t('Time zone')}
          copy={t('Decides when your day ends.')}
          initial={timezone}
          onSave={(timezone_name) => save({ timezone_name })}
        >
          {(value, setValue) => (
            <select
              className="auth-input"
              aria-label={t('Time zone')}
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

function Sheet({ id, copy, children }: { id: SectionId; copy: string; children: ReactNode }) {
  const title = SETTINGS_SECTIONS.find((section) => section.id === id)!.title
  return (
    <section className={`settings-sheet settings-sheet--${id}`} aria-labelledby="settings-section">
      <h2 id="settings-section" className="settings-sheet__title">
        {t(title)}
      </h2>
      <p className="settings-sheet__copy">{copy}</p>
      {children}
    </section>
  )
}

/** All samples lie on one another, so the paper has the height of the longest one. */
function StyleSample({ tone }: { tone: Tone }) {
  return (
    <div className="style-sample">
      {(Object.keys(SAMPLES) as Tone[]).map((style) => (
        <div key={style} className={style === tone ? 'is-shown' : ''} aria-hidden={style !== tone}>
          {SAMPLES[style].map(({ title, text }) => (
            <div key={text}>
              {title && <p className="style-sample__title">{t(title)}</p>}
              <p>{t(text)}</p>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

interface RowProps {
  label: string
  hint?: string
  value?: string
  /** With it the whole row is one button. */
  onClick?: () => void
  children?: ReactNode
}

function Row({ label, hint, value, onClick, children }: RowProps) {
  const content = (
    <>
      <span className="settings-row__label">
        {label}
        {hint && <span className="settings-row__hint">{hint}</span>}
      </span>
      {value && <span className="settings-row__value">{value}</span>}
      {children}
    </>
  )
  return onClick ? (
    <button type="button" className="settings-row" onClick={onClick}>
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
        {t('Cancel')}
      </button>
      <button type="submit" className="onb-continue-btn" disabled={saving || disabled}>
        {saving ? t('Saving…') : t('Save')}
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
      toastError(err, t('Unable to save this setting.'))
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

function EmailDialog({ open, onClose, user, onUserUpdated }: DialogProps & AccountDialogProps) {
  const [email, setEmail] = useState(user.email)
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)

  const handleSubmit = async () => {
    if (email.trim().toLowerCase() === user.email.toLowerCase()) return onClose()
    setSaving(true)
    try {
      const res = await changeEmail({ email: email.trim(), password })
      onUserUpdated(res.user)
      if (res.sent) toast(t('Open the link we sent to {email}. Until then your address stays the same.', { email: email.trim() }))
      onClose()
    } catch (err) {
      toastError(err, t('Unable to save this setting.'))
    } finally {
      setSaving(false)
    }
  }

  if (!user.has_password) {
    return (
      <Modal
        open={open}
        title={t('Email')}
        onClose={onClose}
        actions={
          <button type="button" className="onb-continue-btn" onClick={onClose}>
            {t('Done')}
          </button>
        }
      >
        <p className="folio-dialog__copy">{t('You sign in with Google. To use another address, add a password first.')}</p>
      </Modal>
    )
  }
  return (
    <Modal
      open={open}
      title={t('Email')}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      doneLabel={user.email_available ? t('Letter sent') : t('Saved')}
      actions={<DialogActions saving={saving} onClose={onClose} />}
    >
      <p className="folio-dialog__copy">{t('You sign in with this address.')}</p>
      <div className="auth-field">
        <label className="auth-label" htmlFor="account-email">
          {t('Email')}
        </label>
        <input
          id="account-email"
          type="email"
          className="auth-input"
          autoComplete="email"
          maxLength={254}
          required
          data-autofocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <PasswordField id="email-password" label={t('Your password')} value={password} onChange={setPassword} />
    </Modal>
  )
}

function PasswordDialog({ open, onClose, user, onUserUpdated }: DialogProps & AccountDialogProps) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)

  const handleSubmit = async () => {
    setSaving(true)
    try {
      if (user.has_password) onUserUpdated((await changePassword({ current, password })).user)
      else await requestPasswordLink(user.email)
      onClose()
    } catch (err) {
      toastError(err, t('Unable to save this setting.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('Password')}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      doneLabel={user.has_password ? t('Saved') : t('Letter sent')}
      actions={
        user.has_password ? (
          <DialogActions saving={saving} onClose={onClose} />
        ) : (
          <>
            <button type="button" className="btn-secondary-outline" onClick={onClose}>
              {t('Cancel')}
            </button>
            <button type="submit" className="onb-continue-btn" disabled={saving}>
              {t('Email me a link')}
            </button>
          </>
        )
      }
    >
      {user.has_password ? (
        <>
          <p className="folio-dialog__copy">{t('Folio signs out everywhere else.')}</p>
          {/* So that a password manager knows whose password it is. */}
          <input type="email" autoComplete="username" value={user.email} readOnly hidden />
          <PasswordField id="password-now" label={t('Your password')} value={current} onChange={setCurrent} first />
          <PasswordField id="password-new" label={t('New password')} value={password} onChange={setPassword} isNew />
        </>
      ) : (
        <p className="folio-dialog__copy">
          {t('You sign in with Google. We send a link to {email}, where you choose a password.', { email: user.email })}
        </p>
      )}
    </Modal>
  )
}

interface AccountDialogProps {
  user: FolioUser
  onUserUpdated: (user: FolioUser) => void
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  first,
  isNew,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  first?: boolean
  isNew?: boolean
}) {
  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="password"
        className="auth-input"
        autoComplete={isNew ? 'new-password' : 'current-password'}
        placeholder={isNew ? t('At least 8 characters') : undefined}
        minLength={isNew ? 8 : undefined}
        required
        data-autofocus={first || undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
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
      toastError(err, t('Unable to delete the account.'))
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
      title={t('Delete your account?')}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={deleting}
      doneLabel={t('Deleted')}
      actions={
        <>
          <button type="button" className="btn-secondary-outline" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="onb-continue-btn is-danger" disabled={deleting || !confirm}>
            {t('Delete everything')}
          </button>
        </>
      }
    >
      <p className="folio-dialog__copy">
        {rich(
          'All your days, projects and settings will be deleted. This cannot be undone, so {link} first. Events in your Google Calendar stay there.',
          {
            link: (
              <a href="/api/settings/export/" download>
                {t('download a copy')}
              </a>
            ),
          },
        )}
      </p>
      <div className="auth-field">
        <label className="auth-label" htmlFor="delete-confirm">
          {user.has_password ? t('Your password') : t('Type your email to confirm')}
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
      toastError(err, t('Unable to save this pillar.'))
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
      toastError(err, t('Unable to remove this pillar.'))
    } finally {
      setSaving(false)
    }
  }

  if (pillar && asking) {
    return (
      <Modal
        open={open}
        view="remove"
        title={t('Remove “{name}”?', { name: pillar.name })}
        onClose={() => setAsking(false)}
        onSubmit={() => void handleRemove()}
        saving={saving}
        doneLabel={t('Removed')}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              data-autofocus
              onClick={() => setAsking(false)}
            >
              {t('Cancel')}
            </button>
            <button type="submit" className="onb-continue-btn is-danger" disabled={saving}>
              {t('Remove')}
            </button>
          </>
        }
      >
        <p className="folio-dialog__copy">
          {t('New items can no longer use it. Past items keep it, so older scores stay the same.')}
        </p>
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      title={pillar ? t('Edit pillar') : t('New pillar')}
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
              {t('Remove')}
            </button>
          )}
          <DialogActions saving={saving} disabled={!name.trim()} onClose={onClose} />
        </>
      }
    >
      <div className="auth-field">
        <label className="auth-label" htmlFor="pillar-name">
          {t('Name|pillar')}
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
          {t('What belongs here')}
        </label>
        <AutoTextarea
          oneLine
          id="pillar-description"
          className="auth-input"
          placeholder={t('e.g. workouts, walks, sleep')}
          maxLength={220}
          value={description}
          onValue={setDescription}
        />
      </div>
      <div className="settings-choice">
        <span className="auth-label">{t('Counts')}</span>
        <Segmented
          label={t('How much it counts')}
          value={String(weight)}
          options={weights.map((w) => ({ value: String(w), label: getLanguage() === 'uk' ? `×${num(w, w % 1 ? 1 : 0)}` : `${w}×` }))}
          onChange={(value) => setWeight(Number(value))}
        />
      </div>
      <fieldset className="settings-choice">
        <legend className="visually-hidden">{t('Colour')}</legend>
        <span className="auth-label" aria-hidden="true">
          {t('Colour')}
        </span>
        <span className="theme-picker">
          {THEMES.map((option) => (
            <label key={option.value} title={t(option.label)}>
              <input
                type="radio"
                name="pillar-theme"
                className="visually-hidden"
                aria-label={t(option.label)}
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
      toastError(err, t('Unable to save AI settings.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('AI')}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      actions={<DialogActions saving={saving} onClose={onClose} />}
    >
      <Segmented
        label={t('Provider')}
        className="settings-providers"
        value={provider}
        options={PROVIDERS.map((p) => ({ ...p, label: p.label || t('No AI') }))}
        onChange={changeProvider}
      />
      <p className="folio-dialog__copy">
        {provider === 'local'
          ? t('Folio lists what you did in your own words. Nothing leaves this server.')
          : t('Your notes are sent to this provider, which writes the article and the list.')}
        {hasKey && !sameProvider && t(' Your saved key will be removed.')}
      </p>
      {provider !== 'local' && (
        <>
          <div className="auth-field">
            <label className="auth-label" htmlFor="ai-key">
              {t('API key')}
            </label>
            <input
              id="ai-key"
              type="password"
              className="auth-input"
              autoComplete="off"
              placeholder={hasKey && sameProvider ? t('Saved. Paste a new one to replace it') : t('Paste your key')}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <KeyPageLink provider={provider} />
          </div>
          <div className="auth-field">
            <label className="auth-label" htmlFor="ai-model">
              {t('Model')}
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
