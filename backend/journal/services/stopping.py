"""
The Stop button. The browser names every AI request that saves something; before saving, the request
claims that name, and so does Stop. Whoever is first wins, so a stopped request never changes a day,
and one that has already been saved is not reported as stopped.
"""

from __future__ import annotations

import re
from typing import Any

from django.core.cache import cache
from rest_framework.exceptions import APIException

from accounts.texts import tr

# Longer than any AI answer takes.
KEEP_SECONDS = 15 * 60


class Stopped(APIException):
    status_code = 409


def _claim(user, raw_id: Any, claimant: str) -> bool:
    name = str(raw_id or "")
    if not re.fullmatch(r"[\w-]{8,64}", name, flags=re.ASCII):
        return claimant == "answer"
    key = f"ai-request:{user.pk}:{name}"
    return cache.add(key, claimant, KEEP_SECONDS) or cache.get(key) == claimant


def stop_request(user, raw_id: Any) -> bool:
    """False when the answer has been saved already."""
    return _claim(user, raw_id, "stop")


def is_stopped(request) -> bool:
    """Asked while an answer is still being written, so that nobody waits for its end."""
    return cache.get(f"ai-request:{request.user.pk}:{request.data.get('request_id')}") == "stop"


def claim_answer(request) -> None:
    """Call it after the AI has answered and right before saving."""
    if not _claim(request.user, request.data.get("request_id"), "answer"):
        raise Stopped({"detail": tr("Stopped. Nothing was changed."), "code": "stopped"})
