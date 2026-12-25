"""
Moves stored scores to the new scale (effort 1-5 = 1, 2, 3, 5, 8 points, more for long tasks) and
compares each day with the previous scored one. The formula is repeated here on purpose: a migration
must keep working when the app's own code changes.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import migrations

EFFORT_POINTS = {1: 1, 2: 2, 3: 3, 4: 5, 5: 8}


def round1(value):
    return float(Decimal(value).quantize(Decimal("0.1"), ROUND_HALF_UP))


def points(item):
    extra = max(0, (item.duration_mins or 0) - 120) // 30
    weight = item.pillar.weight if item.pillar else 1.0
    return round((EFFORT_POINTS[item.effort] + extra) * weight, 1)


def forwards(apps, schema_editor):
    DailyLog = apps.get_model("journal", "DailyLog")
    history = {}
    logs = []
    for log in DailyLog.objects.order_by("user_id", "date", "id").prefetch_related("items__pillar"):
        scored = history.setdefault(log.user_id, [])
        window = [score for _, score in scored[-7:]]
        log.total_score = round(sum(points(item) for item in log.items.all() if item.is_completed), 1)
        log.baseline_days = len(window)
        log.baseline_score = round1(sum(window) / 7) if len(window) == 7 else 0.0
        log.previous_date, log.previous_score = scored[-1] if scored else (None, None)
        log.delta_percent = None
        if log.day_type == "normal" and log.is_published and log.total_score > 0:
            if log.previous_score:
                change = (log.total_score - log.previous_score) / log.previous_score
                log.delta_percent = round1(change * 100)
            scored.append((log.date, log.total_score))
        log.synced_at = None  # its Google event still shows the old numbers
        logs.append(log)
    fields = [
        "total_score", "baseline_score", "baseline_days",
        "previous_score", "previous_date", "delta_percent", "synced_at",
    ]
    DailyLog.objects.bulk_update(logs, fields, batch_size=500)


class Migration(migrations.Migration):
    dependencies = [("journal", "0005_day_and_week_comparison")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
