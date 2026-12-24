from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Custom user model storing Folio profile, LLM preferences, and Google Calendar sync settings."""

    class LLMProvider(models.TextChoices):
        GEMINI = "gemini", "Google Gemini"
        OPENAI = "openai", "OpenAI"
        ANTHROPIC = "anthropic", "Anthropic Claude"
        LOCAL = "local", "Local / Built-in Structured Parser"

    class ArticleTone(models.TextChoices):
        EDITORIAL = "editorial", "Editorial Notebook"
        CONCISE = "concise", "Concise Field Notes"
        REFLECTIVE = "reflective", "Calm & Reflective"

    onboarding_completed = models.BooleanField(
        default=False,
        help_text="Whether the user has completed the initial Focus Pillars & Calendar onboarding.",
    )
    timezone_name = models.CharField(
        max_length=64,
        default="Europe/Kyiv",
    )
    llm_provider = models.CharField(
        max_length=24,
        choices=LLMProvider.choices,
        default=LLMProvider.GEMINI,
    )
    llm_model = models.CharField(
        max_length=80,
        default="gemini-2.5-flash",
    )
    llm_api_key = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text="Optional user-supplied API key for their chosen LLM provider.",
    )
    article_tone = models.CharField(
        max_length=24,
        choices=ArticleTone.choices,
        default=ArticleTone.EDITORIAL,
    )
    auto_sync_calendar = models.BooleanField(
        default=True,
        help_text="Default toggle state for syncing daily dumps to Google Calendar.",
    )
    google_calendar_id = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text="ID of the dedicated 'Folio — Daily Log' secondary Google Calendar.",
    )
    google_connected_email = models.CharField(
        max_length=254,
        blank=True,
        default="",
    )
    google_access_token = models.TextField(
        blank=True,
        default="",
    )
    google_refresh_token = models.TextField(
        blank=True,
        default="",
    )
