"""Letters about the account itself, and the signed links in them."""

from __future__ import annotations

import logging

from django.conf import settings
from django.core import signing
from django.core.mail import send_mail
from django.utils import translation

from .texts import language_of, tr

logger = logging.getLogger(__name__)

SALT = "folio.confirm-email"
LINK_SECONDS = 3 * 24 * 60 * 60


def _send(to: str, subject: str, body: str) -> bool:
    try:
        send_mail(subject, body, None, [to])
    except OSError:
        logger.exception("An email about the account could not be sent.")
        return False
    return True


def send_confirmation(user, email: str) -> bool:
    """
    A link that proves the address. For another address than the account has, opening it also makes
    it the address of the account. The link names both, so an older one stops working.
    """
    token = signing.dumps({"user": user.pk, "from": user.email, "to": email}, salt=SALT)
    link = f"{settings.FRONTEND_URL}/confirm?token={token}"
    with translation.override(language_of(user)):
        return _send(
            email,
            tr("Confirm your email for Folio"),
            tr(
                "Confirm that this address is yours:\n{link}\n\n"
                "The link works for three days. If you did not ask for it, ignore this email.\n",
                link=link,
            ),
        )


def read_confirmation(token: str) -> dict | None:
    try:
        return signing.loads(token, salt=SALT, max_age=LINK_SECONDS)
    except signing.BadSignature:
        return None


def tell_old_address(user, old: str) -> None:
    """Whoever loses an account this way learns of it at the address they still have."""
    with translation.override(language_of(user)):
        _send(
            old,
            tr("The email of your Folio account has changed"),
            tr(
                "Your Folio account now belongs to {email}.\n\n"
                "If it was not you, write to the address at the end of this page:\n{link}\n",
                email=user.email,
                link=f"{settings.FRONTEND_URL}/privacy",
            ),
        )
