"""Which project a done item belongs to, and which items a project update has not told about yet."""

from __future__ import annotations

import re

from journal.models import ChecklistItem, Project, ProjectChangelog


def active_projects(user) -> list[Project]:
    return list(Project.objects.filter(user=user, status=Project.Status.ACTIVE))


def match_project(text: str, projects: list[Project]) -> Project | None:
    """The project whose whole name is in the text; the longest name wins."""
    for project in sorted(projects, key=lambda p: len(p.name), reverse=True):
        if re.search(rf"(?<!\w){re.escape(project.name.strip())}(?!\w)", text, flags=re.IGNORECASE):
            return project
    return None


def waiting_items(project: Project):
    """Done items of the project that no update tells about, oldest first."""
    return ChecklistItem.objects.filter(
        project=project, changelog=None, is_completed=True, daily_log__is_published=True
    ).order_by("daily_log__date", "sort_order", "id")


def mark_told(changelog: ProjectChangelog, item_ids) -> None:
    ids = [i for i in item_ids if isinstance(i, int)] if isinstance(item_ids, list) else []
    waiting_items(changelog.project).filter(id__in=ids).update(changelog=changelog)
