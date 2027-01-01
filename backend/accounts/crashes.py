"""
Tells the owner of the server (`ERRORS_TO`) that something broke, on the server or in a browser. Only
names and places in the code are logged and sent: a message of an error may hold somebody's words.
"""

from __future__ import annotations

import logging
import re
import threading
import traceback

from django.conf import settings
from django.core.cache import cache
from django.core.mail import send_mail
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

logger = logging.getLogger("folio.crash")

QUIET_SECONDS = 60 * 60
REPORTS_PER_HOUR = 30
KIND = re.compile(r"[A-Za-z]{1,40}")
PLACE = re.compile(r"[\w-]{1,80}\.js:\d{1,7}:\d{1,7}")
PAGE = re.compile(r"/[a-z/]{0,40}")


@api_view(["POST"])
@permission_classes([AllowAny])
def crash_view(request):
    """A page of the interface broke. Anything that does not look like a name or a place is dropped."""
    key = "crashes:reports"
    if cache.add(key, 1, QUIET_SECONDS) or cache.incr(key) <= REPORTS_PER_HOUR:

        def read(name: str, pattern: re.Pattern) -> str:
            value = str(request.data.get(name, ""))
            return value if pattern.fullmatch(value) else "?"

        logger.error("The interface broke: %s at %s on %s", read("kind", KIND), read("place", PLACE), read("page", PAGE))
    return Response(status=status.HTTP_204_NO_CONTENT)


class MailCrashes(logging.Handler):
    """One email an hour about the same place. Answers such as 502 that a view chose itself are not crashes."""

    def emit(self, record: logging.LogRecord) -> None:
        if not settings.ERRORS_TO or not settings.EMAIL_AVAILABLE:
            return
        try:
            if record.exc_info and record.exc_info[0]:
                frames = traceback.extract_tb(record.exc_info[2])
                place = f"{frames[-1].filename}:{frames[-1].lineno}" if frames else "?"
                what = f"{record.exc_info[0].__name__} at {place}"
            elif record.name == logger.name:
                what = record.getMessage()
            else:
                return
            if cache.add(f"crashes:{hash(what)}", 1, QUIET_SECONDS):
                # The answer to the visitor does not wait for the letter.
                threading.Thread(target=self._send, args=(what,), daemon=True).start()
        except Exception:  # noqa: BLE001 - a broken alarm must not break anything else
            self.handleError(record)

    @staticmethod
    def _send(what: str) -> None:
        try:
            send_mail("Folio: something broke", f"{what}\n\nThe log of the server tells more.\n", None, [settings.ERRORS_TO])
        except OSError:
            logging.getLogger(__name__).warning("The email about a crash could not be sent.")
