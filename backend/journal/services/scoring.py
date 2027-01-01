from __future__ import annotations

import re
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from accounts.texts import tr
from journal.models import DailyLog, Pillar

# Scored days in the usual level; rest and sick days are skipped.
BASELINE_DAYS = 7
# A day this far (in percent) from the usual level is no longer "steady".
STEADY_RANGE = 10.0
# A week with fewer scored days says too little to be compared.
MIN_WEEK_DAYS = 3

DEFAULT_PILLARS: list[dict[str, Any]] = [
    {
        "name": "Engineering",
        "slug": "engineering",
        "description": "Coding, architecture, shipping features & debugging",
        "weight": 2.0,
        "theme": Pillar.Theme.ENG,
        "sticker_slug": "pixel-cursor",
        "sort_order": 0,
    },
    {
        "name": "Study",
        "slug": "study",
        "description": "Exam prep, math sprints, reading & structured learning",
        "weight": 1.5,
        "theme": Pillar.Theme.STUDY,
        "sticker_slug": "clay-pink-eraser",
        "sort_order": 1,
    },
    {
        "name": "Health",
        "slug": "health",
        "description": "Running, workouts, mobility & physical reset",
        "weight": 1.0,
        "theme": Pillar.Theme.HEALTH,
        "sticker_slug": "ceramic-matcha-mug",
        "sort_order": 2,
    },
]


def ensure_default_pillars(user) -> list[Pillar]:
    """Ensure every user has at least the default 3 Focus Pillars so scoring works immediately."""
    existing = list(Pillar.objects.filter(user=user).order_by("sort_order", "id"))
    if existing:
        return [p for p in existing if p.is_active] or existing
    # Two first requests may arrive together; the second one then finds the pillars of the first.
    Pillar.objects.bulk_create(
        [
            Pillar(user=user, **{**spec, "name": tr(spec["name"]), "description": tr(spec["description"])})
            for spec in DEFAULT_PILLARS
        ], ignore_conflicts=True
    )
    return list(Pillar.objects.filter(user=user).order_by("sort_order", "id"))


def retire_pillars(pillars) -> None:
    """Remove pillars from use. One that scored past items is only hidden, so old points stay as they were."""
    pillars.filter(checklist_items__isnull=True).delete()
    pillars.update(is_active=False)


def is_scored(log: DailyLog) -> bool:
    """Whether a day takes part in comparisons: rest, sick, draft and empty days do not."""
    return log.day_type == DailyLog.DayType.NORMAL and log.is_published and log.total_score > 0


def round1(value: float) -> float:
    """One decimal, halves away from zero, exactly like the live preview in the browser."""
    return float(Decimal(value).quantize(Decimal("0.1"), ROUND_HALF_UP))


def average(scores: list[float]) -> float:
    return round1(sum(scores) / len(scores)) if scores else 0.0


def percent_change(current: float, previous: float | None) -> float | None:
    """The only percentage in Folio: how much stronger or weaker than the previous day or week."""
    if not previous:
        return None
    return round1((current - previous) / previous * 100)


def recent_context(logs) -> dict[str, Any]:
    """What a new day is measured against. `logs` are the days before it, oldest first."""
    scored = [log for log in logs if is_scored(log)]
    window = [log.total_score for log in scored[-BASELINE_DAYS:]]
    last = scored[-1] if scored else None
    return {
        "baseline_score": average(window) if len(window) == BASELINE_DAYS else 0.0,
        "baseline_days": len(window),
        "previous_score": last.total_score if last else None,
        "previous_date": last.date if last else None,
    }


def context_for_date(user, day: date) -> dict[str, Any]:
    recent = DailyLog.objects.filter(
        user=user,
        date__lt=day,
        day_type=DailyLog.DayType.NORMAL,
        is_published=True,
        total_score__gt=0,
    ).order_by("-date")[:BASELINE_DAYS]
    return recent_context(list(reversed(recent)))


def day_comparison(log: DailyLog) -> dict[str, Any] | None:
    """The day against the previous scored day."""
    if log.delta_percent is None:
        return None
    return {
        "previous_score": log.previous_score,
        "previous_date": log.previous_date.isoformat(),
        "points": round(log.total_score - log.previous_score, 1),
        "percent": log.delta_percent,
    }


def day_sticker(log: DailyLog) -> str:
    """A day that beat the one before it gets the sticker of the pillar that gave it the most points."""
    if not log.delta_percent or log.delta_percent <= 0:
        return ""
    points: dict[str, float] = {}
    for item in log.items.all():
        if item.pillar and item.points:
            points[item.pillar.sticker_slug] = points.get(item.pillar.sticker_slug, 0) + item.points
    return max(points, key=points.get, default="")


def week_rollup(logs, previous_logs) -> dict[str, Any]:
    """Average per scored day, so missed days cost nothing, and its change since the week before."""
    scores = [log.total_score for log in logs if is_scored(log)]
    before = [log.total_score for log in previous_logs if is_scored(log)]
    avg, previous_avg = average(scores), average(before)
    comparison = None
    if min(len(scores), len(before)) >= MIN_WEEK_DAYS:
        comparison = {
            "previous_score": previous_avg,
            "points": round(avg - previous_avg, 1),
            "percent": percent_change(avg, previous_avg),
        }
    return {
        "scored_days": len(scores),
        "total_pts": round(sum(scores), 1),
        "avg_pts_per_day": avg,
        "comparison": comparison,
    }


PACE_LABELS = {
    "rest": ("Rest day", "Rest"),
    "sick": ("Sick day", "Sick"),
    "above": ("Above your usual", "Above"),
    "steady": ("Steady pace", "Steady"),
    "lighter": ("Lighter day", "Lighter"),
    "empty": ("Nothing counted", "Empty"),
}


def classify_pace(log: DailyLog) -> dict[str, Any]:
    """The day against the usual level, in words only. Also decides the colour of the calendar cell."""
    days = min(log.baseline_days + is_scored(log), BASELINE_DAYS)
    if log.day_type != DailyLog.DayType.NORMAL:
        state = log.day_type
    elif log.total_score <= 0:
        # A day without points is left out of every comparison, so it is not a light one either.
        state = "empty"
    elif log.baseline_score <= 0:
        state = "calibrating"
    else:
        change = percent_change(log.total_score, log.baseline_score)
        state = "above" if change >= STEADY_RANGE else "lighter" if change <= -STEADY_RANGE else "steady"
    label, short_label = PACE_LABELS.get(state, ("Learning your pace · {n}/{all}", "Learning"))
    return {
        "state": state,
        "label": tr(label, n=days, all=BASELINE_DAYS),
        "short_label": tr(short_label),
        "calibration_days": days,
    }


SCORE_FIELDS = (
    "total_score",
    "baseline_score",
    "baseline_days",
    "previous_score",
    "previous_date",
    "delta_percent",
)


def recalculate_user_logs(user) -> None:
    """
    Recompute entry numbers and every stored score of a user's days, oldest first, whenever an entry
    or checklist changes. A day whose numbers changed no longer matches its Google Calendar event,
    so its `synced_at` is cleared.
    """
    logs = list(
        DailyLog.objects.filter(user=user)
        .prefetch_related("items__pillar")
        .order_by("date", "id")
    )
    recent: list[DailyLog] = []
    to_update: list[DailyLog] = []

    for idx, log in enumerate(logs, start=1):
        before = [getattr(log, field) for field in SCORE_FIELDS]
        old_number, log.entry_number = log.entry_number, idx
        log.total_score = round(sum(item.points for item in log.items.all()), 1)
        for field, value in recent_context(recent).items():
            setattr(log, field, value)
        scored = is_scored(log)
        log.delta_percent = percent_change(log.total_score, log.previous_score) if scored else None

        rescored = before != [getattr(log, field) for field in SCORE_FIELDS]
        if rescored:
            log.synced_at = None
        if rescored or old_number != idx:
            to_update.append(log)
        if scored:
            recent = [*recent, log][-BASELINE_DAYS:]

    if to_update:
        DailyLog.objects.bulk_update(to_update, ["entry_number", "synced_at", *SCORE_FIELDS])


def blocks_to_markdown(blocks: list[dict[str, Any]]) -> str:
    """Serialize structured article_blocks to clean editorial Markdown."""
    if not blocks:
        return ""
    parts: list[str] = []
    for block in blocks:
        btype = block.get("type", "paragraph")
        text = str(block.get("text", "")).strip()
        if btype == "h2":
            if text:
                parts.append(f"## {text}")
        elif btype == "h3":
            if text:
                parts.append(f"### {text}")
        elif btype == "quote":
            if text:
                cleaned = text.strip("“”\"")
                parts.append(f"> “{cleaned}”")
        elif btype == "code":
            if text:
                parts.append(f"```\n{text}\n```")
        elif btype == "list":
            items = block.get("items") or ([line.strip() for line in text.splitlines() if line.strip()])
            if items:
                parts.append("\n".join(f"- {item}" for item in items))
        elif btype == "tasks":
            items = block.get("items") or ([line.strip() for line in text.splitlines() if line.strip()])
            if items:
                parts.append("\n".join(f"- [x] {item}" for item in items))
        elif btype == "photo":
            caption = str(block.get("caption", "")).strip()
            url = str(block.get("image_url", "tulips")).strip()
            layout = str(block.get("layout", "full")).strip()
            parts.append(f"![{caption}|{layout}]({url})")
            notes = block.get("notes") or []
            note_intro = str(block.get("note_intro", "")).strip()
            if note_intro:
                parts.append(note_intro)
            if notes:
                parts.append("\n".join(f"- {n}" for n in notes))
        else:
            if text:
                parts.append(text)
    return "\n\n".join(parts)


def without_photos(markdown_text: str) -> str:
    """The words of an article. An uploaded photo is a data URL of megabytes that no AI should get."""
    return re.sub(r"!\[[^\]]*\]\([^)]*\)\s*", "", markdown_text or "").strip()


def markdown_to_blocks(markdown_text: str) -> list[dict[str, Any]]:
    """Parse Markdown text into structured article_blocks for the Rich Manual Editor & Reader."""
    raw = (markdown_text or "").strip()
    if not raw:
        return []

    blocks: list[dict[str, Any]] = []
    chunks = re.split(r"\n\s*\n", raw)
    for idx, chunk in enumerate(chunks):
        stripped = chunk.strip()
        if not stripped:
            continue
        if stripped.startswith("### "):
            blocks.append({"id": f"b-{idx}", "type": "h3", "text": stripped[4:].strip()})
        elif stripped.startswith("## "):
            blocks.append({"id": f"b-{idx}", "type": "h2", "text": stripped[3:].strip()})
        elif stripped.startswith("# "):
            blocks.append({"id": f"b-{idx}", "type": "h2", "text": stripped[2:].strip()})
        elif stripped.startswith(">"):
            quote_text = "\n".join(line.lstrip("> ").strip() for line in stripped.splitlines())
            blocks.append({"id": f"b-{idx}", "type": "quote", "text": quote_text.strip("“”\"")})
        elif stripped.startswith("```"):
            code_lines = stripped.splitlines()
            inner = "\n".join(code_lines[1:-1] if len(code_lines) >= 2 and code_lines[-1].startswith("```") else code_lines[1:])
            blocks.append({"id": f"b-{idx}", "type": "code", "text": inner})
        elif stripped.startswith("!["):
            m = re.match(r"!\[(.*?)\]\((.*?)\)", stripped)
            if m:
                alt_raw, url = m.group(1), m.group(2)
                if "|" in alt_raw:
                    caption, layout = alt_raw.rsplit("|", 1)
                else:
                    caption, layout = alt_raw, "full"
                blocks.append(
                    {
                        "id": f"b-{idx}",
                        "type": "photo",
                        "image_url": url,
                        "caption": caption.strip(),
                        "layout": layout.strip() if layout.strip() in ("full", "split") else "full",
                        "note_intro": "",
                        "notes": [],
                    }
                )
            else:
                blocks.append({"id": f"b-{idx}", "type": "paragraph", "text": stripped})
        elif all(line.strip().startswith(("- [", "* [")) for line in stripped.splitlines()):
            items = [re.sub(r"^[-*]\s*\[[xX ]\]\s*", "", line.strip()) for line in stripped.splitlines()]
            blocks.append({"id": f"b-{idx}", "type": "tasks", "items": items, "text": "\n".join(items)})
        elif all(line.strip().startswith(("- ", "* ", "• ")) for line in stripped.splitlines()):
            items = [re.sub(r"^[-*•]\s+", "", line.strip()) for line in stripped.splitlines()]
            blocks.append({"id": f"b-{idx}", "type": "list", "items": items, "text": "\n".join(items)})
        else:
            blocks.append({"id": f"b-{idx}", "type": "paragraph", "text": stripped})
    return blocks
