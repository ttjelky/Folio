"""Looking back at the archive, taking it out of Folio, and showing a project to others."""

from __future__ import annotations

import secrets
from datetime import date
from typing import Any

from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.http import content_disposition_header
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from accounts.texts import tr
from journal.models import ChangelogPhoto, DayFile, DayNote, Pillar, Project
from journal.serializers import (
    ArchiveLogSerializer,
    DayFileSerializer,
    DayNoteSerializer,
    PillarSerializer,
    ProjectSerializer,
    PublicProjectSerializer,
)
from journal.services.archive import ask_archive, find_memory, read_earlier
from journal.services.backup import MAX_FILE_BYTES, BackupError, build_export, read_backup
from journal.services.day_files import add_file, files_of
from journal.services.github import GitHubError, recent_commits
from journal.services.providers import ProviderError
from journal.services.scoring import ensure_default_pillars
from journal.services.search import find_anything
from journal.services.undo import keep_file
from journal.services.weeks import describe_week, finished_week, write_week_text
from journal.services.years import describe_year, finished_year, write_year_text
from journal.views import _parse_iso_date, describe_log


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def week_view(request, iso_date: str):
    """The week of this date. POST also asks the AI for its text."""
    day = _parse_iso_date(iso_date)
    notice = ""
    if request.method == "POST" and describe_week(request.user, day)["needs_text"]:
        try:
            write_week_text(request.user, day)
        except ProviderError as exc:
            notice = str(exc)
    return Response({**describe_week(request.user, day), "notice": notice})


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def year_view(request, year: int):
    """The year as a whole. POST also asks the AI for its text."""
    if not 2000 <= year <= 2200:
        raise Http404
    notice = ""
    if request.method == "POST" and describe_year(request.user, year)["needs_text"]:
        try:
            write_year_text(request.user, year)
        except ProviderError as exc:
            notice = str(exc)
    return Response({**describe_year(request.user, year), "notice": notice})


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def day_notes_view(request):
    """Quick lines kept during the day. Nothing reads them until the user makes an entry of them."""
    if request.method == "GET":
        day = _parse_iso_date(request.query_params.get("date"))
        notes = DayNote.objects.filter(user=request.user, date=day)
        return Response({"notes": DayNoteSerializer(notes, many=True).data})
    text = str(request.data.get("text", "")).strip()
    if not text:
        return Response({"detail": tr("Write something first.")}, status=status.HTTP_400_BAD_REQUEST)
    note = DayNote.objects.create(user=request.user, date=_parse_iso_date(request.data.get("date")), text=text)
    return Response(DayNoteSerializer(note).data, status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def day_note_view(request, pk: int):
    note = get_object_or_404(DayNote, pk=pk, user=request.user)
    if request.method == "PATCH":
        text = str(request.data.get("text", "")).strip()
        if not text:
            return Response({"detail": tr("Write something first.")}, status=status.HTTP_400_BAD_REQUEST)
        note.text = text
        note.save(update_fields=["text"])
        return Response(DayNoteSerializer(note).data)
    note.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def day_files_view(request):
    """POST /api/files/ — a photo or a file for a day. It waits there until an entry takes it in."""
    day = _parse_iso_date(request.data.get("date"))
    file = add_file(request.user, day, request.FILES.get("file"), request.data.get("is_photo") == "true")
    return Response(DayFileSerializer(file).data, status=status.HTTP_201_CREATED)


@api_view(["GET", "DELETE"])
@permission_classes([IsAuthenticated])
def day_file_view(request, file_id):
    file = get_object_or_404(DayFile, pk=file_id, user=request.user)
    if request.method == "DELETE":
        undo_token = keep_file(file)
        file.delete()
        return Response({"undo": undo_token})
    # Only a checked JPEG is shown by the browser; anything else is downloaded and never opened as a page of Folio.
    response = HttpResponse(
        bytes(file.data), content_type="image/jpeg" if file.is_photo else "application/octet-stream"
    )
    response["Content-Disposition"] = content_disposition_header(not file.is_photo, file.name)
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, max-age=86400"
    return response


def _look_back(user, today: date) -> dict[str, Any]:
    """What the Dump page offers to look back at today."""
    monday = finished_week(user)
    left = DayNote.objects.filter(user=user, date__lt=today).order_by("-date").first()
    files = DayFile.objects.filter(user=user, date__lt=today, daily_log=None).defer("data").order_by("-date").first()
    waiting = max((kept.date for kept in (left, files) if kept), default=None)
    return {
        # Quick notes or files of an earlier day that never became an entry.
        "notes_date": waiting.isoformat() if waiting else None,
        "year": finished_year(user),
        "week_start": monday.isoformat() if monday else None,
        "memory": find_memory(user, today),
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def dump_view(request, iso_date: str):
    """Everything the Dump page shows of one day, in one answer: on a small server five are much slower."""
    day = _parse_iso_date(iso_date)
    today = timezone.localdate()
    ensure_default_pillars(request.user)
    pillars = Pillar.objects.filter(user=request.user, is_active=True).order_by("sort_order", "id")
    notes = DayNote.objects.filter(user=request.user, date=day)
    return Response(
        {
            "log": describe_log(request.user, day),
            "pillars": PillarSerializer(pillars, many=True).data,
            "notes": DayNoteSerializer(notes, many=True).data,
            "files": DayFileSerializer(files_of(request.user, day).filter(daily_log=None), many=True).data,
            # Only what the item dialog needs to offer them.
            "projects": list(Project.objects.filter(user=request.user).values("id", "name", "status")),
            "look_back": _look_back(request.user, today) if day == today else None,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def ask_view(request):
    question = str(request.data.get("question", "")).strip()[:500]
    if not question:
        return Response({"detail": tr("Write a question first.")}, status=status.HTTP_400_BAD_REQUEST)
    earlier = read_earlier(request.data.get("earlier"))
    result = ask_archive(request.user, question, timezone.localdate(), earlier)
    return Response({**result, "logs": ArchiveLogSerializer(result["logs"], many=True).data})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def find_view(request):
    """GET /api/find/?q= — days and projects for the quick search (Ctrl/Cmd+K)."""
    return Response(find_anything(request.user, (request.query_params.get("q") or "").strip()[:200]))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def export_view(request):
    response = HttpResponse(build_export(request.user), content_type="application/zip")
    response["Content-Disposition"] = f'attachment; filename="folio-{timezone.localdate().isoformat()}.zip"'
    response["Cache-Control"] = "no-store"
    return response


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def import_view(request):
    """Adds what a downloaded copy holds and the account does not. Nothing here is ever replaced."""
    upload = request.FILES.get("file")
    if not upload or upload.size > MAX_FILE_BYTES:
        return Response(
            {"detail": tr("Choose the zip file that Folio gave you.")}, status=status.HTTP_400_BAD_REQUEST
        )
    try:
        return Response(read_backup(request.user, upload))
    except BackupError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def project_commits_view(request, pk: int):
    project = get_object_or_404(Project.objects.select_related("user"), pk=pk, user=request.user)
    if not project.github_repo:
        return Response({"detail": tr("Add a GitHub repository to this project first.")}, status=status.HTTP_409_CONFLICT)
    try:
        return Response({"commits": recent_commits(project)})
    except GitHubError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(["POST", "DELETE"])
@permission_classes([IsAuthenticated])
def project_share_view(request, pk: int):
    """Opens or closes the public page. A closed address never works again."""
    project = get_object_or_404(Project, pk=pk, user=request.user)
    if request.method == "DELETE":
        project.share_token = None
    elif not project.share_token:
        project.share_token = secrets.token_urlsafe(12)
    project.save(update_fields=["share_token"])
    return Response(ProjectSerializer(project).data)


@api_view(["GET"])
@permission_classes([AllowAny])
def public_project_view(request, token: str):
    project = get_object_or_404(Project, share_token=token)
    response = Response(PublicProjectSerializer(project).data)
    response["X-Robots-Tag"] = "noindex"
    response["Cache-Control"] = "no-store"
    return response


@api_view(["GET"])
@permission_classes([AllowAny])
def changelog_photo_view(request, photo_id):
    photo = get_object_or_404(ChangelogPhoto.objects.select_related("changelog__project"), pk=photo_id)
    changelog = photo.changelog
    is_public = changelog.project.share_token and not changelog.is_draft
    if not is_public and changelog.project.user_id != request.user.pk:
        raise Http404
    response = HttpResponse(bytes(photo.data), content_type="image/jpeg")
    response["Cache-Control"] = "private, max-age=86400"
    response["X-Robots-Tag"] = "noindex"
    return response
