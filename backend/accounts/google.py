"""Google OAuth 2.0 (authorization code flow) and an authorized JSON client."""

from __future__ import annotations

import base64
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta
from typing import Any

from django.conf import settings
from django.utils import timezone

from .texts import tr

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
# Only lets Folio touch calendars it created itself, never the user's own ones.
CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created"
SCOPES = f"openid email profile {CALENDAR_SCOPE}"


logger = logging.getLogger(__name__)


class GoogleError(Exception):
    """Something Google-related failed; the message is safe to show to the user."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def is_configured() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def build_auth_url(state: str, *, need_refresh_token: bool) -> str:
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": SCOPES,
        "state": state,
        "access_type": "offline",
        "include_granted_scopes": "true",
        # Google returns a refresh token only on the consent screen.
        "prompt": "consent" if need_refresh_token else "select_account",
    }
    return f"{AUTH_URL}?{urllib.parse.urlencode(params)}"


def _send(req: urllib.request.Request) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            body = resp.read()
    except urllib.error.HTTPError as exc:
        logger.warning("Google answered with error %s", exc.code)
        raise GoogleError(tr("Google Calendar rejected the request ({code}).", code=exc.code), exc.code) from exc
    except OSError as exc:
        logger.warning("Google could not be reached: %s", exc)
        raise GoogleError(tr("Google could not be reached. Try again in a moment.")) from exc
    try:
        return json.loads(body) if body else {}
    except json.JSONDecodeError as exc:
        raise GoogleError(tr("Google returned an unreadable response.")) from exc


def _post_form(url: str, data: dict[str, str]) -> dict[str, Any]:
    return _send(urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), method="POST"))


def exchange_code(code: str) -> dict[str, Any]:
    return _post_form(
        TOKEN_URL,
        {
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "redirect_uri": settings.GOOGLE_REDIRECT_URI,
            "grant_type": "authorization_code",
        },
    )


def read_id_token(id_token: str) -> dict[str, Any]:
    """
    Claims of an ID token received directly from Google's token endpoint over TLS, which is why
    its signature does not have to be checked again (OpenID Connect Core 3.1.3.7).
    """
    try:
        payload = id_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError) as exc:
        raise GoogleError("Google returned an unreadable identity.") from exc
    if claims.get("aud") != settings.GOOGLE_CLIENT_ID or not claims.get("sub"):
        raise GoogleError("Google returned an identity for another app.")
    return claims


def store_tokens(user, tokens: dict[str, Any]) -> None:
    user.google_access_token = tokens.get("access_token", "")
    user.google_token_expires_at = timezone.now() + timedelta(seconds=int(tokens.get("expires_in", 3600)) - 60)
    if tokens.get("refresh_token"):
        user.google_refresh_token = tokens["refresh_token"]
    user.save(update_fields=["google_access_token", "google_refresh_token", "google_token_expires_at"])


def clear_tokens(user) -> None:
    user.google_access_token = ""
    user.google_refresh_token = ""
    user.google_token_expires_at = None
    user.save(update_fields=["google_access_token", "google_refresh_token", "google_token_expires_at"])


def revoke(user) -> None:
    """Best effort: the local tokens are dropped by the caller either way."""
    if user.google_refresh_token:
        try:
            _post_form(REVOKE_URL, {"token": user.google_refresh_token})
        except GoogleError:
            pass


def _access_token(user) -> str:
    if user.google_access_token and user.google_token_expires_at and user.google_token_expires_at > timezone.now():
        return user.google_access_token
    if not user.google_refresh_token:
        raise GoogleError(tr("Google Calendar is not connected. Connect it in Settings."))
    try:
        tokens = _post_form(
            TOKEN_URL,
            {
                "refresh_token": user.google_refresh_token,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "grant_type": "refresh_token",
            },
        )
    except GoogleError as exc:
        if exc.status == 400:  # invalid_grant: access was revoked or has expired
            clear_tokens(user)
            raise GoogleError(tr("Google access has expired. Reconnect Google Calendar in Settings.")) from exc
        raise
    store_tokens(user, tokens)
    return user.google_access_token


def api_request(user, method: str, url: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    headers = {"Authorization": f"Bearer {_access_token(user)}"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    return _send(urllib.request.Request(url, data=data, headers=headers, method=method))
