from __future__ import annotations

import calendar as pycalendar
from datetime import date, datetime, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.serializers import UserSerializer
from journal.models import ChecklistItem, DailyLog, Pillar, Project, ProjectChangelog
from journal.serializers import (
    ChecklistItemSerializer,
    DailyLogSerializer,
    PillarSerializer,
    ProjectChangelogSerializer,
    ProjectSerializer,
    SettingsUpdateSerializer,
)
from journal.services.demo import seed_sample_notebook
from journal.services.gcal import init_secondary_google_calendar, sync_daily_log_to_google_calendar
from journal.services.llm import synthesize_daily_dump, synthesize_project_changelog
from journal.services.scoring import (
    blocks_to_markdown,
    classify_pace,
    ensure_default_pillars,
    markdown_to_blocks,
    recalculate_user_logs,
)


def _parse_iso_date(raw: Any, fallback: date | None = None) -> date:
    if isinstance(raw, date):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            return datetime.strptime(raw.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            pass
    return fallback or timezone.localdate()


def _replace_log_items(user, daily_log: DailyLog, raw_items: list[dict[str, Any]]) -> None:
    pillars_by_id = {p.id: p for p in Pillar.objects.filter(user=user)}
    default_pillar = next(iter(pillars_by_id.values()), None)
    ChecklistItem.objects.filter(daily_log=daily_log).delete()
    for idx, spec in enumerate(raw_items[:12]):
        title = str(spec.get("title", "")).strip()
        if not title:
            continue
        raw_pid = spec.get("pillar_id")
        pillar = pillars_by_id.get(int(raw_pid)) if raw_pid in pillars_by_id or (isinstance(raw_pid, (int, str)) and str(raw_pid).isdigit() and int(raw_pid) in pillars_by_id) else default_pillar
        effort = max(1, min(5, int(spec.get("effort") or 3)))
        dur = spec.get("duration_mins")
        duration_mins = int(dur) if isinstance(dur, (int, float)) and dur > 0 else None
        is_completed = bool(spec.get("is_completed", True))
        ChecklistItem.objects.create(
            daily_log=daily_log,
            pillar=pillar,
            title=title[:240],
            effort=effort,
            duration_mins=duration_mins,
            is_completed=is_completed,
            sort_order=idx,
        )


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
            {"detail": "At least one Focus Pillar is required."},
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
            weight = max(1.0, min(2.5, round(float(raw.get("weight") or 1.0), 1)))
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

        Pillar.objects.filter(user=request.user).exclude(id__in=kept_ids).delete()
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
                {"detail": "Keep at least one active Focus Pillar."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pillar.delete()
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
def google_init_calendar_view(request):
    email = str(request.data.get("email", "")).strip() if isinstance(request.data, dict) else ""
    result = init_secondary_google_calendar(request.user, connected_email=email)
    return Response(
        {
            **result,
            "user": UserSerializer(request.user).data,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def google_disconnect_calendar_view(request):
    request.user.google_calendar_id = ""
    request.user.google_connected_email = ""
    request.user.google_access_token = ""
    request.user.google_refresh_token = ""
    request.user.save(
        update_fields=[
            "google_calendar_id",
            "google_connected_email",
            "google_access_token",
            "google_refresh_token",
        ]
    )
    return Response({"synced": False, "user": UserSerializer(request.user).data})


# ==============================================================================
# DAILY LOGS, AI SYNTHESIS, MANUAL EDITOR & CALENDAR SYNC
# ==============================================================================


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def parse_daily_dump_view(request):
    """
    POST /api/logs/parse/
    Transforms raw_brain_dump into day_title, article_markdown, article_blocks,
    extracted ChecklistItems, and deterministic rolling baseline score.
    """
    raw_dump = str(request.data.get("raw_brain_dump", "")).strip()
    if not raw_dump:
        return Response(
            {"detail": "Write a quick evening brain-dump before parsing."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    target_date = _parse_iso_date(request.data.get("date"))
    day_type = request.data.get("day_type", DailyLog.DayType.NORMAL)
    if day_type not in dict(DailyLog.DayType.choices):
        day_type = DailyLog.DayType.NORMAL

    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)

    synthesized = synthesize_daily_dump(request.user, raw_dump, pillars)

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
                "is_published": True,
            },
        )
        _replace_log_items(request.user, daily_log, synthesized["items"])
        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()

    serialized = DailyLogSerializer(
        daily_log,
        context={"include_neighbors": True},
    ).data
    return Response(
        {
            "log": serialized,
            "provider_used": synthesized.get("provider_used", "builtin_structured"),
        },
        status=status.HTTP_200_OK,
    )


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
                "pillar_name": p.name if p else "General",
                "pillar_theme": p.theme if p else "eng",
                "pillar_weight": weight,
                "title": item["title"],
                "effort": effort,
                "duration_mins": item.get("duration_mins"),
                "is_completed": True,
                "sort_order": idx,
                "points": round(effort * weight, 1),
            }
        )
    return Response(
        {
            "suggested_title": synthesized["day_title"],
            "items": preview_items,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def polish_manual_article_view(request):
    """Polish manual editor prose into clean editorial blocks via AI."""
    text = str(request.data.get("text", "")).strip()
    if not text:
        return Response({"detail": "Add some text to polish first."}, status=status.HTTP_400_BAD_REQUEST)
    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    synthesized = synthesize_daily_dump(request.user, text, pillars)
    return Response(
        {
            "day_title": synthesized["day_title"],
            "lead_subtitle": synthesized["lead_subtitle"],
            "article_blocks": synthesized["article_blocks"],
            "article_markdown": synthesized["article_markdown"],
        }
    )


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def logs_list_create_view(request):
    """
    GET /api/logs/ — Historical archive feed, KPI summary, and compounding trajectory series.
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

        day_title = str(request.data.get("day_title", "")).strip() or "Evening Entry"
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
                    "raw_brain_dump": raw_brain_dump or article_markdown,
                    "day_title": day_title[:160],
                    "lead_subtitle": lead_subtitle[:320],
                    "article_markdown": article_markdown,
                    "article_blocks": article_blocks,
                    "is_published": is_published,
                },
            )
            if isinstance(request.data.get("items"), list):
                _replace_log_items(request.user, daily_log, request.data["items"])
            recalculate_user_logs(request.user)
            daily_log.refresh_from_db()
            if sync_requested and is_published:
                sync_daily_log_to_google_calendar(daily_log)
                daily_log.refresh_from_db()

        return Response(
            DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
            status=status.HTTP_201_CREATED,
        )

    # GET archive + trajectory
    all_logs = list(
        DailyLog.objects.filter(user=request.user)
        .prefetch_related("items__pillar")
        .order_by("-date", "-id")
    )
    normal_logs = [lg for lg in all_logs if lg.day_type == DailyLog.DayType.NORMAL and lg.is_published]
    normal_days_count = len(normal_logs)
    recent_28 = [lg.total_score for lg in normal_logs[:28]]
    baseline_28d = round(sum(recent_28) / len(recent_28), 1) if recent_28 else 0.0

    # Timeframe filter for chart
    timeframe = (request.query_params.get("range") or "30d").lower()
    today = timezone.localdate()
    chronological = list(reversed(all_logs))
    if timeframe == "30d":
        cutoff = today - timedelta(days=30)
        chart_source = [lg for lg in chronological if lg.date >= cutoff]
    elif timeframe == "90d":
        cutoff = today - timedelta(days=90)
        chart_source = [lg for lg in chronological if lg.date >= cutoff]
    else:
        chart_source = chronological

    chart_points = [
        {
            "id": lg.id,
            "date": lg.date.isoformat(),
            "label": "Today" if lg.date == today else f"{lg.date.strftime('%b')} {lg.date.day}",
            "day_title": lg.day_title,
            "day_type": lg.day_type,
            "total_score": round(lg.total_score, 1),
            "baseline_score": round(lg.baseline_score if lg.baseline_score > 0 else baseline_28d, 1),
            "delta_percent": round(lg.delta_percent, 1),
        }
        for lg in chart_source
    ]

    # Search & Pillar filter for feed
    query = (request.query_params.get("q") or "").strip()
    pillar_filter = (request.query_params.get("pillar") or "").strip()

    filtered_qs = DailyLog.objects.filter(user=request.user).prefetch_related("items__pillar").order_by("-date", "-id")
    if query:
        filtered_qs = filtered_qs.filter(
            Q(day_title__icontains=query)
            | Q(lead_subtitle__icontains=query)
            | Q(article_markdown__icontains=query)
            | Q(raw_brain_dump__icontains=query)
            | Q(items__title__icontains=query)
        ).distinct()
    if pillar_filter and pillar_filter.lower() != "all":
        if pillar_filter.isdigit():
            filtered_qs = filtered_qs.filter(items__pillar_id=int(pillar_filter)).distinct()
        else:
            filtered_qs = filtered_qs.filter(items__pillar__slug=pillar_filter).distinct()

    serialized_logs = DailyLogSerializer(
        filtered_qs,
        many=True,
        context={"normal_days_count": normal_days_count},
    ).data

    first_date = chronological[0].date if chronological else None
    last_date = chronological[-1].date if chronological else None

    return Response(
        {
            "summary": {
                "total_dumps": len(all_logs),
                "normal_days_count": normal_days_count,
                "is_calibrating": normal_days_count < 14,
                "calibration_days": min(normal_days_count, 14),
                "baseline_28d": baseline_28d,
                "first_log_date": first_date.isoformat() if first_date else None,
                "last_log_date": last_date.isoformat() if last_date else None,
            },
            "chart_points": chart_points,
            "logs": serialized_logs,
        }
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def log_by_date_view(request, iso_date: str):
    target = _parse_iso_date(iso_date)
    log = (
        DailyLog.objects.filter(user=request.user, date=target)
        .prefetch_related("items__pillar")
        .first()
    )
    if not log:
        return Response({"exists": False, "date": target.isoformat(), "log": None})
    return Response(
        {
            "exists": True,
            "date": target.isoformat(),
            "log": DailyLogSerializer(log, context={"include_neighbors": True}).data,
        }
    )


@api_view(["GET", "PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def log_detail_view(request, pk: int):
    daily_log = get_object_or_404(
        DailyLog.objects.prefetch_related("items__pillar"),
        pk=pk,
        user=request.user,
    )
    if request.method == "GET":
        return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)

    if request.method == "DELETE":
        daily_log.delete()
        recalculate_user_logs(request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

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
    source_text = str(request.data.get("raw_brain_dump") or daily_log.raw_brain_dump or daily_log.article_markdown).strip()
    if not source_text:
        return Response({"detail": "Nothing to regenerate."}, status=status.HTTP_400_BAD_REQUEST)

    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    synthesized = synthesize_daily_dump(request.user, source_text, pillars)

    with transaction.atomic():
        daily_log.raw_brain_dump = source_text
        daily_log.day_title = synthesized["day_title"]
        daily_log.lead_subtitle = synthesized["lead_subtitle"]
        daily_log.article_markdown = synthesized["article_markdown"]
        daily_log.article_blocks = synthesized["article_blocks"]
        daily_log.save()
        _replace_log_items(request.user, daily_log, synthesized["items"])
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
    if not addition:
        return Response({"detail": "Write what you want to add first."}, status=status.HTTP_400_BAD_REQUEST)

    pillars = list(
        Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    ) or ensure_default_pillars(request.user)
    previous_text = (daily_log.raw_brain_dump or daily_log.article_markdown).strip()
    full_text = f"{previous_text}\n\n{addition}".strip()
    is_manual = daily_log.authoring_mode == DailyLog.AuthoringMode.MANUAL

    # LLM calls stay outside the transaction.
    added = synthesize_daily_dump(request.user, addition, pillars)
    rewritten = None if is_manual else synthesize_daily_dump(request.user, full_text, pillars)

    with transaction.atomic():
        daily_log.raw_brain_dump = full_text
        if rewritten:
            daily_log.day_title = rewritten["day_title"]
            daily_log.lead_subtitle = rewritten["lead_subtitle"]
            daily_log.article_markdown = rewritten["article_markdown"]
            daily_log.article_blocks = rewritten["article_blocks"]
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
        daily_log.save()

        existing = list(daily_log.items.all())
        known_titles = {item.title.casefold() for item in existing}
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
                sort_order=next_order,
            )
            next_order += 1

        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()

    return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def sync_log_to_calendar_view(request, pk: int):
    """POST /api/logs/<id>/sync/ — Saves optional inline edits and stamps/updates Google Calendar."""
    daily_log = get_object_or_404(
        DailyLog.objects.prefetch_related("items__pillar"),
        pk=pk,
        user=request.user,
    )
    if isinstance(request.data, dict) and request.data:
        with transaction.atomic():
            if "day_title" in request.data:
                daily_log.day_title = str(request.data["day_title"]).strip()[:160]
            if "article_markdown" in request.data:
                daily_log.article_markdown = str(request.data["article_markdown"])
                daily_log.article_blocks = markdown_to_blocks(daily_log.article_markdown)
            if "day_type" in request.data and request.data["day_type"] in dict(DailyLog.DayType.choices):
                daily_log.day_type = request.data["day_type"]
            daily_log.save()
            if isinstance(request.data.get("items"), list):
                _replace_log_items(request.user, daily_log, request.data["items"])
            recalculate_user_logs(request.user)
            daily_log.refresh_from_db()

    sync_info = sync_daily_log_to_google_calendar(daily_log)
    daily_log.refresh_from_db()
    request.user.refresh_from_db()
    return Response(
        {
            "sync": sync_info,
            "log": DailyLogSerializer(daily_log, context={"include_neighbors": True}).data,
            "user": UserSerializer(request.user).data,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def log_items_create_view(request, pk: int):
    daily_log = get_object_or_404(DailyLog, pk=pk, user=request.user)
    pillars = ensure_default_pillars(request.user)
    raw_pid = request.data.get("pillar_id")
    pillar = (
        Pillar.objects.filter(user=request.user, pk=raw_pid).first()
        if raw_pid
        else (pillars[0] if pillars else None)
    )
    title = str(request.data.get("title", "")).strip()
    if not title:
        return Response({"detail": "Item title is required."}, status=status.HTTP_400_BAD_REQUEST)
    effort = max(1, min(5, int(request.data.get("effort") or 3)))
    dur = request.data.get("duration_mins")
    duration_mins = int(dur) if isinstance(dur, (int, float, str)) and str(dur).isdigit() and int(dur) > 0 else None

    ChecklistItem.objects.create(
        daily_log=daily_log,
        pillar=pillar,
        title=title[:240],
        effort=effort,
        duration_mins=duration_mins,
        is_completed=True,
        sort_order=daily_log.items.count(),
    )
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

    if request.method == "DELETE":
        item.delete()
        recalculate_user_logs(request.user)
        daily_log.refresh_from_db()
        return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)

    if "title" in request.data:
        cleaned = str(request.data["title"]).strip()
        if cleaned:
            item.title = cleaned[:240]
    if "effort" in request.data:
        item.effort = max(1, min(5, int(request.data["effort"])))
    if "duration_mins" in request.data:
        dur = request.data["duration_mins"]
        item.duration_mins = int(dur) if dur not in (None, "") and int(dur) > 0 else None
    if "is_completed" in request.data:
        item.is_completed = bool(request.data["is_completed"])
    if "pillar_id" in request.data:
        pid = request.data["pillar_id"]
        item.pillar = Pillar.objects.filter(user=request.user, pk=pid).first() if pid else None

    item.save()
    recalculate_user_logs(request.user)
    daily_log.refresh_from_db()
    return Response(DailyLogSerializer(daily_log, context={"include_neighbors": True}).data)


# ==============================================================================
# CALENDAR MONTH GRID & WEEKLY ROLLUPS
# ==============================================================================


def _heatmap_level(log: DailyLog | None) -> str:
    if not log:
        return "empty"
    if log.day_type in (DailyLog.DayType.REST, DailyLog.DayType.SICK):
        return "rest"
    if log.baseline_score > 0:
        if log.delta_percent >= 8.0:
            return "high"
        if log.delta_percent >= -2.0:
            return "med"
        if log.delta_percent >= -12.0:
            return "soft"
        return "lighter"
    if log.total_score >= 15.0:
        return "high"
    if log.total_score >= 10.0:
        return "med"
    return "soft"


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
        if month < 1 or month > 12:
            month = today.month
    except ValueError:
        year, month = today.year, today.month

    cal = pycalendar.Calendar(firstweekday=0)  # Monday = 0
    month_weeks: list[list[date]] = cal.monthdatescalendar(year, month)
    grid_start = month_weeks[0][0]
    grid_end = month_weeks[-1][-1]

    logs_in_range = (
        DailyLog.objects.filter(user=request.user, date__gte=grid_start, date__lte=grid_end)
        .prefetch_related("items__pillar")
    )
    logs_by_date: dict[date, DailyLog] = {lg.date: lg for lg in logs_in_range}

    normal_logs = list(
        DailyLog.objects.filter(
            user=request.user,
            day_type=DailyLog.DayType.NORMAL,
            is_published=True,
        )
        .order_by("-date")
        .values_list("total_score", flat=True)[:28]
    )
    normal_days_count = DailyLog.objects.filter(
        user=request.user,
        day_type=DailyLog.DayType.NORMAL,
        is_published=True,
    ).count()
    baseline_28d = round(sum(normal_logs) / len(normal_logs), 1) if normal_logs else 0.0

    weeks_payload: list[dict[str, Any]] = []
    for week_dates in month_weeks:
        iso_week = week_dates[3].isocalendar()[1]  # Thursday anchors ISO week number
        week_logs = [logs_by_date[d] for d in week_dates if d in logs_by_date]
        scored_logs = [lg for lg in week_logs if lg.total_score > 0]
        total_week_pts = round(sum(lg.total_score for lg in scored_logs), 1)
        avg_week_pts = round(total_week_pts / len(scored_logs), 1) if scored_logs else 0.0

        max_bar_score = max([lg.total_score for lg in week_logs] + [baseline_28d or 16.0, 1.0])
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
                pace = classify_pace(
                    lg.total_score,
                    lg.baseline_score,
                    lg.delta_percent,
                    lg.day_type,
                    normal_days_count,
                )
                serialized = DailyLogSerializer(
                    lg,
                    context={"normal_days_count": normal_days_count},
                ).data
                log_data = {
                    "id": lg.id,
                    "entry_number": lg.entry_number,
                    "day_title": lg.day_title or "Evening Entry",
                    "day_type": lg.day_type,
                    "total_score": round(lg.total_score, 1),
                    "baseline_score": round(lg.baseline_score, 1),
                    "delta_percent": round(lg.delta_percent, 1),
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
                    "heatmap": _heatmap_level(lg),
                    "log": log_data,
                }
            )

        w_start, w_end = week_dates[0], week_dates[-1]
        if w_start.month == w_end.month:
            range_label = f"{w_start.strftime('%b')} {w_start.day} – {w_end.day}"
        else:
            range_label = f"{w_start.strftime('%b')} {w_start.day} – {w_end.strftime('%b')} {w_end.day}"

        weeks_payload.append(
            {
                "week_number": iso_week,
                "week_label": f"W{iso_week:02d}",
                "date_range_label": range_label,
                "logged_days": len(week_logs),
                "total_pts": total_week_pts,
                "avg_pts_per_day": avg_week_pts,
                "baseline_28d": baseline_28d,
                "sparkline": sparkline,
                "days": days_payload,
            }
        )

    return Response(
        {
            "year": year,
            "month": month,
            "month_name": date(year, month, 1).strftime("%B %Y"),
            "today": today.isoformat(),
            "google_calendar_synced": bool(request.user.google_calendar_id),
            "google_calendar_id": request.user.google_calendar_id,
            "baseline_28d": baseline_28d,
            "normal_days_count": normal_days_count,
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
        projects = Project.objects.filter(user=request.user).prefetch_related("changelogs")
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


@api_view(["GET", "PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def project_detail_view(request, pk: int):
    project = get_object_or_404(Project.objects.prefetch_related("changelogs"), pk=pk, user=request.user)
    if request.method == "GET":
        return Response(ProjectSerializer(project).data)
    if request.method == "DELETE":
        project.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    serializer = ProjectSerializer(project, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(ProjectSerializer(project).data)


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

    if mode == ProjectChangelog.AuthoringMode.AI_DUMP:
        raw_input = str(request.data.get("raw_input", "")).strip()
        if not raw_input:
            return Response(
                {"detail": "Dump raw update notes before structuring into a changelog."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        structured = synthesize_project_changelog(request.user, project.name, raw_input, version_or_tag)
        title = str(request.data.get("title", "")).strip() or structured["title"]
        summary = str(request.data.get("summary", "")).strip() or structured["summary"]
        sections = request.data.get("sections") if isinstance(request.data.get("sections"), list) and request.data.get("sections") else structured["sections"]
        content_markdown = str(request.data.get("content_markdown", "")).strip() or structured["content_markdown"]
    else:
        raw_input = str(request.data.get("raw_input", "")).strip()
        title = str(request.data.get("title", "")).strip()
        summary = str(request.data.get("summary", "")).strip()
        content_markdown = str(request.data.get("content_markdown", "")).strip()
        sections = request.data.get("sections") if isinstance(request.data.get("sections"), list) else []
        if not title and not content_markdown and not sections:
            return Response(
                {"detail": "Provide a changelog title or patch notes."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not title:
            title = f"Release {version_or_tag}"
        if not sections and content_markdown:
            for line in content_markdown.splitlines():
                cleaned = line.strip(" -•*\t")
                if not cleaned or cleaned.startswith("#"):
                    continue
                tag = "ADDED"
                for candidate in ("ADDED", "IMPROVED", "FIXED", "NOTES"):
                    if cleaned.upper().startswith(candidate):
                        tag = candidate
                        cleaned = cleaned[len(candidate):].lstrip(" :—-")
                        break
                if cleaned:
                    sections.append({"tag": tag, "text": cleaned})

    changelog = ProjectChangelog.objects.create(
        project=project,
        version_or_tag=version_or_tag[:40],
        title=title[:200],
        summary=summary,
        raw_input=raw_input,
        content_markdown=content_markdown,
        sections=sections,
        authoring_mode=mode,
        is_draft=is_draft,
        published_at=published_at,
    )

    if not is_draft:
        project.latest_version = changelog.version_or_tag
        project.save(update_fields=["latest_version", "updated_at"])

    project.refresh_from_db()
    return Response(
        {
            "changelog": ProjectChangelogSerializer(changelog).data,
            "project": ProjectSerializer(project).data,
        },
        status=status.HTTP_201_CREATED,
    )


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def project_changelog_detail_view(request, pk: int, changelog_id: int):
    project = get_object_or_404(Project, pk=pk, user=request.user)
    changelog = get_object_or_404(ProjectChangelog, pk=changelog_id, project=project)

    if request.method == "DELETE":
        changelog.delete()
        return Response(ProjectSerializer(project).data)

    for field in ("version_or_tag", "title", "summary", "raw_input", "content_markdown"):
        if field in request.data:
            setattr(changelog, field, str(request.data[field]).strip())
    if "sections" in request.data and isinstance(request.data["sections"], list):
        changelog.sections = request.data["sections"]
    if "is_draft" in request.data:
        changelog.is_draft = bool(request.data["is_draft"])
    changelog.save()

    if not changelog.is_draft:
        project.latest_version = changelog.version_or_tag
        project.save(update_fields=["latest_version", "updated_at"])

    return Response(
        {
            "changelog": ProjectChangelogSerializer(changelog).data,
            "project": ProjectSerializer(project).data,
        }
    )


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

        for field in (
            "first_name",
            "last_name",
            "email",
            "timezone_name",
            "llm_provider",
            "llm_model",
            "article_tone",
            "auto_sync_calendar",
            "onboarding_completed",
        ):
            if field in v:
                setattr(user, field, v[field])

        if v.get("clear_api_key"):
            user.llm_api_key = ""
        elif "llm_api_key" in v and v["llm_api_key"].strip():
            user.llm_api_key = v["llm_api_key"].strip()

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
            },
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def load_demo_notebook_view(request):
    counts = seed_sample_notebook(request.user)
    pillars = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    return Response(
        {
            **counts,
            "user": UserSerializer(request.user).data,
            "pillars": PillarSerializer(pillars, many=True).data,
        }
    )
