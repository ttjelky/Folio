import type { FolioUser } from './authApi'
import { browserTimezone } from './dates'
import type { Comparison, DayComparison } from './score'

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
  state: 'above' | 'steady' | 'lighter' | 'calibrating' | 'rest' | 'sick'
  label: string
  short_label: string
  calibration_days: number
}

export interface NeighborEntry {
  id: number
  date: string
  day_title: string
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
  pace: PaceInfo
  is_published: boolean
  is_sample: boolean
  synthesis_source: string
  google_event_id: string
  synced_at: string | null
  calendar_event_preview: string
  pillars_used: Array<{ id: number; name: string; weight: number; theme: PillarTheme }>
  items: ChecklistItem[]
  prev_entry: NeighborEntry | null
  next_entry: NeighborEntry | null
  created_at: string
  updated_at: string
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
}

export interface LogsArchiveResponse {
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
  logs: DailyLog[]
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

export interface LookBack {
  /** Monday of a week that has just ended. */
  week_start: string | null
  memory: { id: number; label: string; day_title: string } | null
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

async function apiRequest<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    body?: unknown
    signal?: AbortSignal
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {}
  if (method !== 'GET') {
    headers['X-CSRFToken'] = await ensureCsrf()
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  let res: Response
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    })
  } catch (err) {
    if (options.signal?.aborted) throw err
    throw new ApiError('Folio could not reach the server. Check your connection.', 0)
  }
  if (res.status === 204) {
    return undefined as T
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const code = data && typeof data === 'object' && 'code' in data ? String(data.code) : ''
    const fallback =
      res.status >= 500 ? 'The Folio server is not responding. Try again in a moment.' : 'That did not work. Please try again.'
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
}): Promise<{ log: DailyLog; notice: string }> {
  return apiRequest('/api/logs/parse/', { method: 'POST', body: input })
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

/** The text of `sync_error` is empty when the event is gone from Google Calendar too. */
export async function deleteDailyLog(id: number): Promise<{ sync_error: string }> {
  return apiRequest(`/api/logs/${id}/`, { method: 'DELETE' })
}

export async function regenerateDailyLog(
  id: number,
  rawBrainDump?: string,
): Promise<DailyLog & { notice: string }> {
  return apiRequest(`/api/logs/${id}/regenerate/`, {
    method: 'POST',
    body: rawBrainDump ? { raw_brain_dump: rawBrainDump } : {},
  })
}

/** Adds a late note to a logged day; existing checklist items keep their edits. */
export async function appendToDailyLog(
  id: number,
  text: string,
): Promise<DailyLog & { notice: string }> {
  return apiRequest(`/api/logs/${id}/append/`, { method: 'POST', body: { text } })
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

export async function extractItemsPreview(text: string): Promise<{
  suggested_title: string
  items: ChecklistItem[]
  notice: string
}> {
  return apiRequest('/api/logs/extract-items/', { method: 'POST', body: { text } })
}

export async function polishManualArticle(text: string): Promise<{
  day_title: string
  lead_subtitle: string
  article_blocks: ArticleBlock[]
  article_markdown: string
}> {
  return apiRequest('/api/logs/polish/', { method: 'POST', body: { text } })
}

export async function fetchLogsArchive(
  params: { q?: string; pillar?: string; range?: '30d' | '90d' | 'all' } = {},
  signal?: AbortSignal,
): Promise<LogsArchiveResponse> {
  const qs = new URLSearchParams()
  if (params.q) qs.set('q', params.q)
  if (params.pillar && params.pillar !== 'all') qs.set('pillar', params.pillar)
  if (params.range) qs.set('range', params.range)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiRequest(`/api/logs/${suffix}`, { signal })
}

export async function askArchive(
  question: string,
  signal?: AbortSignal,
): Promise<{ answer: string; notice: string; logs: DailyLog[] }> {
  return apiRequest('/api/logs/ask/', { method: 'POST', body: { question }, signal })
}

export async function fetchLookBack(signal?: AbortSignal): Promise<LookBack> {
  return apiRequest('/api/look-back/', { signal })
}

export async function fetchWeek(date: string, signal?: AbortSignal): Promise<WeekReview> {
  return apiRequest(`/api/weeks/${date}/`, { signal })
}

/** Asks the AI for the text about the week; the answer is the whole week again. */
export async function writeWeekText(date: string, signal?: AbortSignal): Promise<WeekReview> {
  return apiRequest(`/api/weeks/${date}/`, { method: 'POST', signal })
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
}): Promise<Project> {
  return apiRequest('/api/projects/', { method: 'POST', body: input })
}

export async function updateProject(
  id: number,
  input: Partial<Pick<Project, 'name' | 'description' | 'status' | 'latest_version' | 'color_theme'>>,
): Promise<Project> {
  return apiRequest(`/api/projects/${id}/`, { method: 'PATCH', body: input })
}

export async function deleteProject(id: number): Promise<void> {
  return apiRequest(`/api/projects/${id}/`, { method: 'DELETE' })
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
): Promise<Project> {
  return apiRequest(`/api/projects/${projectId}/changelogs/${changelogId}/`, { method: 'DELETE' })
}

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
  },
): Promise<{ changelog: ProjectChangelog; project: Project; notice: string }> {
  return apiRequest(`/api/projects/${projectId}/changelogs/`, {
    method: 'POST',
    body: input,
  })
}

export async function fetchSettings(signal?: AbortSignal): Promise<SettingsResponse> {
  return apiRequest('/api/settings/', { signal })
}

export async function updateSettings(input: {
  first_name?: string
  last_name?: string
  email?: string
  timezone_name?: string
  llm_provider?: 'gemini' | 'openai' | 'anthropic' | 'local'
  llm_model?: string
  llm_api_key?: string
  clear_api_key?: boolean
  article_tone?: 'editorial' | 'concise' | 'reflective'
  auto_sync_calendar?: boolean
  reminder_time?: string | null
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
