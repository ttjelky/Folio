from django.db import migrations, models


def replace_retired_model(apps, schema_editor):
    """Google shut gemini-2.5-flash down on 2026-12-01 and names this model as its replacement."""
    User = apps.get_model("accounts", "User")
    User.objects.filter(llm_model="gemini-2.5-flash").update(llm_model="gemini-3.5-flash-lite")


class Migration(migrations.Migration):
    dependencies = [("accounts", "0004_encrypt_existing_secrets")]

    operations = [
        migrations.AlterField(
            model_name="user",
            name="llm_model",
            field=models.CharField(default="gemini-3.5-flash-lite", max_length=80),
        ),
        migrations.RunPython(replace_retired_model, migrations.RunPython.noop),
    ]
