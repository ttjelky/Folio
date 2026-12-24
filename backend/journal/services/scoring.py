from __future__ import annotations

import re
from datetime import date
from typing import Any

from journal.models import DailyLog, Pillar

# Normal days in the rolling baseline; rest and sick days are skipped.
BASELINE_DAYS = 7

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
        return existing
    created: list[Pillar] = []
    for spec in DEFAULT_PILLARS:
        created.append(Pillar.objects.create(user=user, **spec))
    return created


def compute_rolling_baseline(user, target_date: date, window_days: int = BASELINE_DAYS) -> float:
    """
    Compute rolling average score across up to `window_days` preceding NORMAL days strictly before target_date.
    Rest and sick days are excluded so taking recovery days never penalizes the user's baseline.
    """
    preceding_scores = list(
        DailyLog.objects.filter(
            user=user,
            day_type=DailyLog.DayType.NORMAL,
            date__lt=target_date,
            is_published=True,
        )
        .order_by("-date")
        .values_list("total_score", flat=True)[:window_days]
    )
    if not preceding_scores:
        return 0.0
    return round(sum(float(s) for s in preceding_scores) / len(preceding_scores), 1)


def compute_growth_delta(today_score: float, baseline_score: float, day_type: str = "normal") -> float:
    """
    Deterministic growth formula:
    Daily Growth (%) = ((Today's Weighted Score - Rolling Baseline) / Rolling Baseline) * 100
    """
    if day_type != DailyLog.DayType.NORMAL or baseline_score <= 0:
        return 0.0
    return round(((float(today_score) - float(baseline_score)) / float(baseline_score)) * 100.0, 1)


def classify_pace(
    today_score: float,
    baseline_score: float,
    delta_percent: float,
    day_type: str,
    normal_days_count: int,
) -> dict[str, Any]:
    """Return calm pace badge metadata matching Figma UI States (Above usual / Steady pace / Lighter / Rest / Calibrating)."""
    if day_type == DailyLog.DayType.REST:
        return {
            "state": "rest",
            "label": "Rest day",
            "short_label": "Rest",
            "is_calibrating": normal_days_count < BASELINE_DAYS,
            "calibration_days": min(normal_days_count, BASELINE_DAYS),
        }
    if day_type == DailyLog.DayType.SICK:
        return {
            "state": "sick",
            "label": "Sick day",
            "short_label": "Sick",
            "is_calibrating": normal_days_count < BASELINE_DAYS,
            "calibration_days": min(normal_days_count, BASELINE_DAYS),
        }

    is_calibrating = normal_days_count < BASELINE_DAYS
    if baseline_score <= 0:
        return {
            "state": "calibrating",
            "label": f"Calibrating · {min(normal_days_count, BASELINE_DAYS)}/{BASELINE_DAYS}d",
            "short_label": "Baseline",
            "is_calibrating": True,
            "calibration_days": min(normal_days_count, BASELINE_DAYS),
        }

    if delta_percent >= 3.0:
        return {
            "state": "above",
            "label": "Above your usual",
            "short_label": "Above",
            "is_calibrating": is_calibrating,
            "calibration_days": min(normal_days_count, BASELINE_DAYS),
        }
    if delta_percent <= -8.0:
        return {
            "state": "lighter",
            "label": "Lighter day",
            "short_label": "Lighter",
            "is_calibrating": is_calibrating,
            "calibration_days": min(normal_days_count, BASELINE_DAYS),
        }
    return {
        "state": "steady",
        "label": "Steady pace",
        "short_label": "Steady",
        "is_calibrating": is_calibrating,
        "calibration_days": min(normal_days_count, BASELINE_DAYS),
    }


def recalculate_user_logs(user) -> None:
    """
    Recompute sequential entry_number, total_score, rolling baseline_score, and delta_percent
    across a user's chronological DailyLogs whenever an entry or checklist changes.
    """
    logs = list(
        DailyLog.objects.filter(user=user)
        .prefetch_related("items__pillar")
        .order_by("date", "id")
    )
    normal_history: list[float] = []
    to_update: list[DailyLog] = []

    for idx, log in enumerate(logs, start=1):
        items = list(log.items.all())
        total = round(sum(item.points for item in items if item.is_completed), 1)

        window = normal_history[-BASELINE_DAYS:]
        baseline = round(sum(window) / len(window), 1) if window else 0.0
        delta = compute_growth_delta(total, baseline, log.day_type)

        changed = (
            log.entry_number != idx
            or round(log.total_score, 1) != total
            or round(log.baseline_score, 1) != baseline
            or round(log.delta_percent, 1) != delta
        )
        log.entry_number = idx
        log.total_score = total
        log.baseline_score = baseline
        log.delta_percent = delta
        if changed:
            to_update.append(log)

        if log.day_type == DailyLog.DayType.NORMAL and log.is_published:
            normal_history.append(total)

    if to_update:
        DailyLog.objects.bulk_update(
            to_update,
            ["entry_number", "total_score", "baseline_score", "delta_percent"],
        )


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
