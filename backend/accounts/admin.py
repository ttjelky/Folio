from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import User


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    fieldsets = BaseUserAdmin.fieldsets + (
        ("Folio Integrations", {"fields": ("timezone_name", "llm_provider", "llm_model", "google_connected_email", "google_calendar_id")}),
    )
