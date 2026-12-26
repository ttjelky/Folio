"""Commits of a project's repository, as material for its next update."""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime, time
from typing import Any

from django.utils import timezone
from rest_framework.exceptions import ValidationError

from accounts.texts import tr
from journal.models import Project, ProjectChangelog

API = "https://api.github.com"
MAX_COMMITS = 100
# A project without updates has no "since", so it starts with its latest commits.
FIRST_COMMITS = 30


class GitHubError(Exception):
    """The message is safe to show to the user."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def read_repo(raw: str) -> str:
    """'owner/name' from what people paste: an address, with or without .git."""
    value = re.sub(r"^(?:https?://)?(?:www\.)?github\.com/", "", raw.strip(), flags=re.IGNORECASE)
    if not value:
        return ""
    match = re.match(r"([A-Za-z0-9-]{1,39})/([\w.-]{1,100})(?:/|$)", value)
    name = match[2].removesuffix(".git") if match else ""
    if name in ("", ".", ".."):
        raise ValidationError(tr("Use an address like github.com/owner/name."))
    return f"{match[1]}/{name}"


def _get(user, path: str, **params: Any) -> Any:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "Folio",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if user.github_token:
        headers["Authorization"] = f"Bearer {user.github_token}"
    url = f"{API}{path}?{urllib.parse.urlencode(params)}"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=15) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        reason = {
            401: "GitHub rejected the token. Paste a new one in Settings.",
            403: "GitHub allows no more requests for now. Try again later, or add a token in Settings.",
            404: "GitHub does not show this repository. A private one needs a token in Settings.",
            409: "This repository has no commits yet.",
            429: "GitHub allows no more requests for now. Try again later, or add a token in Settings.",
        }.get(exc.code, "GitHub answered with error {code}.")
        raise GitHubError(tr(reason, code=exc.code), exc.code) from exc
    except OSError as exc:
        raise GitHubError(tr("GitHub could not be reached. Try again in a moment.")) from exc
    except json.JSONDecodeError as exc:
        raise GitHubError(tr("GitHub returned an unreadable answer.")) from exc


def _written_at(update: ProjectChangelog) -> datetime:
    """An update brought back from a file was created just now, but tells about its own day."""
    if timezone.localdate(update.created_at) == update.published_at:
        return update.created_at
    return timezone.make_aware(datetime.combine(update.published_at, time.min))


def _fetch(project: Project) -> list[dict[str, Any]]:
    """Newest first."""
    user, repo = project.user, f"/repos/{project.github_repo}"
    told = project.changelogs.exclude(github_sha="").order_by("-published_at", "-created_at").first()
    if told:
        try:
            found = _get(user, f"{repo}/compare/{told.github_sha}...HEAD", per_page=MAX_COMMITS)
            return found["commits"][::-1]
        except GitHubError as exc:
            if exc.status != 404:  # 404: the history was rewritten, so the date has to do
                raise
    last = told or project.changelogs.filter(is_draft=False).order_by("-published_at", "-created_at").first()
    if last:
        since = _written_at(last).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        return _get(user, f"{repo}/commits", per_page=MAX_COMMITS, since=since)
    return _get(user, f"{repo}/commits", per_page=FIRST_COMMITS)


def new_commits(project: Project) -> dict[str, Any]:
    """Subjects of the commits no update tells about yet, oldest first, and the newest commit."""
    try:
        commits = _fetch(project)
        subjects = [
            commit["commit"]["message"].strip().split("\n")[0].strip()
            for commit in commits
            if len(commit["parents"]) < 2
        ]
        return {
            "commits": list(dict.fromkeys(subject for subject in reversed(subjects) if subject)),
            "sha": commits[0]["sha"] if commits else "",
        }
    except (KeyError, TypeError, AttributeError) as exc:
        raise GitHubError(tr("GitHub returned an unreadable answer.")) from exc
