from pathlib import Path

from django.conf import settings
from django.contrib import admin
from django.http import HttpResponse
from django.urls import include, path, re_path
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(["GET"])
@permission_classes([AllowAny])
def health_check(request):
    return Response({"status": "ok", "service": "folio"})


def interface(request):
    """The page of the interface, whatever its address: the router in the browser reads it."""
    html = (Path(settings.FRONTEND_DIST) / "index.html").read_bytes()
    return HttpResponse(html, headers={"Cache-Control": "no-cache"})


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health_check, name="health-check"),
    path("api/auth/", include("accounts.urls")),
    path("api/", include("journal.urls")),
]

if settings.FRONTEND_DIST:
    # A missing file must stay missing, not turn into this page.
    urlpatterns.append(re_path(r"^(?!(?:api|admin|static|media|assets)(?:/|$))(?!.*\.[^/]*/?$)", interface))
