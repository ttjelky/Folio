from django.contrib.auth.models import AbstractUser
from django.db import models

from .fields import EncryptedTextField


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

    email_confirmed = models.BooleanField(
        default=False,
        help_text="Whether a link sent to this address was opened. Reminders go only to such an address.",
    )
    onboarding_completed = models.BooleanField(
        default=False,
        help_text="Whether the user has completed the initial Focus Pillars & Calendar onboarding.",
    )
    timezone_name = models.CharField(
        max_length=64,
        default="Europe/Kyiv",
    )
    language = models.CharField(
        max_length=2,
        blank=True,
        default="",
        choices=[("en", "English"), ("uk", "Українська")],
        help_text="Language of the interface and of emails; empty follows the browser.",
    )
    llm_provider = models.CharField(
        max_length=24,
        choices=LLMProvider.choices,
        default=LLMProvider.GEMINI,
    )
    llm_model = models.CharField(
        max_length=80,
        default="gemini-3.5-flash-lite",
    )
    llm_api_key = EncryptedTextField(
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
    reminder_time = models.TimeField(
        null=True,
        blank=True,
        help_text="When to send the evening email, in the user's time zone; empty means never.",
    )
    reminded_on = models.DateField(null=True, blank=True)
    reminder_by_email = models.BooleanField(default=True)
    github_token = EncryptedTextField(
        blank=True, default="", help_text="Only needed to read commits of private repositories."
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
    google_access_token = EncryptedTextField(
        blank=True,
        default="",
    )
    google_refresh_token = EncryptedTextField(
        blank=True,
        default="",
    )
    google_token_expires_at = models.DateTimeField(null=True, blank=True)
    google_sub = models.CharField(
        max_length=64,
        null=True,
        blank=True,
        unique=True,
        help_text="Stable Google account ID used for 'Continue with Google'.",
    )

    @property
    def google_calendar_connected(self) -> bool:
        return bool(self.google_calendar_id and self.google_refresh_token)


class PushDevice(models.Model):
    """A browser that gets the evening reminder as a notification."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="push_devices")
    endpoint = models.CharField(max_length=1000, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
