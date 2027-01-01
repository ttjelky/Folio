"""
Undo for a deleted day, project, update or file. What was deleted is gone from the database at once; for a few
minutes its rows wait in Django's cache, in the memory of the server, under a token only the browser knows.
"""

from __future__ import annotations

import secrets
from datetime import date
from typing import Any

from django.core import serializers
from django.core.cache import cache
from django.db import transaction
from django.db.models import Q

from accounts.texts import tr
from journal.models import (
    ChangelogPhoto,
    ChecklistItem,
    DailyLog,
    DayFile,
    Pillar,
    Project,
    ProjectChangelog,
)
from journal.services.scoring import recalculate_user_logs

KEEP_SECONDS = 10 * 60


class UndoError(Exception):
    """The message is safe to show to the user."""


def _pack(*querysets) -> list[dict[str, Any]]:
    return [row for rows in querysets for row in serializers.serialize("python", rows)]


def _keep(user, kind: str, rows: list[dict[str, Any]], **more: Any) -> str:
    token = secrets.token_urlsafe(16)
    cache.set(f"undo:{user.pk}:{token}", {"kind": kind, "rows": rows, **more}, KEEP_SECONDS)
    return token


def _links(items) -> list[tuple[int, int | None, int | None]]:
    """Which project and update the items of the days name; deleting those empties the links."""
    return list(items.values_list("pk", "project_id", "changelog_id"))


def keep_day(log: DailyLog) -> str:
    return _keep(log.user, "day", _pack([log], log.items.all(), log.files.all()), date=log.date.isoformat())


def keep_project(project: Project) -> str:
    updates = project.changelogs.all()
    rows = _pack([project], updates, ChangelogPhoto.objects.filter(changelog__in=updates))
    return _keep(project.user, "project", rows, links=_links(project.done_items))


def keep_update(update: ProjectChangelog) -> str:
    rows = _pack([update], update.photos.all())
    return _keep(update.project.user, "update", rows, links=_links(update.done_items), project=update.project_id)


def keep_file(file: DayFile) -> str:
    return _keep(file.user, "file", _pack([file]), log=file.daily_log_id)


def forget_event(user, token: str) -> None:
    """The event of a deleted day is gone from Google Calendar too, so the day must not name it."""
    key = f"undo:{user.pk}:{token}"
    kept = cache.get(key)
    if kept:
        had_event = kept["rows"][0]["fields"]["google_event_id"]
        kept["rows"][0]["fields"].update(google_event_id="", synced_at=None)
        cache.set(key, {**kept, "had_event": bool(had_event)}, KEEP_SECONDS)


def _check_place(user, kept: dict[str, Any]) -> None:
    """Something may have taken the place of what was deleted."""
    if kept["kind"] == "day" and DailyLog.objects.filter(user=user, date=date.fromisoformat(kept["date"])).exists():
        raise UndoError(tr("This day already has another entry, so the deleted one cannot come back."))
    if kept["kind"] == "update" and not Project.objects.filter(user=user, pk=kept["project"]).exists():
        raise UndoError(tr("The project of this update is gone."))
    if kept["kind"] == "file" and kept["log"] and not DailyLog.objects.filter(user=user, pk=kept["log"]).exists():
        raise UndoError(tr("The entry of this file is gone."))


def _drop_dead_links(user, rows: list[dict[str, Any]]) -> None:
    """A pillar, project or update may have been deleted meanwhile."""
    alive = {
        "pillar": set(Pillar.objects.filter(user=user).values_list("pk", flat=True)),
        "project": set(Project.objects.filter(user=user).values_list("pk", flat=True)),
        "changelog": set(ProjectChangelog.objects.filter(project__user=user).values_list("pk", flat=True)),
    }
    for row in rows:
        if row["model"] == "journal.checklistitem":
            for field, ids in alive.items():
                if row["fields"][field] not in ids:
                    row["fields"][field] = None


def undo(user, token: str) -> dict[str, Any]:
    """Puts it back under the same ids. Returns what it was."""
    key = f"undo:{user.pk}:{token}"
    kept = cache.get(key)
    if not kept:
        raise UndoError(tr("It is too late to undo this."))
    rows = kept["rows"]
    with transaction.atomic():
        _check_place(user, kept)
        _drop_dead_links(user, rows)
        if kept["kind"] == "project":
            fields = rows[0]["fields"]
            if Project.objects.filter(user=user, slug=fields["slug"]).exists():
                fields["slug"] = f"{fields['slug'][:120]}-{rows[0]['pk']}"
        for restored in serializers.deserialize("python", rows):
            restored.save(force_insert=True)
        updates = set(ProjectChangelog.objects.filter(project__user=user).values_list("pk", flat=True))
        for pk, project_id, changelog_id in kept.get("links", []):
            # An item that was given to another project since stays with it.
            now_in = None if kept["kind"] == "project" else project_id
            ChecklistItem.objects.filter(
                Q(project__isnull=True) if now_in is None else Q(project_id=now_in),
                pk=pk,
                daily_log__user=user,
                changelog=None,
            ).update(project_id=project_id, changelog_id=changelog_id if changelog_id in updates else None)
        if kept["kind"] == "day":
            recalculate_user_logs(user)
    cache.delete(key)
    return {"kind": kept["kind"], "id": rows[0]["pk"], "project_id": kept.get("project"), "had_event": kept.get("had_event", False)}
