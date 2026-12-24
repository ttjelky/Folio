"""Encrypts secrets saved as plain text and drops calendar ids that never existed in Google."""

from django.db import migrations
from django.db.models import Q


def forwards(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    for user in User.objects.exclude(
        Q(llm_api_key="") & Q(google_access_token="") & Q(google_refresh_token="")
    ):
        # Reading accepts plain text, writing always encrypts.
        user.save(update_fields=["llm_api_key", "google_access_token", "google_refresh_token"])
    User.objects.filter(google_calendar_id__endswith=".local").update(
        google_calendar_id="", google_connected_email=""
    )


class Migration(migrations.Migration):
    dependencies = [("accounts", "0003_encrypt_secrets_and_google_identity")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
