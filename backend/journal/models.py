import uuid

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone
from django.utils.text import slugify


class Pillar(models.Model):
    """User-defined focus area carrying a weight multiplier (1.0x–2.5x), glyph theme, and sticker."""

    class Theme(models.TextChoices):
        ENG = "eng", "Engineering Blue"
        STUDY = "study", "Study Rose"
        HEALTH = "health", "Health Mint"
        LAVENDER = "lavender", "Creative Lavender"
        SUN = "sun", "Warm Sun"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="pillars",
    )
    name = models.CharField(max_length=80)
    slug = models.SlugField(max_length=90)
    description = models.CharField(max_length=220, blank=True, default="")
    weight = models.FloatField(
        default=1.0,
        validators=[MinValueValidator(1.0), MaxValueValidator(2.5)],
    )
    theme = models.CharField(
        max_length=20,
        choices=Theme.choices,
        default=Theme.ENG,
    )
    sticker_slug = models.CharField(
        max_length=64,
        blank=True,
        default="pixel-cursor",
    )
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(
        default=True, help_text="Off for a removed pillar that past items still use."
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["sort_order", "id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "slug"], name="unique_user_pillar_slug"),
        ]

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.name) or "pillar"
            candidate = base
            idx = 2
            while (
                Pillar.objects.filter(user=self.user, slug=candidate)
                .exclude(pk=self.pk)
                .exists()
            ):
                candidate = f"{base}-{idx}"
                idx += 1
            self.slug = candidate
        self.weight = round(float(self.weight), 1)
        super().save(*args, **kwargs)

    @property
    def role_label(self) -> str:
        if self.weight >= 2.0:
            return f"Primary focus · {self.weight:.1f}x"
        if self.weight >= 1.5:
            return f"Core growth · {self.weight:.1f}x"
        return f"Daily foundation · {self.weight:.1f}x"

    def __str__(self) -> str:
        return f"{self.name} ({self.weight:.1f}x)"


class DailyLog(models.Model):
    """A daily retrospective entry containing raw brain-dump, synthesized article, checklist, and score."""

    class DayType(models.TextChoices):
        NORMAL = "normal", "Normal"
        REST = "rest", "Rest"
        SICK = "sick", "Sick"

    class AuthoringMode(models.TextChoices):
        AI_DUMP = "ai_dump", "AI Brain-Dump"
        MANUAL = "manual", "Manual Editor"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="daily_logs",
    )
    date = models.DateField(default=timezone.localdate)
    entry_number = models.PositiveIntegerField(default=1)
    day_type = models.CharField(
        max_length=16,
        choices=DayType.choices,
        default=DayType.NORMAL,
    )
    authoring_mode = models.CharField(
        max_length=16,
        choices=AuthoringMode.choices,
        default=AuthoringMode.AI_DUMP,
    )
    synthesis_source = models.CharField(
        max_length=24,
        blank=True,
        default="",
        help_text="What structured the text: an LLM provider, 'builtin' (rules, no AI), or blank for manual.",
    )
    raw_brain_dump = models.TextField(blank=True, default="")
    day_title = models.CharField(max_length=160, blank=True, default="")
    lead_subtitle = models.CharField(max_length=320, blank=True, default="")
    article_markdown = models.TextField(blank=True, default="")
    article_blocks = models.JSONField(default=list, blank=True)

    total_score = models.FloatField(default=0.0)
    baseline_score = models.FloatField(
        default=0.0, help_text="Usual level: the average of the 7 scored days before; 0 while there are fewer."
    )
    baseline_days = models.PositiveSmallIntegerField(default=0)
    previous_score = models.FloatField(null=True, blank=True)
    previous_date = models.DateField(null=True, blank=True)
    delta_percent = models.FloatField(
        null=True, blank=True, help_text="Change against the previous scored day; empty when there is none."
    )

    is_published = models.BooleanField(default=True)
    is_sample = models.BooleanField(default=False, help_text="Created by the sample notebook, not by the user.")
    before_regenerate = models.JSONField(
        null=True, blank=True, help_text="The article and items as they were, for Undo; gone with the next edit."
    )
    google_event_id = models.CharField(max_length=255, blank=True, default="")
    synced_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-date", "-id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "date"], name="unique_user_daily_log_date"),
        ]

    @property
    def word_count(self) -> int:
        source = self.raw_brain_dump.strip() or self.article_markdown.strip()
        if not source:
            return 0
        return len(source.split())

    @property
    def read_time_mins(self) -> int:
        words = len((self.article_markdown or self.raw_brain_dump or "").split())
        return max(1, round(words / 130) or 1)

    def __str__(self) -> str:
        return f"{self.user_id} · {self.date} · {self.day_title or 'Untitled'}"


# Harder work is worth more than the same number of small errands.
EFFORT_POINTS = {1: 1, 2: 2, 3: 3, 4: 5, 5: 8}
LONG_TASK_MINS = 120
EXTRA_POINT_MINS = 30


def item_points(effort: int, duration_mins: int | None, weight: float) -> float:
    """Points of one item. `frontend/src/lib/score.ts` repeats this for live previews."""
    extra = max(0, (duration_mins or 0) - LONG_TASK_MINS) // EXTRA_POINT_MINS
    return round((EFFORT_POINTS[effort] + extra) * weight, 1)


class ChecklistItem(models.Model):
    """Concrete accomplished item extracted from or added to a DailyLog."""

    daily_log = models.ForeignKey(
        DailyLog,
        on_delete=models.CASCADE,
        related_name="items",
    )
    pillar = models.ForeignKey(
        Pillar,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="checklist_items",
    )
    project = models.ForeignKey(
        "Project",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="done_items",
    )
    changelog = models.ForeignKey(
        "ProjectChangelog",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="done_items",
        help_text="The project update that already tells about this item.",
    )
    title = models.CharField(max_length=240)
    effort = models.PositiveSmallIntegerField(
        default=3,
        validators=[MinValueValidator(1), MaxValueValidator(5)],
    )
    duration_mins = models.PositiveIntegerField(null=True, blank=True)
    is_completed = models.BooleanField(default=True)
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_edited = models.BooleanField(
        default=False, help_text="Added or changed by the user, so rebuilding the day must keep it."
    )
    found_title = models.CharField(
        max_length=240, blank=True, default="", help_text="How Folio called the item before the user renamed it."
    )

    class Meta:
        ordering = ["sort_order", "id"]

    @property
    def pillar_weight(self) -> float:
        return float(self.pillar.weight) if self.pillar_id and self.pillar else 1.0

    @property
    def points(self) -> float:
        if not self.is_completed:
            return 0.0
        return item_points(self.effort, self.duration_mins, self.pillar_weight)

    def __str__(self) -> str:
        return f"{self.title} ({self.points:.1f} pts)"


class Project(models.Model):
    """Independent long-lived personal or work project tracked via devlog changelogs."""

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        PAUSED = "paused", "Paused"
        ARCHIVED = "archived", "Archived"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="projects",
    )
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=140)
    monogram = models.CharField(max_length=2, blank=True, default="")
    color_theme = models.CharField(max_length=24, default="lavender")
    description = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.ACTIVE,
    )
    latest_version = models.CharField(max_length=32, blank=True, default="v0.1.0")
    started_on = models.DateField(default=timezone.localdate)
    github_repo = models.CharField(max_length=140, blank=True, default="", help_text="owner/name")
    share_token = models.CharField(
        max_length=32,
        null=True,
        blank=True,
        unique=True,
        help_text="Secret part of the public page address; empty while the project is private.",
    )
    is_sample = models.BooleanField(default=False, help_text="Created by the sample notebook, not by the user.")
    sort_order = models.PositiveIntegerField(
        default=0, help_text="Place in the user's own order, from 1; 0 until they move something, and for a new project."
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "status", "-updated_at", "id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "slug"], name="unique_user_project_slug"),
        ]

    def save(self, *args, **kwargs):
        if not self.monogram and self.name:
            self.monogram = self.name.strip()[0].upper()
        if not self.slug:
            base = slugify(self.name) or "project"
            candidate = base
            idx = 2
            while (
                Project.objects.filter(user=self.user, slug=candidate)
                .exclude(pk=self.pk)
                .exists()
            ):
                candidate = f"{base}-{idx}"
                idx += 1
            self.slug = candidate
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.name


class ProjectChangelog(models.Model):
    """Patch-note / devlog update entry belonging to a Project."""

    class AuthoringMode(models.TextChoices):
        AI_DUMP = "ai_dump", "AI-structured"
        MANUAL = "manual", "Written manually"

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="changelogs",
    )
    version_or_tag = models.CharField(max_length=40, default="v0.1.0")
    title = models.CharField(max_length=200)
    summary = models.TextField(blank=True, default="")
    raw_input = models.TextField(blank=True, default="")
    content_markdown = models.TextField(blank=True, default="")
    sections = models.JSONField(default=list, blank=True)
    authoring_mode = models.CharField(
        max_length=16,
        choices=AuthoringMode.choices,
        default=AuthoringMode.AI_DUMP,
    )
    synthesis_source = models.CharField(
        max_length=24,
        blank=True,
        default="",
        help_text="What structured the text: an LLM provider, 'builtin' (rules, no AI), or blank for manual.",
    )
    is_draft = models.BooleanField(default=False)
    github_sha = models.CharField(
        max_length=64, blank=True, default="", help_text="The newest commit this update tells about."
    )
    published_at = models.DateField(default=timezone.localdate)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-published_at", "-id"]

    def __str__(self) -> str:
        return f"{self.project.name} · {self.version_or_tag} · {self.title}"


class ChangelogPhoto(models.Model):
    """A screenshot in a project update. Always a JPEG that the browser has already made smaller."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    changelog = models.ForeignKey(ProjectChangelog, on_delete=models.CASCADE, related_name="photos")
    data = models.BinaryField()
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order"]


class WeekReview(models.Model):
    """The AI's short text about one week. `facts` tells whether the week has changed since."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="week_reviews",
    )
    week_start = models.DateField(help_text="Monday")
    text = models.TextField()
    facts = models.CharField(max_length=64)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "week_start"], name="unique_user_week_review"),
        ]


class YearReview(models.Model):
    """The AI's short text about one finished year, kept until its days change."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="year_reviews")
    year = models.PositiveSmallIntegerField()
    text = models.TextField()
    facts = models.CharField(max_length=64)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "year"], name="unique_user_year_review")]


class DayNote(models.Model):
    """A quick line kept during the day. It is deleted once an entry has taken it in."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="day_notes")
    date = models.DateField(default=timezone.localdate)
    text = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["user", "date"])]


class DayFile(models.Model):
    """
    A photo or a file added on the Dump page. It waits for its day like a quick note, until an entry takes it in;
    from then on it belongs to the entry. Neither the AI nor the score knows about it.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="day_files")
    date = models.DateField(default=timezone.localdate)
    daily_log = models.ForeignKey(DailyLog, on_delete=models.CASCADE, null=True, blank=True, related_name="files")
    name = models.CharField(max_length=160)
    is_photo = models.BooleanField(default=False, help_text="A JPEG that the browser has already made smaller.")
    size = models.PositiveIntegerField()
    data = models.BinaryField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["user", "date"])]
