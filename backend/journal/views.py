from __future__ import annotations

import calendar as pycalendar
import re
from datetime import date, datetime, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from django.utils import timezone, translation
from django.utils.formats import date_format
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts import google
from accounts.serializers import UserSerializer
from accounts.texts import is_ukrainian, short_date, tr
from journal.models import ChangelogPhoto, ChecklistItem, DailyLog, DayNote, Pillar, Project, ProjectChangelog, item_points
from journal.serializers import (
    ChecklistItemSerializer,
    DailyLogSerializer,
    PillarSerializer,
    ProjectChangelogSerializer,
    ProjectSerializer,
    SettingsUpdateSerializer,
)
from journal.services.archive import archive_page
from journal.services.demo import remove_sample_notebook, seed_sample_notebook
from journal.services.gcal import delete_event, sync_daily_log, sync_outdated_events
from journal.services.live import answer_live, wants_live
from journal.services.llm import (
    BUILTIN,
    CHANGELOG_TAGS,
    sections_to_markdown,
    synthesize_daily_dump,
    synthesize_project_changelog,
    write_daily_dump,
)
from journal.services.day_files import take_in
from journal.services.photos import read_photos, save_photos
from journal.services.project_items import mark_told
from journal.services.providers import ProviderError, resolve_api_key
from journal.services.punctuation import punctuate
from journal.services.regenerate import forget_day, remember_day, restore_day
from journal.services.scoring import (
    BASELINE_DAYS,
    blocks_to_markdown,
    classify_pace,
    context_for_date,
    day_comparison,
    ensure_default_pillars,
    is_scored,
    markdown_to_blocks,
    recalculate_user_logs,
    retire_pillars,
    week_rollup,
    without_photos,
)
from journal.services.search import search_days
from journal.services.stopping import claim_answer, stop_request
from journal.services.undo import UndoError, forget_event, keep_day, keep_project, keep_update, undo


def _parse_iso_date(raw: Any) -> date:
    """A missing date means today; anything unreadable is an error rather than silently today."""
    if raw in (None, ""):
        return timezone.localdate()
    try:
        return datetime.strptime(str(raw).strip()[:10], "%Y-%m-%d").date()
    except ValueError as exc:
        raise ValidationError({"detail": tr("Use a date like 2026-12-24.")}) from exc


def _parse_effort(raw: Any) -> int:
    try:
        return max(1, min(5, int(3 if raw in (None, "") else raw)))
    except (TypeError, ValueError) as exc:
        raise ValidationError({"detail": tr("Effort must be a number from 1 to 5.")}) from exc


def _parse_minutes(raw: Any) -> int | None:
    if raw in (None, ""):
        return None
    try:
        minutes = int(raw)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValidationError({"detail": tr("Minutes must be a whole number.")}) from exc
    if minutes > 1440:
        raise ValidationError({"detail": tr("A day only has 1440 minutes.")})
    return minutes if minutes > 0 else None


def _find_pillar(user, raw: Any) -> Pillar | None:
    if raw in (None, ""):
        return None
    try:
        return Pillar.objects.filter(user=user, pk=int(raw)).first()
    except (TypeError, ValueError) as exc:
        raise ValidationError({"detail": tr("Unknown Focus Pillar.")}) from exc


def _find_project(user, raw: Any) -> Project | None:
    return Project.objects.filter(user=user, pk=int(raw)).first() if str(raw or "").isdigit() else None


def _replace_log_items(
    user, daily_log: DailyLog, raw_items: list[dict[str, Any]], *, by_user: bool = True, keep_edited: bool = False
) -> None:
    """
    The day has exactly these items afterwards. `by_user` tells whether a person or Folio chose them;
    with `keep_edited` the items the user has added or changed stay where they are on the list.
    """
    kept = [item for item in daily_log.items.all() if item.is_edited] if keep_edited else []
    kept_titles = {name.casefold() for item in kept for name in (item.title, item.found_title) if name}
    # An item that stays keeps its id and project and does not come up for a project update again.
    # The editor names it by id, because its title may be new; everything else by title.
    known = {item.pk: item for item in daily_log.items.all() if item not in kept}
    pillars_by_id = {p.id: p for p in Pillar.objects.filter(user=user)}
    default_pillar = next((p for p in pillars_by_id.values() if p.is_active), None)
    ChecklistItem.objects.filter(daily_log=daily_log).exclude(pk__in=[item.pk for item in kept]).delete()
    items: list[ChecklistItem] = []
    named_ids = {s["id"] for s in raw_items if isinstance(s, dict) and isinstance(s.get("id"), int)} if by_user else set()
    for spec in raw_items:
        if not isinstance(spec, dict):
            continue
        title = str(spec.get("title", "")).strip()
        if not title or title[:240].casefold() in kept_titles:
            continue
        raw_pid = str(spec.get("pillar_id") or "")
        pillar = pillars_by_id.get(int(raw_pid)) if raw_pid.isdigit() else None
        pillar = pillar or default_pillar
        effort = _parse_effort(spec.get("effort"))
        duration_mins = _parse_minutes(spec.get("duration_mins"))
        is_completed = bool(spec.get("is_completed", True))
        before = known.pop(spec["id"], None) if by_user and isinstance(spec.get("id"), int) else None
        if before is None:
            named = {item.title.casefold(): pk for pk, item in known.items() if pk not in named_ids}
            before = known.pop(named.get(title[:240].casefold()), None)
        project_id = before.project_id if before else None
        if "project_id" in spec:
            project = _find_project(user, spec["project_id"])
            project_id = project.id if project else None
        item = ChecklistItem(
            id=before.pk if before else None,
            daily_log=daily_log,
            pillar=pillar,
            title=title[:240],
            effort=effort,
            duration_mins=duration_mins,
            is_completed=is_completed,
            project_id=project_id,
            changelog_id=before.changelog_id if before and before.project_id == project_id else None,
        )
        if by_user:
            same = before and all(getattr(before, f) == getattr(item, f) for f in EDITABLE_FIELDS)
            item.is_edited = before.is_edited if same else True
            if before:
                item.found_title = before.found_title or (before.title if before.title != item.title else "")
        else:
            item.found_title = item.title
        items.append(item)
    for item in kept:
        items.insert(item.sort_order, item)
    for order, item in enumerate(items):
        item.sort_order = order
        item.save()


EDITABLE_FIELDS = ("title", "pillar_id", "effort", "duration_mins", "is_completed", "project_id")


class NeedsAI(APIException):
    """What was asked for cannot be done by Folio's own rules. `notice` tells why the AI did not do it."""

    status_code = status.HTTP_409_CONFLICT

    def __init__(self, notice: str) -> None:
        reason = notice.removesuffix(tr("This entry was structured without AI.")).strip()
        super().__init__(f"{reason or tr('This needs an AI model.')} {tr('Check the AI key in Settings.')}")


def _find_notes(user, day: date, raw_ids: Any):
    """The quick notes an entry takes in; they are deleted together with saving it."""
    ids = [i for i in raw_ids if isinstance(i, int)] if isinstance(raw_ids, list) else []
    return DayNote.objects.filter(user=user, date=day, id__in=ids)


# ==============================================================================
# PILLARS & ONBOARDING
# ==============================================================================


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def pillars_list_create_view(request):
    pillars = ensure_default_pillars(request.user)
    if request.method == "GET":
        active_qs = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
        return Response({"pillars": PillarSerializer(active_qs, many=True).data})

    data = request.data.copy() if isinstance(request.data, dict) else {}
    if "sort_order" not in data:
        data["sort_order"] = len(pillars)
    serializer = PillarSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    pillar = serializer.save(user=request.user)
    return Response(PillarSerializer(pillar).data, status=status.HTTP_201_CREATED)


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def pillars_bulk_update_view(request):
    """Save the user's configured Focus Pillars list from Onboarding or Settings."""
    incoming = request.data.get("pillars")
    if not isinstance(incoming, list) or len(incoming) == 0:
        return Response(
            {"detail": tr("At least one Focus Pillar is required.")},
            status=status.HTTP_400_BAD_REQUEST,
        )

    existing_by_id = {p.id: p for p in Pillar.objects.filter(user=request.user)}
    kept_ids: set[int] = set()

    with transaction.atomic():
        for idx, raw in enumerate(incoming[:8]):
            if not isinstance(raw, dict):
                continue
            name = str(raw.get("name", "")).strip()
            if not name:
                continue
            try:
                weight = max(1.0, min(2.5, round(float(raw.get("weight") or 1.0), 1)))
            except (TypeError, ValueError) as exc:
                raise ValidationError({"detail": tr("Weight must be a number from 1.0 to 2.5.")}) from exc
            theme = raw.get("theme") if raw.get("theme") in dict(Pillar.Theme.choices) else Pillar.Theme.ENG
            description = str(raw.get("description", "")).strip()[:220]
            sticker_slug = str(raw.get("sticker_slug", "pixel-cursor")).strip()[:64] or "pixel-cursor"
            raw_id = raw.get("id")

            if isinstance(raw_id, int) and raw_id in existing_by_id:
                p = existing_by_id[raw_id]
                p.name = name[:80]
                p.weight = weight
                p.theme = theme
                p.description = description
                p.sticker_slug = sticker_slug
                p.sort_order = idx
                p.is_active = True
                p.save()
                kept_ids.add(p.id)
            else:
                created = Pillar.objects.create(
                    user=request.user,
                    name=name[:80],
                    description=description,
                    weight=weight,
                    theme=theme,
                    sticker_slug=sticker_slug,
                    sort_order=idx,
                    is_active=True,
                )
                kept_ids.add(created.id)

        retire_pillars(Pillar.objects.filter(user=request.user).exclude(id__in=kept_ids))
        recalculate_user_logs(request.user)

    updated = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    return Response({"pillars": PillarSerializer(updated, many=True).data})


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def pillar_detail_view(request, pk: int):
    pillar = get_object_or_404(Pillar, pk=pk, user=request.user)
    if request.method == "DELETE":
        if Pillar.objects.filter(user=request.user, is_active=True).count() <= 1:
            return Response(
                {"detail": tr("Keep at least one active Focus Pillar.")},
                status=status.HTTP_400_BAD_REQUEST,
            )
        retire_pillars(Pillar.objects.filter(pk=pillar.pk))
        recalculate_user_logs(request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

    serializer = PillarSerializer(pillar, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    recalculate_user_logs(request.user)
    return Response(PillarSerializer(pillar).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def complete_onboarding_view(request):
    ensure_default_pillars(request.user)
    request.user.onboarding_completed = True
    request.user.save(update_fields=["onboarding_completed"])
    pillars = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    return Response(
        {
            "user": UserSerializer(request.user).data,
            "pillars": PillarSerializer(pillars, many=True).data,
        }
    )


# ==============================================================================
# GOOGLE CALENDAR INTEGRATION
# ==============================================================================


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def google_disconnect_calendar_view(request):
    """Forgets the tokens. The calendar stays in Google and is picked up again on reconnect."""
    google.revoke(request.user)
    google.clear_tokens(request.user)
    return Response({"user": UserSerializer(request.user).data})


# ==============================================================================
# DAILY LOGS, AI SYNTHESIS, MANUAL EDITOR & CALENDAR SYNC
# ==============================================================================


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def parse_daily_dump_view(request):
    """
    POST /api/logs/parse/
    Transforms raw_brain_dump into day_title, article_markdown, article_blocks,
    extracted ChecklistItems, and the deterministic day score.
    """
    raw_dump = str(request.data.get("raw_brain_dump", "")).strip()
    if not raw_dump:
        return Response(
            {"detail": tr("Write a quick evening brain-dump before parsing.")},
            status=status.HTTP_400_BAD_REQUEST,
        )

    target_date = _parse_iso_date(request.data.get("date"))
    day_type = request.data.get("day_type", DailyLog.DayType.NORMAL)
    if day_type not in dict(DailyLog.DayType.choices):
        day_type = DailyLog.DayType.NORMAL

    written_by_hand = DailyLog.objects.filter(
        user=request.user, date=target_date, authoring_mode=DailyLog.AuthoringMode.MANUAL
    ).exists()
    if written_by_hand and not request.data.get("overwrite"):
        return Response(
            {
                "detail": tr("This day already has an article you wrote yourself. Structuring would replace it."),
                "code": "manual_article_exists",
            },
            status=status.HTTP_409_CONFLICT,
        )

    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)

    def save(synthesized: dict[str, Any]) -> dict[str, Any]:
        claim_answer(request)
        with transaction.atomic():
            daily_log, _ = DailyLog.objects.update_or_create(
                user=request.user,
                date=target_date,
                defaults={
                    "day_type": day_type,
                    "authoring_mode": DailyLog.AuthoringMode.AI_DUMP,
                    "raw_brain_dump": raw_dump,
                    "day_title": synthesized["day_title"],
                    "lead_subtitle": synthesized["lead_subtitle"],
                    "article_markdown": synthesized["article_markdown"],
                    "article_blocks": synthesized["article_blocks"],
                    "synthesis_source": synthesized["source"],
                    "is_sample": False,
                    "is_published": True,
                    "before_regenerate": None,
                    "synced_at": None,
                },
            )
            _replace_log_items(request.user, daily_log, synthesized["items"], by_user=False)
            _find_notes(request.user, target_date, request.data.get("note_ids")).delete()
            take_in(daily_log, request.data.get("file_ids"))
            recalculate_user_logs(request.user)
            daily_log.refresh_from_db()

        log = DailyLogSerializer(daily_log, context={"include_neighbors": True}).data
        return {"log": log, "notice": synthesized["notice"]}

    if wants_live(request):
        return answer_live(request, write_daily_dump(request.user, raw_dump, pillars), save)
    return Response(save(synthesize_daily_dump(request.user, raw_dump, pillars)))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def extract_items_preview_view(request):
    """Extract accomplishment checklist items from manual article prose without overwriting article text."""
    text = str(request.data.get("text", "")).strip()
    if not text:
        return Response({"items": []})
    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    synthesized = synthesize_daily_dump(request.user, text, pillars)
    pillars_by_id = {p.id: p for p in pillars}
    preview_items = []
    for idx, item in enumerate(synthesized["items"]):
        p = pillars_by_id.get(item.get("pillar_id")) or (pillars[0] if pillars else None)
        weight = round(float(p.weight), 1) if p else 1.0
        effort = int(item.get("effort") or 3)
        preview_items.append(
            {
                "pillar_id": p.id if p else None,
                "pillar_name": p.name if p else tr("General"),
                "pillar_theme": p.theme if p else "eng",
                "pillar_weight": weight,
                "project_id": item.get("project_id"),
                "title": item["title"],
                "effort": effort,
                "duration_mins": item.get("duration_mins"),
                "is_completed": True,
                "sort_order": idx,
                "points": item_points(effort, item.get("duration_mins"), weight),
            }
        )
    return Response(
        {
            "suggested_title": synthesized["day_title"],
            "items": preview_items,
            "notice": synthesized["notice"],
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def polish_manual_article_view(request):
    """Polish manual editor prose into clean editorial blocks via AI."""
    text = str(request.data.get("text", "")).strip()
    if not text:
        return Response({"detail": tr("Add some text to polish first.")}, status=status.HTTP_400_BAD_REQUEST)
    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    synthesized = synthesize_daily_dump(request.user, text, pillars)
    if synthesized["source"] == BUILTIN:
        # Rules can split text but not edit it, so there is nothing to offer without a working model.
        raise NeedsAI(synthesized["notice"])
    return Response(
        {
            "day_title": synthesized["day_title"],
            "lead_subtitle": synthesized["lead_subtitle"],
            "article_blocks": synthesized["article_blocks"],
            "article_markdown": synthesized["article_markdown"],
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def punctuate_view(request):
    """Punctuation for dictated words. Nothing is saved; without an answer the browser uses its rules."""
    words = str(request.data.get("words", "")).strip()
    has_ai = bool(resolve_api_key(request.user))
    text = ""
    if words and has_ai:
        try:
            text = punctuate(request.user, words, str(request.data.get("before", "")))
        except ProviderError:
            pass  # Already in the log, and not worth interrupting someone who is speaking.
    return Response({"text": text, "has_ai": has_ai})


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def logs_list_create_view(request):
    """
    GET /api/logs/ — Historical archive feed, KPI summary with this week, and the daily score series.
    POST /api/logs/ — Create/upsert a DailyLog (used by Manual Rich Editor).
    """
    ensure_default_pillars(request.user)

    if request.method == "POST":
        target_date = _parse_iso_date(request.data.get("date"))
        day_type = request.data.get("day_type", DailyLog.DayType.NORMAL)
        if day_type not in dict(DailyLog.DayType.choices):
            day_type = DailyLog.DayType.NORMAL
        authoring_mode = request.data.get("authoring_mode", DailyLog.AuthoringMode.MANUAL)
        if authoring_mode not in dict(DailyLog.AuthoringMode.choices):
            authoring_mode = DailyLog.AuthoringMode.MANUAL

        day_title = str(request.data.get("day_title", "")).strip() or tr("Evening Entry")
        lead_subtitle = str(request.data.get("lead_subtitle", "")).strip()
        raw_brain_dump = str(request.data.get("raw_brain_dump", "")).strip()
        incoming_blocks = request.data.get("article_blocks")
        incoming_md = str(request.data.get("article_markdown", "")).strip()

        if isinstance(incoming_blocks, list) and incoming_blocks:
            article_blocks = incoming_blocks
            article_markdown = incoming_md or blocks_to_markdown(incoming_blocks)
        else:
            article_markdown = incoming_md
            article_blocks = markdown_to_blocks(incoming_md)

        is_published = bool(request.data.get("is_published", True))
        sync_requested = bool(request.data.get("sync_to_calendar", False))

        with transaction.atomic():
            daily_log, _ = DailyLog.objects.update_or_create(
                user=request.user,
                date=target_date,
                defaults={
                    "day_type": day_type,
                    "authoring_mode": authoring_mode,
                    "synthesis_source": "",
                    "raw_brain_dump": raw_brain_dump or without_photos(article_markdown),
                    "day_title": day_title[:160],
                    "lead_subtitle": lead_subtitle[:320],
                    "article_markdown": article_markdown,
                    "article_blocks": article_blocks,
                    "is_published": is_published,
                    "is_sample": False,
                    "before_regenerate": None,
                    "synced_at": None,
                },
            )
            if isinstance(request.data.get("items"), list):
                _replace_log_items(request.user, daily_log, request.data["items"])
            recalculate_user_logs(request.user)
            daily_log.refresh_from_db()

        # The entry is saved by now; a Google failure is reported without losing it.
        sync_error = ""
        if sync_requested and is_published:
            try:
                sync_daily_log(daily_log)
                sync_outdated_events(request.user)
            except google.GoogleError as exc:
                sync_error = str(exc)
        return Response(
            {
                **DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
                "sync_error": sync_error,
            },
            status=status.HTTP_201_CREATED,
        )

    # Search & Pillar filter for feed
    query = (request.query_params.get("q") or "").strip()
    pillar_filter = (request.query_params.get("pillar") or "").strip()

    filtered_qs = DailyLog.objects.filter(user=request.user)
    if query:
        filtered_qs = search_days(filtered_qs, query)
    if pillar_filter and pillar_filter.lower() != "all":
        if pillar_filter.isdigit():
            filtered_qs = filtered_qs.filter(items__pillar_id=int(pillar_filter)).distinct()
        else:
            filtered_qs = filtered_qs.filter(items__pillar__slug=pillar_filter).distinct()

    before, through = (request.query_params.get(name) for name in ("before", "through"))
    page = archive_page(
        filtered_qs,
        before=_parse_iso_date(before) if before else None,
        through=_parse_iso_date(through) if through else None,
        query=query,
    )
    if before:
        # Earlier days of a list that is already on the page.
        return Response(page)

    # The numbers and the chart need every day, but only its scores.
    all_logs = list(
        DailyLog.objects.filter(user=request.user)
        .defer("raw_brain_dump", "article_markdown", "article_blocks", "before_regenerate")
        .order_by("-date", "-id")
    )

    # Timeframe filter for chart
    timeframe = (request.query_params.get("range") or "30d").lower()
    today = timezone.localdate()
    chronological = list(reversed(all_logs))
    context = context_for_date(request.user, today)
    scored_today = any(lg.date == today and is_scored(lg) for lg in all_logs)
    monday = today - timedelta(days=today.weekday())
    this_week = week_rollup(
        [lg for lg in all_logs if monday <= lg.date <= today],
        [lg for lg in all_logs if monday - timedelta(days=7) <= lg.date < monday],
    )
    if timeframe == "30d":
        cutoff = today - timedelta(days=29)
        chart_source = [lg for lg in chronological if lg.date >= cutoff]
    elif timeframe == "90d":
        cutoff = today - timedelta(days=89)
        chart_source = [lg for lg in chronological if lg.date >= cutoff]
    else:
        chart_source = chronological

    chart_points = [
        {
            "id": lg.id,
            "date": lg.date.isoformat(),
            "label": tr("Today") if lg.date == today else short_date(lg.date),
            "day_title": lg.day_title,
            "day_type": lg.day_type,
            "total_score": round(lg.total_score, 1),
            "baseline_score": round(lg.baseline_score, 1),
            "comparison": day_comparison(lg),
            "pace_state": classify_pace(lg)["state"],
        }
        for lg in chart_source
    ]

    first_date = chronological[0].date if chronological else None
    last_date = chronological[-1].date if chronological else None

    return Response(
        {
            "summary": {
                "total_dumps": len(all_logs),
                "calibration_days": min(context["baseline_days"] + scored_today, BASELINE_DAYS),
                "baseline_score": context["baseline_score"],
                "this_week": this_week,
                "first_log_date": first_date.isoformat() if first_date else None,
                "last_log_date": last_date.isoformat() if last_date else None,
            },
            "chart_points": chart_points,
            **page,
        }
    )


# With these a day of the sample notebook becomes the user's own, and stays when the samples go.
OWN_WORDS = {"day_title", "lead_subtitle", "raw_brain_dump", "article_blocks", "article_markdown", "items"}


def _notes_are_article(daily_log: DailyLog) -> bool:
    return daily_log.authoring_mode == DailyLog.AuthoringMode.MANUAL and daily_log.raw_brain_dump.strip() in (
        daily_log.article_markdown.strip(),
        without_photos(daily_log.article_markdown),
    )


def describe_log(user, day: date) -> dict[str, Any] | None:
    """The whole entry of this day, or None."""
    log = DailyLog.objects.filter(user=user, date=day).prefetch_related("items__pillar", "items__project").first()
    return DailyLogSerializer(log, context={"include_neighbors": True}).data if log else None


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def log_by_date_view(request, iso_date: str):
    target = _parse_iso_date(iso_date)
    log = describe_log(request.user, target)
    return Response(
        {
            "exists": log is not None,
            "date": target.isoformat(),
            "previous": context_for_date(request.user, target),
            "log": log,
        }
    )


@api_view(["GET", "PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def log_detail_view(request, pk: int):
    daily_log = get_object_or_404(
        DailyLog.objects.prefetch_related("items__pillar", "items__project"),
        pk=pk,
        user=request.user,
    )
    if request.method == "GET":
        return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)

    if request.method == "DELETE":
        event_id = daily_log.google_event_id
        undo_token = keep_day(daily_log)
        daily_log.delete()
        recalculate_user_logs(request.user)
        sync_error = ""
        try:
            delete_event(request.user, event_id)
        except google.GoogleError as exc:
            sync_error = tr("{error} Its event is still in Google Calendar.", error=exc)
        else:
            forget_event(request.user, undo_token)
            if request.user.auto_sync_calendar:
                sync_outdated_events(request.user)
        return Response({"sync_error": sync_error, "undo": undo_token})

    # The notes of a hand-written day are the words of its article, until the user gives it other notes.
    is_rewritten = "article_blocks" in request.data or "article_markdown" in request.data
    notes_follow = is_rewritten and "raw_brain_dump" not in request.data and _notes_are_article(daily_log)
    with transaction.atomic():
        if "day_title" in request.data:
            daily_log.day_title = str(request.data["day_title"]).strip()[:160]
        if "lead_subtitle" in request.data:
            daily_log.lead_subtitle = str(request.data["lead_subtitle"]).strip()[:320]
        if "raw_brain_dump" in request.data:
            daily_log.raw_brain_dump = str(request.data["raw_brain_dump"])
        if "day_type" in request.data and request.data["day_type"] in dict(DailyLog.DayType.choices):
            daily_log.day_type = request.data["day_type"]
        if "authoring_mode" in request.data and request.data["authoring_mode"] in dict(DailyLog.AuthoringMode.choices):
            daily_log.authoring_mode = request.data["authoring_mode"]
        if "is_published" in request.data:
            daily_log.is_published = bool(request.data["is_published"])

        if "article_blocks" in request.data and isinstance(request.data["article_blocks"], list):
            daily_log.article_blocks = request.data["article_blocks"]
            daily_log.article_markdown = (
                str(request.data["article_markdown"]).strip()
                if "article_markdown" in request.data and str(request.data["article_markdown"]).strip()
                else blocks_to_markdown(daily_log.article_blocks)
            )
        elif "article_markdown" in request.data:
            daily_log.article_markdown = str(request.data["article_markdown"])
            daily_log.article_blocks = markdown_to_blocks(daily_log.article_markdown)

        if notes_follow:
            daily_log.raw_brain_dump = without_photos(daily_log.article_markdown)
        if OWN_WORDS & set(request.data):
            daily_log.is_sample = False
        daily_log.before_regenerate = daily_log.synced_at = None
        daily_log.save()

        if isinstance(request.data.get("items"), list):
            _replace_log_items(request.user, daily_log, request.data["items"])

        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()

    return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def regenerate_log_view(request, pk: int):
    daily_log = get_object_or_404(DailyLog, pk=pk, user=request.user)
    source_text = without_photos(
        str(request.data.get("raw_brain_dump") or daily_log.raw_brain_dump or daily_log.article_markdown)
    )
    if not source_text:
        return Response({"detail": tr("Nothing to regenerate.")}, status=status.HTTP_400_BAD_REQUEST)

    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    listed = list(daily_log.items.filter(is_edited=True).values_list("title", flat=True))
    wish = str(request.data.get("wish") or "").strip()[:300]

    def save(synthesized: dict[str, Any]) -> dict[str, Any]:
        if wish and synthesized["source"] == BUILTIN:
            # Rules cannot follow a wish, and nobody has asked them to replace the article.
            raise NeedsAI(synthesized["notice"])
        claim_answer(request)
        with transaction.atomic():
            daily_log.before_regenerate = remember_day(daily_log)
            daily_log.synced_at = None
            if source_text != daily_log.raw_brain_dump.strip():
                daily_log.is_sample = False
            daily_log.raw_brain_dump = source_text
            daily_log.day_title = synthesized["day_title"]
            daily_log.lead_subtitle = synthesized["lead_subtitle"]
            daily_log.article_markdown = synthesized["article_markdown"]
            daily_log.article_blocks = synthesized["article_blocks"]
            daily_log.synthesis_source = synthesized["source"]
            daily_log.authoring_mode = DailyLog.AuthoringMode.AI_DUMP
            daily_log.save()
            _replace_log_items(request.user, daily_log, synthesized["items"], by_user=False, keep_edited=True)
            recalculate_user_logs(request.user)
            daily_log.refresh_from_db()
        return {
            **DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
            "notice": synthesized["notice"],
        }

    if wants_live(request):
        return answer_live(request, write_daily_dump(request.user, source_text, pillars, listed, wish), save)
    return Response(save(synthesize_daily_dump(request.user, source_text, pillars, listed, wish)))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def restore_log_view(request, pk: int):
    """POST /api/logs/<id>/restore/ — Undoes the last Regenerate, as long as nothing was edited since."""
    daily_log = get_object_or_404(DailyLog, pk=pk, user=request.user)
    if not daily_log.before_regenerate:
        return Response(
            {"detail": tr("This entry has changed since, so it cannot be put back.")},
            status=status.HTTP_409_CONFLICT,
        )
    with transaction.atomic():
        restore_day(daily_log)
        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()
    return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def append_to_log_view(request, pk: int):
    """
    POST /api/logs/<id>/append/
    Adds a late note to an already logged day. Existing checklist items (and any edits made to
    them) are kept; only accomplishments found in the new text are added. AI-written articles are
    rewritten from the whole dump, manually written ones just get the new paragraphs at the end.
    """
    daily_log = get_object_or_404(DailyLog, pk=pk, user=request.user)
    addition = str(request.data.get("text", "")).strip()
    if not addition and take_in(daily_log, request.data.get("file_ids")):
        # Files alone change neither the article nor the score, so nobody has to write anything.
        daily_log.is_sample = False
        daily_log.save(update_fields=["is_sample", "updated_at"])
        return Response({**DailyLogSerializer(daily_log, context={"include_neighbors": True}).data, "notice": ""})
    if not addition:
        return Response({"detail": tr("Write what you want to add first.")}, status=status.HTTP_400_BAD_REQUEST)

    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    previous_text = without_photos(daily_log.raw_brain_dump or daily_log.article_markdown)
    full_text = f"{previous_text}\n\n{addition}".strip()
    is_manual = daily_log.authoring_mode == DailyLog.AuthoringMode.MANUAL
    notes_follow = _notes_are_article(daily_log)

    # LLM calls stay outside the transaction.
    added = synthesize_daily_dump(request.user, addition, pillars)
    rewritten = None if is_manual else synthesize_daily_dump(request.user, full_text, pillars)
    claim_answer(request)

    with transaction.atomic():
        daily_log.raw_brain_dump = full_text
        if rewritten:
            daily_log.day_title = rewritten["day_title"]
            daily_log.lead_subtitle = rewritten["lead_subtitle"]
            daily_log.article_markdown = rewritten["article_markdown"]
            daily_log.article_blocks = rewritten["article_blocks"]
            daily_log.synthesis_source = rewritten["source"]
        else:
            blocks = list(daily_log.article_blocks or markdown_to_blocks(daily_log.article_markdown))
            stamp = int(timezone.now().timestamp() * 1000)
            paragraphs = [part.strip() for part in addition.split("\n") if part.strip()]
            blocks += [
                {"id": f"add-{stamp}-{i}", "type": "paragraph", "text": text}
                for i, text in enumerate(paragraphs)
            ]
            daily_log.article_blocks = blocks
            daily_log.article_markdown = blocks_to_markdown(blocks)
            if notes_follow:
                daily_log.raw_brain_dump = without_photos(daily_log.article_markdown)
        daily_log.is_sample = False
        daily_log.before_regenerate = daily_log.synced_at = None
        daily_log.save()
        _find_notes(request.user, daily_log.date, request.data.get("note_ids")).delete()
        take_in(daily_log, request.data.get("file_ids"))

        existing = list(daily_log.items.all())
        known_titles = {name.casefold() for item in existing for name in (item.title, item.found_title)}
        next_order = max((item.sort_order for item in existing), default=-1) + 1
        pillars_by_id = {p.id: p for p in pillars}
        for spec in added["items"]:
            title = str(spec["title"]).strip()[:240]
            if not title or title.casefold() in known_titles:
                continue
            known_titles.add(title.casefold())
            ChecklistItem.objects.create(
                daily_log=daily_log,
                pillar=pillars_by_id.get(spec.get("pillar_id")) or pillars[0],
                title=title,
                effort=spec["effort"],
                duration_mins=spec.get("duration_mins"),
                project_id=spec.get("project_id"),
                found_title=title,
                sort_order=next_order,
            )
            next_order += 1

        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()

    return Response(
        {
            **DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
            "notice": added["notice"],
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def sync_log_to_calendar_view(request, pk: int):
    """POST /api/logs/<id>/sync/ — Creates or updates the day's event in Google Calendar."""
    daily_log = get_object_or_404(DailyLog.objects.select_related("user"), pk=pk, user=request.user)
    if not daily_log.user.google_calendar_connected:
        return Response(
            {"detail": tr("Connect Google Calendar in Settings first.")},
            status=status.HTTP_409_CONFLICT,
        )
    try:
        sync_daily_log(daily_log)
    except google.GoogleError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
    sync_outdated_events(daily_log.user)
    return Response(
        {
            "log": DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
            "user": UserSerializer(daily_log.user).data,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def log_items_create_view(request, pk: int):
    daily_log = get_object_or_404(DailyLog, pk=pk, user=request.user)
    pillars = ensure_default_pillars(request.user)
    pillar = _find_pillar(request.user, request.data.get("pillar_id")) or pillars[0]
    title = str(request.data.get("title", "")).strip()
    if not title:
        return Response({"detail": tr("Item title is required.")}, status=status.HTTP_400_BAD_REQUEST)
    effort = _parse_effort(request.data.get("effort"))
    duration_mins = _parse_minutes(request.data.get("duration_mins"))

    last = daily_log.items.last()
    ChecklistItem.objects.create(
        daily_log=daily_log,
        pillar=pillar,
        title=title[:240],
        effort=effort,
        duration_mins=duration_mins,
        project=_find_project(request.user, request.data.get("project_id")),
        is_completed=True,
        is_edited=True,
        sort_order=last.sort_order + 1 if last else 0,
    )
    daily_log.is_sample = False
    daily_log.save(update_fields=["is_sample"])
    forget_day(daily_log)
    recalculate_user_logs(request.user)
    daily_log.refresh_from_db()
    return Response(
        DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
        status=status.HTTP_201_CREATED,
    )


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def log_item_detail_view(request, pk: int, item_id: int):
    daily_log = get_object_or_404(DailyLog, pk=pk, user=request.user)
    item = get_object_or_404(ChecklistItem, pk=item_id, daily_log=daily_log)

    forget_day(daily_log)
    if request.method == "DELETE":
        item.delete()
        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()
        return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)

    if "title" in request.data:
        cleaned = str(request.data["title"]).strip()
        if cleaned and cleaned[:240] != item.title:
            daily_log.is_sample = False
            daily_log.save(update_fields=["is_sample"])
            item.found_title = item.found_title or item.title
            item.title = cleaned[:240]
    if "effort" in request.data:
        item.effort = _parse_effort(request.data["effort"])
    if "duration_mins" in request.data:
        item.duration_mins = _parse_minutes(request.data["duration_mins"])
    if "is_completed" in request.data:
        item.is_completed = bool(request.data["is_completed"])
    if "pillar_id" in request.data:
        item.pillar = _find_pillar(request.user, request.data["pillar_id"])
    if "project_id" in request.data:
        project = _find_project(request.user, request.data["project_id"])
        if (project.id if project else None) != item.project_id:
            item.project, item.changelog = project, None

    item.is_edited = True
    item.save()
    recalculate_user_logs(request.user)
    daily_log.refresh_from_db()
    return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)


# ==============================================================================
# CALENDAR MONTH GRID & WEEKLY ROLLUPS
# ==============================================================================


HEATMAP_BY_PACE = {
    "above": "high",
    "steady": "med",
    "calibrating": "med",
    "lighter": "soft",
    "empty": "rest",
    "rest": "rest",
    "sick": "rest",
}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def calendar_month_view(request):
    """
    GET /api/calendar/?year=2026&month=12
    Returns Monday-first calendar weeks with daily dumps, heatmap levels, and weekly rollups + sparklines.
    """
    today = timezone.localdate()
    try:
        year = int(request.query_params.get("year") or today.year)
        month = int(request.query_params.get("month") or today.month)
    except ValueError as exc:
        raise ValidationError({"detail": tr("Year and month must be numbers.")}) from exc
    if not (2000 <= year <= 2200 and 1 <= month <= 12):
        raise ValidationError({"detail": tr("This month is out of range.")})

    cal = pycalendar.Calendar(firstweekday=0)  # Monday = 0
    month_weeks: list[list[date]] = cal.monthdatescalendar(year, month)
    grid_start = month_weeks[0][0]
    grid_end = month_weeks[-1][-1]

    logs_in_range = (
        DailyLog.objects.filter(
            # One week more, to compare the first row with.
            user=request.user, date__gte=grid_start - timedelta(days=7), date__lte=grid_end
        )
        .prefetch_related("items__pillar", "items__project")
    )
    logs_by_date: dict[date, DailyLog] = {lg.date: lg for lg in logs_in_range}

    weeks_payload: list[dict[str, Any]] = []
    for week_dates in month_weeks:
        iso_week = week_dates[3].isocalendar()[1]  # Thursday anchors ISO week number
        week_logs = [logs_by_date[d] for d in week_dates if d in logs_by_date]
        week_before = [d - timedelta(days=7) for d in week_dates]
        rollup = week_rollup(week_logs, [logs_by_date[d] for d in week_before if d in logs_by_date])
        max_bar_score = max([lg.total_score for lg in week_logs] + [1.0])
        sparkline = []
        days_payload = []

        for d in week_dates:
            lg = logs_by_date.get(d)
            score = round(lg.total_score, 1) if lg else 0.0
            bar_height = max(4, round((score / max_bar_score) * 21)) if lg and score > 0 else 4
            sparkline.append(
                {
                    "date": d.isoformat(),
                    "has_log": bool(lg and score > 0),
                    "score": score,
                    "height_px": bar_height,
                }
            )

            log_data = None
            if lg:
                pace = classify_pace(lg)
                serialized = DailyLogSerializer(lg).data
                log_data = {
                    "id": lg.id,
                    "entry_number": lg.entry_number,
                    "day_title": lg.day_title or tr("Evening Entry"),
                    "day_type": lg.day_type,
                    "total_score": round(lg.total_score, 1),
                    "baseline_score": round(lg.baseline_score, 1),
                    "comparison": day_comparison(lg),
                    "pace": pace,
                    "excerpt": serialized["excerpt"],
                    "google_event_id": lg.google_event_id,
                    "items": serialized["items"],
                }

            days_payload.append(
                {
                    "date": d.isoformat(),
                    "day": d.day,
                    "weekday": d.strftime("%a").upper(),
                    "in_month": d.month == month,
                    "is_today": d == today,
                    "is_future": d > today,
                    "heatmap": HEATMAP_BY_PACE[log_data["pace"]["state"]] if log_data else "empty",
                    "log": log_data,
                }
            )

        w_start, w_end = week_dates[0], week_dates[-1]
        if w_start.month != w_end.month:
            range_label = f"{short_date(w_start)} – {short_date(w_end)}"
        elif is_ukrainian():
            range_label = f"{w_start.day}–{short_date(w_end)}"
        else:
            range_label = f"{short_date(w_start)} – {w_end.day}"

        weeks_payload.append(
            {
                "week_number": iso_week,
                "week_label": f"W{iso_week:02d}",
                "date_range_label": range_label,
                "logged_days": len(week_logs),
                **rollup,
                "sparkline": sparkline,
                "days": days_payload,
            }
        )

    return Response(
        {
            "year": year,
            "month": month,
            "month_name": date_format(date(year, month, 1), "F Y"),
            "today": today.isoformat(),
            "weeks": weeks_payload,
        }
    )


# ==============================================================================
# PROJECTS & DEVLOG CHANGELOGS
# ==============================================================================


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def projects_list_create_view(request):
    if request.method == "GET":
        photos = ChangelogPhoto.objects.only("id", "changelog_id", "sort_order")
        projects = Project.objects.filter(user=request.user).prefetch_related(
            "changelogs", Prefetch("changelogs__photos", queryset=photos)
        )
        total_changelogs = ProjectChangelog.objects.filter(
            project__user=request.user,
            is_draft=False,
        ).count()
        return Response(
            {
                "total_projects": projects.count(),
                "total_changelogs": total_changelogs,
                "projects": ProjectSerializer(projects, many=True).data,
            }
        )

    serializer = ProjectSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    project = serializer.save(user=request.user)
    return Response(ProjectSerializer(project).data, status=status.HTTP_201_CREATED)


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def projects_order_view(request):
    """The user's own order of projects: their ids from the top. A project it does not name stays above, as a new one."""
    ids = request.data.get("ids")
    if not isinstance(ids, list) or not all(type(pk) is int for pk in ids):
        raise ValidationError({"detail": tr("The order must be a list of project ids.")})
    places = {pk: place for place, pk in enumerate(ids, start=1)}
    projects = list(Project.objects.filter(user=request.user))
    for project in projects:
        project.sort_order = places.get(project.pk, 0)
    # Moving a project is not work on it, so `updated_at` stays.
    Project.objects.bulk_update(projects, ["sort_order"])
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET", "PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def project_detail_view(request, pk: int):
    project = get_object_or_404(Project.objects.prefetch_related("changelogs"), pk=pk, user=request.user)
    if request.method == "GET":
        return Response(ProjectSerializer(project).data)
    if request.method == "DELETE":
        undo_token = keep_project(project)
        project.delete()
        return Response({"undo": undo_token})

    serializer = ProjectSerializer(project, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    renamed = any(
        field in serializer.validated_data and serializer.validated_data[field] != getattr(project, field)
        for field in ("name", "description")
    )
    serializer.save(**({"is_sample": False} if renamed else {}))
    return Response(ProjectSerializer(project).data)


# Words that may start a line; frontend/src/lib/changelogTags.ts knows the same ones.
TAG_WORDS = {
    **{tag: tag for tag in CHANGELOG_TAGS},
    "ДОДАНО": "ADDED",
    "КРАЩЕ": "IMPROVED",
    "ВИПРАВЛЕНО": "FIXED",
    "НОТАТКИ": "NOTES",
}


def _markdown_to_sections(text: str) -> list[dict[str, str]]:
    """Reads '- ADDED: text' lines; an untagged line counts as ADDED."""
    sections = []
    for line in text.splitlines():
        cleaned = line.strip(" -•*\t")
        if not cleaned or cleaned.startswith("#"):
            continue
        match = re.match(rf"({'|'.join(TAG_WORDS)})\b[\s:*—-]*(.*)", cleaned, flags=re.IGNORECASE)
        tag, body = (TAG_WORDS[match[1].upper()], match[2]) if match else ("ADDED", cleaned)
        if body:
            sections.append({"tag": tag, "text": body})
    return sections


def _clean_sections(raw: Any) -> list[dict[str, str]]:
    return [
        {"tag": s["tag"], "text": str(s.get("text", "")).strip()}
        for s in (raw if isinstance(raw, list) else [])
        if isinstance(s, dict)
        and s.get("tag") in CHANGELOG_TAGS
        and str(s.get("text", "")).strip()
    ]


def _claim_project(project: Project) -> None:
    """A sample project the user writes in is their own, and stays when the samples go."""
    if project.is_sample:
        project.is_sample = False
        project.save(update_fields=["is_sample"])


def _refresh_latest_version(project: Project) -> None:
    """The project shows the version of its newest published update."""
    latest = project.changelogs.filter(is_draft=False).order_by("-published_at", "-id").first()
    if latest:
        project.latest_version = latest.version_or_tag[:32]
    project.save(update_fields=["latest_version", "updated_at"])


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def project_changelogs_view(request, pk: int):
    project = get_object_or_404(Project, pk=pk, user=request.user)
    if request.method == "GET":
        qs = project.changelogs.all().order_by("-published_at", "-id")
        return Response({"changelogs": ProjectChangelogSerializer(qs, many=True).data})

    mode = request.data.get("authoring_mode", ProjectChangelog.AuthoringMode.AI_DUMP)
    if mode not in dict(ProjectChangelog.AuthoringMode.choices):
        mode = ProjectChangelog.AuthoringMode.AI_DUMP
    version_or_tag = str(request.data.get("version_or_tag", "")).strip() or ProjectSerializer(project).data["next_version_suggestion"]
    is_draft = bool(request.data.get("is_draft", False))
    published_at = _parse_iso_date(request.data.get("published_at"))
    photos = read_photos(request.data.get("photos"))
    sha = str(request.data.get("github_sha", ""))

    notice = source = ""
    if mode == ProjectChangelog.AuthoringMode.AI_DUMP:
        raw_input = str(request.data.get("raw_input", "")).strip()
        if not raw_input:
            return Response(
                {"detail": tr("Dump raw update notes before structuring into a changelog.")},
                status=status.HTTP_400_BAD_REQUEST,
            )
        structured = synthesize_project_changelog(request.user, project.name, raw_input, version_or_tag)
        notice, source = structured["notice"], structured["source"]
        title = str(request.data.get("title", "")).strip() or structured["title"]
        summary = str(request.data.get("summary", "")).strip() or structured["summary"]
        sections = _clean_sections(request.data.get("sections")) or structured["sections"]
        content_markdown = str(request.data.get("content_markdown", "")).strip() or structured["content_markdown"]
    else:
        raw_input = str(request.data.get("raw_input", "")).strip()
        title = str(request.data.get("title", "")).strip()
        summary = str(request.data.get("summary", "")).strip()
        content_markdown = str(request.data.get("content_markdown", "")).strip()
        sections = _clean_sections(request.data.get("sections"))
        if not title and not content_markdown and not sections:
            return Response(
                {"detail": tr("Provide a changelog title or patch notes.")},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not title:
            title = tr("Release {version}", version=version_or_tag)
        if not sections and content_markdown:
            sections = _markdown_to_sections(content_markdown)
    claim_answer(request)

    with transaction.atomic():
        changelog = ProjectChangelog.objects.create(
            project=project,
            version_or_tag=version_or_tag[:32],
            title=title[:200],
            summary=summary,
            raw_input=raw_input,
            content_markdown=content_markdown,
            sections=sections,
            authoring_mode=mode,
            synthesis_source=source,
            is_draft=is_draft,
            github_sha=sha if re.fullmatch(r"[0-9a-f]{40,64}", sha) else "",
            published_at=published_at,
        )
        save_photos(changelog, photos)
        mark_told(changelog, request.data.get("item_ids"))
        _claim_project(project)
        if not is_draft:
            _refresh_latest_version(project)

    project.refresh_from_db()
    return Response(
        {
            "changelog": ProjectChangelogSerializer(changelog).data,
            "project": ProjectSerializer(project).data,
            "notice": notice,
        },
        status=status.HTTP_201_CREATED,
    )


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def project_changelog_detail_view(request, pk: int, changelog_id: int):
    project = get_object_or_404(Project, pk=pk, user=request.user)
    changelog = get_object_or_404(ProjectChangelog, pk=changelog_id, project=project)

    if request.method == "DELETE":
        undo_token = keep_update(changelog)
        changelog.delete()
        _refresh_latest_version(project)
        return Response({"project": ProjectSerializer(project).data, "undo": undo_token})

    limits = {"version_or_tag": 32, "title": 200}
    for field in ("version_or_tag", "title", "summary", "raw_input", "content_markdown"):
        if field in request.data:
            value = str(request.data[field]).strip()
            if field in limits and not value:
                raise ValidationError({"detail": tr("An update needs a version and a title.")})
            setattr(changelog, field, value[: limits.get(field)])
    if "sections" in request.data and isinstance(request.data["sections"], list):
        changelog.sections = _clean_sections(request.data["sections"])
        changelog.content_markdown = sections_to_markdown(changelog.sections)
    elif "content_markdown" in request.data:
        changelog.sections = _markdown_to_sections(changelog.content_markdown)
    if "is_draft" in request.data:
        changelog.is_draft = bool(request.data["is_draft"])
    photos = read_photos(request.data["photos"]) if "photos" in request.data else None
    with transaction.atomic():
        changelog.save()
        if photos is not None:
            save_photos(changelog, photos)
        if set(request.data) - {"is_draft"}:
            _claim_project(project)
    _refresh_latest_version(project)

    return Response(
        {
            "changelog": ProjectChangelogSerializer(changelog).data,
            "project": ProjectSerializer(project).data,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def restructure_changelog_view(request, pk: int, changelog_id: int):
    """Another try for an update whose notes the AI could not structure. Without an answer it stays as it is."""
    project = get_object_or_404(Project, pk=pk, user=request.user)
    changelog = get_object_or_404(ProjectChangelog, pk=changelog_id, project=project)
    structured = None
    if changelog.raw_input and changelog.synthesis_source == BUILTIN:
        structured = synthesize_project_changelog(
            request.user, project.name, changelog.raw_input, changelog.version_or_tag
        )
    if structured and structured["source"] != BUILTIN:
        changelog.title = structured["title"][:200]
        changelog.summary = structured["summary"]
        changelog.sections = structured["sections"]
        changelog.content_markdown = structured["content_markdown"]
        changelog.synthesis_source = structured["source"]
        changelog.save()
    return Response(
        {
            "changelog": ProjectChangelogSerializer(changelog).data,
            "project": ProjectSerializer(project).data,
            "notice": structured["notice"] if structured else "",
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def stop_view(request):
    """Stops an AI request of this user, unless its answer is saved already."""
    return Response({"stopped": stop_request(request.user, request.data.get("request_id"))})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def undo_view(request):
    """Brings back a day, project or update that was deleted a moment ago."""
    try:
        restored = undo(request.user, str(request.data.get("token", "")))
    except UndoError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
    if restored["kind"] == "update":
        _refresh_latest_version(Project.objects.get(pk=restored["project_id"]))
    if restored["kind"] == "day" and request.user.auto_sync_calendar and request.user.google_calendar_connected:
        try:
            if restored["had_event"]:
                sync_daily_log(DailyLog.objects.select_related("user").get(pk=restored["id"]))
        except google.GoogleError:
            pass  # The day is back; its page offers to sync it.
        sync_outdated_events(request.user)
    return Response({key: restored[key] for key in ("kind", "id")})


# ==============================================================================
# SETTINGS & DEMO SEEDER
# ==============================================================================


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def settings_view(request):
    ensure_default_pillars(request.user)
    if request.method == "PATCH":
        serializer = SettingsUpdateSerializer(
            data=request.data,
            context={"user": request.user},
            partial=True,
        )
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data
        user = request.user
        previous_provider = user.llm_provider

        for field in (
            "first_name",
            "last_name",
            "email",
            "timezone_name",
            "language",
            "llm_provider",
            "llm_model",
            "article_tone",
            "auto_sync_calendar",
            "reminder_by_email",
            "github_token",
            "onboarding_completed",
        ):
            if field in v:
                setattr(user, field, v[field])
        if "language" in v:
            # The answer is already in the new language.
            translation.activate(v["language"])
        if "reminder_time" in v:
            user.reminder_time = v["reminder_time"]
            now = timezone.localtime()
            # A time that has already passed today starts tomorrow.
            is_past = v["reminder_time"] is not None and v["reminder_time"] <= now.time()
            user.reminded_on = now.date() if is_past else None

        if v.get("clear_api_key"):
            user.llm_api_key = ""
        elif "llm_api_key" in v and v["llm_api_key"].strip():
            user.llm_api_key = v["llm_api_key"].strip()
        elif user.llm_provider != previous_provider:
            # A key belongs to one provider and must never be sent to another.
            user.llm_api_key = ""

        user.save()

    pillars = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    logs_count = DailyLog.objects.filter(user=request.user).count()
    projects_count = Project.objects.filter(user=request.user).count()
    return Response(
        {
            "user": UserSerializer(request.user).data,
            "pillars": PillarSerializer(pillars, many=True).data,
            "stats": {
                "logs_count": logs_count,
                "projects_count": projects_count,
                "sample_logs_count": DailyLog.objects.filter(user=request.user, is_sample=True).count(),
                "sample_projects_count": Project.objects.filter(user=request.user, is_sample=True).count(),
            },
        }
    )


@api_view(["POST", "DELETE"])
@permission_classes([IsAuthenticated])
def load_demo_notebook_view(request):
    if request.method == "DELETE":
        return Response(remove_sample_notebook(request.user))
    counts = seed_sample_notebook(request.user)
    pillars = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    return Response(
        {
            **counts,
            "user": UserSerializer(request.user).data,
            "pillars": PillarSerializer(pillars, many=True).data,
        }
    )
