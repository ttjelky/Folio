"""What an edit must keep: links of items, the user's own work in samples, notes that match the article."""

from datetime import date
from unittest.mock import patch

from django.db import connection
from django.test import SimpleTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from journal.models import ChecklistItem, DailyLog, Project, ProjectChangelog
from journal.serializers import bump_patch_version
from journal.services.demo import remove_sample_notebook
from journal.services.llm import _extract_duration_mins, _match_pillar
from journal.test_more import Base

PHOTO = "data:image/jpeg;base64,/9j/4AAQ"


class ReadingNotesTests(Base):
    def test_durations(self):
        for text, minutes in {
            "Read for 2h30m": 150,
            "Read for 2h 30m": 150,
            "Читав 2год30хв": 150,
            "Писав 1,5 години": 90,
            "Tests in 90m": 90,
            "Ran 5km": None,
            "Met 3 managers": None,
        }.items():
            self.assertEqual(_extract_duration_mins(text), minutes, text)

    def test_short_keywords_are_whole_words(self):
        eng, study, health = self.pillars
        eng.description = study.description = health.description = ""
        for text, pillar in {
            "Solved hard problems": study,
            "Merged two PRs": eng,
            "Пробіг 10км": health,
            "10km in the park": health,
            "Went running": health,
            "Пофіксив баги": eng,
        }.items():
            self.assertEqual(_match_pillar(text, [study, health, eng] if pillar is eng else self.pillars), pillar, text)


class VersionTests(SimpleTestCase):
    def test_next_version_follows_the_users_own_way(self):
        for version, following in {
            "v0.4.2": "v0.4.3",
            "1.0.9": "1.0.10",
            "v1.2": "v1.3",
            "2026.12": "2026.13",
            "v2": "v3",
            "v1.0.0-beta": "v1.0.1-beta",
            "Build 09": "Build 10",
            "spring": "v0.1.0",
            "": "v0.1.0",
        }.items():
            self.assertEqual(bump_patch_version(version), following)


class EditorItemsTests(Base):
    def test_renamed_item_keeps_its_update_and_first_name(self):
        project = Project.objects.create(user=self.user, name="Folio")
        update = ProjectChangelog.objects.create(project=project, title="One")
        log = self.day(date(2026, 12, 1), "Day", ("Wrote tests", 0), ("Ran", 2))
        first, second = log.items.all()
        ChecklistItem.objects.filter(pk=first.pk).update(project=project, changelog=update)
        items = self.client.get(f"/api/logs/{log.pk}/").json()["items"]
        # The names change places: an id must win over a title.
        items[0]["title"], items[1]["title"] = "Ran", "Swam"
        saved = self.patch(f"/api/logs/{log.pk}/", {"items": [*items, {"title": "New one"}, "junk"]}).json()["items"]
        self.assertEqual([item["title"] for item in saved], ["Ran", "Swam", "New one"])
        self.assertEqual([item["id"] for item in saved][:2], [first.pk, second.pk])
        first.refresh_from_db()
        self.assertEqual((first.changelog, first.found_title, first.is_edited), (update, "Wrote tests", True))

    def test_the_same_or_a_foreign_id_twice_never_mixes_items(self):
        log = self.day(date(2026, 12, 1), "Day", ("Ran", 2))
        other = self.day(date(2026, 12, 2), "Other", ("Swam", 2))
        mine, foreign = log.items.get().pk, other.items.get().pk
        items = [{"id": mine, "title": "Ran"}, {"id": mine, "title": "Ran"}, {"id": foreign, "title": "X"}, {"id": [], "title": "Y"}]
        saved = self.patch(f"/api/logs/{log.pk}/", {"items": items}).json()["items"]
        self.assertEqual(len({item["id"] for item in saved}), 4)
        self.assertEqual(other.items.get().title, "Swam")

    def test_added_item_is_last_after_a_removal(self):
        log = self.day(date(2026, 12, 1), "Day")
        for order, name in enumerate("abc"):
            ChecklistItem.objects.create(daily_log=log, title=name, sort_order=order)
        self.client.delete(f"/api/logs/{log.pk}/items/{log.items.first().pk}/")
        items = self.post(f"/api/logs/{log.pk}/items/", {"title": "a"}).json()["items"]
        self.assertEqual([item["title"] for item in items], ["b", "c", "a"])


class ManualNotesTests(Base):
    def test_notes_follow_the_article_without_its_photos(self):
        blocks = [{"type": "paragraph", "text": "One"}, {"type": "photo", "image_url": PHOTO, "caption": "Sea"}]
        body = {"date": "2026-12-01", "day_title": "Day", "article_blocks": blocks}
        log = self.post("/api/logs/", body).json()
        self.assertEqual(log["raw_brain_dump"], "One")
        blocks[0]["text"] = "Two"
        log = self.patch(f"/api/logs/{log['id']}/", {"article_blocks": blocks}).json()
        self.assertEqual(log["raw_brain_dump"], "Two")
        self.assertIn(PHOTO, log["article_markdown"])
        # Notes the user has given it stay as they are.
        self.patch(f"/api/logs/{log['id']}/", {"raw_brain_dump": "My notes"})
        log = self.patch(f"/api/logs/{log['id']}/", {"article_blocks": blocks[:1]}).json()
        self.assertEqual(log["raw_brain_dump"], "My notes")


class SampleTests(Base):
    def test_what_the_user_writes_in_a_sample_stays(self):
        edited, ticked, untouched = (self.day(date(2026, 12, d), "Day", ("Ran", 2), is_sample=True) for d in (1, 2, 3))
        self.patch(f"/api/logs/{edited.pk}/", {"day_title": "Mine"})
        self.patch(f"/api/logs/{ticked.pk}/items/{ticked.items.get().pk}/", {"is_completed": False})
        mine, sample = (Project.objects.create(user=self.user, name=name, is_sample=True) for name in ("A", "B"))
        body = {"authoring_mode": "manual", "title": "One", "content_markdown": "- FIXED: a"}
        self.post(f"/api/projects/{mine.pk}/changelogs/", body)
        self.patch(f"/api/projects/{sample.pk}/", {"status": "paused"})
        self.assertEqual(remove_sample_notebook(self.user), {"logs_removed": 2, "projects_removed": 1})
        self.assertEqual(DailyLog.objects.get().pk, edited.pk)
        self.assertEqual(Project.objects.get().pk, mine.pk)


class OutdatedEventTests(Base):
    def test_every_edit_of_words_marks_the_event_outdated(self):
        log = self.day(date(2026, 12, 1), "Day", ("Ran", 2))
        item = f"/api/logs/{log.pk}/items/{log.items.get().pk}/"
        for url, body in ((f"/api/logs/{log.pk}/", {"day_title": "New"}), (item, {"title": "Swam"})):
            DailyLog.objects.filter(pk=log.pk).update(synced_at=timezone.now(), google_event_id="e")
            self.assertIsNone(self.patch(url, body).json()["synced_at"])


class SmallThingsTests(Base):
    def test_a_day_without_points_is_not_a_light_one(self):
        for day in range(1, 8):
            self.day(date(2026, 12, day), "Day", ("Ran", 2))
        log = self.day(date(2026, 12, 8), "Only a thought")
        self.assertEqual(self.client.get(f"/api/logs/{log.pk}/").json()["pace"]["state"], "empty")
        self.assertEqual(self.client.get("/api/calendar/?year=2026&month=12").status_code, 200)

    def test_bad_sections_are_dropped(self):
        project = Project.objects.create(user=self.user, name="Folio")
        body = {"authoring_mode": "manual", "title": "One", "sections": ["x", {"tag": "FIXED", "text": "a"}, {"tag": 1}]}
        saved = self.post(f"/api/projects/{project.pk}/changelogs/", body).json()["changelog"]
        self.assertEqual(saved["sections"], [{"tag": "FIXED", "text": "a"}])

    def test_sections_of_one_tag_stand_together(self):
        project = Project.objects.create(user=self.user, name="Folio")
        self.use_ai()
        tags = ["FIXED", "NOTES", "ADDED", "FIXED", "IMPROVED", "ADDED"]
        sections = [{"tag": tag, "text": str(n)} for n, tag in enumerate(tags)]
        with patch("journal.services.providers.generate", return_value={"title": "T", "summary": "", "sections": sections}):
            saved = self.post(f"/api/projects/{project.pk}/changelogs/", {"raw_input": "Notes"}).json()["changelog"]
        self.assertEqual([s["text"] for s in saved["sections"]], ["2", "5", "4", "0", "3", "1"])
        self.assertTrue(saved["content_markdown"].startswith("- ADDED: 2\n- ADDED: 5\n- IMPROVED: 4"))

    def test_projects_load_their_updates_together(self):
        def queries():
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(self.client.get("/api/projects/").status_code, 200)
            return len(captured)

        project = Project.objects.create(user=self.user, name="Folio")
        ProjectChangelog.objects.create(project=project, title="0")
        before = queries()
        for n in range(4):
            ProjectChangelog.objects.create(project=project, title=str(n))
        self.assertEqual(queries(), before)

    def test_wrong_password_is_told_in_the_users_language(self):
        self.user.language = "uk"
        self.user.save()
        answer = self.post("/api/auth/delete/", {"confirm": "nope"}).json()["detail"]
        self.assertNotEqual(answer, "This is not your password.")

    def test_photos_never_reach_the_ai(self):
        log = self.day(date(2026, 12, 1), "Day", authoring_mode="manual")
        DailyLog.objects.filter(pk=log.pk).update(raw_brain_dump=f"One\n\n![a|full]({PHOTO})")
        with patch("journal.views.synthesize_daily_dump", side_effect=RuntimeError) as asked:
            with self.assertRaises(RuntimeError):
                self.post(f"/api/logs/{log.pk}/regenerate/")
        self.assertEqual(asked.call_args[0][1], "One")
