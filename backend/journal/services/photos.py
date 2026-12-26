"""Screenshots of project updates."""

from __future__ import annotations

import base64
import binascii
import uuid
from typing import Any

from rest_framework.exceptions import ValidationError

from accounts.texts import tr, tr_many
from journal.models import ChangelogPhoto, ProjectChangelog

MAX_PHOTOS = 4
MAX_BYTES = 3 * 1024 * 1024
PREFIX = "data:image/jpeg;base64,"


def read_photos(raw: Any) -> list[bytes | uuid.UUID]:
    """New photos come as JPEG data URLs, ones that stay as their ids."""
    if not isinstance(raw, list):
        return []
    if len(raw) > MAX_PHOTOS:
        raise ValidationError({"detail": tr_many(MAX_PHOTOS, "An update can have one photo.", "An update can have up to {n} photos.")})
    photos: list[bytes | uuid.UUID] = []
    for value in raw:
        value = str(value)
        try:
            if not value.startswith(PREFIX):
                photos.append(uuid.UUID(value))
                continue
            data = base64.b64decode(value.removeprefix(PREFIX), validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValidationError({"detail": tr("This photo could not be read.")}) from exc
        if not data.startswith(b"\xff\xd8\xff") or len(data) > MAX_BYTES:
            raise ValidationError({"detail": tr("This photo could not be read or is too large.")})
        photos.append(data)
    return photos


def save_photos(changelog: ProjectChangelog, photos: list[bytes | uuid.UUID]) -> None:
    """The update has exactly these photos afterwards, in this order."""
    changelog.photos.exclude(id__in=[p for p in photos if isinstance(p, uuid.UUID)]).delete()
    for order, photo in enumerate(photos):
        if isinstance(photo, uuid.UUID):
            changelog.photos.filter(id=photo).update(sort_order=order)
        else:
            ChangelogPhoto.objects.create(changelog=changelog, data=photo, sort_order=order)
