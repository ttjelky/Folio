from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Custom user model storing the dedicated Google Calendar ID for Folio."""

    google_calendar_id = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text="ID of the dedicated 'Folio — Daily Log' secondary Google Calendar.",
    )
