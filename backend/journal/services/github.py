"""Commits of a project's repository, as material for its next update."""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from rest_framework.exceptions import ValidationError

from accounts.texts import tr
from journal.models import Project

API = "https://api.github.com"
MAX_COMMITS = 40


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


# Signatures at the end of a message: names and addresses of people, not a part of the change.
TRAILER = re.compile(r"(?:[a-z]+-)+by: ", re.IGNORECASE)
BULLET = re.compile(r"[-*•]\s+")


def read_message(message: str) -> str:
    """The whole message without signatures, its lines no longer broken at 72 characters."""
    lines: list[str] = []
    previous = ""
    for raw in message.strip().splitlines():
        line = raw.strip()
        if TRAILER.match(line):
            continue
        # A bullet goes on while its lines are indented, a paragraph while they are as long as a line gets.
        goes_on = previous and (raw[:1].isspace() if BULLET.match(lines[-1]) else len(previous) > 50)
        if line and goes_on and len(lines) > 1 and not BULLET.match(line):
            lines[-1] += f" {line}"
        elif line:
            lines.append(line)
        previous = line
    return "\n".join(lines)


def _told_in(project: Project) -> tuple[dict[str, str], dict[str, str]]:
    """Which update tells about a commit: by its id, and by its line in the notes."""
    by_sha: dict[str, str] = {}
    by_line: dict[str, str] = {}
    for update in project.changelogs.all():
        by_sha[update.github_sha] = update.version_or_tag
        for line in f"{update.raw_input}\n{update.content_markdown}".splitlines():
            by_line[line.strip().removeprefix("- ")] = update.version_or_tag
    by_sha.pop("", None)
    return by_sha, by_line


def recent_commits(project: Project) -> list[dict[str, str]]:
    """The latest commits without merges, newest first. `told_in` is the version that already tells about one."""
    found = _get(project.user, f"/repos/{project.github_repo}/commits", per_page=MAX_COMMITS)
    by_sha, by_line = _told_in(project)
    commits = []
    try:
        for item in found:
            text = read_message(item["commit"]["message"])
            subject = text.split("\n")[0]
            if len(item["parents"]) > 1 or not subject:
                continue
            commits.append(
                {
                    "sha": item["sha"],
                    "subject": subject,
                    "text": text,
                    "date": item["commit"]["committer"]["date"],
                    "told_in": by_sha.get(item["sha"]) or by_line.get(subject, ""),
                }
            )
    except (KeyError, TypeError, AttributeError) as exc:
        raise GitHubError(tr("GitHub returned an unreadable answer.")) from exc
    return commits
