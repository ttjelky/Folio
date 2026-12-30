"""Stopping the AI, bringing back what was deleted, and changing a kept note."""

from unittest.mock import patch

from django.core.cache import cache

from accounts.google import GoogleError
from journal.models import ChecklistItem, DailyLog, DayNote, Project, ProjectChangelog
from journal.services.providers import ProviderError
from journal.test_more import JPEG, Base, User

REQUEST = "req-12345678"
DUMP = "Shipped the login page. Ran 5km."


class TakeBackBase(Base):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.project = Project.objects.create(user=self.user, name="Folio")

    def undo(self, res):
        return self.post("/api/undo/", {"token": res.json()["undo"]})


class StopTests(TakeBackBase):
    def test_a_stopped_request_saves_nothing(self):
        note = self.post("/api/notes/", {"text": "Kept"}).json()
        self.assertTrue(self.post("/api/stop/", {"request_id": REQUEST}).json()["stopped"])
        res = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP, "note_ids": [note["id"]], "request_id": REQUEST})
        self.assertEqual((res.status_code, res.json()["code"]), (409, "stopped"))
        self.assertEqual((DailyLog.objects.count(), DayNote.objects.count()), (0, 1))

    def test_a_day_stays_as_it_was(self):
        log = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP}).json()["log"]
        self.post("/api/stop/", {"request_id": REQUEST})
        url = f"/api/logs/{log['id']}/"
        for path, body in (("append/", {"text": "Read a book."}), ("regenerate/", {"raw_brain_dump": "Other words."})):
            self.assertEqual(self.post(url + path, {**body, "request_id": REQUEST}).status_code, 409)
        self.assertEqual(self.client.get(url).json(), log)

    def test_an_answer_that_is_saved_cannot_be_stopped(self):
        self.post("/api/logs/parse/", {"raw_brain_dump": DUMP, "request_id": REQUEST})
        self.assertFalse(self.post("/api/stop/", {"request_id": REQUEST}).json()["stopped"])

    def test_nobody_stops_the_request_of_another(self):
        self.post("/api/stop/", {"request_id": REQUEST})
        self.client.force_login(User.objects.create_user(username="other", email="other@example.com"))
        self.assertEqual(
            self.post("/api/logs/parse/", {"raw_brain_dump": DUMP, "request_id": REQUEST}).status_code, 200
        )

    def test_a_stopped_update_is_not_published(self):
        self.post("/api/stop/", {"request_id": REQUEST})
        before = ProjectChangelog.objects.count()
        url = f"/api/projects/{self.project.id}/changelogs/"
        self.assertEqual(self.post(url, {"raw_input": "Fixed it", "request_id": REQUEST}).status_code, 409)
        self.assertEqual(ProjectChangelog.objects.count(), before)


class UndoTests(TakeBackBase):
    def test_a_deleted_day_comes_back_as_it_was(self):
        log = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP}).json()["log"]
        url = f"/api/logs/{log['id']}/"
        res = self.client.delete(url)
        self.assertEqual(ChecklistItem.objects.count(), 0)
        self.assertEqual(self.undo(res).json(), {"kind": "day", "id": log["id"]})
        self.assertEqual(self.client.get(url).json(), log)
        self.assertEqual(self.undo(res).status_code, 409)

    def test_a_new_entry_of_the_day_is_never_replaced(self):
        log = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP}).json()["log"]
        res = self.client.delete(f"/api/logs/{log['id']}/")
        self.post("/api/logs/parse/", {"raw_brain_dump": "Another day."})
        self.assertEqual(self.undo(res).status_code, 409)
        self.assertEqual(DailyLog.objects.get().raw_brain_dump, "Another day.")

    def test_nobody_brings_back_what_another_deleted(self):
        log = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP}).json()["log"]
        res = self.client.delete(f"/api/logs/{log['id']}/")
        self.client.force_login(User.objects.create_user(username="other", email="other@example.com"))
        self.assertEqual(self.undo(res).status_code, 409)
        self.assertEqual(DailyLog.objects.count(), 0)

    def test_the_event_in_google_is_made_again(self):
        self.user.google_calendar_id, self.user.google_refresh_token = "cal", "r"
        self.user.google_access_token, self.user.auto_sync_calendar = "a", True
        self.user.save()
        log = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP}).json()["log"]
        DailyLog.objects.update(google_event_id="old")
        with patch("journal.services.gcal.google.api_request", return_value={"id": "new"}) as send:
            res = self.client.delete(f"/api/logs/{log['id']}/")
            self.undo(res)
        self.assertEqual([call.args[1] for call in send.call_args_list], ["DELETE", "POST"])
        self.assertEqual(DailyLog.objects.get().google_event_id, "new")
        with patch("journal.services.gcal.google.api_request", side_effect=GoogleError("No.", 500)):
            res = self.client.delete(f"/api/logs/{log['id']}/")
            self.assertEqual(self.undo(res).status_code, 200)
        self.assertEqual(DailyLog.objects.get().google_event_id, "new")

    def make_update(self):
        log = self.post("/api/logs/parse/", {"raw_brain_dump": DUMP}).json()["log"]
        item = log["items"][0]["id"]
        self.patch(f"/api/logs/{log['id']}/items/{item}/", {"project_id": self.project.id})
        update = self.post(
            f"/api/projects/{self.project.id}/changelogs/",
            {"authoring_mode": "manual", "title": "News", "photos": [JPEG], "item_ids": [item]},
        ).json()["changelog"]
        return item, update

    def test_a_deleted_update_comes_back_with_its_photos_and_items(self):
        item, update = self.make_update()
        before = self.client.get(f"/api/projects/{self.project.id}/").json()
        res = self.client.delete(f"/api/projects/{self.project.id}/changelogs/{update['id']}/")
        self.assertIsNone(ChecklistItem.objects.get(pk=item).changelog_id)
        self.assertEqual(self.undo(res).status_code, 200)
        after = self.client.get(f"/api/projects/{self.project.id}/").json()
        self.assertEqual(after["changelogs"], before["changelogs"])
        self.assertEqual(after["latest_version"], before["latest_version"])
        self.assertEqual(ChecklistItem.objects.get(pk=item).changelog_id, update["id"])
        self.assertEqual(self.client.get(f"/api/photos/{update['photos'][0]}/").status_code, 200)

    def test_a_deleted_project_comes_back_whole(self):
        item, update = self.make_update()
        before = self.client.get(f"/api/projects/{self.project.id}/").json()
        res = self.client.delete(f"/api/projects/{self.project.id}/")
        # The same name again takes the same slug.
        self.post("/api/projects/", {"name": self.project.name})
        self.assertEqual(self.undo(res).json(), {"kind": "project", "id": self.project.id})
        after = self.client.get(f"/api/projects/{self.project.id}/").json()
        self.assertEqual({**after, "slug": ""}, {**before, "slug": ""})
        saved = ChecklistItem.objects.get(pk=item)
        self.assertEqual((saved.project_id, saved.changelog_id), (self.project.id, update["id"]))

    def test_an_update_without_its_project_stays_deleted(self):
        _, update = self.make_update()
        res = self.client.delete(f"/api/projects/{self.project.id}/changelogs/{update['id']}/")
        Project.objects.all().delete()
        self.assertEqual(self.undo(res).status_code, 409)


class AnotherTryTests(TakeBackBase):
    def setUp(self):
        super().setUp()
        self.user.llm_provider, self.user.llm_api_key = "anthropic", "k"
        self.user.save()

    def test_an_update_gets_its_ai_text_later(self):
        generate = "journal.services.llm.providers.generate"
        with patch(generate, side_effect=ProviderError("Busy.")):
            res = self.post(f"/api/projects/{self.project.id}/changelogs/", {"raw_input": "Fixed the door"}).json()
            url = f"/api/projects/{self.project.id}/changelogs/{res['changelog']['id']}/restructure/"
            again = self.post(url, {}).json()
        self.assertIn("Busy.", again["notice"])
        self.assertEqual(again["changelog"]["title"], res["changelog"]["title"])
        answer = {"title": "Doors", "summary": "", "sections": [{"tag": "FIXED", "text": "The door."}]}
        with patch(generate, return_value=answer) as asked:
            done = self.post(url, {}).json()
            self.assertEqual((done["changelog"]["title"], done["notice"]), ("Doors", ""))
            self.post(url, {})
        self.assertEqual(asked.call_count, 1)


class ChangedNoteTests(TakeBackBase):
    def test_a_note_is_changed_in_place(self):
        note = self.post("/api/notes/", {"text": "Ran 5km"}).json()
        url = f"/api/notes/{note['id']}/"
        self.assertEqual(self.patch(url, {"text": " Ran 6km "}).json(), {**note, "text": "Ran 6km"})
        self.assertEqual(self.patch(url, {"text": " "}).status_code, 400)
        self.client.force_login(User.objects.create_user(username="other", email="other@example.com"))
        self.assertEqual(self.patch(url, {"text": "Mine"}).status_code, 404)
        self.assertEqual(DayNote.objects.get().text, "Ran 6km")
