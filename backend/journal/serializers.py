from __future__ import annotations

import re
from datetime import date

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework import serializers

from accounts.middleware import is_valid_timezone
from accounts.texts import LANGUAGES, short_date, tr
from journal.models import ChecklistItem, DailyLog, DayFile, DayNote, Pillar, Project, ProjectChangelog
from journal.services.github import read_repo
from journal.services.providers import LABELS
from journal.services.project_items import waiting_items
from journal.services.scoring import classify_pace, day_comparison, markdown_to_blocks
from journal.services.search import explain_match

User = get_user_model()


class PillarSerializer(serializers.ModelSerializer):
    role_label = serializers.ReadOnlyField()

    class Meta:
        model = Pillar
        fields = [
            "id",
            "name",
            "slug",
            "description",
            "weight",
            "theme",
            "sticker_slug",
            "sort_order",
            "is_active",
            "role_label",
        ]
        read_only_fields = ["id", "slug", "role_label"]

    def validate_weight(self, value: float) -> float:
        w = round(float(value), 1)
        if w < 1.0 or w > 2.5:
            raise serializers.ValidationError(tr("Weight multiplier must be between 1.0x and 2.5x."))
        return w


class ChecklistItemSerializer(serializers.ModelSerializer):
    pillar_id = serializers.PrimaryKeyRelatedField(
        queryset=Pillar.objects.all(),
        source="pillar",
        allow_null=True,
        required=False,
    )
    pillar_name = serializers.SerializerMethodField()
    pillar_theme = serializers.SerializerMethodField()
    pillar_weight = serializers.SerializerMethodField()
    points = serializers.SerializerMethodField()
    project_name = serializers.CharField(source="project.name", default=None, read_only=True)

    class Meta:
        model = ChecklistItem
        fields = [
            "id",
            "pillar_id",
            "pillar_name",
            "pillar_theme",
            "pillar_weight",
            "project_id",
            "project_name",
            "title",
            "effort",
            "duration_mins",
            "is_completed",
            "sort_order",
            "points",
        ]
        read_only_fields = ["id", "project_id", "pillar_name", "pillar_theme", "pillar_weight", "points"]

    def get_pillar_name(self, obj: ChecklistItem) -> str:
        return obj.pillar.name if obj.pillar else tr("General")

    def get_pillar_theme(self, obj: ChecklistItem) -> str:
        return obj.pillar.theme if obj.pillar else "eng"

    def get_pillar_weight(self, obj: ChecklistItem) -> float:
        return round(obj.pillar_weight, 1)

    def get_points(self, obj: ChecklistItem) -> float:
        return round(obj.points, 1)


class DayFileSerializer(serializers.ModelSerializer):
    class Meta:
        model = DayFile
        fields = ["id", "name", "is_photo", "size"]


class DailyLogSerializer(serializers.ModelSerializer):
    items = ChecklistItemSerializer(many=True, read_only=True)
    files = serializers.SerializerMethodField()
    word_count = serializers.ReadOnlyField()
    read_time_mins = serializers.ReadOnlyField()
    total_duration_mins = serializers.SerializerMethodField()
    comparison = serializers.SerializerMethodField()
    pace = serializers.SerializerMethodField()
    excerpt = serializers.SerializerMethodField()
    blocks = serializers.SerializerMethodField()
    pillars_used = serializers.SerializerMethodField()
    calendar_event_preview = serializers.SerializerMethodField()
    prev_entry = serializers.SerializerMethodField()
    next_entry = serializers.SerializerMethodField()

    class Meta:
        model = DailyLog
        fields = [
            "id",
            "date",
            "entry_number",
            "day_type",
            "authoring_mode",
            "synthesis_source",
            "raw_brain_dump",
            "day_title",
            "lead_subtitle",
            "article_markdown",
            "article_blocks",
            "blocks",
            "excerpt",
            "word_count",
            "read_time_mins",
            "total_duration_mins",
            "total_score",
            "baseline_score",
            "previous_score",
            "previous_date",
            "comparison",
            "pace",
            "is_published",
            "is_sample",
            "google_event_id",
            "synced_at",
            "calendar_event_preview",
            "pillars_used",
            "items",
            "files",
            "prev_entry",
            "next_entry",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "entry_number",
            "total_score",
            "baseline_score",
            "previous_score",
            "previous_date",
            "is_sample",
            "google_event_id",
            "synced_at",
            "created_at",
            "updated_at",
        ]

    def get_files(self, obj: DailyLog) -> list[dict]:
        # Only for a whole entry: the months of the calendar would ask once for every day.
        if not self.context.get("include_neighbors"):
            return []
        return DayFileSerializer(obj.files.defer("data"), many=True).data

    def get_total_duration_mins(self, obj: DailyLog) -> int:
        return sum((it.duration_mins or 0) for it in obj.items.all() if it.is_completed)

    def get_comparison(self, obj: DailyLog) -> dict | None:
        return day_comparison(obj)

    def get_pace(self, obj: DailyLog) -> dict:
        return classify_pace(obj)

    def get_blocks(self, obj: DailyLog) -> list[dict]:
        if obj.article_blocks:
            return obj.article_blocks
        return markdown_to_blocks(obj.article_markdown)

    def get_excerpt(self, obj: DailyLog) -> str:
        if obj.lead_subtitle.strip():
            return obj.lead_subtitle.strip()
        for b in self.get_blocks(obj):
            if b.get("type") == "paragraph" and b.get("text"):
                # Bold, italic and code marks belong to the article, not to a plain preview.
                text = re.sub(r"\[([^\]\n]+)\]\(https?://[^)\s]+\)", r"\1", str(b["text"]))
                text = re.sub(r"(\*\*|\*|`)(\S|\S.*?\S)\1", r"\2", text).strip()
                return text[:220] + ("…" if len(text) > 220 else "")
        plain = re.sub(r"[#>*`!\[\]\(\)]", "", obj.article_markdown or obj.raw_brain_dump).strip()
        return plain[:220] + ("…" if len(plain) > 220 else "")

    def get_pillars_used(self, obj: DailyLog) -> list[dict]:
        seen: set[int] = set()
        result: list[dict] = []
        for item in obj.items.all():
            if item.pillar and item.pillar.id not in seen:
                seen.add(item.pillar.id)
                result.append(
                    {
                        "id": item.pillar.id,
                        "name": item.pillar.name,
                        "weight": round(item.pillar.weight, 1),
                        "theme": item.pillar.theme,
                    }
                )
        return result

    def get_calendar_event_preview(self, obj: DailyLog) -> str:
        title = obj.day_title or tr("Evening Log")
        return f'{tr("Folio — Daily Log")} · {short_date(obj.date)} · "{title}"'

    def get_prev_entry(self, obj: DailyLog) -> dict | None:
        if not self.context.get("include_neighbors"):
            return None
        prev_log = (
            DailyLog.objects.filter(user=obj.user, date__lt=obj.date)
            .order_by("-date")
            .only("id", "date", "day_title")
            .first()
        )
        if not prev_log:
            return None
        return {
            "id": prev_log.id,
            "date": prev_log.date.isoformat(),
            "day_title": prev_log.day_title or tr("Untitled Entry"),
        }

    def get_next_entry(self, obj: DailyLog) -> dict | None:
        if not self.context.get("include_neighbors"):
            return None
        next_log = (
            DailyLog.objects.filter(user=obj.user, date__gt=obj.date)
            .order_by("date")
            .only("id", "date", "day_title")
            .first()
        )
        if not next_log:
            return None
        return {
            "id": next_log.id,
            "date": next_log.date.isoformat(),
            "day_title": next_log.day_title or tr("Untitled Entry"),
        }


HEAVY_FIELDS = {"files", "raw_brain_dump", "article_markdown", "article_blocks", "blocks", "prev_entry", "next_entry"}


class ArchiveLogSerializer(DailyLogSerializer):
    """A row of the Log: without the texts, which may carry whole photos."""

    found = serializers.SerializerMethodField()

    class Meta(DailyLogSerializer.Meta):
        fields = [*(name for name in DailyLogSerializer.Meta.fields if name not in HEAVY_FIELDS), "found"]

    def get_found(self, obj: DailyLog) -> dict | None:
        """The words around a match that the title and the excerpt do not show."""
        query = self.context.get("query")
        return explain_match(obj, query, self.get_excerpt(obj)) if query else None


class DayNoteSerializer(serializers.ModelSerializer):
    created_at = serializers.DateTimeField(format="%H:%M", read_only=True)

    class Meta:
        model = DayNote
        fields = ["id", "date", "text", "created_at"]


class ProjectChangelogSerializer(serializers.ModelSerializer):
    authoring_badge = serializers.SerializerMethodField()
    photos = serializers.SerializerMethodField()

    class Meta:
        model = ProjectChangelog
        fields = [
            "id",
            "project",
            "version_or_tag",
            "title",
            "summary",
            "raw_input",
            "content_markdown",
            "sections",
            "authoring_mode",
            "authoring_badge",
            "is_draft",
            "photos",
            "published_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "project", "authoring_badge", "created_at", "updated_at"]

    def get_photos(self, obj: ProjectChangelog) -> list[str]:
        # Only the ids: the pictures themselves stay in the database until a browser asks for one.
        if "photos" in getattr(obj, "_prefetched_objects_cache", {}):
            return [str(photo.pk) for photo in obj.photos.all()]
        return [str(pk) for pk in obj.photos.values_list("id", flat=True)]

    def get_authoring_badge(self, obj: ProjectChangelog) -> str:
        if obj.authoring_mode == ProjectChangelog.AuthoringMode.AI_DUMP:
            label = LABELS.get(obj.synthesis_source)
            return tr("Structured by {ai}", ai=label) if label else tr("Structured automatically")
        return tr("Written manually")


def bump_patch_version(version_str: str) -> str:
    """The next version in the user's own way of counting: v0.4.2 → v0.4.3, 2026.12 → 2026.13."""
    m = re.match(r"^(\D*(?:\d+\.)*)(\d+)(.*)$", (version_str or "").strip())
    if not m:
        return "v0.1.0"
    before, last, suffix = m.groups()
    return f"{before}{int(last) + 1:0{len(last)}d}{suffix}"[:32]


def humanize_days_ago(target_date: date | None) -> str:
    if not target_date:
        return tr("No updates")
    today = timezone.localdate()
    diff = (today - target_date).days
    if diff <= 0:
        return tr("Today")
    if diff == 1:
        return tr("Yesterday")
    if diff < 7:
        return tr("{n}d ago", n=diff)
    if diff < 30:
        return tr("{n}w ago", n=max(1, diff // 7))
    return short_date(target_date)


class ProjectSerializer(serializers.ModelSerializer):
    changelogs = serializers.SerializerMethodField()
    updates_count = serializers.SerializerMethodField()
    last_updated_label = serializers.SerializerMethodField()
    days_active = serializers.SerializerMethodField()
    next_version_suggestion = serializers.SerializerMethodField()
    waiting_items = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = [
            "id",
            "name",
            "slug",
            "monogram",
            "color_theme",
            "description",
            "status",
            "latest_version",
            "next_version_suggestion",
            "started_on",
            "github_repo",
            "is_sample",
            "share_token",
            "waiting_items",
            "days_active",
            "updates_count",
            "last_updated_label",
            "changelogs",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "slug",
            "is_sample",
            "share_token",
            "waiting_items",
            "next_version_suggestion",
            "days_active",
            "updates_count",
            "last_updated_label",
            "changelogs",
            "created_at",
            "updated_at",
        ]

    def validate_github_repo(self, value: str) -> str:
        return read_repo(value)

    def get_changelogs(self, obj: Project) -> list[dict]:
        return ProjectChangelogSerializer(self._updates(obj), many=True).data

    def _updates(self, obj: Project) -> list[ProjectChangelog]:
        """Newest first. Sorted here, so that updates loaded together with a list are not asked for again."""
        return sorted(obj.changelogs.all(), key=lambda update: (update.published_at, update.id), reverse=True)

    def get_waiting_items(self, obj: Project) -> list[dict]:
        return list(waiting_items(obj).values("id", "title"))

    def get_updates_count(self, obj: Project) -> int:
        return sum(not update.is_draft for update in obj.changelogs.all())

    def get_last_updated_label(self, obj: Project) -> str:
        latest = next((update for update in self._updates(obj) if not update.is_draft), None)
        return humanize_days_ago(latest.published_at if latest else obj.started_on)

    def get_days_active(self, obj: Project) -> int:
        return max(1, (timezone.localdate() - obj.started_on).days + 1)

    def get_next_version_suggestion(self, obj: Project) -> str:
        return bump_patch_version(obj.latest_version)


class PublicProjectSerializer(serializers.ModelSerializer):
    """What anyone with the link sees: no drafts, no raw notes, nothing about the owner."""

    changelogs = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = ["name", "monogram", "color_theme", "description", "latest_version", "changelogs"]

    def get_changelogs(self, obj: Project) -> list[dict]:
        shown = ("id", "version_or_tag", "title", "summary", "content_markdown", "sections", "photos", "published_at")
        updates = ProjectChangelogSerializer(obj.changelogs.filter(is_draft=False), many=True).data
        return [{field: update[field] for field in shown} for update in updates]


class SettingsUpdateSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    email = serializers.EmailField(max_length=254, required=False)
    timezone_name = serializers.CharField(max_length=64, required=False)
    language = serializers.ChoiceField(choices=LANGUAGES, required=False)
    llm_provider = serializers.ChoiceField(choices=User.LLMProvider.choices, required=False)
    llm_model = serializers.CharField(max_length=80, required=False)
    llm_api_key = serializers.CharField(max_length=255, required=False, allow_blank=True)
    clear_api_key = serializers.BooleanField(required=False, default=False)
    article_tone = serializers.ChoiceField(choices=User.ArticleTone.choices, required=False)
    auto_sync_calendar = serializers.BooleanField(required=False)
    reminder_by_email = serializers.BooleanField(required=False)
    github_token = serializers.CharField(max_length=255, required=False, allow_blank=True)
    onboarding_completed = serializers.BooleanField(required=False)
    reminder_time = serializers.TimeField(required=False, allow_null=True)

    def validate_email(self, value: str) -> str:
        normalized = value.strip().lower()
        user = self.context["user"]
        if User.objects.filter(email__iexact=normalized).exclude(pk=user.pk).exists():
            raise serializers.ValidationError(tr("Another account already uses this email."))
        return normalized

    def validate_timezone_name(self, value: str) -> str:
        if not is_valid_timezone(value):
            raise serializers.ValidationError(tr("Unknown time zone."))
        return value
