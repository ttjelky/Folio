import type { FolioUser } from './authApi'
import { browserTimezone } from './dates'
import { forgetDays } from './dayMemory'
import { t } from './i18n'
import type { Comparison, DayComparison } from './score'
import type { Stop } from './stoppable'

export type PillarTheme = 'eng' | 'study' | 'health' | 'lavender' | 'sun'
export type DayType = 'normal' | 'rest' | 'sick'
export type AuthoringMode = 'ai_dump' | 'manual'

export interface Pillar {
  id: number
  name: string
  slug: string
  description: string
  weight: number
  theme: PillarTheme
  sticker_slug: string
  sort_order: number
  is_active: boolean
  role_label: string
}

export interface ChecklistItem {
  id?: number
  pillar_id: number | null
  pillar_name: string
  pillar_theme: PillarTheme
  pillar_weight: number
  project_id: number | null
  project_name: string | null
  title: string
  effort: number
  duration_mins: number | null
  is_completed: boolean
  sort_order: number
  points: number
}

export interface ArticleBlock {
  id: string
  type: 'paragraph' | 'h2' | 'h3' | 'quote' | 'list' | 'tasks' | 'code' | 'photo'
  text?: string
  items?: string[]
  image_url?: string
  caption?: string
  layout?: 'full' | 'split'
  note_intro?: string
  notes?: string[]
}

export interface PaceInfo {
  state: 'above' | 'steady' | 'lighter' | 'empty' | 'calibrating' | 'rest' | 'sick'
  label: string
  short_label: string
  calibration_days: number
}

export interface NeighborEntry {
  id: number
  date: string
  day_title: string
}

/** A photo or a file of a day. A photo is always a JPEG. */
export interface DayFile {
  id: string
  name: string
  is_photo: boolean
  size: number
}

export interface DailyLog {
  id: number
  date: string
  entry_number: number
  day_type: DayType
  authoring_mode: AuthoringMode
  raw_brain_dump: string
  day_title: string
  lead_subtitle: string
  article_markdown: string
  article_blocks: ArticleBlock[]
  blocks: ArticleBlock[]
  excerpt: string
  word_count: number
  read_time_mins: number
  total_duration_mins: number
  total_score: number
  baseline_score: number
  previous_score: number | null
  previous_date: string | null
  comparison: DayComparison | null
  /** Which thing lies on a day that beat the one before it; empty on other days. */
  sticker: string
  pace: PaceInfo
  is_published: boolean
  is_sample: boolean
  synthesis_source: string
  google_event_id: string
  synced_at: string | null
  calendar_event_preview: string
  pillars_used: Array<{ id: number; name: string; weight: number; theme: PillarTheme }>
  items: ChecklistItem[]
  files: DayFile[]
  prev_entry: NeighborEntry | null
  next_entry: NeighborEntry | null
  created_at: string
  updated_at: string
}

/** A row of the Log: the texts themselves stay on the server. */
export type ArchiveLog = Omit<
  DailyLog,
  'files' | 'raw_brain_dump' | 'article_markdown' | 'article_blocks' | 'blocks' | 'prev_entry' | 'next_entry'
> & { found?: Found | null }

export interface ArchivePage {
  logs: ArchiveLog[]
  /** Ask for the days before this date to get the rest; null at the end. */
  next_before: string | null
}

/** A quick line kept during the day, until an entry takes it in. */
export interface DayNote {
  id: number
  date: string
  text: string
  /** "14:05" in the user's time zone. */
  created_at: string
}

export interface CalendarDayCell {
  date: string
  day: number
  weekday: string
  in_month: boolean
  is_today: boolean
  is_future: boolean
  heatmap: 'empty' | 'soft' | 'med' | 'high' | 'lighter' | 'rest'
  log: {
    id: number
    entry_number: number
    day_title: string
    day_type: DayType
    total_score: number
    baseline_score: number
    comparison: DayComparison | null
    pace: PaceInfo
    excerpt: string
    google_event_id: string
    items: ChecklistItem[]
  } | null
}

export interface WeekRollup {
  /** Normal days with points; rest, sick and empty days are left out of the numbers below. */
  scored_days: number
  total_pts: number
  avg_pts_per_day: number
  comparison: Comparison | null
}

export interface CalendarWeekRow extends WeekRollup {
  week_number: number
  week_label: string
  date_range_label: string
  logged_days: number
  sparkline: Array<{
    date: string
    has_log: boolean
    score: number
    height_px: number
  }>
  days: CalendarDayCell[]
}

export interface CalendarMonthResponse {
  year: number
  month: number
  month_name: string
  today: string
  weeks: CalendarWeekRow[]
  /** Only the dates so far (lib/blankMonth.ts): the server has not answered yet. */
  isBlank?: boolean
}

export interface LogsArchiveResponse extends ArchivePage {
  summary: {
    total_dumps: number
    calibration_days: number
    /** The usual level today is measured against; 0 while Folio is still learning it. */
    baseline_score: number
    this_week: WeekRollup
    first_log_date: string | null
    last_log_date: string | null
  }
  chart_points: Array<{
    id: number
    date: string
    label: string
    day_title: string
    day_type: DayType
    total_score: number
    baseline_score: number
    comparison: DayComparison | null
    pace_state: PaceInfo['state']
  }>
}

export interface PatchNoteSection {
  tag: 'ADDED' | 'IMPROVED' | 'FIXED' | 'NOTES'
  text: string
}

export interface ProjectChangelog {
  id: number
  project: number
  version_or_tag: string
  title: string
  summary: string
  raw_input: string
  content_markdown: string
  sections: PatchNoteSection[]
  authoring_mode: AuthoringMode
  authoring_badge: string
  is_draft: boolean
  /** Ids of the photos, see components/Photos.tsx. */
  photos: string[]
  published_at: string
  created_at: string
  updated_at: string
}

export interface Project {
  id: number
  name: string
  slug: string
  monogram: string
  color_theme: string
  description: string
  status: 'active' | 'paused' | 'archived'
  latest_version: string
  next_version_suggestion: string
  started_on: string
  /** "owner/name", or empty. */
  github_repo: string
  is_sample: boolean
  /** The secret part of the public address; null while the project is private. */
  share_token: string | null
  /** Done items from the days that no update tells about yet. */
  waiting_items: Array<{ id: number; title: string }>
  days_active: number
  updates_count: number
  last_updated_label: string
  changelogs: ProjectChangelog[]
}

export type PublicProject = Pick<
  Project,
  'name' | 'monogram' | 'color_theme' | 'description' | 'latest_version'
> & {
  changelogs: Array<
    Pick<
      ProjectChangelog,
      | 'id'
      | 'version_or_tag'
      | 'title'
      | 'summary'
      | 'content_markdown'
      | 'sections'
      | 'photos'
      | 'published_at'
    >
  >
}

export interface WeekReview extends WeekRollup {
  start: string
  end: string
  is_this_week: boolean
  logged_days: number
  items_done: number
  best_day: { id: number; date: string; day_title: string; total_score: number } | null
  balance: Array<{ name: string; theme: PillarTheme; points: number; last_date: string | null }>
  text: string
  /** The AI can write (or refresh) the text now. */
  needs_text: boolean
  notice: string
}

/** A year to read back, without scores and comparisons. */
export interface YearReview {
  year: number
  /** Years with entries, the newest first. */
  years: number[]
  logged_days: number
  items_done: number
  /** The fullest day of every month. */
  months: Array<{ id: number; date: string; day_title: string; days: number }>
  effort: Array<{ name: string; theme: PillarTheme; share: number }>
  projects: Array<{ name: string; updates: number; first_version: string; last_version: string }>
  text: string
  needs_text: boolean
  notice: string
}

export interface LookBack {
  /** An earlier day with quick notes or files that never became an entry. */
  notes_date: string | null
  /** A year that has just ended. */
  year: number | null
  /** Monday of a week that has just ended. */
  week_start: string | null
  memory: { id: number; label: string; day_title: string } | null
}

export type ProjectChoice = Pick<Project, 'id' | 'name' | 'status'>

/** Everything the Dump page shows of one day. */
export interface DumpDay {
  log: DailyLog | null
  pillars: Pillar[]
  notes: DayNote[]
  /** Photos and files that no entry has taken in yet. */
  files: DayFile[]
  projects: ProjectChoice[]
  /** Only for today. */
  look_back: LookBack | null
}

export interface ProjectsListResponse {
  total_projects: number
  total_changelogs: number
  projects: Project[]
}

export interface SettingsResponse {
  user: FolioUser
  pillars: Pillar[]
  stats: {
    logs_count: number
    projects_count: number
    sample_logs_count: number
    sample_projects_count: number
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status: number, code = '') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/** Finds the first readable message in a REST framework error body. */
function firstMessage(data: unknown): string | null {
  if (typeof data === 'string') return data
  if (Array.isArray(data)) return data.map(firstMessage).find(Boolean) ?? null
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    return firstMessage(record.detail) ?? firstMessage(Object.values(record))
  }
  return null
}

function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : []
  for (const cookie of cookies) {
    const [key, ...rest] = cookie.split('=')
    if (key === name) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return null
}

async function ensureCsrf(): Promise<string> {
  const existing = getCookie('csrftoken')
  if (existing) return existing
  await fetch('/api/auth/csrf/', { method: 'GET', credentials: 'same-origin' })
  return getCookie('csrftoken') ?? ''
}

/** An article that is still being written. */
export interface Draft {
  title: string
  lead: string
  blocks: Array<{ type: 'paragraph' | 'h2' | 'quote'; text: string }>
}

/** Lines of JSON (journal/services/live.py): drafts, and at the end the answer or what went wrong. */
async function readLive<T>(res: Response, onDraft: (draft: Draft) => void): Promise<T> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) throw new Error('The answer broke off')
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    for (const line of lines) {
      const message = JSON.parse(line) as { draft?: Draft; done?: T; failed?: { status: number; code?: string } }
      if (message.draft) onDraft(message.draft)
      else if (message.failed) {
        const { status, code, ...said } = message.failed
        throw new ApiError(firstMessage(said) ?? t('That did not work. Please try again.'), status, code)
      } else return message.done as T
    }
  }
}

async function apiRequest<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    body?: unknown
    signal?: AbortSignal
    /** It changes nothing on the server, so the days already shown stay in memory. */
    onlyAsks?: boolean
    /** Gets the answer of the AI while it is being written, when the server sends it that way. */
    onDraft?: (draft: Draft) => void
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {}
  if (method !== 'GET') {
    headers['X-CSRFToken'] = await ensureCsrf()
  }
  const form = options.body instanceof FormData ? options.body : null
  if (options.body !== undefined && !form) {
    headers['Content-Type'] = 'application/json'
  }
  let res: Response
  const changes = method !== 'GET' && !options.onlyAsks
  if (changes) forgetDays()
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      body: form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      signal: options.signal,
    })
  } catch (err) {
    if (options.signal?.aborted) throw err
    throw new ApiError(t('Folio could not reach the server. Check your connection.'), 0)
  } finally {
    if (changes) forgetDays()
  }
  if (res.status === 204) {
    return undefined as T
  }
  if (options.onDraft && res.headers.get('Content-Type')?.includes('x-ndjson')) {
    try {
      return await readLive<T>(res, options.onDraft)
    } catch (err) {
      if (options.signal?.aborted || err instanceof ApiError) throw err
      // Not status 0: the server goes on writing, so the notes must not wait to be sent once more.
      throw new ApiError(t('The Folio server is not responding. Try again in a moment.'), 502)
    } finally {
      forgetDays()
    }
  }
  const data = await res.json().catch((err: unknown) => {
    // Stopped after the answer began, or cut off on the way: nothing to show is not an answer.
    if (options.signal?.aborted) throw err
    if (res.ok) throw new ApiError(t('The Folio server is not responding. Try again in a moment.'), 502)
    return null
  })
  if (!res.ok) {
    const code = data && typeof data === 'object' && 'code' in data ? String(data.code) : ''
    const fallback =
      res.status >= 500 ? t('The Folio server is not responding. Try again in a moment.') : t('That did not work. Please try again.')
    throw new ApiError(res.status >= 500 && !data ? fallback : (firstMessage(data) ?? fallback), res.status, code)
  }
  return data as T
}

export async function fetchPillars(signal?: AbortSignal): Promise<Pillar[]> {
  const data = await apiRequest<{ pillars: Pillar[] }>('/api/pillars/', { signal })
  return data.pillars
}

export async function savePillarsBulk(
  pillars: Array<{
    id?: number
    name: string
    description: string
    weight: number
    theme: PillarTheme
    sticker_slug?: string
  }>,
): Promise<Pillar[]> {
  const data = await apiRequest<{ pillars: Pillar[] }>('/api/pillars/bulk/', {
    method: 'PUT',
    body: { pillars },
  })
  return data.pillars
}

export async function createPillar(input: {
  name: string
  description?: string
  weight: number
  theme: PillarTheme
  sticker_slug?: string
}): Promise<Pillar> {
  return apiRequest<Pillar>('/api/pillars/', { method: 'POST', body: input })
}

export async function updatePillar(
  id: number,
  input: Partial<Pick<Pillar, 'name' | 'description' | 'weight' | 'theme' | 'sticker_slug'>>,
): Promise<Pillar> {
  return apiRequest<Pillar>(`/api/pillars/${id}/`, { method: 'PATCH', body: input })
}

export async function deletePillar(id: number): Promise<void> {
  return apiRequest<void>(`/api/pillars/${id}/`, { method: 'DELETE' })
}

export async function completeOnboarding(): Promise<{ user: FolioUser; pillars: Pillar[] }> {
  return apiRequest<{ user: FolioUser; pillars: Pillar[] }>('/api/onboarding/complete/', {
    method: 'POST',
  })
}

export async function fetchGoogleAvailable(signal?: AbortSignal): Promise<boolean> {
  const data = await apiRequest<{ available: boolean }>('/api/auth/google/start/', { signal })
  return data.available
}

export async function startGoogleConnect(next: string): Promise<{ auth_url: string }> {
  return apiRequest('/api/auth/google/start/', {
    method: 'POST',
    body: { next, timezone_name: browserTimezone() },
  })
}

export async function disconnectGoogleCalendar(): Promise<{ user: FolioUser }> {
  return apiRequest('/api/google/disconnect/', { method: 'POST' })
}

export async function parseBrainDump(input: {
  raw_brain_dump: string
  date?: string
  day_type?: DayType
  /** Replaces an article the user wrote by hand; without it the server answers 409. */
  overwrite?: boolean
  /** Quick notes that are in the text now and can go. */
  note_ids?: number[]
  /** Photos and files that belong to the entry from now on. */
  file_ids?: string[]
}, stop?: Stop, onDraft?: (draft: Draft) => void): Promise<{ log: DailyLog; notice: string }> {
  return apiRequest('/api/logs/parse/', {
    method: 'POST',
    body: { ...input, request_id: stop?.id, live: Boolean(onDraft) },
    signal: stop?.signal,
    onDraft,
  })
}

export async function fetchLogByDate(
  isoDate: string,
  signal?: AbortSignal,
): Promise<{
  exists: boolean
  date: string
  /** The last scored day before this date, for a live comparison while writing. */
  previous: { previous_score: number | null; previous_date: string | null }
  log: DailyLog | null
}> {
  return apiRequest(`/api/logs/by-date/${isoDate}/`, { signal })
}

export async function fetchLogDetail(id: number, signal?: AbortSignal): Promise<DailyLog> {
  return apiRequest(`/api/logs/${id}/`, { signal })
}

export async function saveManualLog(input: {
  date?: string
  day_type?: DayType
  authoring_mode?: AuthoringMode
  day_title: string
  lead_subtitle?: string
  raw_brain_dump?: string
  article_blocks?: ArticleBlock[]
  article_markdown?: string
  items?: Array<{
    id?: number
    pillar_id: number | null
    title: string
    effort: number
    duration_mins: number | null
    is_completed?: boolean
    project_id?: number | null
  }>
  is_published?: boolean
  sync_to_calendar?: boolean
}): Promise<DailyLog & { sync_error?: string }> {
  return apiRequest('/api/logs/', { method: 'POST', body: input })
}

export async function updateDailyLog(
  id: number,
  input: Partial<{
    day_title: string
    lead_subtitle: string
    raw_brain_dump: string
    day_type: DayType
    authoring_mode: AuthoringMode
    article_markdown: string
    article_blocks: ArticleBlock[]
    items: Array<{
      /** Of an item that is already saved; it stays the same item under a new title. */
      id?: number
      pillar_id: number | null
      title: string
      effort: number
      duration_mins: number | null
      is_completed?: boolean
      project_id?: number | null
    }>
    is_published: boolean
  }>,
): Promise<DailyLog> {
  return apiRequest(`/api/logs/${id}/`, { method: 'PATCH', body: input })
}

/** True when the request was stopped before its answer was saved. */
export async function stopRequest(id: string): Promise<boolean> {
  const { stopped } = await apiRequest<{ stopped: boolean }>('/api/stop/', { method: 'POST', body: { request_id: id } })
  return stopped
}

/** Brings back a day, project or update that was deleted within the last minutes. */
export async function undoDelete(token: string): Promise<{ kind: 'day' | 'project' | 'update' | 'file'; id: number }> {
  return apiRequest('/api/undo/', { method: 'POST', body: { token } })
}

/**
 * The text of `sync_error` is empty when the event is gone from Google Calendar too; `undo` is for
 * `undoDelete`.
 */
export async function deleteDailyLog(id: number): Promise<{ sync_error: string; undo: string }> {
  return apiRequest(`/api/logs/${id}/`, { method: 'DELETE' })
}

export async function regenerateDailyLog(
  id: number,
  rawBrainDump: string,
  /** How the text should change, such as "Shorter"; may be empty. */
  wish: string,
  stop: Stop,
  onDraft: (draft: Draft) => void,
): Promise<DailyLog & { notice: string }> {
  return apiRequest(`/api/logs/${id}/regenerate/`, {
    method: 'POST',
    body: { raw_brain_dump: rawBrainDump, wish, request_id: stop.id, live: true },
    signal: stop.signal,
    onDraft,
  })
}

/** Puts the day back as it was before Regenerate. */
export async function restoreDailyLog(id: number): Promise<DailyLog> {
  return apiRequest(`/api/logs/${id}/restore/`, { method: 'POST' })
}

export async function keepDayNote(date: string, text: string): Promise<DayNote> {
  return apiRequest('/api/notes/', { method: 'POST', body: { date, text } })
}

export async function updateDayNote(id: number, text: string): Promise<DayNote> {
  return apiRequest(`/api/notes/${id}/`, { method: 'PATCH', body: { text } })
}

export async function deleteDayNote(id: number): Promise<void> {
  return apiRequest(`/api/notes/${id}/`, { method: 'DELETE' })
}

export const fileSrc = (file: DayFile) => `/api/files/${file.id}/`

/** Keeps a photo or a file for a day; an entry takes it in by its id. */
export async function addDayFile(date: string, file: File, isPhoto: boolean): Promise<DayFile> {
  const body = new FormData()
  body.append('date', date)
  body.append('is_photo', String(isPhoto))
  body.append('file', file)
  return apiRequest('/api/files/', { method: 'POST', body })
}

/** `undo` is for `undoDelete`. */
export async function deleteDayFile(id: string): Promise<{ undo: string }> {
  return apiRequest(`/api/files/${id}/`, { method: 'DELETE' })
}

/** Adds a late note to a logged day; existing checklist items keep their edits. Files may come without words. */
export async function appendToDailyLog(
  id: number,
  text: string,
  noteIds: number[] = [],
  fileIds: string[] = [],
  stop?: Stop,
): Promise<DailyLog & { notice: string }> {
  return apiRequest(`/api/logs/${id}/append/`, {
    method: 'POST',
    body: { text, note_ids: noteIds, file_ids: fileIds, request_id: stop?.id },
    signal: stop?.signal,
  })
}

export async function syncLogToCalendar(id: number): Promise<{ log: DailyLog; user: FolioUser }> {
  return apiRequest(`/api/logs/${id}/sync/`, { method: 'POST' })
}

export async function addChecklistItem(
  logId: number,
  input: {
    title: string
    pillar_id: number | null
    effort: number
    duration_mins?: number | null
    project_id?: number | null
  },
): Promise<DailyLog> {
  return apiRequest(`/api/logs/${logId}/items/`, { method: 'POST', body: input })
}

export async function updateChecklistItem(
  logId: number,
  itemId: number,
  input: Partial<{
    title: string
    pillar_id: number | null
    effort: number
    duration_mins: number | null
    is_completed: boolean
    project_id: number | null
  }>,
): Promise<DailyLog> {
  return apiRequest(`/api/logs/${logId}/items/${itemId}/`, { method: 'PATCH', body: input })
}

export async function deleteChecklistItem(logId: number, itemId: number): Promise<DailyLog> {
  return apiRequest(`/api/logs/${logId}/items/${itemId}/`, { method: 'DELETE' })
}

export async function extractItemsPreview(text: string, signal?: AbortSignal): Promise<{
  suggested_title: string
  items: ChecklistItem[]
  notice: string
}> {
  return apiRequest('/api/logs/extract-items/', { method: 'POST', body: { text }, signal })
}

/** Dictated words with punctuation; empty when the AI has no answer. */
export async function punctuate(
  words: string,
  before: string,
  signal: AbortSignal,
): Promise<{ text: string; has_ai: boolean }> {
  return apiRequest('/api/logs/punctuate/', { method: 'POST', body: { words, before }, signal, onlyAsks: true })
}

export async function polishManualArticle(text: string, signal?: AbortSignal): Promise<{
  day_title: string
  lead_subtitle: string
  article_blocks: ArticleBlock[]
  article_markdown: string
}> {
  return apiRequest('/api/logs/polish/', { method: 'POST', body: { text }, signal })
}

export async function fetchLogsArchive(
  params: {
    q?: string
    pillar?: string
    range?: '30d' | '90d' | 'all'
    /** Reaches back to the month of this date, however many days that is. */
    through?: string
  } = {},
  signal?: AbortSignal,
): Promise<LogsArchiveResponse> {
  return apiRequest(`/api/logs/${archiveQuery(params)}`, { signal })
}

/** The months before a date, for a list that is already on the page. */
export async function fetchEarlierLogs(
  params: { q?: string; pillar?: string; before: string },
  signal?: AbortSignal,
): Promise<ArchivePage> {
  return apiRequest(`/api/logs/${archiveQuery(params)}`, { signal })
}

function archiveQuery(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value && !(name === 'pillar' && value === 'all')) qs.set(name, value)
  }
  return qs.size ? `?${qs}` : ''
}

export async function askArchive(
  question: string,
  /** What was asked and answered before it, for a question that goes on. */
  earlier: Exchange[],
  signal?: AbortSignal,
): Promise<{ answer: string; notice: string; logs: ArchiveLog[] }> {
  return apiRequest('/api/logs/ask/', {
    method: 'POST',
    body: {
      question,
      earlier: earlier.map((said) => ({
        question: said.question,
        answer: said.answer,
        entry_ids: said.logs.map((log) => log.id),
      })),
    },
    signal,
  })
}

/** A question to the archive with its answer and the days it is about. */
export interface Exchange {
  question: string
  answer: string
  logs: ArchiveLog[]
}

/** Where the words that were searched for stand, when the title and the excerpt do not show them. */
export interface Found {
  where: 'article' | 'item' | 'notes'
  text: string
}

/** Days and projects for the quick search; without words the latest ones. */
export async function findAnything(
  q: string,
  signal?: AbortSignal,
): Promise<{
  days: Array<{ id: number; date: string; day_title: string; found: Found | null }>
  projects: Array<{ id: number; name: string; color_theme: string }>
}> {
  return apiRequest(`/api/find/${archiveQuery({ q })}`, { signal })
}

let early: { date: string; at: number; day: Promise<DumpDay> } | null = null

/** Asks for a day before its page is there, while Folio still finds out who is signed in. */
export function fetchDumpDayEarly(date: string) {
  const day = apiRequest<DumpDay>(`/api/dump/${date}/`)
  day.catch(() => {})
  early = { date, at: Date.now(), day }
}

export async function fetchDumpDay(date: string, signal?: AbortSignal): Promise<DumpDay> {
  const asked = early
  early = null
  if (asked?.date === date && Date.now() - asked.at < 60_000) {
    const day = await asked.day.catch(() => null)
    if (day) return day
  }
  return apiRequest(`/api/dump/${date}/`, { signal })
}

export async function fetchWeek(date: string, signal?: AbortSignal): Promise<WeekReview> {
  return apiRequest(`/api/weeks/${date}/`, { signal })
}

/** Asks the AI for the text about the week; the answer is the whole week again. */
export async function writeWeekText(date: string, signal?: AbortSignal): Promise<WeekReview> {
  return apiRequest(`/api/weeks/${date}/`, { method: 'POST', signal })
}

export async function fetchYear(year: number, signal?: AbortSignal): Promise<YearReview> {
  return apiRequest(`/api/years/${year}/`, { signal })
}

export async function writeYearText(year: number, signal?: AbortSignal): Promise<YearReview> {
  return apiRequest(`/api/years/${year}/`, { method: 'POST', signal })
}

export async function fetchCalendarMonth(
  year?: number,
  month?: number,
  signal?: AbortSignal,
): Promise<CalendarMonthResponse> {
  const qs = new URLSearchParams()
  if (year) qs.set('year', String(year))
  if (month) qs.set('month', String(month))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiRequest(`/api/calendar/${suffix}`, { signal })
}

export async function fetchProjects(signal?: AbortSignal): Promise<ProjectsListResponse> {
  return apiRequest('/api/projects/', { signal })
}

export async function createProject(input: {
  name: string
  description: string
  status?: 'active' | 'paused' | 'archived'
  latest_version?: string
  color_theme?: string
  monogram?: string
  github_repo?: string
}): Promise<Project> {
  return apiRequest('/api/projects/', { method: 'POST', body: input })
}

export async function updateProject(
  id: number,
  input: Partial<Pick<Project, 'name' | 'description' | 'status' | 'latest_version' | 'color_theme' | 'github_repo'>>,
): Promise<Project> {
  return apiRequest(`/api/projects/${id}/`, { method: 'PATCH', body: input })
}

/** The user's own order: the ids of all projects from the top. */
export async function saveProjectOrder(ids: number[]): Promise<void> {
  return apiRequest('/api/projects/order/', { method: 'PUT', body: { ids } })
}

export async function deleteProject(id: number): Promise<{ undo: string }> {
  return apiRequest(`/api/projects/${id}/`, { method: 'DELETE' })
}

export interface ProjectCommit {
  sha: string
  subject: string
  /** The whole message; its first line is the subject. */
  text: string
  date: string
  /** The version of the update that already tells about it, or empty. */
  told_in: string
}

/** The latest commits of the project's repository, newest first. */
export async function fetchProjectCommits(id: number): Promise<{ commits: ProjectCommit[] }> {
  return apiRequest(`/api/projects/${id}/commits/`)
}

export async function setProjectShared(id: number, shared: boolean): Promise<Project> {
  return apiRequest(`/api/projects/${id}/share/`, { method: shared ? 'POST' : 'DELETE' })
}

export async function fetchPublicProject(token: string, signal?: AbortSignal): Promise<PublicProject> {
  return apiRequest(`/api/public/projects/${encodeURIComponent(token)}/`, { signal })
}

export async function updateProjectChangelog(
  projectId: number,
  changelogId: number,
  input: Partial<
    Pick<
      ProjectChangelog,
      'version_or_tag' | 'title' | 'summary' | 'sections' | 'content_markdown' | 'is_draft' | 'photos'
    >
  >,
): Promise<{ changelog: ProjectChangelog; project: Project }> {
  return apiRequest(`/api/projects/${projectId}/changelogs/${changelogId}/`, {
    method: 'PATCH',
    body: input,
  })
}

export async function deleteProjectChangelog(
  projectId: number,
  changelogId: number,
): Promise<{ project: Project; undo: string }> {
  return apiRequest(`/api/projects/${projectId}/changelogs/${changelogId}/`, { method: 'DELETE' })
}

/** Another try for an update that the AI could not structure when it was published. */
export async function restructureProjectChangelog(
  projectId: number,
  changelogId: number,
): Promise<ProjectChangelogResponse> {
  return apiRequest(`/api/projects/${projectId}/changelogs/${changelogId}/restructure/`, { method: 'POST' })
}

export interface ProjectChangelogResponse { changelog: ProjectChangelog; project: Project; notice: string }

export async function createProjectChangelog(
  projectId: number,
  input: {
    authoring_mode: AuthoringMode
    version_or_tag?: string
    raw_input?: string
    title?: string
    summary?: string
    content_markdown?: string
    sections?: PatchNoteSection[]
    is_draft?: boolean
    photos?: string[]
    /** The done items this update tells about. */
    item_ids?: number[]
    /** The newest commit this update tells about. */
    github_sha?: string
  },
  stop: Stop,
): Promise<ProjectChangelogResponse> {
  return apiRequest(`/api/projects/${projectId}/changelogs/`, {
    method: 'POST',
    body: { ...input, request_id: stop.id },
    signal: stop.signal,
  })
}

export async function fetchSettings(signal?: AbortSignal): Promise<SettingsResponse> {
  return apiRequest('/api/settings/', { signal })
}

export async function updateSettings(input: {
  first_name?: string
  last_name?: string
  timezone_name?: string
  language?: 'en' | 'uk'
  llm_provider?: 'gemini' | 'openai' | 'anthropic' | 'local'
  llm_model?: string
  llm_api_key?: string
  clear_api_key?: boolean
  article_tone?: 'editorial' | 'concise' | 'reflective'
  auto_sync_calendar?: boolean
  reminder_time?: string | null
  reminder_by_email?: boolean
  github_token?: string
}): Promise<SettingsResponse> {
  return apiRequest('/api/settings/', { method: 'PATCH', body: input })
}

export async function loadDemoNotebook(): Promise<{
  logs_created: number
  projects_created: number
  user: FolioUser
  pillars: Pillar[]
}> {
  return apiRequest('/api/settings/load-demo/', { method: 'POST' })
}

export async function removeSampleNotebook(): Promise<{
  logs_removed: number
  projects_removed: number
}> {
  return apiRequest('/api/settings/load-demo/', { method: 'DELETE' })
}

/** Adds what a downloaded copy holds; days that are already here stay as they are. */
export async function importNotebook(
  file: File,
): Promise<{ days: number; skipped_days: number; projects: number; updates: number }> {
  const body = new FormData()
  body.append('file', file)
  return apiRequest('/api/settings/import/', { method: 'POST', body })
}

export async function sendCrash(input: { kind: string; place: string; page: string }): Promise<void> {
  await apiRequest('/api/crash/', { method: 'POST', body: input, onlyAsks: true })
}

/** `confirm` is the password, or the email of an account without one. */
export async function deleteAccount(confirm: string): Promise<void> {
  await apiRequest('/api/auth/delete/', { method: 'POST', body: { confirm } })
}

export async function savePushDevice(endpoint: string, on: boolean): Promise<void> {
  return apiRequest('/api/auth/push/', { method: on ? 'POST' : 'DELETE', body: { endpoint } })
}
