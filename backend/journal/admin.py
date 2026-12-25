from django.contrib import admin

from .models import ChecklistItem, DailyLog, Pillar, Project, ProjectChangelog


class ChecklistItemInline(admin.TabularInline):
    model = ChecklistItem
    extra = 0


@admin.register(Pillar)
class PillarAdmin(admin.ModelAdmin):
    list_display = ("name", "user", "weight", "theme", "sticker_slug", "is_active")
    list_filter = ("theme", "is_active")


@admin.register(DailyLog)
class DailyLogAdmin(admin.ModelAdmin):
    list_display = ("date", "user", "entry_number", "day_title", "day_type", "total_score", "previous_score", "delta_percent", "baseline_score")
    list_filter = ("day_type", "authoring_mode")
    inlines = [ChecklistItemInline]


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    list_display = ("name", "user", "status", "latest_version", "started_on")
    list_filter = ("status",)


@admin.register(ProjectChangelog)
class ProjectChangelogAdmin(admin.ModelAdmin):
    list_display = ("project", "version_or_tag", "title", "authoring_mode", "is_draft", "published_at")
    list_filter = ("authoring_mode", "is_draft")
