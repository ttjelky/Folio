import time
from pathlib import Path

from django.conf import settings
from django.contrib import admin
from django.core.cache import cache
from django.core.management import call_command
from django.http import Http404, HttpResponse
from django.urls import include, path, re_path
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(["GET"])
@permission_classes([AllowAny])
def health_check(request):
    return Response({"status": "ok", "service": "folio"})


@api_view(["GET"])
@permission_classes([AllowAny])
def reminders(request):
    """
    Sends the evening reminders that are due, for a hosting without a scheduler. Anyone may open it:
    a reminder goes out once a day anyway, and the database is asked at most once in half an hour,
    which also lets a free database sleep in between.
    """
    if not settings.REMINDERS_BY_PING:
        raise Http404
    key = f"reminders:{int(time.time() // (30 * 60))}"
    if cache.add(key, True, 60 * 60):
        try:
            call_command("send_reminders")
        except Exception:
            cache.delete(key)
            raise
    return Response({"status": "ok"})


def interface(request):
    """The page of the interface, whatever its address: the router in the browser reads it."""
    html = (Path(settings.FRONTEND_DIST) / "index.html").read_bytes()
    return HttpResponse(html, headers={"Cache-Control": "no-cache"})


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health_check, name="health-check"),
    path("api/reminders/", reminders, name="reminders"),
    path("api/auth/", include("accounts.urls")),
    path("api/", include("journal.urls")),
]

if settings.FRONTEND_DIST:
    # A missing file must stay missing, not turn into this page.
    urlpatterns.append(re_path(r"^(?!(?:api|admin|static|media|assets)(?:/|$))(?!.*\.[^/]*/?$)", interface))
