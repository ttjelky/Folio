"""Finding days by words, and the line that shows why a day was found."""

from __future__ import annotations

import re
from typing import Any

from django.db.models import Q

from journal.models import DailyLog, Project
from journal.services.scoring import without_photos

# How much of the text stands before the found words, and around them altogether.
BEFORE = 60
AROUND = 200


def _plain(text: str) -> str:
    """The words without photos and Markdown marks, on one line."""
    text = re.sub(r"\[([^\]\n]+)\]\(https?://[^)\s]+\)", r"\1", without_photos(text))
    text = re.sub(r"^\s*(?:#{1,6}|>|[-*])\s+(?:\[x\]\s+)?", "", text, flags=re.MULTILINE)
    text = re.sub(r"(\*\*|\*|`)(\S|\S.*?\S)\1", r"\2", text)
    return " ".join(text.split())


def _around(text: str, query: str) -> str:
    """The words around the first match, or nothing when the text does not have it."""
    text = _plain(text)
    match = re.search(re.escape(" ".join(query.split())), text, re.IGNORECASE)
    if not match:
        return ""
    start, end = max(0, match.start() - BEFORE), max(match.end(), match.start() - BEFORE + AROUND)
    if start:
        # From the beginning of a word.
        start = min(match.start(), start + len(text[start:].split(" ", 1)[0]) + 1)
    if end < len(text):
        end = max(match.end(), text.rfind(" ", 0, end))
    return f"{'…' if start else ''}{text[start:end].strip()}{'…' if end < len(text) else ''}"


def explain_match(log: DailyLog, query: str, excerpt: str) -> dict[str, str] | None:
    """Where the words are, unless the title or the excerpt on the row shows them already."""
    wanted = " ".join(query.split()).lower()
    if not wanted or any(wanted in " ".join(text.split()).lower() for text in (log.day_title, excerpt)):
        return None
    places = [
        ("article", log.lead_subtitle),
        *(("item", item.title) for item in log.items.all()),
        ("article", log.article_markdown),
        ("notes", log.raw_brain_dump),
    ]
    for where, text in places:
        found = _around(text, query)
        if found:
            return {"where": where, "text": found}
    return None


def search_days(days, query: str):
    """The days that mention these words anywhere."""
    found = days.filter(
        Q(day_title__icontains=query)
        | Q(lead_subtitle__icontains=query)
        | Q(article_markdown__icontains=query)
        | Q(raw_brain_dump__icontains=query)
        | Q(items__title__icontains=query)
    ).distinct()
    # An uploaded photo is a long row of letters, and a short word is easily among them.
    with_photos = found.filter(
        Q(article_markdown__contains="](data:") | Q(raw_brain_dump__contains="](data:")
    ).prefetch_related("items")
    only_in_photo = [
        log.pk
        for log in with_photos
        if query.lower() not in log.day_title.lower() and not explain_match(log, query, "")
    ]
    return found.exclude(pk__in=only_in_photo) if only_in_photo else found


MAX_DAYS = 6
MAX_PROJECTS = 5


def find_anything(user, query: str) -> dict[str, Any]:
    """For the quick search: the newest days and projects, or those that fit the words."""
    days = DailyLog.objects.filter(user=user)
    projects = Project.objects.filter(user=user)
    if query:
        days = search_days(days, query)
        projects = projects.filter(name__icontains=query)
    logs = days.prefetch_related("items").order_by("-date")[:MAX_DAYS]
    return {
        "days": [
            {
                "id": log.pk,
                "date": log.date.isoformat(),
                "day_title": log.day_title,
                "found": explain_match(log, query, "") if query else None,
            }
            for log in logs
        ],
        "projects": list(projects.values("id", "name", "color_theme")[:MAX_PROJECTS]),
    }
