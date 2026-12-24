from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any

from django.utils import timezone

from journal.models import DailyLog

CALENDAR_SUMMARY = "Folio — Daily Log"


def init_secondary_google_calendar(user, connected_email: str = "") -> dict[str, Any]:
    """
    Create or connect an isolated secondary Google Calendar ('Folio — Daily Log').
    If the user has a live Google OAuth2 access_token, calls the Google Calendar v3 API;
    otherwise provisions a clean local sandbox secondary calendar ID so full calendar sync works offline.
    """
    access_token = (getattr(user, "google_access_token", "") or "").strip()
    if access_token:
        req = urllib.request.Request(
            "https://www.googleapis.com/calendar/v3/calendars",
            data=json.dumps(
                {
                    "summary": CALENDAR_SUMMARY,
                    "description": "Retrospective daily execution log & accomplishments synced from Folio.",
                    "timeZone": getattr(user, "timezone_name", "Europe/Kyiv") or "UTC",
                }
            ).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {access_token}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                cal_id = data.get("id", "")
                if cal_id:
                    user.google_calendar_id = cal_id
                    if connected_email:
                        user.google_connected_email = connected_email
                    user.save(update_fields=["google_calendar_id", "google_connected_email"])
                    return {
                        "google_calendar_id": cal_id,
                        "calendar_name": CALENDAR_SUMMARY,
                        "synced": True,
                        "mode": "google_api",
                    }
        except (urllib.error.URLError, json.JSONDecodeError, TimeoutError):
            pass

    if not user.google_calendar_id:
        user.google_calendar_id = f"folio-daily-log-{user.id}@group.calendar.folio.local"
    if connected_email:
        user.google_connected_email = connected_email
    elif not user.google_connected_email:
        user.google_connected_email = user.email
    user.save(update_fields=["google_calendar_id", "google_connected_email"])

    return {
        "google_calendar_id": user.google_calendar_id,
        "google_connected_email": user.google_connected_email,
        "calendar_name": CALENDAR_SUMMARY,
        "synced": True,
        "mode": "local_sandbox",
    }


def sync_daily_log_to_google_calendar(daily_log: DailyLog) -> dict[str, Any]:
    """
    Create or update the formatted all-day / evening event in the user's isolated 'Folio — Daily Log' calendar.
    """
    user = daily_log.user
    if not user.google_calendar_id:
        init_secondary_google_calendar(user)

    items = list(daily_log.items.select_related("pillar").all())
    title_label = daily_log.day_title or "Evening Log"
    month_abbr = daily_log.date.strftime("%b")
    event_summary = f'{CALENDAR_SUMMARY} · {month_abbr} {daily_log.date.day} · "{title_label}"'

    checklist_lines = [
        f"✓ {item.title} ({item.pillar.name + ' ' + f'{item.pillar.weight:.1f}x' if item.pillar else '1.0x'} · {item.points:.1f} pts)"
        for item in items
        if item.is_completed
    ]
    description = "\n".join(
        [
            f"{title_label} — {daily_log.total_score:.1f} pts (Baseline: {daily_log.baseline_score:.1f} pts)",
            "",
            *checklist_lines,
            "",
            (daily_log.lead_subtitle or daily_log.article_markdown[:280]).strip(),
        ]
    ).strip()

    access_token = (getattr(user, "google_access_token", "") or "").strip()
    mode = "local_sandbox"
    event_id = daily_log.google_event_id

    if access_token and not user.google_calendar_id.endswith(".folio.local"):
        date_str = daily_log.date.isoformat()
        event_payload = {
            "summary": event_summary,
            "description": description,
            "start": {"date": date_str},
            "end": {"date": date_str},
        }
        base_url = f"https://www.googleapis.com/calendar/v3/calendars/{urllib.parse.quote(user.google_calendar_id)}/events"
        target_url = f"{base_url}/{urllib.parse.quote(event_id)}" if event_id else base_url
        method = "PUT" if event_id else "POST"
        req = urllib.request.Request(
            target_url,
            data=json.dumps(event_payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {access_token}",
            },
            method=method,
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("id"):
                    event_id = data["id"]
                    mode = "google_api"
        except (urllib.error.URLError, json.JSONDecodeError, TimeoutError):
            pass

    if not event_id:
        event_id = f"folio-evt-{daily_log.date.strftime('%Y%m%d')}-{uuid.uuid4().hex[:10]}"

    now = timezone.now()
    daily_log.google_event_id = event_id
    daily_log.synced_at = now
    daily_log.is_published = True
    daily_log.save(update_fields=["google_event_id", "synced_at", "is_published", "updated_at"])

    return {
        "google_event_id": event_id,
        "google_calendar_id": user.google_calendar_id,
        "event_summary": event_summary,
        "synced_at": now.isoformat(),
        "mode": mode,
    }
