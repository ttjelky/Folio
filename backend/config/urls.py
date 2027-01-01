import base64
import hashlib
import re
import time
from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.contrib import admin
from django.core.cache import cache
from django.core.management import call_command
from django.http import Http404, HttpResponse
from django.urls import include, path, re_path
from django.utils.csp import CSP
from django.utils.html import escape
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from accounts.crashes import crash_view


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


@lru_cache(maxsize=1)
def built_page() -> tuple[str, dict]:
    """index.html with the address of this site in it, and the policy that lets its own scripts run."""
    html = (Path(settings.FRONTEND_DIST) / "index.html").read_text(encoding="utf-8")
    html = html.replace("__FOLIO_URL__", escape(settings.FRONTEND_URL))
    hashes = [
        f"'sha256-{base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()}'"
        for script in re.findall(r"<script>(.*?)</script>", html, re.DOTALL)
    ]
    return html, {**getattr(settings, "SECURE_CSP", {}), "script-src": [CSP.SELF, *hashes]}


def interface(request):
    """The page of the interface, whatever its address: the router in the browser reads it."""
    html, policy = built_page()
    response = HttpResponse(html, headers={"Cache-Control": "no-cache"})
    response._csp_config = policy
    if request.path.startswith("/p/"):
        # A shared project is for whoever has the link, not for search engines.
        response["X-Robots-Tag"] = "noindex"
    return response


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health_check, name="health-check"),
    path("api/reminders/", reminders, name="reminders"),
    path("api/crash/", crash_view, name="crash"),
    path("api/auth/", include("accounts.urls")),
    path("api/", include("journal.urls")),
]

if settings.FRONTEND_DIST:
    # A missing file must stay missing, not turn into this page.
    urlpatterns.append(re_path(r"^(?!(?:api|admin|static|media|assets)(?:/|$))(?!.*\.[^/]*/?$)", interface))
