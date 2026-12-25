"""Looking back at the archive, taking it out of Folio, and showing a project to others."""

from __future__ import annotations

import secrets

from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from journal.models import ChangelogPhoto, Project
from journal.serializers import DailyLogSerializer, ProjectSerializer, PublicProjectSerializer
from journal.services.archive import ask_archive, build_export, find_memory
from journal.services.providers import ProviderError
from journal.services.weeks import describe_week, finished_week, write_week_text
from journal.views import _parse_iso_date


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


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def look_back_view(request):
    """What the Dump page offers to look back at today."""
    monday = finished_week(request.user)
    return Response(
        {
            "week_start": monday.isoformat() if monday else None,
            "memory": find_memory(request.user, timezone.localdate()),
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def ask_view(request):
    question = str(request.data.get("question", "")).strip()[:500]
    if not question:
        return Response({"detail": "Write a question first."}, status=status.HTTP_400_BAD_REQUEST)
    result = ask_archive(request.user, question, timezone.localdate())
    return Response({**result, "logs": DailyLogSerializer(result["logs"], many=True).data})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def export_view(request):
    response = HttpResponse(build_export(request.user), content_type="application/zip")
    response["Content-Disposition"] = f'attachment; filename="folio-{timezone.localdate().isoformat()}.zip"'
    response["Cache-Control"] = "no-store"
    return response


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
