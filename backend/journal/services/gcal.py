"""Sync of daily logs into the dedicated 'Folio — Daily Log' Google Calendar."""

from __future__ import annotations

import urllib.parse
from datetime import timedelta
from typing import Any

from django.utils import timezone

from accounts import google
from accounts.texts import number, short_date, tr
from journal.models import DailyLog

CALENDAR_SUMMARY = "Folio — Daily Log"
# Outdated events updated in one go, so a request never waits for the whole history.
SYNC_BATCH = 10
API = "https://www.googleapis.com/calendar/v3/calendars"


def create_calendar(user) -> None:
    data = google.api_request(
        user,
        "POST",
        API,
        {
            "summary": tr(CALENDAR_SUMMARY),
            "description": tr("What you actually did, day by day. Synced from Folio."),
            "timeZone": user.timezone_name or "UTC",
        },
    )
    if not data.get("id"):
        raise google.GoogleError(tr("Google did not create the calendar."))
    user.google_calendar_id = data["id"]
    user.save(update_fields=["google_calendar_id"])
    # Event ids belong to the calendar they were created in.
    DailyLog.objects.filter(user=user).update(google_event_id="", synced_at=None)


def _events_url(user, event_id: str = "") -> str:
    url = f"{API}/{urllib.parse.quote(user.google_calendar_id, safe='')}/events"
    return f"{url}/{urllib.parse.quote(event_id, safe='')}" if event_id else url


def _build_event(daily_log: DailyLog) -> dict[str, Any]:
    title = daily_log.day_title or tr("Evening Log")
    lines = [tr("{n} pts", n=number(daily_log.total_score))]
    if daily_log.delta_percent is not None:
        change = number(daily_log.delta_percent, "+")
        lines[0] += f" ({tr('{change}% vs {date}', change=change, date=short_date(daily_log.previous_date))})"
    lines.append("")
    for item in daily_log.items.select_related("pillar"):
        if item.is_completed:
            pillar = f" ({item.pillar.name})" if item.pillar else ""
            lines.append(f"✓ {item.title}{pillar}")
    if daily_log.lead_subtitle:
        lines += ["", daily_log.lead_subtitle]
    return {
        "summary": title,
        "description": "\n".join(lines).strip(),
        "start": {"date": daily_log.date.isoformat()},
        # The end of an all-day event is exclusive.
        "end": {"date": (daily_log.date + timedelta(days=1)).isoformat()},
        "transparency": "transparent",
    }


def sync_daily_log(daily_log: DailyLog) -> None:
    """Creates or updates the day's event. Raises GoogleError and marks nothing if Google fails."""
    user = daily_log.user
    if not user.google_calendar_connected:
        raise google.GoogleError(tr("Google Calendar is not connected. Connect it in Settings."))

    event = _build_event(daily_log)
    event_id = daily_log.google_event_id
    data: dict[str, Any] | None = None
    if event_id:
        try:
            data = google.api_request(user, "PUT", _events_url(user, event_id), event)
        except google.GoogleError as exc:
            if exc.status not in (404, 410):  # deleted by hand in Google Calendar
                raise
    if data is None:
        try:
            data = google.api_request(user, "POST", _events_url(user), event)
        except google.GoogleError as exc:
            if exc.status != 404:
                raise
            create_calendar(user)  # the whole calendar was deleted
            data = google.api_request(user, "POST", _events_url(user), event)

    daily_log.google_event_id = data["id"]
    daily_log.synced_at = timezone.now()
    daily_log.save(update_fields=["google_event_id", "synced_at"])


def sync_outdated_events(user) -> None:
    """
    Updates events of other days that changed since their last sync: editing one day also
    changes the comparison of the next. What Google refuses stays outdated until the next sync.
    """
    if not user.google_calendar_connected:
        return
    outdated = DailyLog.objects.filter(user=user, synced_at=None, is_published=True).exclude(google_event_id="")
    for daily_log in outdated.order_by("-date")[:SYNC_BATCH]:
        try:
            sync_daily_log(daily_log)
        except google.GoogleError:
            return


def delete_event(user, event_id: str) -> None:
    if not event_id or not user.google_calendar_connected:
        return
    try:
        google.api_request(user, "DELETE", _events_url(user, event_id))
    except google.GoogleError as exc:
        if exc.status not in (404, 410):
            raise
