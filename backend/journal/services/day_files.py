"""Photos and files of a day."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from rest_framework.exceptions import ValidationError

from accounts.texts import tr, tr_many
from journal.models import DailyLog, DayFile
from journal.services.photos import MAX_BYTES as MAX_PHOTO_BYTES

MAX_FILES = 8
MAX_FILE_BYTES = 10 * 1024 * 1024
JPEG_START = b"\xff\xd8\xff"


def clean_name(raw: Any) -> str:
    """Only the name itself, without a path and without letters that cannot be seen."""
    name = "".join(c for c in str(raw or "") if c.isprintable()).replace("\\", "/").rsplit("/", 1)[-1].strip()
    if len(name) <= 160:
        return name or "file"
    stem, dot, ending = name.rpartition(".")
    return f"{stem[: 159 - len(ending)]}.{ending}" if dot and len(ending) <= 12 else name[:160]


def files_of(user, day: date):
    """Without the bytes, which only the file itself needs."""
    return DayFile.objects.filter(user=user, date=day).defer("data")


def add_file(user, day: date, upload, is_photo: bool) -> DayFile:
    if files_of(user, day).count() >= MAX_FILES:
        raise ValidationError(
            {"detail": tr_many(MAX_FILES, "A day can have one file.", "A day can have up to {n} files.")}
        )
    if not upload or not upload.size:
        raise ValidationError({"detail": tr("This file is empty or could not be read.")})
    if upload.size > (MAX_PHOTO_BYTES if is_photo else MAX_FILE_BYTES):
        raise ValidationError({"detail": tr("This file is too large. A file can have up to 10 MB.")})
    data = upload.read()
    if is_photo and not data.startswith(JPEG_START):
        raise ValidationError({"detail": tr("This photo could not be read.")})
    return DayFile.objects.create(
        user=user, date=day, name=clean_name(upload.name), is_photo=is_photo, size=len(data), data=data
    )


def waiting_files(user, day: date, raw_ids: Any):
    """The files among these ids that no entry of this day has taken in yet."""
    ids = []
    for value in raw_ids if isinstance(raw_ids, list) else []:
        try:
            ids.append(uuid.UUID(str(value)))
        except ValueError:
            continue
    return DayFile.objects.filter(user=user, date=day, daily_log=None, id__in=ids)


def take_in(log: DailyLog, raw_ids: Any) -> int:
    """Gives the waiting files to the entry, in the transaction that saves it."""
    return waiting_files(log.user, log.date, raw_ids).update(daily_log=log)
