"""Undo for Regenerate: the day as it was, kept until the next edit."""

from __future__ import annotations

from typing import Any

from journal.models import ChecklistItem, DailyLog, Pillar, Project, ProjectChangelog

TEXT_FIELDS = (
    "raw_brain_dump",
    "day_title",
    "lead_subtitle",
    "article_markdown",
    "article_blocks",
    "synthesis_source",
    "authoring_mode",
)
ITEM_FIELDS = (
    "title",
    "effort",
    "duration_mins",
    "is_completed",
    "sort_order",
    "is_edited",
    "found_title",
    "pillar_id",
    "project_id",
    "changelog_id",
)


def remember_day(log: DailyLog) -> dict[str, Any]:
    return {
        "log": {field: getattr(log, field) for field in TEXT_FIELDS},
        "items": list(log.items.values(*ITEM_FIELDS)),
    }


def restore_day(log: DailyLog) -> None:
    before = log.before_regenerate
    for field in TEXT_FIELDS:
        setattr(log, field, before["log"][field])
    log.before_regenerate = log.synced_at = None
    log.save()
    # A pillar, project or update may have been deleted meanwhile.
    alive = {
        "pillar_id": set(Pillar.objects.filter(user=log.user).values_list("id", flat=True)),
        "project_id": set(Project.objects.filter(user=log.user).values_list("id", flat=True)),
        "changelog_id": set(ProjectChangelog.objects.filter(project__user=log.user).values_list("id", flat=True)),
    }
    log.items.all().delete()
    for item in before["items"]:
        links = {field: item[field] if item[field] in ids else None for field, ids in alive.items()}
        ChecklistItem.objects.create(daily_log=log, **{**item, **links})


def forget_day(log: DailyLog) -> None:
    """After an edit, Undo would take the edit away too, and the event in Google is out of date."""
    log.before_regenerate = log.synced_at = None
    log.save(update_fields=["before_regenerate", "synced_at", "updated_at"])
