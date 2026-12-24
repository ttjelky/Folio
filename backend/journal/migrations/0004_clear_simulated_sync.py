"""
Calendar sync used to be simulated: event ids were invented and never reached Google.
Drops those ids, flags the sample notebook and moves stored scores to the 7-day baseline.
"""

from django.db import migrations
from django.db.models import Q

SAMPLE_PROJECTS = {
    "Folio": "Retrospective execution log and personal progress tracker — evening brain-dump",
    "Shader Sketchbook": "GLSL noise fields and tactile clay lighting studies.",
}


def forwards(apps, schema_editor):
    DailyLog = apps.get_model("journal", "DailyLog")
    Project = apps.get_model("journal", "Project")

    DailyLog.objects.filter(google_event_id__startswith="folio-demo-").update(is_sample=True)
    owners = DailyLog.objects.filter(is_sample=True).values("user_id")
    for name, description in SAMPLE_PROJECTS.items():
        # The seeder created all sample projects in one go, right next to each other.
        for project in Project.objects.filter(user__in=owners, name=name, description__startswith=description):
            Project.objects.filter(pk=project.pk).update(is_sample=True)
            if name == "Folio":
                Project.objects.filter(user=project.user_id, pk=project.pk + 1, name__startswith="NMT").update(
                    is_sample=True
                )

    DailyLog.objects.filter(
        Q(google_event_id__startswith="folio-demo-") | Q(google_event_id__startswith="folio-evt-")
    ).update(google_event_id="", synced_at=None)

    history = {}
    for log in DailyLog.objects.order_by("user_id", "date", "id"):
        scores = history.setdefault(log.user_id, [])
        window = scores[-7:]
        baseline = round(sum(window) / len(window), 1) if window else 0.0
        delta = 0.0
        if log.day_type == "normal" and baseline > 0:
            delta = round((log.total_score - baseline) / baseline * 100, 1)
        DailyLog.objects.filter(pk=log.pk).update(baseline_score=baseline, delta_percent=delta)
        if log.day_type == "normal" and log.is_published:
            scores.append(log.total_score)


class Migration(migrations.Migration):
    dependencies = [("journal", "0003_sample_flag")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
