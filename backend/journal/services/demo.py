from __future__ import annotations

from datetime import date, timedelta

from django.utils import timezone

from journal.models import ChecklistItem, DailyLog, Pillar, Project, ProjectChangelog
from journal.services.scoring import blocks_to_markdown, ensure_default_pillars, recalculate_user_logs


def seed_sample_notebook(user) -> dict[str, int]:
    """
    Populate a rich, realistic Folio notebook matching the Figma showcase data
    (December 2026 logs, baseline history, inline photo blocks, and 3 devlog projects)
    when requested by the user.
    """
    pillars = ensure_default_pillars(user)
    by_theme = {p.theme: p for p in pillars}
    eng = by_theme.get(Pillar.Theme.ENG, pillars[0])
    study = by_theme.get(Pillar.Theme.STUDY, pillars[min(1, len(pillars) - 1)])
    health = by_theme.get(Pillar.Theme.HEALTH, pillars[min(2, len(pillars) - 1)])

    today = timezone.localdate()
    # Anchor the showcase month to the current month (e.g. Dec 2026) up to today
    anchor = today

    historical_specs = [
        (-29, "Project Skeleton", "normal", [("Initialized Django 6 + Vite 8 monorepo", eng, 4, 80), ("Reviewed linear algebra set", study, 3, 50)]),
        (-27, "Auth Session Flow", "normal", [("Built session + CSRF auth endpoints", eng, 4, 85), ("Evening 4km run", health, 3, 25)]),
        (-25, "Trigonometry Block", "normal", [("Solved 28 trigonometry identities", study, 4, 70), ("Mobility & stretching", health, 2, 20)]),
        (-23, "Pillar Weights Schema", "normal", [("Designed Focus Pillar multiplier tables", eng, 4, 75), ("Read 2 systems chapters", study, 3, 45)]),
        (-21, "Quiet Sunday Walk", "rest", [("Long park walk without screens", health, 2, 45)]),
        (-19, "Typography Tokens", "normal", [("Configured Newsreader + DM Sans + JetBrains Mono", eng, 3, 60), ("Calculus derivatives drill", study, 4, 65)]),
        (-17, "Postgres Migrations", "normal", [("Verified zero-drift migration checks", eng, 4, 70), ("Evening run 5km", health, 3, 30)]),
        (-15, "Stereometry Sketches", "normal", [("Hand-drew 14 stereometry cross-sections", study, 4, 75), ("Core workout", health, 3, 35)]),
        (-13, "Landing Chapters", "normal", [("Shipped editorial landing chapters 01–04", eng, 4, 90), ("Formula review", study, 2, 30)]),
        (-11, "Mock Exam Sprint", "normal", [("Full timed NMT math practice variant", study, 5, 110), ("Recovery walk", health, 2, 25)]),
        (-10, "OAuth Sync Shipped", "normal", [("Wired isolated Google Calendar creation flow", eng, 4, 85), ("20 algebra problems", study, 3, 45)]),
        (-9, "Schema Cleanup", "normal", [("Normalized ChecklistItem sort ordering", eng, 4, 80), ("30m tempo run", health, 3, 30)]),
        (-8, "Light Reading Day", "normal", [("Low-energy midweek recharge with two focused study chapters", study, 3, 55), ("Early screen-off & stretch", health, 2, 30)]),
        (-7, "Baseline Math Lab", "normal", [("Tested 7-day rolling baseline edge cases", eng, 5, 105), ("Derivative tangent-line set", study, 3, 50)]),
        (-6, "Exams Sprint Day", "normal", [("Solved 40 NMT practice tasks back-to-back", study, 5, 100), ("4km evening jog", health, 3, 25)]),
        (-5, "Sunday Recovery", "normal", [("Reviewed weekly weak-spot notebook", study, 3, 50), ("Long mobility reset", health, 3, 40)]),
        (-4, "DRF API & Docs", "normal", [("Documented REST payloads for Calendar & Log", eng, 4, 85), ("Logarithmic inequalities drill", study, 3, 50)]),
        (-3, "LLM Parser Deep Dive", "normal", [("Built end-to-end /api/logs/parse/ pipeline with effort scoring", eng, 5, 110), ("Reviewed linear algebra notes", study, 3, 75), ("Evening mobility session", health, 2, 55)]),
        (-1, "Strict JSON Output", "normal", [("Enforced strict JSON schema outputs for day titles and checklist extraction", eng, 5, 120), ("Timed 25-problem study block", study, 4, 90)]),
    ]

    created_logs = 0
    for offset, title, day_type, tasks in historical_specs:
        d = anchor + timedelta(days=offset)
        if DailyLog.objects.filter(user=user, date=d).exists():
            continue
        raw_text = ". ".join(t[0] for t in tasks) + "."
        blocks = [
            {"id": "b-0", "type": "paragraph", "text": f"{tasks[0][0]}. Kept focus steady and logged progress cleanly at the end of the evening."},
            {"id": "b-1", "type": "h2", "text": "Takeaway"},
            {"id": "b-2", "type": "paragraph", "text": "Consistent evening synthesis makes weekly momentum visible without planning overhead."},
        ]
        log = DailyLog.objects.create(
            user=user,
            is_sample=True,
            date=d,
            day_type=day_type,
            authoring_mode=DailyLog.AuthoringMode.AI_DUMP,
            raw_brain_dump=raw_text,
            day_title=title,
            lead_subtitle=raw_text,
            article_blocks=blocks,
            article_markdown=blocks_to_markdown(blocks),
            is_published=True,
        )
        for s_idx, (t_title, p_obj, effort, mins) in enumerate(tasks):
            ChecklistItem.objects.create(
                daily_log=log,
                pillar=p_obj,
                title=t_title,
                effort=effort,
                duration_mins=mins,
                is_completed=True,
                sort_order=s_idx,
            )
        created_logs += 1

    # Featured flagship entry on `anchor` (matching Figma 02, 03, 07, 08 "Tests Before Rain")
    if not DailyLog.objects.filter(user=user, date=anchor).exists():
        featured_blocks = [
            {
                "id": "b-1",
                "type": "h2",
                "text": "Locking down the serializer tests",
            },
            {
                "id": "b-2",
                "type": "paragraph",
                "text": (
                    "The afternoon centered on locking down the DailyLog serializer tests in Django. "
                    "Once the basic happy paths were green, I probed the rolling baseline calculation and "
                    "caught two subtle edge cases when an account has fewer than seven logged days or skips a midweek dump."
                ),
            },
            {
                "id": "b-3",
                "type": "paragraph",
                "text": (
                    "Writing deterministic fixtures first made the rest of the afternoon calm and predictable — "
                    "zero guessing, clean green test suite before stepping away from the keyboard."
                ),
            },
            {
                "id": "b-4",
                "type": "quote",
                "text": (
                    "Catching the fewer-than-seven-days baseline edge case in backend tests saved hours of silent "
                    "chart drift before the Calendar view ever touched real data."
                ),
            },
            {
                "id": "b-5",
                "type": "photo",
                "image_url": "tulips",
                "layout": "full",
                "caption": "FIG. 01 — Late-afternoon light on the desk right after the Django serializer test suite turned green · 17:42",
                "note_intro": "",
                "notes": [],
            },
            {
                "id": "b-6",
                "type": "h2",
                "text": "Evening focus & NMT math sprint",
            },
            {
                "id": "b-7",
                "type": "paragraph",
                "text": (
                    "After a short coffee reset, I switched gears from code to exam prep. The rule for tonight was strict: "
                    "solve 35 NMT mathematics problems end-to-end without peeking at worked solutions mid-way."
                ),
            },
            {
                "id": "b-8",
                "type": "photo",
                "image_url": "sunburst",
                "layout": "split",
                "caption": "FIG. 02 — Study sprint breakdown · 65m",
                "note_intro": "Breaking the set into three timed blocks kept accuracy high without mental fatigue:",
                "notes": [
                    "18 trigonometry identities — cleanest speed so far",
                    "11 derivative & tangent-line problems — 2 slips caught on review",
                    "6 stereometry sketches — drew every cross-section by hand",
                ],
            },
            {
                "id": "b-9",
                "type": "h2",
                "text": "Five kilometers before the rain",
            },
            {
                "id": "b-10",
                "type": "paragraph",
                "text": (
                    "Clouds rolled in fast around 20:15, which turned out to be the best pacemaker. Laced up immediately "
                    "and ran a brisk 5km loop through the park, getting back through the front door two minutes before the downpour started."
                ),
            },
            {
                "id": "b-11",
                "type": "paragraph",
                "text": (
                    "Closing the day with movement instead of one more hour of tweaking CSS kept the whole evening feeling grounded — "
                    "exactly the anti-hustle rhythm Folio is meant to encourage."
                ),
            },
        ]
        raw_dump = (
            "Shipped the DRF serializer tests for DailyLog and caught two edge cases on the rolling baseline. "
            "Also knocked out 35 NMT math problems without checking answers mid-way, then ran 5km right before the rain started."
        )
        featured = DailyLog.objects.create(
            user=user,
            is_sample=True,
            date=anchor,
            day_type=DailyLog.DayType.NORMAL,
            authoring_mode=DailyLog.AuthoringMode.AI_DUMP,
            raw_brain_dump=raw_dump,
            day_title="Tests Before Rain",
            lead_subtitle=(
                "Locking down the Django baseline serializer before touching any UI, pushing through 35 NMT math problems "
                "without checking solutions, and beating the storm on a 5km evening loop."
            ),
            article_blocks=featured_blocks,
            article_markdown=blocks_to_markdown(featured_blocks),
            is_published=True,
        )
        ChecklistItem.objects.create(
            daily_log=featured,
            pillar=eng,
            title="Shipped DRF serializer tests for DailyLog",
            effort=4,
            duration_mins=90,
            is_completed=True,
            sort_order=0,
        )
        ChecklistItem.objects.create(
            daily_log=featured,
            pillar=study,
            title="Solved 35 NMT mathematics problems",
            effort=3,
            duration_mins=65,
            is_completed=True,
            sort_order=1,
        )
        ChecklistItem.objects.create(
            daily_log=featured,
            pillar=health,
            title="5km evening run before the rain",
            effort=3,
            duration_mins=30,
            is_completed=True,
            sort_order=2,
        )
        created_logs += 1

    recalculate_user_logs(user)

    # Seed 3 Projects matching Figma 05 / Projects — Devlog & Changelogs
    created_projects = 0
    if not Project.objects.filter(user=user).exists():
        p_folio = Project.objects.create(
            user=user,
            is_sample=True,
            name="Folio",
            monogram="F",
            color_theme="lavender",
            description=(
                "Retrospective execution log and personal progress tracker — evening brain-dump to structured "
                "daily checklist, 7-day rolling baseline math, and Google Calendar sync."
            ),
            status=Project.Status.ACTIVE,
            latest_version="v0.4.2",
            started_on=anchor - timedelta(days=58),
        )
        ProjectChangelog.objects.create(
            project=p_folio,
            version_or_tag="v0.4.2",
            title="Calendar Heatmap & Serializer Hardening",
            summary="Shipped the full Calendar view with daily score heatmaps and locked down baseline edge cases in Django.",
            authoring_mode=ProjectChangelog.AuthoringMode.AI_DUMP,
            published_at=anchor,
            sections=[
                {
                    "tag": "ADDED",
                    "text": "Heatmap-tinted calendar day cells, weekly score sparklines, and accessible shape glyphs (● ◆ ■) for Focus Pillars.",
                },
                {
                    "tag": "FIXED",
                    "text": "Resolved 7-day rolling baseline division edge case in DailyLog serializer when a user has fewer than 7 logged days.",
                },
                {
                    "tag": "NOTES",
                    "text": "Next milestone: wire Projects CRUD endpoints and manual Markdown toolbar with headings & checklists.",
                },
            ],
            content_markdown=(
                "### Calendar Heatmap & Serializer Hardening\n\n"
                "- **ADDED**: Heatmap-tinted calendar day cells, weekly score sparklines, and accessible shape glyphs (● ◆ ■) for Focus Pillars.\n"
                "- **FIXED**: Resolved 7-day rolling baseline division edge case in DailyLog serializer when a user has fewer than 7 logged days.\n"
                "- **NOTES**: Next milestone: wire Projects CRUD endpoints and manual Markdown toolbar with headings & checklists."
            ),
        )
        ProjectChangelog.objects.create(
            project=p_folio,
            version_or_tag="v0.4.1",
            title="Strict JSON Outputs for Evening Brain-Dump",
            summary="Switched the daily parser to structured JSON schemas so extracted items and day titles never drift.",
            authoring_mode=ProjectChangelog.AuthoringMode.MANUAL,
            published_at=anchor - timedelta(days=3),
            sections=[
                {
                    "tag": "ADDED",
                    "text": "Structured output schema extracting day_title, article_markdown, and weighted ChecklistItems in a single LLM pass.",
                },
                {
                    "tag": "IMPROVED",
                    "text": "Cut average parse latency from 3.4s to 1.6s by tightening prompt instructions and removing redundant post-processing.",
                },
            ],
            content_markdown=(
                "### Strict JSON Outputs for Evening Brain-Dump\n\n"
                "- **ADDED**: Structured output schema extracting day_title, article_markdown, and weighted ChecklistItems in a single LLM pass.\n"
                "- **IMPROVED**: Cut average parse latency from 3.4s to 1.6s by tightening prompt instructions and removing redundant post-processing."
            ),
        )

        p_nmt = Project.objects.create(
            user=user,
            is_sample=True,
            name="NMT Math Prep",
            monogram="N",
            color_theme="study",
            description="Daily problem sprints, weak-spot log & formula sheets.",
            status=Project.Status.ACTIVE,
            latest_version="v1.2.0",
            started_on=anchor - timedelta(days=45),
        )
        ProjectChangelog.objects.create(
            project=p_nmt,
            version_or_tag="v1.2.0",
            title="Trigonometry & Stereometry Timed Blocks",
            summary="Structured 35-problem evening sprints without mid-way solution checks.",
            authoring_mode=ProjectChangelog.AuthoringMode.AI_DUMP,
            published_at=anchor - timedelta(days=3),
            sections=[
                {"tag": "ADDED", "text": "Three-block timed sprint format covering identities, derivatives, and stereometry cross-sections."},
                {"tag": "IMPROVED", "text": "Reduced sign-flip slips on tangent-line derivative problems to under 6%."},
            ],
            content_markdown="### Trigonometry & Stereometry Timed Blocks",
        )

        p_shader = Project.objects.create(
            user=user,
            is_sample=True,
            name="Shader Sketchbook",
            monogram="S",
            color_theme="neutral",
            description="GLSL noise fields and tactile clay lighting studies.",
            status=Project.Status.PAUSED,
            latest_version="v0.1.8",
            started_on=anchor - timedelta(days=74),
        )
        ProjectChangelog.objects.create(
            project=p_shader,
            version_or_tag="v0.1.8",
            title="Matcap Subsurface Clay Lighting",
            summary="Soft studio rim-lighting pass for desk toy & eraser shaders.",
            authoring_mode=ProjectChangelog.AuthoringMode.MANUAL,
            published_at=anchor - timedelta(days=14),
            sections=[
                {"tag": "ADDED", "text": "Simplex grain normal perturbation for matte clay surfaces on #FAF9F6 canvas."},
            ],
            content_markdown="### Matcap Subsurface Clay Lighting",
        )
        created_projects = 3

        # The last days still wait to be told about in the projects.
        recent = ChecklistItem.objects.filter(
            daily_log__user=user, daily_log__is_sample=True, daily_log__date__gt=anchor - timedelta(days=3)
        )
        recent.filter(pillar=eng).update(project=p_folio)
        if study != eng:
            recent.filter(pillar=study).update(project=p_nmt)

    user.onboarding_completed = True
    user.save(update_fields=["onboarding_completed"])
    return {"logs_created": created_logs, "projects_created": created_projects}


def remove_sample_notebook(user) -> dict[str, int]:
    """Deletes only what `seed_sample_notebook` created."""
    logs = DailyLog.objects.filter(user=user, is_sample=True)
    projects = Project.objects.filter(user=user, is_sample=True)
    counts = {"logs_removed": logs.count(), "projects_removed": projects.count()}
    logs.delete()
    projects.delete()
    recalculate_user_logs(user)
    return counts
