"""
Evening reminders as notifications (Web Push, RFC 8030 and 8292). The message itself is empty: the
browser writes the text (public/sw.js), so nothing about the user passes through the push services.
"""

from __future__ import annotations

import base64
import json
import time
import urllib.error
import urllib.request
from functools import lru_cache
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.conf import settings

# The address comes from the browser, so the server only ever writes to the real push services.
SERVICES = ("fcm.googleapis.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com")
P256_ORDER = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551


class DeviceGone(Exception):
    """The browser no longer wants notifications."""


def _encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


@lru_cache(maxsize=2)
def _key(secret: str) -> ec.EllipticCurvePrivateKey:
    """Made from SECRET_KEY, so that there is nothing more to set up."""
    raw = HKDF(hashes.SHA256(), 48, salt=None, info=b"folio web push").derive(secret.encode())
    return ec.derive_private_key(int.from_bytes(raw, "big") % (P256_ORDER - 1) + 1, ec.SECP256R1())


def public_key() -> str:
    point = _key(settings.SECRET_KEY).public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    return _encode(point)


def is_push_address(url: str) -> bool:
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    host = parts.hostname or ""
    known = any(host == name or (name[0] == "." and host.endswith(name)) for name in SERVICES)
    return parts.scheme == "https" and known and port in (None, 443) and "@" not in parts.netloc


def _authorization(endpoint: str) -> str:
    parts = urlsplit(endpoint)
    contact = settings.FRONTEND_URL if settings.FRONTEND_URL.startswith("https://") else "mailto:folio@example.com"
    claims = {"aud": f"{parts.scheme}://{parts.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": contact}
    signed = ".".join(
        _encode(json.dumps(part, separators=(",", ":")).encode()) for part in ({"typ": "JWT", "alg": "ES256"}, claims)
    )
    r, s = decode_dss_signature(_key(settings.SECRET_KEY).sign(signed.encode(), ec.ECDSA(hashes.SHA256())))
    return f"vapid t={signed}.{_encode(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}, k={public_key()}"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def send(endpoint: str) -> None:
    """Raises DeviceGone when the address is dead and OSError when the service could not take it now."""
    req = urllib.request.Request(
        endpoint,
        data=b"",
        method="POST",
        # Not later than in four hours: an evening reminder is of no use in the morning.
        headers={"Authorization": _authorization(endpoint), "TTL": "14400", "Urgency": "normal"},
    )
    try:
        urllib.request.build_opener(_NoRedirect).open(req, timeout=12).close()
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410):
            raise DeviceGone from exc
        raise
