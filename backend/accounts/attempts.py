"""Slows down guessing passwords. Counted in Django's cache, so nothing is stored for good."""

from __future__ import annotations

import hashlib

from django.core.cache import cache
from rest_framework.exceptions import Throttled
from rest_framework.throttling import BaseThrottle

from .texts import tr

WINDOW_SECONDS = 15 * 60


class Attempts:
    """Attempts for one email: a few from one address, more from everywhere together."""

    def __init__(self, action: str, request, email: str, per_address: int, per_email: int | None):
        name = hashlib.sha256(email.strip().lower().encode()).hexdigest()
        address = BaseThrottle().get_ident(request)
        self._limits = {f"attempts:{action}:{name}:{address}": per_address}
        if per_email is not None:
            self._limits[f"attempts:{action}:{name}"] = per_email

    def check(self) -> None:
        if any(cache.get(key, 0) >= limit for key, limit in self._limits.items()):
            raise Throttled(detail=tr("Too many attempts. Try again in 15 minutes."))

    def add(self) -> None:
        for key in self._limits:
            if not cache.add(key, 1, WINDOW_SECONDS):
                try:
                    cache.incr(key)
                except ValueError:  # it ran out in between
                    cache.set(key, 1, WINDOW_SECONDS)

    def clear(self) -> None:
        cache.delete_many(list(self._limits))
