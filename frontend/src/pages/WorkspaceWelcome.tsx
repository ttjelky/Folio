import folioIcon from '../assets/brand/folio-mark.svg'
import type { FolioUser } from '../lib/authApi'

interface WorkspaceWelcomeProps {
  user: FolioUser
  onLogout: () => Promise<void>
  onNavigate: (path: string) => void
}

export default function WorkspaceWelcome({
  user,
  onLogout,
  onNavigate,
}: WorkspaceWelcomeProps) {
  return (
    <div className="workspace-welcome-page">
      <div className="workspace-welcome-card">
        <a
          href="/"
          className="brand-mark"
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

        <p className="eyebrow-mono">SIGNED IN · SESSION ACTIVE</p>
        <h1 className="workspace-welcome-title">
          Welcome, {user.first_name || user.email}.
        </h1>
        <p className="workspace-welcome-copy">
          Your Folio account (<strong>{user.email}</strong>) is ready. Daily Dump, Calendar, Log,
          and Projects workspaces will live right here.
        </p>

        <div className="workspace-welcome-actions">
          <button
            type="button"
            className="btn-secondary-outline"
            onClick={() => onNavigate('/')}
          >
            Back to landing
          </button>
          <button type="button" className="btn-primary-dark" onClick={() => void onLogout()}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  )
}
