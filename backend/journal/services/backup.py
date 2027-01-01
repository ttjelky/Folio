"""The file with everything in it: taking a notebook out of Folio and bringing it back."""

from __future__ import annotations

import io
import json
import zipfile
from datetime import date
from pathlib import PurePosixPath
from typing import Any

from django.core.exceptions import ValidationError
from django.db import DatabaseError, transaction
from django.utils.text import slugify

from accounts.texts import number, tr
from journal.models import (
    ChangelogPhoto,
    ChecklistItem,
    DailyLog,
    DayFile,
    DayNote,
    Pillar,
    Project,
    ProjectChangelog,
    WeekReview,
    YearReview,
)
from journal.services.day_files import JPEG_START, MAX_FILE_BYTES as MAX_DAY_FILE_BYTES
from journal.services.day_files import MAX_FILES, clean_name
from journal.services.photos import MAX_BYTES as MAX_PHOTO_BYTES
from journal.services.photos import MAX_PHOTOS
from journal.services.scoring import markdown_to_blocks, recalculate_user_logs, without_photos

# Files without a number were made before a copy could be read back; they lack some details.
FORMAT = 2
MAX_FILE_BYTES = 300 * 1024 * 1024
MAX_DATA_BYTES = 200 * 1024 * 1024
MAX_ACTIVE_PILLARS = 8


class BackupError(Exception):
    """The message is safe to show to the user."""


# ------------------------------------------------------------------ taking it out


def _day_markdown(log: DailyLog, files: list[dict[str, Any]]) -> str:
    done = [
        f"- [{'x' if i.is_completed else ' '}] {i.title} · {i.pillar.name if i.pillar else tr('General')}"
        f" · {tr('{n} pts', n=number(i.points))}"
        for i in log.items.all()
    ]
    parts = [
        f"# {log.day_title or tr('Evening Entry')}",
        f"{log.date.isoformat()} · {tr('{n} pts', n=number(log.total_score))}",
        log.lead_subtitle,
        log.article_markdown,
        f"## {tr('Accomplished')}\n\n" + "\n".join(done) if done else "",
        f"## {tr('Notes')}\n\n{log.raw_brain_dump}" if log.raw_brain_dump.strip() not in (log.article_markdown.strip(), without_photos(log.article_markdown)) else "",
        "\n".join(f"{'!' if f['is_photo'] else ''}[{f['name']}](files/{f['file']})" for f in files),
    ]
    return "\n\n".join(part.strip() for part in parts if part.strip()) + "\n"


def _project_markdown(project: Project, photos: dict[int, list[str]]) -> str:
    parts = [f"# {project.name}", project.description]
    for update in project.changelogs.all():
        draft = f" · {tr('draft')}" if update.is_draft else ""
        parts += [
            f"## {update.version_or_tag} · {update.title}",
            f"{update.published_at.isoformat()}{draft}",
            update.summary,
            "\n".join(f"- {s.get('tag')}: {s.get('text')}" for s in update.sections) or update.content_markdown,
            "\n".join(f"![](photos/{name})" for name in photos.get(update.id, [])),
        ]
    return "\n\n".join(part.strip() for part in parts if part.strip()) + "\n"


def build_export(user) -> bytes:
    """A zip with readable Markdown files and one JSON with the same data for other programs."""
    logs = DailyLog.objects.filter(user=user).prefetch_related("items__pillar", "items__project").order_by("date")
    projects = Project.objects.filter(user=user).prefetch_related("changelogs")
    data: dict[str, Any] = {
        "format": FORMAT,
        "pillars": list(
            Pillar.objects.filter(user=user).values("name", "description", "weight", "theme", "is_active")
        ),
        "days": [],
        "projects": [],
        "notes": list(DayNote.objects.filter(user=user).values("date", "text")),
        # Those that no entry has taken in yet; the others are with their days.
        "files": [],
        "weeks": list(WeekReview.objects.filter(user=user).values("week_start", "text", "facts")),
        "years": list(YearReview.objects.filter(user=user).values("year", "text", "facts")),
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        files: dict[date, list[dict[str, Any]]] = {}
        for file in DayFile.objects.filter(user=user).iterator(chunk_size=5):
            row = {"file": f"{file.id}{PurePosixPath(file.name).suffix}", "name": file.name, "is_photo": file.is_photo}
            if file.daily_log_id:
                files.setdefault(file.date, []).append(row)
            else:
                data["files"].append({**row, "date": file.date})
            archive.writestr(f"days/files/{row['file']}", bytes(file.data))
        for log in logs:
            archive.writestr(f"days/{log.date.isoformat()}.md", _day_markdown(log, files.get(log.date, [])))
            data["days"].append(
                {
                    "date": log.date,
                    "title": log.day_title,
                    "subtitle": log.lead_subtitle,
                    "type": log.day_type,
                    "is_published": log.is_published,
                    "is_sample": log.is_sample,
                    "mode": log.authoring_mode,
                    "source": log.synthesis_source,
                    "score": log.total_score,
                    "notes": log.raw_brain_dump,
                    "article": log.article_markdown,
                    "blocks": log.article_blocks,
                    "files": files.get(log.date, []),
                    "items": [
                        {
                            "title": i.title,
                            "pillar": i.pillar.name if i.pillar else None,
                            "project": i.project.name if i.project else None,
                            "effort": i.effort,
                            "minutes": i.duration_mins,
                            "is_completed": i.is_completed,
                            "points": i.points,
                            "is_edited": i.is_edited,
                            "found_title": i.found_title,
                            "update_id": i.changelog_id,
                        }
                        for i in log.items.all()
                    ],
                }
            )
        photos: dict[int, list[str]] = {}
        for photo in ChangelogPhoto.objects.filter(changelog__project__user=user).iterator(chunk_size=20):
            name = f"{photo.id}.jpg"
            photos.setdefault(photo.changelog_id, []).append(name)
            archive.writestr(f"projects/photos/{name}", bytes(photo.data))
        for project in projects:
            name = slugify(project.name, allow_unicode=True) or "project"
            archive.writestr(f"projects/{name}-{project.id}.md", _project_markdown(project, photos))
            data["projects"].append(
                {
                    "name": project.name,
                    "description": project.description,
                    "status": project.status,
                    "started_on": project.started_on,
                    "is_sample": project.is_sample,
                    "monogram": project.monogram,
                    "color": project.color_theme,
                    "version": project.latest_version,
                    "github_repo": project.github_repo,
                    "updates": [
                        {
                            "id": u.id,
                            "version": u.version_or_tag,
                            "title": u.title,
                            "summary": u.summary,
                            "date": u.published_at,
                            "is_draft": u.is_draft,
                            "notes": u.raw_input,
                            "sections": u.sections,
                            "content": u.content_markdown,
                            "mode": u.authoring_mode,
                            "source": u.synthesis_source,
                            "github_sha": u.github_sha,
                            "photos": photos.get(u.id, []),
                        }
                        for u in project.changelogs.all()
                    ],
                }
            )
        archive.writestr("folio.json", json.dumps(data, ensure_ascii=False, indent=2, default=str))
    return buffer.getvalue()


# ------------------------------------------------------------------ bringing it back


def _text(raw: Any, limit: int | None = None) -> str:
    # PostgreSQL does not store NUL.
    return str(raw or "").replace("\0", "")[:limit]


def _choice(raw: Any, choices, default: str) -> str:
    return raw if raw in choices.values else default


def _day(raw: Any) -> date:
    return date.fromisoformat(str(raw)[:10])


def _add_pillars(user, rows: list[dict[str, Any]]) -> dict[str, Pillar]:
    """Pillars by name. Ones the account has keep their settings, unless it has no days to protect."""
    by_name = {p.name.casefold(): p for p in Pillar.objects.filter(user=user)}
    is_new_account = not DailyLog.objects.filter(user=user).exists()
    active = sum(p.is_active for p in by_name.values())
    for row in rows:
        name = _text(row["name"], 80).strip()
        pillar = by_name.get(name.casefold())
        if not name or (pillar and not is_new_account):
            continue
        is_new = pillar is None
        pillar = pillar or Pillar(user=user, name=name, sort_order=len(by_name), is_active=False)
        pillar.description = _text(row.get("description"), 220)
        pillar.weight = min(2.5, max(1.0, float(row["weight"])))
        pillar.theme = _choice(row.get("theme"), Pillar.Theme, Pillar.Theme.ENG)
        if is_new and row.get("is_active", True) and active < MAX_ACTIVE_PILLARS:
            pillar.is_active = True
            active += 1
        pillar.save()
        by_name[name.casefold()] = pillar
    return by_name


def _add_projects(user, rows: list[dict[str, Any]], archive: zipfile.ZipFile, added: dict[str, int]):
    """Projects by name and updates by the id they had in the file."""
    by_name = {p.name.casefold(): p for p in Project.objects.filter(user=user)}
    updates: dict[int, ProjectChangelog] = {}
    # The file lists projects in the user's order; they follow the ones that are already here.
    last = max((p.sort_order for p in by_name.values()), default=0)
    for place, row in enumerate(rows, start=last + 1):
        name = _text(row["name"], 120).strip()
        if not name:
            continue
        project = by_name.get(name.casefold())
        if not project:
            project = Project.objects.create(
                user=user,
                name=name,
                description=_text(row.get("description")),
                sort_order=place,
                status=_choice(row.get("status"), Project.Status, Project.Status.ACTIVE),
                started_on=_day(row["started_on"]),
                is_sample=bool(row.get("is_sample")),
                monogram=_text(row.get("monogram"), 2),
                color_theme=_text(row.get("color"), 24) or "lavender",
                latest_version=_text(row.get("version"), 32) or _latest_version(row["updates"]),
                github_repo=_text(row.get("github_repo"), 140),
            )
            by_name[name.casefold()] = project
            added["projects"] += 1
        known = {(u.version_or_tag, u.title, u.published_at): u for u in project.changelogs.all()}
        for raw in row["updates"]:
            version, title, day = _text(raw["version"], 32), _text(raw["title"], 200), _day(raw["date"])
            update = known.get((version, title, day))
            if not update:
                update = ProjectChangelog.objects.create(
                    project=project,
                    version_or_tag=version,
                    title=title,
                    published_at=day,
                    summary=_text(raw.get("summary")),
                    raw_input=_text(raw.get("notes")),
                    content_markdown=_text(raw.get("content")),
                    sections=[
                        {"tag": _text(s["tag"], 16), "text": _text(s["text"])} for s in raw.get("sections") or []
                    ],
                    authoring_mode=_choice(
                        raw.get("mode"), ProjectChangelog.AuthoringMode, ProjectChangelog.AuthoringMode.MANUAL
                    ),
                    synthesis_source=_text(raw.get("source"), 24),
                    github_sha=_text(raw.get("github_sha"), 64),
                    is_draft=bool(raw.get("is_draft")),
                )
                for order, photo in enumerate((raw.get("photos") or [])[:MAX_PHOTOS]):
                    ChangelogPhoto.objects.create(changelog=update, data=_photo(archive, photo), sort_order=order)
                added["updates"] += 1
            if isinstance(raw.get("id"), int):
                updates[raw["id"]] = update
    return by_name, updates


def _latest_version(updates: list[dict[str, Any]]) -> str:
    published = [u for u in updates if not u.get("is_draft")]
    return _text(max(published, key=lambda u: str(u["date"]))["version"], 32) if published else "v0.1.0"


def _photo(archive: zipfile.ZipFile, name: str) -> bytes:
    info = archive.getinfo(f"projects/photos/{name}")
    if info.file_size > MAX_PHOTO_BYTES:
        raise BackupError(tr("A photo in this file is too large."))
    data = archive.read(info)
    if not data.startswith(b"\xff\xd8\xff"):
        raise BackupError(tr("A photo in this file could not be read."))
    return data


def _add_files(user, day: date, log: DailyLog | None, rows: Any, archive: zipfile.ZipFile) -> None:
    room = MAX_FILES - DayFile.objects.filter(user=user, date=day).count()
    for row in (rows or [])[: max(room, 0)]:
        info = archive.getinfo(f"days/files/{row['file']}")
        if info.file_size > MAX_DAY_FILE_BYTES:
            raise BackupError(tr("A file in this copy is too large."))
        content = archive.read(info)
        DayFile.objects.create(
            user=user,
            date=day,
            daily_log=log,
            name=clean_name(_text(row.get("name"))),
            is_photo=bool(row.get("is_photo")) and content.startswith(JPEG_START),
            size=len(content),
            data=content,
        )


def _add_days(
    user, rows: list[dict[str, Any]], pillars, projects, updates, archive: zipfile.ZipFile, added: dict[str, int]
) -> None:
    taken = set(DailyLog.objects.filter(user=user).values_list("date", flat=True))
    for row in rows:
        day = _day(row["date"])
        if day in taken:
            added["skipped_days"] += 1
            continue
        taken.add(day)
        article = _text(row.get("article"))
        blocks = row.get("blocks")
        log = DailyLog.objects.create(
            user=user,
            date=day,
            day_type=_choice(row.get("type"), DailyLog.DayType, DailyLog.DayType.NORMAL),
            authoring_mode=_choice(row.get("mode"), DailyLog.AuthoringMode, DailyLog.AuthoringMode.AI_DUMP),
            synthesis_source=_text(row.get("source"), 24),
            raw_brain_dump=_text(row.get("notes")),
            day_title=_text(row.get("title"), 160),
            lead_subtitle=_text(row.get("subtitle"), 320),
            article_markdown=article,
            article_blocks=(
                [b for b in blocks if isinstance(b, dict)] if isinstance(blocks, list) else markdown_to_blocks(article)
            ),
            is_published=bool(row.get("is_published", True)),
            is_sample=bool(row.get("is_sample")),
        )
        items = []
        for order, item in enumerate(row.get("items") or []):
            minutes = item.get("minutes")
            update = updates.get(item.get("update_id"))
            project = projects.get(_text(item.get("project")).casefold())
            items.append(
                ChecklistItem(
                    daily_log=log,
                    title=_text(item["title"], 240),
                    pillar=pillars.get(_text(item.get("pillar")).casefold()),
                    project=project,
                    changelog=update if update and update.project == project else None,
                    effort=min(5, max(1, int(item["effort"]))),
                    duration_mins=min(1440, int(minutes)) if minutes and int(minutes) > 0 else None,
                    is_completed=bool(item.get("is_completed", True)),
                    is_edited=bool(item.get("is_edited")),
                    found_title=_text(item.get("found_title"), 240),
                    sort_order=order,
                )
            )
        ChecklistItem.objects.bulk_create(items)
        _add_files(user, day, log, row.get("files"), archive)
        added["days"] += 1


def _add_small_things(user, data: dict[str, Any], archive: zipfile.ZipFile) -> None:
    # Files have no words to compare, so a day that has some waiting already keeps only its own.
    waiting: dict[date, list[dict[str, Any]]] = {}
    for file in data.get("files") or []:
        waiting.setdefault(_day(file["date"]), []).append(file)
    for day, files in waiting.items():
        if not DayFile.objects.filter(user=user, date=day, daily_log=None).exists():
            _add_files(user, day, None, files, archive)
    known = set(DayNote.objects.filter(user=user).values_list("date", "text"))
    for note in data.get("notes") or []:
        day, text = _day(note["date"]), _text(note["text"]).strip()
        if text and (day, text) not in known:
            DayNote.objects.create(user=user, date=day, text=text)
    for week in data.get("weeks") or []:
        WeekReview.objects.get_or_create(
            user=user,
            week_start=_day(week["week_start"]),
            defaults={"text": _text(week["text"]), "facts": _text(week["facts"], 64)},
        )
    for year in data.get("years") or []:
        YearReview.objects.get_or_create(
            user=user,
            year=min(2200, max(2000, int(year["year"]))),
            defaults={"text": _text(year["text"]), "facts": _text(year["facts"], 64)},
        )


def read_backup(user, file) -> dict[str, int]:
    """Adds what the account does not have. A day it already has stays as it is. All or nothing."""
    added = {"days": 0, "skipped_days": 0, "projects": 0, "updates": 0}
    try:
        with zipfile.ZipFile(file) as archive, transaction.atomic():
            info = archive.getinfo("folio.json")
            if info.file_size > MAX_DATA_BYTES:
                raise BackupError(tr("This file is too large."))
            data = json.loads(archive.read(info))
            pillars = _add_pillars(user, data["pillars"])
            projects, updates = _add_projects(user, data["projects"], archive, added)
            _add_days(user, data["days"], pillars, projects, updates, archive, added)
            _add_small_things(user, data, archive)
            recalculate_user_logs(user)
    except (
        zipfile.BadZipFile, KeyError, TypeError, ValueError, AttributeError, IndexError, RuntimeError,
        NotImplementedError, OverflowError, OSError, ValidationError, DatabaseError,
    ) as exc:
        raise BackupError(tr("This does not look like a file from Folio. Nothing was added.")) from exc
    return added
