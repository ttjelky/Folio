import { useEffect, useState } from 'react'

import { ActionMenu } from '../components/ActionMenu'
import { AutoTextarea } from '../components/AutoTextarea'
import { ChangelogBody } from '../components/ChangelogBody'
import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { PhotoArea, PhotoGrid } from '../components/Photos'
import { Segmented } from '../components/Segmented'
import { ShareDialog } from '../components/ShareDialog'
import { WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { formatDate } from '../lib/dates'
import { askConfirm, toast, toastError } from '../lib/feedback'
import {
  createProject,
  createProjectChangelog,
  deleteProject,
  deleteProjectChangelog,
  fetchProjectCommits,
  fetchProjects,
  loadDemoNotebook,
  updateProject,
  updateProjectChangelog,
  type AuthoringMode,
  type PatchNoteSection,
  type Project,
  type ProjectChangelog,
} from '../lib/folioApi'

interface ProjectsPageProps {
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

const THEMES = [
  { value: 'lavender', label: 'Lavender' },
  { value: 'study', label: 'Rose' },
  { value: 'eng', label: 'Blue' },
  { value: 'health', label: 'Mint' },
  { value: 'neutral', label: 'Stone' },
]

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
  return (hasNotes ? written : `${written}\n${tagged}`)
    .replace(/^(\s*[-*]\s+)?\*\*(ADDED|IMPROVED|FIXED|NOTES):?\*\*:?/gim, '$1$2:')
    .trim()
}

function formatChangelogDate(iso: string): string {
  return formatDate(iso, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()
}

export default function ProjectsPage({ onUserUpdated, onNavigate }: ProjectsPageProps) {
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [seeding, setSeeding] = useState(false)

  // Dual-mode composer state
  const [authoringMode, setAuthoringMode] = useState<AuthoringMode>('ai_dump')
  const [versionInput, setVersionInput] = useState('')
  const [rawDumpNotes, setRawDumpNotes] = useState('')
  const [manualTitle, setManualTitle] = useState('')
  const [manualSummary, setManualSummary] = useState('')
  const [manualMarkdown, setManualMarkdown] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [submittingUpdate, setSubmittingUpdate] = useState(false)
  /** Commits that were put into the text, and the newest of them. */
  const [commits, setCommits] = useState({ projectId: 0, sha: '', lines: [] as string[] })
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
    setLoading(true)
    setLoadError(null)
    fetchProjects(controller.signal)
      .then((res) => {
        setProjects(res.projects)
        if (res.projects[0]) {
          setSelectedProjectId(res.projects[0].id)
          setVersionInput(res.projects[0].next_version_suggestion)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Please try again.')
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

  const handleSelectProject = (project: Project) => {
    setSelectedProjectId(project.id)
    setVersionInput(project.next_version_suggestion)
  }

  const replaceProject = (updated: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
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
      toastError(err, 'Unable to save this project.')
    } finally {
      setSavingProject(false)
    }
  }

  const handleDeleteProject = async (project: Project) => {
    const count = project.changelogs.length
    const confirmed = await askConfirm({
      title: `Delete “${project.name}”?`,
      body: `${
        count === 0
          ? 'The project will be deleted.'
          : `The project and ${count === 1 ? 'its update' : `all ${count} of its updates`} will be deleted.`
      } This cannot be undone.`,
      confirmLabel: 'Delete project',
      danger: true,
    })
    if (!confirmed) return
    try {
      await deleteProject(project.id)
      const rest = projects.filter((p) => p.id !== project.id)
      setProjects(rest)
      if (project.id === activeProject?.id) {
        setSelectedProjectId(rest[0]?.id ?? null)
        setVersionInput(rest[0]?.next_version_suggestion ?? '')
      }
      toast('Project deleted.')
    } catch (err) {
      toastError(err, 'Unable to delete this project.')
    }
  }

  const handleSetStatus = async (project: Project, status: Project['status']) => {
    try {
      replaceProject(await updateProject(project.id, { status }))
    } catch (err) {
      toastError(err, 'Unable to update the project status.')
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
      setVersionInput(res.project.next_version_suggestion)
      setUpdateDialogOpen(false)
    } catch (err) {
      toastError(err, 'Unable to save this update.')
    } finally {
      setSavingUpdate(false)
    }
  }

  const handleSetDraft = async (changelog: ProjectChangelog, isDraft: boolean) => {
    if (!activeProject) return
    try {
      const res = await updateProjectChangelog(activeProject.id, changelog.id, { is_draft: isDraft })
      replaceProject(res.project)
      setVersionInput(res.project.next_version_suggestion)
      toast(isDraft ? 'Moved back to drafts.' : `Published ${res.changelog.version_or_tag}.`)
    } catch (err) {
      toastError(err, 'Unable to change this update.')
    }
  }

  const handleDeleteUpdate = async (changelog: ProjectChangelog) => {
    if (!activeProject) return
    const confirmed = await askConfirm({
      title: 'Delete this update?',
      body: `${changelog.version_or_tag} “${changelog.title}” will be deleted. This cannot be undone.`,
      confirmLabel: 'Delete update',
      danger: true,
    })
    if (!confirmed) return
    try {
      const project = await deleteProjectChangelog(activeProject.id, changelog.id)
      replaceProject(project)
      setVersionInput(project.next_version_suggestion)
      toast('Update deleted.')
    } catch (err) {
      toastError(err, 'Unable to delete this update.')
    }
  }

  const appendManualTagLine = (tag: PatchNoteSection['tag']) => {
    setManualMarkdown((prev) =>
      prev.trim() ? `${prev.trim()}\n- ${tag}: ` : `- ${tag}: `,
    )
  }

  // An item counts as told once its line is in the text, however it got there.
  const composerText = authoringMode === 'ai_dump' ? rawDumpNotes : manualMarkdown
  const waitingItems = activeProject?.waiting_items ?? []
  const unusedItems = waitingItems.filter((item) => !composerText.includes(item.title))

  const addLines = (titles: string[]) => {
    const lines = titles.map((title) => `- ${title}`).join('\n')
    const join = (prev: string) => (prev.trim() ? `${prev.trim()}\n${lines}` : lines)
    if (authoringMode === 'ai_dump') setRawDumpNotes(join)
    else setManualMarkdown(join)
  }

  const handleAddCommits = async () => {
    if (!activeProject || loadingCommits) return
    setLoadingCommits(true)
    try {
      const found = await fetchProjectCommits(activeProject.id)
      const lines = found.commits.filter((line) => !composerText.includes(line))
      if (found.commits.length === 0) toast('No new commits since the last update.', 'info')
      else if (lines.length > 0) addLines(lines)
      setCommits({ projectId: activeProject.id, sha: found.sha, lines: found.commits })
    } catch (err) {
      toastError(err, 'Unable to load the commits.')
    } finally {
      setLoadingCommits(false)
    }
  }

  const handlePublishChangelog = async (isDraft: boolean) => {
    if (!activeProject || submittingUpdate) return
    setSubmittingUpdate(true)

    try {
      const res = await createProjectChangelog(activeProject.id, {
        authoring_mode: authoringMode,
        version_or_tag: versionInput.trim() || activeProject.next_version_suggestion,
        raw_input: authoringMode === 'ai_dump' ? rawDumpNotes.trim() : '',
        title: authoringMode === 'manual' ? manualTitle.trim() : undefined,
        summary: authoringMode === 'manual' ? manualSummary.trim() : undefined,
        content_markdown: authoringMode === 'manual' ? manualMarkdown.trim() : undefined,
        is_draft: isDraft,
        photos,
        // Without a line of them in the text the update does not tell about these commits.
        github_sha:
          commits.projectId === activeProject.id &&
          commits.lines.some((line) => composerText.includes(line))
            ? commits.sha
            : undefined,
        item_ids: waitingItems.filter((item) => !unusedItems.includes(item)).map((item) => item.id),
      })

      replaceProject(res.project)
      if (!isDraft) {
        setVersionInput(res.project.next_version_suggestion)
      }
      setRawDumpNotes('')
      setManualTitle('')
      setManualSummary('')
      setManualMarkdown('')
      setPhotos([])
      if (res.notice) {
        toast(res.notice, 'info', {
          label: 'AI settings',
          onClick: () => onNavigate('/app/settings'),
        })
      } else {
        toast(`${isDraft ? 'Saved draft' : 'Published'} ${res.changelog.version_or_tag}.`)
      }
    } catch (err) {
      toastError(err, 'Unable to save this update.')
    } finally {
      setSubmittingUpdate(false)
    }
  }

  const handleSeedDemoProjects = async () => {
    setSeeding(true)
    try {
      const demo = await loadDemoNotebook()
      onUserUpdated(demo.user)
      setReloadCount((n) => n + 1)
      toast('Sample projects and days added. You can remove them in Settings.')
    } catch (err) {
      toastError(err, 'Unable to load the sample projects.')
    } finally {
      setSeeding(false)
    }
  }

  const composerIsEmpty =
    authoringMode === 'ai_dump'
      ? !rawDumpNotes.trim()
      : !manualTitle.trim() && !manualMarkdown.trim()

  return (
    <div className="ws-page ws-page--projects" data-node-id="30:56">
      <WorkspaceNav active="projects" onNavigate={onNavigate} />

      {/* Projects Header Bar (Figma node 30:76) */}
      <div className="proj-header-bar" data-node-id="30:76">
        <div className="proj-title-group" data-node-id="30:77">
          <h1 className="log-page-title" data-node-id="30:78">
            Projects
          </h1>
          <span className="log-meta-pill" data-node-id="30:79">
            {projects.length} {projects.length === 1 ? 'project' : 'projects'}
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
          <aside className="proj-sidebar" aria-label="Projects list" data-node-id="30:84">
            {projects.map((proj) => {
              const isSelected = activeProject?.id === proj.id
              return (
                <div key={proj.id} className="proj-card-wrap">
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
                        {proj.status[0].toUpperCase() + proj.status.slice(1)}
                      </span>
                      <span className="proj-updates-label">
                        {proj.updates_count}{' '}
                        {proj.updates_count === 1 ? 'update' : 'updates'}
                      </span>
                    </div>
                  </button>
                  <div className="proj-card__corner">
                    <ActionMenu
                      label={`Actions for ${proj.name}`}
                      onDark={isSelected}
                      actions={[
                        { label: 'Edit project', onSelect: () => openProjectDialog(proj) },
                        {
                          label: proj.share_token ? 'Public link' : 'Share project',
                          onSelect: () => {
                            setSharedProject(proj)
                            setShareOpen(true)
                          },
                        },
                        proj.status === 'active'
                          ? {
                              label: 'Pause project',
                              onSelect: () => void handleSetStatus(proj, 'paused'),
                            }
                          : {
                              label: 'Make active',
                              onSelect: () => void handleSetStatus(proj, 'active'),
                            },
                        ...(proj.status === 'archived'
                          ? []
                          : [
                              {
                                label: 'Archive project',
                                onSelect: () => void handleSetStatus(proj, 'archived'),
                              },
                            ]),
                        {
                          label: 'Delete project',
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
              + Create new project
            </button>
          </aside>

          {/* Right Active Project Devlog Workspace (Figma node 30:126) */}
          <section className="proj-devlog-col" data-node-id="30:126">
            {!activeProject ? (
              <div className="empty-archive-card">
                <p className="eyebrow-mono">NO PROJECTS YET</p>
                <h2 className="empty-archive-card__title">
                  Track the life of your projects with patch notes
                </h2>
                <p className="empty-archive-card__copy">
                  Create a project and log what changed: from rough notes that Folio structures
                  for you, or written by hand.
                </p>
                <div className="empty-archive-card__actions">
                  <button
                    type="button"
                    className="onb-continue-btn"
                    onClick={() => openProjectDialog(null)}
                  >
                    + Create your first project
                  </button>
                  <button
                    type="button"
                    className="empty-archive-cta"
                    disabled={seeding}
                    onClick={() => void handleSeedDemoProjects()}
                  >
                    {seeding ? 'Loading…' : 'Load the sample notebook'}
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
                      {activeProject.updates_count}{' '}
                      {activeProject.updates_count === 1 ? 'update' : 'updates'}
                      {activeProject.share_token && ' · public'}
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
                  aria-label="New update"
                  data-node-id="30:141"
                >
                  <PhotoArea photos={photos} onChange={setPhotos} className="proj-composer">
                    {({ button, prints }) => (
                      <>
                        <div className="proj-composer__head" data-node-id="30:142">
                          <label className="proj-composer__version">
                            <span>Next update</span>
                            <input
                              type="text"
                              autoComplete="off"
                              spellCheck={false}
                              maxLength={32}
                              size={Math.max(versionInput.length, 4)}
                              value={versionInput}
                              onChange={(e) => setVersionInput(e.target.value)}
                              aria-label="Version tag"
                              data-node-id="30:145"
                            />
                          </label>

                          <Segmented
                            label="How to write this update"
                            value={authoringMode}
                            options={[
                              { value: 'ai_dump', label: 'From notes' },
                              { value: 'manual', label: 'Write manually' },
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
                              aria-label="Raw update notes"
                              placeholder="What changed? Rough notes are enough."
                              value={rawDumpNotes}
                              onValue={setRawDumpNotes}
                            />
                          </div>
                        ) : (
                          <div key="manual" className="proj-composer__manual panel-swap">
                            <AutoTextarea
                              oneLine
                              className="proj-composer__title"
                              placeholder="Headline"
                              aria-label="Changelog headline"
                              maxLength={200}
                              value={manualTitle}
                              onValue={setManualTitle}
                            />
                            <AutoTextarea
                              oneLine
                              className="proj-composer__text"
                              placeholder="Sum it up in a sentence"
                              aria-label="Release summary"
                              value={manualSummary}
                              onValue={setManualSummary}
                            />
                            <div className="proj-manual-tag-bar" role="group" aria-label="Add a line">
                              {(['ADDED', 'IMPROVED', 'FIXED', 'NOTES'] as const).map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  className={`patch-tag patch-tag--${t.toLowerCase()} patch-tag--btn`}
                                  onClick={() => appendManualTagLine(t)}
                                >
                                  + {t}
                                </button>
                              ))}
                            </div>
                            <AutoTextarea
                              className="proj-composer__text proj-composer__text--mono"
                              rows={3}
                              aria-label="Manual patch notes Markdown"
                              placeholder={'- ADDED: what is new\n- FIXED: what works again'}
                              value={manualMarkdown}
                              onValue={setManualMarkdown}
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
                                className="proj-composer__items-btn"
                                onClick={() => addLines(unusedItems.map((item) => item.title))}
                              >
                                + {unusedItems.length} done{' '}
                                {unusedItems.length === 1 ? 'item' : 'items'} from your days
                              </button>
                            )}
                            {activeProject.github_repo && (
                              <button
                                type="button"
                                className="proj-composer__items-btn"
                                disabled={loadingCommits}
                                onClick={() => void handleAddCommits()}
                              >
                                {loadingCommits ? 'Loading…' : '+ New commits'}
                              </button>
                            )}
                          </div>

                          <div className="proj-composer__send" data-node-id="30:156">
                            <button
                              type="button"
                              className="proj-composer__draft-btn"
                              disabled={submittingUpdate || composerIsEmpty}
                              onClick={() => void handlePublishChangelog(true)}
                            >
                              Save draft
                            </button>
                            <button
                              type="button"
                              className="proj-structure-cta"
                              disabled={submittingUpdate || composerIsEmpty}
                              onClick={() => void handlePublishChangelog(false)}
                              data-node-id="30:159"
                            >
                              {submittingUpdate
                                ? 'Working…'
                                : authoringMode === 'ai_dump'
                                  ? 'Structure & publish'
                                  : 'Publish update'}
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
                      No updates yet. The first one you publish will appear here.
                    </p>
                  )}
                  {activeProject.changelogs.map((cl) => (
                    <article
                      key={cl.id}
                      className={`changelog-card ${cl.is_draft ? 'is-draft' : ''}`}
                      data-node-id="30:161"
                    >
                      <div className="changelog-card__meta" data-node-id="30:162">
                        <div className="changelog-card__left">
                          <span className="proj-lavender-version">{cl.version_or_tag}</span>
                          <span className="changelog-card__date">
                            {formatChangelogDate(cl.published_at)}
                          </span>
                          {cl.is_draft && <span className="sample-tag">Draft</span>}
                        </div>

                        <div className="changelog-card__right">
                          <span className="changelog-mode-badge" data-node-id="30:167">
                            {cl.authoring_badge}
                          </span>
                          {cl.is_draft && (
                            <button
                              type="button"
                              className="solid-btn"
                              onClick={() => void handleSetDraft(cl, false)}
                            >
                              Publish
                            </button>
                          )}
                          <ActionMenu
                            label={`Actions for ${cl.version_or_tag}`}
                            actions={[
                              { label: 'Edit update', onSelect: () => openUpdateDialog(cl) },
                              ...(cl.is_draft
                                ? []
                                : [
                                    {
                                      label: 'Move to drafts',
                                      onSelect: () => void handleSetDraft(cl, true),
                                    },
                                  ]),
                              {
                                label: 'Delete update',
                                danger: true,
                                onSelect: () => void handleDeleteUpdate(cl),
                              },
                            ]}
                          />
                        </div>
                      </div>

                      <div className="changelog-card__heading" data-node-id="30:169">
                        <h3 className="changelog-card__title">{cl.title}</h3>
                        {cl.summary && (
                          <p className="changelog-card__summary">{cl.summary}</p>
                        )}
                      </div>

                      <ChangelogBody changelog={cl} />
                      <PhotoGrid photos={cl.photos} title={cl.title} />
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </main>
      )}

      <Modal
        open={projectDialogOpen}
        title={editedProject ? 'Edit project' : 'Create new project'}
        onClose={() => setProjectDialogOpen(false)}
        onSubmit={() => void handleSaveProject()}
        saving={savingProject}
        doneLabel={editedProject ? 'Saved' : 'Created'}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => setProjectDialogOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="onb-continue-btn"
              disabled={savingProject || !projectDraft.name.trim()}
            >
              {savingProject ? 'Saving…' : editedProject ? 'Save project' : 'Create project'}
            </button>
          </>
        }
      >
        <div className="auth-field">
          <label className="auth-label" htmlFor="proj-name">
            Project name
          </label>
          <input
            id="proj-name"
            type="text"
            className="auth-input"
            placeholder="e.g. Folio, Math Prep, Shader Sketchbook"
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
            Short description
          </label>
          <AutoTextarea
            oneLine
            id="proj-desc"
            className="auth-input"
            placeholder="What are you building?"
            value={projectDraft.description}
            onValue={(description) => setProjectDraft((prev) => ({ ...prev, description }))}
          />
        </div>
        <div className="folio-dialog__row">
          <div className="auth-field">
            <label className="auth-label" htmlFor="proj-version">
              {editedProject ? 'Current version' : 'First version'}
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
              Colour
            </label>
            <select
              id="proj-theme"
              className="auth-input"
              value={projectDraft.color_theme}
              onChange={(e) => setProjectDraft((prev) => ({ ...prev, color_theme: e.target.value }))}
            >
              {THEMES.map((theme) => (
                <option key={theme.value} value={theme.value}>
                  {theme.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="proj-github">
            GitHub repository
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
        title="Edit update"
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
              Cancel
            </button>
            <button
              type="submit"
              className="onb-continue-btn"
              disabled={savingUpdate || !updateDraft.title.trim() || !updateDraft.version.trim()}
            >
              {savingUpdate ? 'Saving…' : 'Save update'}
            </button>
          </>
        }
      >
        <div className="folio-dialog__row folio-dialog__row--version">
          <div className="auth-field">
            <label className="auth-label" htmlFor="update-version">
              Version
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
              Title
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
            Summary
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
            Patch notes
          </label>
          <AutoTextarea
            id="update-notes"
            className="auth-input"
            rows={5}
            value={updateDraft.notes}
            onValue={(notes) => setUpdateDraft((prev) => ({ ...prev, notes }))}
          />
          <p className="auth-footer-note">
            Start a line with ADDED, IMPROVED, FIXED or NOTES to tag it.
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
