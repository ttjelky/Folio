import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { ActionMenu, type MenuAction } from '../components/ActionMenu'
import { AutoTextarea } from '../components/AutoTextarea'
import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { PhotoArea } from '../components/Photos'
import { Segmented } from '../components/Segmented'
import { ShareDialog } from '../components/ShareDialog'
import { UpdateCard } from '../components/UpdateCard'
import { WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { copyUpdate } from '../lib/copyText'
import { dayOf, formatDate } from '../lib/dates'
import { changesSoFar, recall, remember } from '../lib/dayMemory'
import { useDragSort } from '../lib/dragSort'
import { loadProjectDraft, saveProjectDraft } from '../lib/draftStore'
import { undoAction, useRestored } from '../lib/entries'
import { askConfirm, toast, toastError } from '../lib/feedback'
import {
  createProject,
  createProjectChangelog,
  deleteProject,
  deleteProjectChangelog,
  fetchProjectCommits,
  fetchProjects,
  loadDemoNotebook,
  restructureProjectChangelog,
  saveProjectOrder,
  updateProject,
  updateProjectChangelog,
  type AuthoringMode,
  type PatchNoteSection,
  type Project,
  type ProjectCommit,
  type ProjectChangelog,
  type ProjectChangelogResponse,
} from '../lib/folioApi'
import { many, t, type Text } from '../lib/i18n'
import { Stopped, stoppable, useStopKey, type Stoppable } from '../lib/stoppable'
import { showPublish, type PublishShow } from '../lib/updateIsland'
import { useRetry } from '../lib/useRetry'
import { CHANGELOG_TAGS, translateTags } from '../lib/changelogTags'

const STATUS_LABELS: Record<Project['status'], Text> = {
  active: 'Active',
  paused: 'Paused',
  archived: 'Archived',
}

interface ProjectsPageProps {
  userId: number
  /** Changes with every link followed, also one to this page. */
  place: object
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

const THEMES: { value: string; label: Text }[] = [
  { value: 'lavender', label: 'Lavender' },
  { value: 'study', label: 'Rose' },
  { value: 'eng', label: 'Blue' },
  { value: 'health', label: 'Mint' },
  { value: 'neutral', label: 'Stone' },
]

/** The next update of one project, while it is being written. */
interface UpdateDraft {
  /** Empty while the suggested version is fine. */
  version: string | null
  notes: string
  title: string
  summary: string
  markdown: string
  photos: string[]
}

const EMPTY_DRAFT: UpdateDraft = {
  version: null,
  notes: '',
  title: '',
  summary: '',
  markdown: '',
  photos: [],
}

const EMPTY_PROJECT = {
  name: '',
  description: '',
  latest_version: 'v0.1.0',
  color_theme: 'lavender',
  github_repo: '',
}

/** The notes as plain lines: "- ADDED: …" without Markdown marks, and without the repeated title. */
function editableNotes(changelog: ProjectChangelog): string {
  const lines = changelog.content_markdown
    .split('\n')
    .filter((line) => line.replace(/^#+\s*/, '').trim() !== changelog.title)
  const written = lines.join('\n').trim()
  const tagged = changelog.sections.map((section) => `- ${section.tag}: ${section.text}`).join('\n')
  const hasNotes = lines.some((line) => line.trim() && !line.trim().startsWith('#'))
  const notes = (hasNotes ? written : `${written}\n${tagged}`)
    .replace(/^(\s*[-*]\s+)?\*\*(ADDED|IMPROVED|FIXED|NOTES):?\*\*:?/gim, '$1$2:')
    .trim()
  return translateTags(notes)
}

/** The project a link has asked for. */
function projectFromAddress(): number | null {
  return Number(new URLSearchParams(window.location.search).get('project')) || null
}

export default function ProjectsPage({ userId, place, onUserUpdated, onNavigate }: ProjectsPageProps) {
  const [projects, setProjects] = useState<Project[]>(() => recall('projects')?.projects ?? [])
  const [selectedProjectId, setSelectedProjectId] = useState(projectFromAddress)
  const [openedAt, setOpenedAt] = useState(place)
  if (openedAt !== place) {
    setOpenedAt(place)
    const wanted = projectFromAddress()
    if (wanted) setSelectedProjectId(wanted)
  }
  const [loading, setLoading] = useState(() => !recall('projects'))
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [seeding, setSeeding] = useState(false)

  // Dual-mode composer state
  const [authoringMode, setAuthoringMode] = useState<AuthoringMode>('ai_dump')
  /** Every project keeps its own unsent update, so none is published under another's name. */
  const [drafts, setDrafts] = useState<Record<number, UpdateDraft>>({})
  const [submittingUpdate, setSubmittingUpdate] = useState(false)
  const stageRef = useRef<HTMLElement | null>(null)
  const showRef = useRef<PublishShow<ProjectChangelogResponse> | null>(null)
  /** What the pill has said, for a screen reader. */
  const [published, setPublished] = useState('')
  const [commits, setCommits] = useState({ projectId: 0, list: [] as ProjectCommit[] })
  const [commitDialogOpen, setCommitDialogOpen] = useState(false)
  const [commitError, setCommitError] = useState('')
  const [loadingCommits, setLoadingCommits] = useState(false)

  // One dialog creates and edits a project; `editedProject` is null for a new one.
  const [projectDialogOpen, setProjectDialogOpen] = useState(false)
  const [editedProject, setEditedProject] = useState<Project | null>(null)
  const [projectDraft, setProjectDraft] = useState(EMPTY_PROJECT)
  const [savingProject, setSavingProject] = useState(false)

  const [sharedProject, setSharedProject] = useState<Project | null>(null)
  const [shareOpen, setShareOpen] = useState(false)

  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const [editedUpdate, setEditedUpdate] = useState<ProjectChangelog | null>(null)
  const [updateDraft, setUpdateDraft] = useState({
    version: '',
    title: '',
    summary: '',
    notes: '',
    photos: [] as string[],
  })
  const [savingUpdate, setSavingUpdate] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    // What was here before is only looked at again.
    const isKnown = recall('projects') !== undefined
    const askedAfter = changesSoFar()
    setLoading(!isKnown)
    setLoadError(null)
    fetchProjects(controller.signal)
      .then((res) => {
        // Something was changed meanwhile, and the page shows it already.
        if (isKnown && askedAfter !== changesSoFar()) return
        remember('projects', res, askedAfter)
        setProjects(res.projects)
        const first = res.projects[0]?.id ?? null
        setSelectedProjectId((wanted) => (res.projects.some((p) => p.id === wanted) ? wanted : first))
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isKnown) {
          setLoadError(err instanceof Error ? err.message : t('Please try again.'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [reloadCount])

  const activeProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null

  const activeId = activeProject?.id ?? 0
  const storedDraft = useMemo(
    () => ({ ...EMPTY_DRAFT, ...loadProjectDraft<UpdateDraft>(userId, activeId) }),
    [userId, activeId],
  )
  const draft = drafts[activeId] ?? storedDraft
  const { notes: rawDumpNotes, title: manualTitle, summary: manualSummary, markdown: manualMarkdown, photos } = draft
  const versionInput = draft.version ?? activeProject?.next_version_suggestion ?? ''

  const changeDraft = (change: Partial<UpdateDraft> | ((prev: UpdateDraft) => Partial<UpdateDraft>)) =>
    setDrafts((all) => {
      const prev = all[activeId] ?? storedDraft
      return { ...all, [activeId]: { ...prev, ...(typeof change === 'function' ? change(prev) : change) } }
    })

  const draftsRef = useRef(drafts)
  useEffect(() => {
    draftsRef.current = drafts
  }, [drafts])

  // Another project is read from its top.
  const paneRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [activeId])

  // The scene belongs to the sheet of one project.
  useEffect(() => () => showRef.current?.skip(), [activeId])

  // Leaving the page must not lose what is written; only photos are too large to keep.
  useEffect(() => {
    for (const [id, { version, notes, title, summary, markdown }] of Object.entries(drafts)) {
      saveProjectDraft(userId, Number(id), { version, notes, title, summary, markdown })
    }
  }, [userId, drafts])

  useRestored((id) => {
    fetchProjects()
      .then(({ projects: found }) => {
        setProjects(found)
        if (found.some((p) => p.id === id && !projects.some((known) => known.id === id))) setSelectedProjectId(id)
      })
      .catch((err) => toastError(err, t('Please try again.')))
  })

  /** The update that is on its way, and the last one the AI could not structure. */
  const askingRef = useRef<Stoppable<unknown> | null>(null)
  const stopAsking = useCallback(() => askingRef.current?.stop(), [])
  const plainRef = useRef<{ projectId: number; id: number } | null>(null)
  const triedAsDraft = useRef(false)
  const { failed, withoutAi } = useRetry({
    publish: () => void handlePublishChangelog(triedAsDraft.current),
    structure: () => void handleStructureAgain(),
  })
  const showNotice = (res: ProjectChangelogResponse, projectId: number) => {
    plainRef.current = { projectId, id: res.changelog.id }
    withoutAi(res.notice, 'structure', () => onNavigate('/app/settings?section=articles'))
  }

  const handleSelectProject = (project: Project) => {
    setSelectedProjectId(project.id)
    // A reload and a link opened from here find it again.
    window.history.replaceState({}, '', `/app/projects?project=${project.id}`)
  }

  const replaceProject = (updated: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
  }

  /** Orders are saved one after another, so the last one wins. */
  const orderQueue = useRef(Promise.resolve())
  const handleSort = (ids: number[]) => {
    const before = projects.map((p) => p.id)
    const arrange = (order: number[]) =>
      setProjects((prev) => [...prev].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)))
    arrange(ids)
    // Without a chosen project the first one is open, and it must stay open.
    setSelectedProjectId(activeId || null)
    orderQueue.current = orderQueue.current
      .then(() => saveProjectOrder(ids))
      .catch((err) => {
        arrange(before)
        toastError(err, t('Unable to save the new order.'))
      })
  }

  const listRef = useRef<HTMLElement | null>(null)
  useDragSort(listRef, !loading && !loadError, handleSort)

  /** The same without dragging, for the keyboard and screen readers. */
  const moveActions = (index: number): MenuAction[] => {
    const inRow = window.matchMedia('(max-width: 860px)').matches
    const move = (to: number) => () => {
      const ids = projects.map((p) => p.id)
      ids.splice(to, 0, ...ids.splice(index, 1))
      handleSort(ids)
    }
    return [
      ...(index > 0 ? [{ label: inRow ? t('Move left') : t('Move up'), icon: inRow ? ('left' as const) : ('up' as const), onSelect: move(index - 1) }] : []),
      ...(index < projects.length - 1
        ? [{ label: inRow ? t('Move right') : t('Move down'), icon: inRow ? ('right' as const) : ('down' as const), onSelect: move(index + 1) }]
        : []),
    ]
  }

  const openProjectDialog = (project: Project | null) => {
    setEditedProject(project)
    setProjectDraft(
      project
        ? {
            name: project.name,
            description: project.description,
            latest_version: project.latest_version,
            color_theme: project.color_theme,
            github_repo: project.github_repo,
          }
        : EMPTY_PROJECT,
    )
    setProjectDialogOpen(true)
  }

  const handleSaveProject = async () => {
    const name = projectDraft.name.trim()
    if (!name || savingProject) return
    setSavingProject(true)
    try {
      const input = {
        ...projectDraft,
        name,
        description: projectDraft.description.trim(),
        latest_version: projectDraft.latest_version.trim() || 'v0.1.0',
      }
      if (editedProject) {
        replaceProject(await updateProject(editedProject.id, input))
      } else {
        const created = await createProject({ ...input, status: 'active' })
        setProjects((prev) => [created, ...prev])
        handleSelectProject(created)
      }
      setProjectDialogOpen(false)
    } catch (err) {
      toastError(err, t('Unable to save this project.'))
    } finally {
      setSavingProject(false)
    }
  }

  const handleDeleteProject = async (project: Project) => {
    const count = project.changelogs.length
    const confirmed = await askConfirm({
      title: t('Delete “{name}”?', { name: project.name }),
      body:
        count === 0
          ? t('The project will be deleted.')
          : many(
              count,
              'The project and its update will be deleted.',
              'The project and all {n} of its updates will be deleted.',
            ),
      confirmLabel: t('Delete project'),
      danger: true,
    })
    if (!confirmed) return
    try {
      const { undo } = await deleteProject(project.id)
      const unsent = drafts[project.id] ?? { ...EMPTY_DRAFT, ...loadProjectDraft<UpdateDraft>(userId, project.id) }
      setDrafts((all) => ({ ...all, [project.id]: EMPTY_DRAFT }))
      const rest = projects.filter((p) => p.id !== project.id)
      setProjects(rest)
      if (project.id === activeProject?.id) {
        setSelectedProjectId(rest[0]?.id ?? null)
      }
      toast(
        t('Project deleted.'),
        'info',
        undoAction(undo, () => {
          const { photos: _tooLarge, ...words } = unsent
          saveProjectDraft(userId, project.id, words)
          setDrafts((all) => ({ ...all, [project.id]: unsent }))
        }),
      )
    } catch (err) {
      toastError(err, t('Unable to delete this project.'))
    }
  }

  const handleSetStatus = async (project: Project, status: Project['status']) => {
    try {
      replaceProject(await updateProject(project.id, { status }))
    } catch (err) {
      toastError(err, t('Unable to update the project status.'))
    }
  }

  const openUpdateDialog = (changelog: ProjectChangelog) => {
    setEditedUpdate(changelog)
    setUpdateDraft({
      version: changelog.version_or_tag,
      title: changelog.title,
      summary: changelog.summary,
      notes: editableNotes(changelog),
      photos: changelog.photos,
    })
    setUpdateDialogOpen(true)
  }

  const handleSaveUpdate = async () => {
    if (!activeProject || !editedUpdate || savingUpdate) return
    setSavingUpdate(true)
    try {
      const res = await updateProjectChangelog(activeProject.id, editedUpdate.id, {
        version_or_tag: updateDraft.version.trim(),
        title: updateDraft.title.trim(),
        summary: updateDraft.summary.trim(),
        content_markdown: updateDraft.notes.trim(),
        photos: updateDraft.photos,
      })
      replaceProject(res.project)
      setUpdateDialogOpen(false)
    } catch (err) {
      toastError(err, t('Unable to save this update.'))
    } finally {
      setSavingUpdate(false)
    }
  }

  const handleSetDraft = async (changelog: ProjectChangelog, isDraft: boolean) => {
    if (!activeProject) return
    try {
      const res = await updateProjectChangelog(activeProject.id, changelog.id, { is_draft: isDraft })
      replaceProject(res.project)
      toast(isDraft ? t('Moved back to drafts.') : t('Published {version}.', { version: res.changelog.version_or_tag }))
    } catch (err) {
      toastError(err, t('Unable to change this update.'))
    }
  }

  const handleDeleteUpdate = async (changelog: ProjectChangelog) => {
    if (!activeProject) return
    // Without a question: "Undo" brings it back.
    try {
      const { project, undo } = await deleteProjectChangelog(activeProject.id, changelog.id)
      replaceProject(project)
      toast(t('Update deleted.'), 'info', undoAction(undo))
    } catch (err) {
      toastError(err, t('Unable to delete this update.'))
    }
  }

  const appendManualTagLine = (tag: PatchNoteSection['tag']) => {
    changeDraft(({ markdown }) => ({
      markdown: markdown.trim() ? `${markdown.trim()}\n- ${t(tag)}: ` : `- ${t(tag)}: `,
    }))
  }

  // An item counts as told once its line is in the text, however it got there.
  const composerText = authoringMode === 'ai_dump' ? rawDumpNotes : manualMarkdown
  const waitingItems = activeProject?.waiting_items ?? []
  const unusedItems = waitingItems.filter((item) => !composerText.includes(item.title))

  const addLines = (titles: string[]) => {
    const lines = titles.map((title) => `- ${title}`).join('\n')
    const join = (prev: string) => (prev.trim() ? `${prev.trim()}\n${lines}` : lines)
    changeDraft((prev) =>
      authoringMode === 'ai_dump' ? { notes: join(prev.notes) } : { markdown: join(prev.markdown) },
    )
  }

  /** The composer's lines, to tell which commits are already there. */
  const composerLines = new Set(composerText.split('\n').map((line) => line.trim().replace(/^- /, '')))

  /** Not there until they are loaded for this very project. */
  const shownCommits = commits.projectId === activeProject?.id ? commits.list : null

  const loadCommits = async (project: Project) => {
    const { commits: found } = await fetchProjectCommits(project.id)
    setCommits({ projectId: project.id, list: found })
    return found
  }

  const handleAddLastCommit = async () => {
    if (!activeProject || loadingCommits) return
    setLoadingCommits(true)
    try {
      const last = (await loadCommits(activeProject))[0]
      if (!last) toast(t('This repository has no commits yet.'), 'info')
      else if (last.told_in) toast(t('The last commit is already in {version}. Another one can be chosen beside it.', { version: last.told_in }), 'info')
      else if (composerLines.has(last.subject)) toast(t('The last commit is already in the text.'), 'info')
      else addLines([last.text])
    } catch (err) {
      toastError(err, t('Unable to load the commits.'))
    } finally {
      setLoadingCommits(false)
    }
  }

  const openCommitDialog = () => {
    if (!activeProject) return
    setCommitDialogOpen(true)
    setCommitError('')
    loadCommits(activeProject).catch((err) =>
      setCommitError(err instanceof Error ? err.message : t('Unable to load the commits.')),
    )
  }

  // Your own text is saved at once: there is nothing to wait for.
  const canStop = authoringMode === 'ai_dump'
  useStopKey(submittingUpdate && canStop, stopAsking)

  const handlePublishChangelog = async (isDraft: boolean) => {
    if (!activeProject || submittingUpdate || !stageRef.current) return
    const projectId = activeProject.id
    /** What was typed while this was on its way is the start of the next update. */
    const isUntouched = (all: Record<number, UpdateDraft>) => (all[projectId] ?? draft) === draft
    const summary = ({ changelog }: ProjectChangelogResponse) => {
      const version = changelog.version_or_tag
      return isDraft ? t('Saved draft {version}.', { version }) : t('Published {version}.', { version })
    }

    const input = {
      authoring_mode: authoringMode,
      version_or_tag: versionInput.trim() || activeProject.next_version_suggestion,
      raw_input: authoringMode === 'ai_dump' ? rawDumpNotes.trim() : '',
      title: authoringMode === 'manual' ? manualTitle.trim() : undefined,
      summary: authoringMode === 'manual' ? manualSummary.trim() : undefined,
      content_markdown: authoringMode === 'manual' ? manualMarkdown.trim() : undefined,
      is_draft: isDraft,
      photos,
      github_sha: shownCommits?.find((commit) => composerLines.has(commit.subject))?.sha,
      item_ids: waitingItems.filter((item) => !unusedItems.includes(item)).map((item) => item.id),
    }
    const asked = stoppable((stop) =>
      createProjectChangelog(projectId, input, stop).then((res) => {
        // At once, or leaving the page during the scene would bring the published notes back.
        if (isUntouched(draftsRef.current)) saveProjectDraft(userId, projectId, { ...EMPTY_DRAFT })
        return res
      }),
    )
    askingRef.current = asked
    triedAsDraft.current = isDraft

    // The scene of the update before may still be settling.
    showRef.current?.skip()
    const show = showPublish(stageRef.current, {
      words: composerText.replace(/\s+/g, ' ').trim() || manualTitle.trim(),
      answer: asked.answer,
      summary,
      onAnswer: (res) =>
        flushSync(() => {
          replaceProject(res.project)
          setDrafts((all) => (isUntouched(all) ? { ...all, [projectId]: EMPTY_DRAFT } : all))
          setSubmittingUpdate(false)
        }),
      find: (res) =>
        stageRef.current?.querySelector<HTMLElement>(`[data-update-id="${res.changelog.id}"]`) ?? null,
      onFail: () => flushSync(() => setSubmittingUpdate(false)),
      isStopped: (err) => err instanceof Stopped,
      onStop: canStop ? asked.stop : undefined,
    })
    showRef.current = show
    setPublished('')
    setSubmittingUpdate(true)

    try {
      const { answer, told } = await show.result
      if (answer.notice) {
        showNotice(answer, projectId)
      } else if (told) {
        setPublished(summary(answer))
      } else {
        toast(summary(answer))
      }
    } catch (err) {
      if (!(err instanceof Stopped)) failed(err, t('Unable to save this update.'), 'publish')
    }
  }

  const handleStructureAgain = async () => {
    const plain = plainRef.current
    if (!plain) return
    try {
      const res = await restructureProjectChangelog(plain.projectId, plain.id)
      replaceProject(res.project)
      if (res.notice) showNotice(res, plain.projectId)
      else toast(t('The update is structured by the AI now.'))
    } catch (err) {
      toastError(err, t('Unable to save this update.'))
    }
  }

  const handleSeedDemoProjects = async () => {
    setSeeding(true)
    try {
      const demo = await loadDemoNotebook()
      onUserUpdated(demo.user)
      setReloadCount((n) => n + 1)
      toast(t('Sample projects and days added. You can remove them in Settings.'))
    } catch (err) {
      toastError(err, t('Unable to load the sample projects.'))
    } finally {
      setSeeding(false)
    }
  }

  const composerIsEmpty =
    authoringMode === 'ai_dump'
      ? !rawDumpNotes.trim()
      : !manualTitle.trim() && !manualMarkdown.trim()

  /** In a menu the icon stands in the place of the plus. */
  const withoutPlus = (label: string) => label.replace(/^\+ /, '')
  /** On a phone the form has one row of buttons, so the rest of them stands in a menu. */
  const moreForUpdate: MenuAction[] = [
    ...(activeProject?.github_repo
      ? [
          { label: withoutPlus(t('+ Last commit')), icon: 'commit' as const, onSelect: () => void handleAddLastCommit() },
          { label: t('Choose a commit'), icon: 'list' as const, onSelect: openCommitDialog },
        ]
      : []),
    ...(unusedItems.length > 0
      ? [
          {
            label: withoutPlus(
              many(unusedItems.length, '+ {n} done item from your days', '+ {n} done items from your days'),
            ),
            icon: 'save' as const,
            onSelect: () => addLines(unusedItems.map((item) => item.title)),
          },
        ]
      : []),
    ...(composerIsEmpty
      ? []
      : [{ label: t('Save draft'), icon: 'draft' as const, onSelect: () => void handlePublishChangelog(true) }]),
  ]

  return (
    <div className="ws-page ws-page--projects" data-node-id="30:56">
      <WorkspaceNav active="projects" onNavigate={onNavigate} />

      {/* Projects Header Bar (Figma node 30:76) */}
      <div className="proj-header-bar" data-node-id="30:76">
        <div className="proj-title-group" data-node-id="30:77">
          <h1 className="log-page-title" data-node-id="30:78">
            {t('Projects')}
          </h1>
          <span className="log-meta-pill" data-node-id="30:79">
            {many(projects.length, '{n} project', '{n} projects')}
          </span>
        </div>
      </div>

      {loading ? (
        <PageSkeleton shape="split" />
      ) : loadError ? (
        <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
      ) : (
        <main className="proj-workspace" data-node-id="30:83">
          {/* Left Projects Sidebar (Figma node 30:84) */}
          <aside ref={listRef} className="proj-sidebar" aria-label={t('Projects list')} data-node-id="30:84">
            {projects.map((proj, index) => {
              const isSelected = activeProject?.id === proj.id
              return (
                <div key={proj.id} className="proj-card-wrap" data-sort-id={proj.id}>
                  <button
                    type="button"
                    className={`proj-card ${isSelected ? 'is-selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectProject(proj)}
                    data-node-id="30:85"
                  >
                    <div className="proj-card__head">
                      <div className="proj-card__identity">
                        <span
                          className={`proj-monogram proj-monogram--${proj.color_theme}`}
                          aria-hidden="true"
                        >
                          {proj.monogram || proj.name[0]}
                        </span>
                        <span className="proj-card__name">{proj.name}</span>
                      </div>
                    </div>

                    {proj.description && (
                      <p className="proj-card__desc">{proj.description}</p>
                    )}

                    <div className="proj-card__meta">
                      <span className="proj-version-chip">{proj.latest_version}</span>
                      <span
                        className={`proj-status-pill proj-status-pill--${proj.status} ${
                          isSelected ? 'is-on-dark' : ''
                        }`}
                      >
                        {t(STATUS_LABELS[proj.status])}
                      </span>
                      <span className="proj-updates-label">
                        {many(proj.updates_count, '{n} update', '{n} updates')}
                      </span>
                    </div>
                  </button>
                  <div className="proj-card__corner" data-no-drag>
                    <ActionMenu
                      label={t('Actions for {name}', { name: proj.name })}
                      onDark={isSelected}
                      actions={[
                        { label: t('Edit project'), icon: 'pen', onSelect: () => openProjectDialog(proj) },
                        {
                          label: proj.share_token ? t('Public link') : t('Share project'),
                          icon: proj.share_token ? 'link' : 'share',
                          onSelect: () => {
                            setSharedProject(proj)
                            setShareOpen(true)
                          },
                        },
                        proj.status === 'active'
                          ? {
                              label: t('Pause project'),
                              icon: 'pause',
                              onSelect: () => void handleSetStatus(proj, 'paused'),
                            }
                          : {
                              label: t('Make active'),
                              icon: 'play',
                              onSelect: () => void handleSetStatus(proj, 'active'),
                            },
                        ...(proj.status === 'archived'
                          ? []
                          : [
                              {
                                label: t('Archive project'),
                                icon: 'archive' as const,
                                onSelect: () => void handleSetStatus(proj, 'archived'),
                              },
                            ]),
                        ...moveActions(index),
                        {
                          label: t('Delete project'),
                          icon: 'bin',
                          danger: true,
                          onSelect: () => void handleDeleteProject(proj),
                        },
                      ]}
                    />
                  </div>
                </div>
              )
            })}

            <button
              type="button"
              className="proj-add-slot"
              onClick={() => openProjectDialog(null)}
              data-node-id="30:124"
            >
              {t('+ Create new project')}
            </button>
          </aside>

          {/* Right Active Project Devlog Workspace (Figma node 30:126) */}
          <div ref={paneRef} className="proj-devlog-pane">
            <section ref={stageRef} className="proj-devlog-col" data-node-id="30:126">
              <p className="visually-hidden" role="status">
                {published}
              </p>
              {!activeProject ? (
                <div className="empty-archive-card">
                  <p className="eyebrow-mono">{t('NO PROJECTS YET')}</p>
                  <h2 className="empty-archive-card__title">
                    {t('Track the life of your projects with patch notes')}
                  </h2>
                  <p className="empty-archive-card__copy">
                    {t('Create a project and log what changed: from rough notes that Folio structures for you, or written by hand.')}
                  </p>
                  <div className="empty-archive-card__actions">
                    <button
                      type="button"
                      className="onb-continue-btn"
                      onClick={() => openProjectDialog(null)}
                    >
                      {t('+ Create your first project')}
                    </button>
                    <button
                      type="button"
                      className="empty-archive-cta"
                      disabled={seeding}
                      onClick={() => void handleSeedDemoProjects()}
                    >
                      {seeding ? t('Loading…') : t('Load the sample notebook')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Project Hero Card (Figma node 30:127) */}
                  <header className="proj-hero-card" data-node-id="30:127">
                    <div className="proj-hero-card__top" data-node-id="30:128">
                      <div className="proj-hero-card__identity">
                        <span
                          className={`proj-hero-monogram proj-monogram--${activeProject.color_theme}`}
                          aria-hidden="true"
                        >
                          {activeProject.monogram || activeProject.name[0]}
                        </span>
                        <h2 className="proj-hero-card__title">{activeProject.name}</h2>
                        <span className="proj-lavender-version">
                          {activeProject.latest_version}
                        </span>
                      </div>

                      <span className="proj-hero-card__meta" data-node-id="30:139">
                        {many(activeProject.updates_count, '{n} update', '{n} updates')}
                        {activeProject.share_token && t(' · public')}
                      </span>
                    </div>

                    {activeProject.description && (
                      <p className="proj-hero-card__desc" data-node-id="30:140">
                        {activeProject.description}
                      </p>
                    )}
                  </header>

                  {/* The next update: a sheet in the project's colour (Figma node 30:141) */}
                  <section
                    className={`proj-composer-card proj-composer-card--${activeProject.color_theme}`}
                    aria-label={t('New update')}
                    data-node-id="30:141"
                  >
                    <PhotoArea
                      key={activeProject.id}
                      photos={photos}
                      onChange={(next) => changeDraft({ photos: next })}
                      className="proj-composer"
                    >
                      {({ button, prints }) => (
                        <>
                          <div className="proj-composer__head" data-node-id="30:142">
                            <label className="proj-composer__version">
                              <span>{t('Next update')}</span>
                              <input
                                type="text"
                                autoComplete="off"
                                spellCheck={false}
                                maxLength={32}
                                size={Math.max(versionInput.length, 4)}
                                value={versionInput}
                                onChange={(e) => changeDraft({ version: e.target.value })}
                                aria-label={t('Version tag')}
                                data-node-id="30:145"
                              />
                            </label>

                            <Segmented
                              label={t('How to write this update')}
                              value={authoringMode}
                              options={[
                                { value: 'ai_dump', label: t('From notes') },
                                { value: 'manual', label: t('Write manually') },
                              ]}
                              onChange={setAuthoringMode}
                            />
                          </div>

                          {authoringMode === 'ai_dump' ? (
                            <div key="notes" className="panel-swap" data-node-id="30:152">
                              <AutoTextarea
                                id="proj-ai-dump-input"
                                className="proj-composer__text"
                                rows={3}
                                aria-label={t('Raw update notes')}
                                placeholder={t('What changed? Rough notes are enough.')}
                                value={rawDumpNotes}
                                onValue={(notes) => changeDraft({ notes })}
                              />
                            </div>
                          ) : (
                            <div key="manual" className="proj-composer__manual panel-swap">
                              <AutoTextarea
                                oneLine
                                className="proj-composer__title"
                                placeholder={t('Headline')}
                                aria-label={t('Changelog headline')}
                                maxLength={200}
                                value={manualTitle}
                                onValue={(title) => changeDraft({ title })}
                              />
                              <AutoTextarea
                                oneLine
                                className="proj-composer__text"
                                placeholder={t('Sum it up in a sentence')}
                                aria-label={t('Release summary')}
                                value={manualSummary}
                                onValue={(summary) => changeDraft({ summary })}
                              />
                              <div className="proj-manual-tag-bar" role="group" aria-label={t('Add a line')}>
                                {CHANGELOG_TAGS.map((tag) => (
                                  <button
                                    key={tag}
                                    type="button"
                                    className={`patch-tag patch-tag--${tag.toLowerCase()} patch-tag--btn`}
                                    onClick={() => appendManualTagLine(tag)}
                                  >
                                    + {t(tag)}
                                  </button>
                                ))}
                              </div>
                              <AutoTextarea
                                className="proj-composer__text proj-composer__text--mono"
                                rows={3}
                                aria-label={t('Manual patch notes Markdown')}
                                placeholder={t('- ADDED: what is new\n- FIXED: what works again')}
                                value={manualMarkdown}
                                onValue={(markdown) => changeDraft({ markdown })}
                              />
                            </div>
                          )}

                          {prints}

                          <div className="proj-composer__bar" data-node-id="30:154">
                            <div className="proj-composer__extras">
                              {button}
                              {unusedItems.length > 0 && (
                                <button
                                  type="button"
                                  className="proj-composer__items-btn phone-hide"
                                  onClick={() => addLines(unusedItems.map((item) => item.title))}
                                >
                                  {many(
                                    unusedItems.length,
                                    '+ {n} done item from your days',
                                    '+ {n} done items from your days',
                                  )}
                                </button>
                              )}
                              {activeProject.github_repo && (
                                <>
                                  <button
                                    type="button"
                                    className="proj-composer__items-btn phone-hide"
                                    disabled={loadingCommits}
                                    onClick={() => void handleAddLastCommit()}
                                  >
                                    {loadingCommits ? t('Loading…') : t('+ Last commit')}
                                  </button>
                                  <button
                                    type="button"
                                    className="proj-composer__items-btn proj-composer__items-btn--icon phone-hide"
                                    aria-label={t('Choose a commit')}
                                    title={t('Choose a commit')}
                                    aria-haspopup="dialog"
                                    onClick={openCommitDialog}
                                  >
                                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                                      <circle cx="3" cy="8" r="1.4" />
                                      <circle cx="8" cy="8" r="1.4" />
                                      <circle cx="13" cy="8" r="1.4" />
                                    </svg>
                                  </button>
                                </>
                              )}
                              {moreForUpdate.length > 0 && (
                                <div className="desktop-hide">
                                  <ActionMenu
                                    label={t('More for this update')}
                                    actions={moreForUpdate}
                                    triggerProps={{
                                      className: 'proj-composer__items-btn proj-composer__items-btn--icon',
                                      disabled: submittingUpdate,
                                    }}
                                  />
                                </div>
                              )}
                            </div>

                            <div className="proj-composer__send" data-node-id="30:156">
                              <button
                                type="button"
                                className="proj-composer__draft-btn phone-hide"
                                disabled={submittingUpdate || composerIsEmpty}
                                onClick={() => void handlePublishChangelog(true)}
                              >
                                {t('Save draft')}
                              </button>
                              <button
                                type="button"
                                className="proj-structure-cta"
                                disabled={submittingUpdate ? !canStop : composerIsEmpty}
                                onClick={() => (submittingUpdate ? stopAsking() : void handlePublishChangelog(false))}
                                data-node-id="30:159"
                              >
                                {submittingUpdate
                                  ? canStop
                                    ? t('Stop')
                                    : t('Working…')
                                  : authoringMode === 'ai_dump'
                                    ? t('Structure & publish')
                                    : t('Publish update')}
                              </button>
                            </div>
                          </div>
                        </>
                      )}
                    </PhotoArea>
                  </section>

                  {/* Changelogs Feed (Figma node 30:161) */}
                  <div key={activeProject.id} className="proj-changelogs-list panel-swap">
                    {activeProject.changelogs.length === 0 && (
                      <p className="proj-changelogs-empty">
                        {t('No updates yet. The first one you publish will appear here.')}
                      </p>
                    )}
                    {activeProject.changelogs.map((cl) => (
                      <UpdateCard
                        key={cl.id}
                        update={cl}
                        actions={
                          <>
                            <span className="changelog-mode-badge" data-node-id="30:167">
                              {cl.authoring_badge}
                            </span>
                            {cl.is_draft && (
                              <button
                                type="button"
                                className="solid-btn"
                                onClick={() => void handleSetDraft(cl, false)}
                              >
                                {t('Publish')}
                              </button>
                            )}
                            <ActionMenu
                              label={t('Actions for {name}', { name: cl.version_or_tag })}
                              actions={[
                                { label: t('Edit update'), icon: 'pen', onSelect: () => openUpdateDialog(cl) },
                                { label: t('Copy'), icon: 'copy', onSelect: () => void copyUpdate(cl) },
                                { label: t('Copy as Markdown'), icon: 'markdown', onSelect: () => void copyUpdate(cl, true) },
                                ...(cl.is_draft
                                  ? []
                                  : [
                                      {
                                        label: t('Move to drafts'),
                                        icon: 'draft' as const,
                                        onSelect: () => void handleSetDraft(cl, true),
                                      },
                                    ]),
                                {
                                  label: t('Delete update'),
                                  icon: 'bin' as const,
                                  danger: true,
                                  onSelect: () => void handleDeleteUpdate(cl),
                                },
                              ]}
                            />
                          </>
                        }
                      />
                    ))}
                  </div>
                </>
              )}
            </section>
          </div>
        </main>
      )}

      <Modal
        open={commitDialogOpen}
        title={t('Choose a commit')}
        onClose={() => setCommitDialogOpen(false)}
        actions={
          <button type="button" className="btn-secondary-outline" onClick={() => setCommitDialogOpen(false)}>
            {t('Cancel')}
          </button>
        }
      >
        <div className="commit-list" aria-busy={!shownCommits && !commitError}>
          {commitError ? (
            <p className="commit-list__note">{commitError}</p>
          ) : !shownCommits ? (
            <p className="commit-list__note">{t('Loading…')}</p>
          ) : shownCommits.length === 0 ? (
            <p className="commit-list__note">{t('This repository has no commits yet.')}</p>
          ) : (
            shownCommits.map((commit) => {
              const isInText = composerLines.has(commit.subject)
              return (
                <button
                  key={commit.sha}
                  type="button"
                  className="commit-list__row"
                  disabled={isInText}
                  onClick={() => {
                    addLines([commit.text])
                    setCommitDialogOpen(false)
                  }}
                >
                  <span className="commit-list__subject">{commit.subject}</span>
                  <span className="commit-list__meta">
                    {formatDate(dayOf(new Date(commit.date)), { month: 'short', day: 'numeric' })}
                    {isInText
                      ? ` · ${t('already in the text')}`
                      : commit.told_in && ` · ${t('already in {version}', { version: commit.told_in })}`}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </Modal>

      <Modal
        open={projectDialogOpen}
        title={editedProject ? t('Edit project') : t('Create new project')}
        onClose={() => setProjectDialogOpen(false)}
        onSubmit={() => void handleSaveProject()}
        saving={savingProject}
        doneLabel={editedProject ? t('Saved') : t('Created')}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => setProjectDialogOpen(false)}
            >
              {t('Cancel')}
            </button>
            <button
              type="submit"
              className="onb-continue-btn"
              disabled={savingProject || !projectDraft.name.trim()}
            >
              {savingProject ? t('Saving…') : editedProject ? t('Save project') : t('Create project')}
            </button>
          </>
        }
      >
        <div className="auth-field">
          <label className="auth-label" htmlFor="proj-name">
            {t('Project name')}
          </label>
          <input
            id="proj-name"
            type="text"
            className="auth-input"
            placeholder={t('e.g. Folio, Math Prep, Shader Sketchbook')}
            autoComplete="off"
            maxLength={120}
            required
            data-autofocus
            value={projectDraft.name}
            onChange={(e) => setProjectDraft((prev) => ({ ...prev, name: e.target.value }))}
          />
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="proj-desc">
            {t('Short description')}
          </label>
          <AutoTextarea
            oneLine
            id="proj-desc"
            className="auth-input"
            placeholder={t('What are you building?')}
            value={projectDraft.description}
            onValue={(description) => setProjectDraft((prev) => ({ ...prev, description }))}
          />
        </div>
        <div className="folio-dialog__row">
          <div className="auth-field">
            <label className="auth-label" htmlFor="proj-version">
              {editedProject ? t('Current version') : t('First version')}
            </label>
            <input
              id="proj-version"
              type="text"
              className="auth-input"
              autoComplete="off"
              maxLength={32}
              value={projectDraft.latest_version}
              onChange={(e) =>
                setProjectDraft((prev) => ({ ...prev, latest_version: e.target.value }))
              }
            />
          </div>
          <div className="auth-field">
            <label className="auth-label" htmlFor="proj-theme">
              {t('Colour')}
            </label>
            <select
              id="proj-theme"
              className="auth-input"
              value={projectDraft.color_theme}
              onChange={(e) => setProjectDraft((prev) => ({ ...prev, color_theme: e.target.value }))}
            >
              {THEMES.map((theme) => (
                <option key={theme.value} value={theme.value}>
                  {t(theme.label)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="proj-github">
            {t('GitHub repository')}
          </label>
          <input
            id="proj-github"
            type="text"
            className="auth-input"
            placeholder="github.com/owner/name"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={200}
            value={projectDraft.github_repo}
            onChange={(e) => setProjectDraft((prev) => ({ ...prev, github_repo: e.target.value }))}
          />
        </div>
      </Modal>

      <Modal
        wide
        open={updateDialogOpen}
        title={t('Edit update')}
        onClose={() => setUpdateDialogOpen(false)}
        onSubmit={() => void handleSaveUpdate()}
        saving={savingUpdate}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => setUpdateDialogOpen(false)}
            >
              {t('Cancel')}
            </button>
            <button
              type="submit"
              className="onb-continue-btn"
              disabled={savingUpdate || !updateDraft.title.trim() || !updateDraft.version.trim()}
            >
              {savingUpdate ? t('Saving…') : t('Save update')}
            </button>
          </>
        }
      >
        <div className="folio-dialog__row folio-dialog__row--version">
          <div className="auth-field">
            <label className="auth-label" htmlFor="update-version">
              {t('Version')}
            </label>
            <input
              id="update-version"
              type="text"
              className="auth-input"
              autoComplete="off"
              maxLength={32}
              value={updateDraft.version}
              onChange={(e) => setUpdateDraft((prev) => ({ ...prev, version: e.target.value }))}
            />
          </div>
          <div className="auth-field">
            <label className="auth-label" htmlFor="update-title">
              {t('Title')}
            </label>
            <input
              id="update-title"
              type="text"
              className="auth-input"
              autoComplete="off"
              maxLength={200}
              data-autofocus
              value={updateDraft.title}
              onChange={(e) => setUpdateDraft((prev) => ({ ...prev, title: e.target.value }))}
            />
          </div>
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="update-summary">
            {t('Summary')}
          </label>
          <AutoTextarea
            oneLine
            id="update-summary"
            className="auth-input"
            value={updateDraft.summary}
            onValue={(summary) => setUpdateDraft((prev) => ({ ...prev, summary }))}
          />
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="update-notes">
            {t('Patch notes')}
          </label>
          <AutoTextarea
            id="update-notes"
            className="auth-input"
            rows={5}
            value={updateDraft.notes}
            onValue={(notes) => setUpdateDraft((prev) => ({ ...prev, notes }))}
          />
          <p className="auth-footer-note">
            {t('Start a line with ADDED, IMPROVED, FIXED or NOTES to tag it.')}
          </p>
        </div>
        <PhotoArea
          photos={updateDraft.photos}
          onChange={(next) => setUpdateDraft((prev) => ({ ...prev, photos: next }))}
          className="photo-area--row"
        >
          {({ button, prints }) => (
            <>
              {prints}
              {button}
            </>
          )}
        </PhotoArea>
      </Modal>

      {sharedProject && (
        <ShareDialog
          open={shareOpen}
          project={sharedProject}
          onClose={() => setShareOpen(false)}
          onChanged={(updated) => {
            setSharedProject(updated)
            replaceProject(updated)
          }}
        />
      )}
    </div>
  )
}
