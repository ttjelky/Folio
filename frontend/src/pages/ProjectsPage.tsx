import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  createProject,
  createProjectChangelog,
  fetchProjects,
  loadDemoNotebook,
  updateProject,
  type AuthoringMode,
  type PatchNoteSection,
  type Project,
} from '../lib/folioApi'

interface ProjectsPageProps {
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

function formatChangelogDate(iso: string): string {
  return new Date(`${iso}T12:00:00`)
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    .toUpperCase()
}

export default function ProjectsPage({ onUserUpdated, onNavigate }: ProjectsPageProps) {
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  // Dual-mode composer state
  const [authoringMode, setAuthoringMode] = useState<AuthoringMode>('ai_dump')
  const [versionInput, setVersionInput] = useState('')
  const [rawDumpNotes, setRawDumpNotes] = useState('')
  const [manualTitle, setManualTitle] = useState('')
  const [manualSummary, setManualSummary] = useState('')
  const [manualMarkdown, setManualMarkdown] = useState('')
  const [submittingUpdate, setSubmittingUpdate] = useState(false)

  // New project dialog
  const createDialogRef = useRef<HTMLDialogElement | null>(null)
  const createDialogTitleId = useId()
  const [newProjName, setNewProjName] = useState('')
  const [newProjDesc, setNewProjDesc] = useState('')
  const [newProjVersion, setNewProjVersion] = useState('v0.1.0')
  const [newProjTheme, setNewProjTheme] = useState('lavender')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    fetchProjects(controller.signal)
      .then((res) => {
        setProjects(res.projects)
        if (res.projects[0]) {
          setSelectedProjectId(res.projects[0].id)
          setVersionInput(res.projects[0].next_version_suggestion)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [])

  const activeProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null

  const handleSelectProject = (project: Project) => {
    setSelectedProjectId(project.id)
    setVersionInput(project.next_version_suggestion)
    setStatusMessage(null)
    setError(null)
  }

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault()
    if (!newProjName.trim()) return
    try {
      const created = await createProject({
        name: newProjName.trim(),
        description: newProjDesc.trim(),
        latest_version: newProjVersion.trim() || 'v0.1.0',
        color_theme: newProjTheme,
        status: 'active',
      })
      setProjects((prev) => [created, ...prev])
      setSelectedProjectId(created.id)
      setVersionInput(created.next_version_suggestion)
      setNewProjName('')
      setNewProjDesc('')
      setNewProjVersion('v0.1.0')
      createDialogRef.current?.close()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create project.')
    }
  }

  const handleToggleProjectStatus = async (project: Project) => {
    const nextStatus = project.status === 'active' ? 'paused' : 'active'
    try {
      const updated = await updateProject(project.id, { status: nextStatus })
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update project status.')
    }
  }

  const appendManualTagLine = (tag: PatchNoteSection['tag']) => {
    setManualMarkdown((prev) =>
      prev.trim() ? `${prev.trim()}\n- ${tag}: ` : `- ${tag}: `,
    )
  }

  const handlePublishChangelog = async (isDraft: boolean) => {
    if (!activeProject || submittingUpdate) return
    setSubmittingUpdate(true)
    setError(null)
    setStatusMessage(null)

    try {
      const res = await createProjectChangelog(activeProject.id, {
        authoring_mode: authoringMode,
        version_or_tag: versionInput.trim() || activeProject.next_version_suggestion,
        raw_input: authoringMode === 'ai_dump' ? rawDumpNotes.trim() : '',
        title: authoringMode === 'manual' ? manualTitle.trim() : undefined,
        summary: authoringMode === 'manual' ? manualSummary.trim() : undefined,
        content_markdown: authoringMode === 'manual' ? manualMarkdown.trim() : undefined,
        is_draft: isDraft,
      })

      setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)))
      if (!isDraft) {
        setVersionInput(res.project.next_version_suggestion)
      }
      setRawDumpNotes('')
      setManualTitle('')
      setManualSummary('')
      setManualMarkdown('')
      setStatusMessage(
        isDraft
          ? `Saved draft ${res.changelog.version_or_tag}.`
          : `Published ${res.changelog.version_or_tag} — “${res.changelog.title}”.`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish changelog.')
    } finally {
      setSubmittingUpdate(false)
    }
  }

  const handleSeedDemoProjects = async () => {
    try {
      const demo = await loadDemoNotebook()
      onUserUpdated(demo.user)
      const res = await fetchProjects()
      setProjects(res.projects)
      if (res.projects[0]) {
        setSelectedProjectId(res.projects[0].id)
        setVersionInput(res.projects[0].next_version_suggestion)
      }
    } catch {
      // ignore
    }
  }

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
        <main className="studio-loading">
          <p className="eyebrow-mono">LOADING PROJECTS…</p>
        </main>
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
                      <span className="proj-updates-label">
                        {proj.updates_count}{' '}
                        {proj.updates_count === 1 ? 'update' : 'updates'}
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`proj-status-pill proj-status-pill--${proj.status} ${
                      isSelected ? 'is-on-dark' : ''
                    }`}
                    title={proj.status === 'active' ? 'Pause this project' : 'Make this project active'}
                    onClick={() => void handleToggleProjectStatus(proj)}
                  >
                    {proj.status[0].toUpperCase() + proj.status.slice(1)}
                  </button>
                </div>
              )
            })}

            <button
              type="button"
              className="proj-add-slot"
              onClick={() => createDialogRef.current?.showModal()}
              data-node-id="30:124"
            >
              + Create new project
            </button>
          </aside>

          {/* Right Active Project Devlog Workspace (Figma node 30:126) */}
          <section className="proj-devlog-col" data-node-id="30:126">
            {error && (
              <p className="studio-alert" role="alert">
                {error}
              </p>
            )}
            {statusMessage && (
              <p className="studio-toast" role="status">
                {statusMessage}
              </p>
            )}

            {!activeProject ? (
              <div className="empty-archive-card">
                <p className="eyebrow-mono">NO PROJECTS YET</p>
                <h2 className="empty-archive-card__title">
                  Track the life of your projects with patch notes
                </h2>
                <p className="empty-archive-card__copy">
                  Create a project and publish game-dev style changelogs either from a raw AI
                  brain-dump or direct manual Markdown writing.
                </p>
                <div className="empty-archive-card__actions">
                  <button
                    type="button"
                    className="onb-continue-btn"
                    onClick={() => createDialogRef.current?.showModal()}
                  >
                    + Create your first project
                  </button>
                  <button
                    type="button"
                    className="empty-archive-cta"
                    onClick={() => void handleSeedDemoProjects()}
                  >
                    Load 3 sample projects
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
                    </span>
                  </div>

                  {activeProject.description && (
                    <p className="proj-hero-card__desc" data-node-id="30:140">
                      {activeProject.description}
                    </p>
                  )}
                </header>

                {/* Dual-Mode Update Composer Card (Figma node 30:141) */}
                <section className="proj-composer-card" data-node-id="30:141">
                  <div className="proj-composer-card__head" data-node-id="30:142">
                    <div className="proj-composer-card__left">
                      <h3 className="proj-composer-card__title">Log a new update</h3>
                      <label className="visually-hidden" htmlFor="next-version-tag">
                        Next version tag
                      </label>
                      <input
                        id="next-version-tag"
                        type="text"
                        className="proj-next-version-input"
                        value={versionInput}
                        onChange={(e) => setVersionInput(e.target.value)}
                        aria-label="Version tag"
                        data-node-id="30:145"
                      />
                    </div>

                    <div
                      className="parsed-view-toggle"
                      role="tablist"
                      aria-label="Changelog authoring mode"
                      data-node-id="30:147"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authoringMode === 'ai_dump'}
                        className={`parsed-view-tab ${
                          authoringMode === 'ai_dump' ? 'is-active' : ''
                        }`}
                        onClick={() => setAuthoringMode('ai_dump')}
                      >
                        ✦ AI Brain-Dump
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authoringMode === 'manual'}
                        className={`parsed-view-tab ${
                          authoringMode === 'manual' ? 'is-active' : ''
                        }`}
                        onClick={() => setAuthoringMode('manual')}
                      >
                        ¶ Write manually
                      </button>
                    </div>
                  </div>

                  {authoringMode === 'ai_dump' ? (
                    <div className="proj-composer-input-wrap" data-node-id="30:152">
                      <label className="visually-hidden" htmlFor="proj-ai-dump-input">
                        Raw update notes
                      </label>
                      <textarea
                        id="proj-ai-dump-input"
                        className="proj-composer-textarea"
                        rows={3}
                        placeholder='Dump raw update notes here — e.g. "Added Projects devlog page, unified calendar card heights, and hooked up dual authoring mode for manual Markdown or AI patch notes..."'
                        value={rawDumpNotes}
                        onChange={(e) => setRawDumpNotes(e.target.value)}
                      />
                    </div>
                  ) : (
                    <div className="proj-manual-fields">
                      <div className="folio-dialog__row">
                        <input
                          type="text"
                          className="auth-input"
                          placeholder="Update headline (e.g. Calendar Heatmap & Serializer Hardening)"
                          aria-label="Changelog headline"
                          value={manualTitle}
                          onChange={(e) => setManualTitle(e.target.value)}
                        />
                        <input
                          type="text"
                          className="auth-input"
                          placeholder="One-line release summary"
                          aria-label="Release summary"
                          value={manualSummary}
                          onChange={(e) => setManualSummary(e.target.value)}
                        />
                      </div>

                      <div className="proj-manual-tag-bar">
                        <span className="meta-mono">Insert section tag:</span>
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

                      <textarea
                        className="proj-composer-textarea proj-composer-textarea--manual"
                        rows={4}
                        aria-label="Manual patch notes Markdown"
                        placeholder={
                          '- ADDED: Heatmap-tinted calendar day cells & weekly sparklines\n- IMPROVED: Reduced parser latency\n- FIXED: Rolling baseline edge case'
                        }
                        value={manualMarkdown}
                        onChange={(e) => setManualMarkdown(e.target.value)}
                      />
                    </div>
                  )}

                  <div className="proj-composer-actions" data-node-id="30:154">
                    <span className="proj-composer-hint">
                      {authoringMode === 'ai_dump'
                        ? 'AI formats into Added / Improved / Fixed sections'
                        : 'Supports headings, bullet lists, and ADDED / IMPROVED / FIXED / NOTES tags'}
                    </span>

                    <div className="proj-composer-btns" data-node-id="30:156">
                      <button
                        type="button"
                        className="proj-save-draft-btn"
                        disabled={submittingUpdate}
                        onClick={() => void handlePublishChangelog(true)}
                      >
                        Save draft
                      </button>

                      <button
                        type="button"
                        className="proj-structure-cta"
                        disabled={submittingUpdate}
                        onClick={() => void handlePublishChangelog(false)}
                        data-node-id="30:159"
                      >
                        {submittingUpdate
                          ? 'Publishing…'
                          : authoringMode === 'ai_dump'
                            ? 'Structure into Changelog'
                            : 'Publish Changelog'}
                      </button>
                    </div>
                  </div>
                </section>

                {/* Changelogs Feed (Figma node 30:161) */}
                <div className="proj-changelogs-list">
                  {activeProject.changelogs.map((cl) => (
                    <article
                      key={cl.id}
                      className="changelog-card"
                      data-node-id="30:161"
                    >
                      <div className="changelog-card__meta" data-node-id="30:162">
                        <div className="changelog-card__left">
                          <span className="proj-lavender-version">{cl.version_or_tag}</span>
                          <span className="changelog-card__date">
                            {formatChangelogDate(cl.published_at)}
                            {cl.is_draft ? ' · DRAFT' : ''}
                          </span>
                        </div>

                        <span className="changelog-mode-badge" data-node-id="30:167">
                          {cl.authoring_badge}
                        </span>
                      </div>

                      <div className="changelog-card__heading" data-node-id="30:169">
                        <h3 className="changelog-card__title">{cl.title}</h3>
                        {cl.summary && (
                          <p className="changelog-card__summary">{cl.summary}</p>
                        )}
                      </div>

                      {cl.sections.length > 0 ? (
                        <div className="patch-notes-list" data-node-id="30:172">
                          {cl.sections.map((sec, idx) => (
                            <div key={idx} className="patch-note-row">
                              <span
                                className={`patch-tag patch-tag--${sec.tag.toLowerCase()}`}
                              >
                                {sec.tag}
                              </span>
                              <p className="patch-note-row__text">{sec.text}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        cl.content_markdown && (
                          <pre className="changelog-markdown-fallback">
                            {cl.content_markdown}
                          </pre>
                        )
                      )}
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </main>
      )}

      {/* Create New Project Dialog */}
      <dialog
        ref={createDialogRef}
        className="folio-dialog"
        aria-labelledby={createDialogTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <form className="folio-dialog__body" onSubmit={(e) => void handleCreateProject(e)}>
          <h1 id={createDialogTitleId} className="folio-dialog__title">
            Create new project
          </h1>
          <div className="auth-field">
            <label className="auth-label" htmlFor="new-proj-name">
              Project name
            </label>
            <input
              id="new-proj-name"
              type="text"
              className="auth-input"
              placeholder="e.g. Folio, NMT Math Prep, Shader Sketchbook"
              required
              autoFocus
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
            />
          </div>
          <div className="auth-field">
            <label className="auth-label" htmlFor="new-proj-desc">
              Short description
            </label>
            <input
              id="new-proj-desc"
              type="text"
              className="auth-input"
              placeholder="What are you building or evolving?"
              value={newProjDesc}
              onChange={(e) => setNewProjDesc(e.target.value)}
            />
          </div>
          <div className="folio-dialog__row">
            <div className="auth-field">
              <label className="auth-label" htmlFor="new-proj-ver">
                Initial version
              </label>
              <input
                id="new-proj-ver"
                type="text"
                className="auth-input"
                value={newProjVersion}
                onChange={(e) => setNewProjVersion(e.target.value)}
              />
            </div>
            <div className="auth-field">
              <label className="auth-label" htmlFor="new-proj-theme">
                Monogram theme
              </label>
              <select
                id="new-proj-theme"
                className="auth-input"
                value={newProjTheme}
                onChange={(e) => setNewProjTheme(e.target.value)}
              >
                <option value="lavender">Lavender</option>
                <option value="study">Rose</option>
                <option value="eng">Engineering Blue</option>
                <option value="health">Mint</option>
                <option value="neutral">Warm Stone</option>
              </select>
            </div>
          </div>
          <div className="folio-dialog__actions">
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => createDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="onb-continue-btn">
              Create project
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
