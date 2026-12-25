from django.urls import path

from .more_views import (
    ask_view,
    changelog_photo_view,
    export_view,
    look_back_view,
    project_share_view,
    public_project_view,
    week_view,
)
from .views import (
    append_to_log_view,
    calendar_month_view,
    complete_onboarding_view,
    extract_items_preview_view,
    google_disconnect_calendar_view,
    load_demo_notebook_view,
    log_by_date_view,
    log_detail_view,
    log_item_detail_view,
    log_items_create_view,
    logs_list_create_view,
    parse_daily_dump_view,
    pillar_detail_view,
    pillars_bulk_update_view,
    pillars_list_create_view,
    polish_manual_article_view,
    project_changelog_detail_view,
    project_changelogs_view,
    project_detail_view,
    projects_list_create_view,
    regenerate_log_view,
    settings_view,
    sync_log_to_calendar_view,
)

urlpatterns = [
    # Onboarding & Focus Pillars
    path("pillars/", pillars_list_create_view, name="pillars-list"),
    path("pillars/bulk/", pillars_bulk_update_view, name="pillars-bulk"),
    path("pillars/<int:pk>/", pillar_detail_view, name="pillar-detail"),
    path("onboarding/complete/", complete_onboarding_view, name="onboarding-complete"),
    # Google Calendar
    path("google/disconnect/", google_disconnect_calendar_view, name="google-disconnect"),
    # Daily Logs & AI Synthesis
    path("logs/", logs_list_create_view, name="logs-list"),
    path("logs/parse/", parse_daily_dump_view, name="logs-parse"),
    path("logs/extract-items/", extract_items_preview_view, name="logs-extract-items"),
    path("logs/polish/", polish_manual_article_view, name="logs-polish"),
    path("logs/by-date/<str:iso_date>/", log_by_date_view, name="log-by-date"),
    path("logs/<int:pk>/", log_detail_view, name="log-detail"),
    path("logs/<int:pk>/append/", append_to_log_view, name="log-append"),
    path("logs/<int:pk>/regenerate/", regenerate_log_view, name="log-regenerate"),
    path("logs/<int:pk>/sync/", sync_log_to_calendar_view, name="log-sync"),
    path("logs/<int:pk>/items/", log_items_create_view, name="log-items-create"),
    path("logs/<int:pk>/items/<int:item_id>/", log_item_detail_view, name="log-item-detail"),
    # Looking back
    path("logs/ask/", ask_view, name="logs-ask"),
    path("look-back/", look_back_view, name="look-back"),
    path("weeks/<str:iso_date>/", week_view, name="week"),
    # Calendar
    path("calendar/", calendar_month_view, name="calendar-month"),
    # Projects & Devlogs
    path("projects/", projects_list_create_view, name="projects-list"),
    path("projects/<int:pk>/", project_detail_view, name="project-detail"),
    path("projects/<int:pk>/changelogs/", project_changelogs_view, name="project-changelogs"),
    path(
        "projects/<int:pk>/changelogs/<int:changelog_id>/",
        project_changelog_detail_view,
        name="project-changelog-detail",
    ),
    path("projects/<int:pk>/share/", project_share_view, name="project-share"),
    path("public/projects/<str:token>/", public_project_view, name="public-project"),
    path("photos/<uuid:photo_id>/", changelog_photo_view, name="changelog-photo"),
    # Settings
    path("settings/export/", export_view, name="settings-export"),
    path("settings/", settings_view, name="settings"),
    path("settings/load-demo/", load_demo_notebook_view, name="settings-load-demo"),
]
