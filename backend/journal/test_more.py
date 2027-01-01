import base64
import io
import json
import re
import zipfile
from datetime import UTC, date, datetime, time, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone

from journal.models import ChecklistItem, DailyLog, DayNote, Pillar, Project, ProjectChangelog, WeekReview
from journal.services.providers import ProviderError
from journal.services.scoring import ensure_default_pillars, recalculate_user_logs

User = get_user_model()
JPEG = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0 picture").decode()
# A Sunday, the end of the week that starts on December 14.
SUNDAY = datetime(2026, 12, 20, 18, 0, tzinfo=UTC)


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username="o@example.com", email="o@example.com", password="QuietNotebook!2026")
        self.other = User.objects.create_user(username="x@example.com", email="x@example.com", password="QuietNotebook!2026")
        self.pillars = ensure_default_pillars(self.user)
        self.client.force_login(self.user)

    def post(self, url, body=None):
        return self.client.post(url, body or {}, content_type="application/json")

    def patch(self, url, body):
        return self.client.patch(url, body, content_type="application/json")

    def day(self, day, title, *items, **fields):
        log = DailyLog.objects.create(user=self.user, date=day, day_title=title, raw_brain_dump=title, **fields)
        for name, pillar in items:
            ChecklistItem.objects.create(daily_log=log, title=name, pillar=self.pillars[pillar])
        recalculate_user_logs(self.user)
        log.refresh_from_db()
        return log

    def look_back(self):
        return self.client.get(f"/api/dump/{timezone.localdate()}/").json()["look_back"]

    def use_ai(self):
        self.user.llm_provider, self.user.llm_api_key = "anthropic", "k"
        self.user.save()


class ProjectItemTests(Base):
    def setUp(self):
        super().setUp()
        self.project = Project.objects.create(user=self.user, name="Folio")
        Project.objects.create(user=self.other, name="Secret")

    def test_projects_keep_the_order_the_user_gave_them(self):
        def names():
            return [p["name"] for p in self.client.get("/api/projects/").json()["projects"]]

        def put(ids):
            return self.client.put("/api/projects/order/", {"ids": ids}, content_type="application/json").status_code

        second = Project.objects.create(user=self.user, name="Second")
        third = Project.objects.create(user=self.user, name="Third")
        secret = Project.objects.get(name="Secret")
        before = Project.objects.get(pk=second.pk).updated_at
        self.assertEqual(put([second.pk, secret.pk, self.project.pk, third.pk]), 204)
        self.assertEqual(names(), ["Second", "Folio", "Third"])
        secret.refresh_from_db()
        second.refresh_from_db()
        self.assertEqual((secret.sort_order, second.updated_at), (0, before))

        # Work on a project no longer moves it, and a new one comes first.
        self.patch(f"/api/projects/{third.pk}/", {"description": "Changed"})
        self.post("/api/projects/", {"name": "New"})
        self.assertEqual(names(), ["New", "Second", "Folio", "Third"])
        for wrong in ("x", [1, "2"], [True], None):
            self.assertEqual(put(wrong), 400)

    def parse(self, text):
        return self.post("/api/logs/parse/", {"raw_brain_dump": text}).json()["log"]

    def test_named_project_collects_items_until_an_update_tells_about_them(self):
        log = self.parse("Shipped the login page for Folio. Ran 5km. Read about folios.")
        self.assertEqual([i["project_name"] for i in log["items"]], ["Folio", None, None])
        waiting = self.client.get(f"/api/projects/{self.project.id}/").json()["waiting_items"]
        self.assertEqual([i["title"] for i in waiting], ["Shipped the login page for Folio"])

        ids = [i["id"] for i in log["items"]]
        res = self.post(
            f"/api/projects/{self.project.id}/changelogs/", {"raw_input": "Login page.", "item_ids": ids}
        ).json()
        self.assertEqual(res["project"]["waiting_items"], [])
        # Items of other projects are never marked, whatever the browser sends.
        self.assertEqual(ChecklistItem.objects.exclude(changelog=None).count(), 1)

        # Saving the day again must not bring the item back.
        self.patch(f"/api/logs/{log['id']}/", {"items": [{"title": i["title"]} for i in log["items"]]})
        self.assertEqual(self.client.get(f"/api/projects/{self.project.id}/").json()["waiting_items"], [])
        # Without the update it waits again.
        self.client.delete(f"/api/projects/{self.project.id}/changelogs/{res['changelog']['id']}/")
        self.assertEqual(len(self.client.get(f"/api/projects/{self.project.id}/").json()["waiting_items"]), 1)

    def test_project_of_an_item_can_be_changed_but_not_to_a_foreign_one(self):
        log = self.parse("Ran 5km.")
        url = f"/api/logs/{log['id']}/items/{log['items'][0]['id']}/"
        self.assertEqual(self.patch(url, {"project_id": self.project.id}).json()["items"][0]["project_name"], "Folio")
        foreign = Project.objects.get(user=self.other)
        self.assertIsNone(self.patch(url, {"project_id": foreign.id}).json()["items"][0]["project_id"])

    def test_photos_belong_to_the_update_and_to_its_owner(self):
        url = f"/api/projects/{self.project.id}/changelogs/"
        for bad in ("data:image/svg+xml;base64,PHN2Zz4=", "data:image/jpeg;base64,PHN2Zz4=", "nonsense"):
            self.assertEqual(self.post(url, {"raw_input": "x done", "photos": [bad]}).status_code, 400)
        self.assertEqual(self.post(url, {"raw_input": "x done", "photos": [JPEG] * 5}).status_code, 400)
        self.assertEqual(ProjectChangelog.objects.count(), 0)

        update = self.post(url, {"raw_input": "Added photos.", "photos": [JPEG, JPEG]}).json()["changelog"]
        first, second = update["photos"]
        res = self.client.get(f"/api/photos/{first}/")
        self.assertEqual((res["Content-Type"], res.content[:3]), ("image/jpeg", b"\xff\xd8\xff"))
        kept = self.patch(f"{url}{update['id']}/", {"photos": [second]}).json()["changelog"]["photos"]
        self.assertEqual(kept, [second])

        self.client.force_login(self.other)
        self.assertEqual(self.client.get(f"/api/photos/{second}/").status_code, 404)

    def test_public_page_shows_only_published_updates_and_can_be_closed(self):
        ProjectChangelog.objects.create(project=self.project, title="Draft", is_draft=True)
        url = f"/api/projects/{self.project.id}/changelogs/"
        photo = self.post(url, {"raw_input": "Private words added.", "title": "Out", "photos": [JPEG]}).json()[
            "changelog"
        ]["photos"][0]
        token = self.post(f"/api/projects/{self.project.id}/share/").json()["share_token"]

        self.client.logout()
        page = self.client.get(f"/api/public/projects/{token}/")
        self.assertEqual([u["title"] for u in page.json()["changelogs"]], ["Out"])
        self.assertNotIn("raw_input", page.json()["changelogs"][0])
        self.assertNotIn("o@example.com", page.content.decode())
        self.assertEqual(self.client.get(f"/api/photos/{photo}/").status_code, 200)
        self.assertEqual(self.client.delete(f"/api/projects/{self.project.id}/share/").status_code, 403)

        self.client.force_login(self.other)
        self.assertEqual(self.client.delete(f"/api/projects/{self.project.id}/share/").status_code, 404)
        self.client.force_login(self.user)
        self.client.delete(f"/api/projects/{self.project.id}/share/")
        self.client.logout()
        self.assertEqual(self.client.get(f"/api/public/projects/{token}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/photos/{photo}/").status_code, 404)


class LookingBackTests(Base):
    def fill_week(self):
        self.day(date(2026, 12, 1), "Old run", ("Ran 5km", 2))
        self.day(date(2026, 12, 14), "Code", ("Tests", 0))
        self.day(date(2026, 12, 15), "Double", ("API", 0), ("Algebra", 1))
        return self.day(date(2026, 12, 16), "Study", ("Geometry", 1))

    def test_week_adds_up_and_names_the_quiet_pillar(self):
        self.fill_week()
        with patch("django.utils.timezone.now", return_value=SUNDAY):
            week = self.client.get("/api/weeks/2026-12-17/").json()
        self.assertEqual((week["start"], week["end"]), ("2026-12-14", "2026-12-20"))
        self.assertEqual(week["best_day"]["day_title"], "Double")
        self.assertEqual(week["items_done"], 4)
        self.assertEqual(round(sum(p["points"] for p in week["balance"]), 1), week["total_pts"])
        self.assertEqual(week["balance"][-1], {"name": "Health", "theme": "health", "points": 0, "last_date": "2026-12-01"})
        self.assertFalse(week["needs_text"])

    def test_ai_writes_a_finished_week_once_and_again_after_a_change(self):
        log = self.fill_week()
        self.use_ai()
        with (
            patch("django.utils.timezone.now", return_value=SUNDAY),
            patch("journal.services.weeks.providers.generate", return_value={"text": "You coded."}) as generate,
        ):
            self.assertEqual(self.client.get("/api/weeks/2026-12-20/").json()["text"], "")
            self.assertEqual(self.post("/api/weeks/2026-12-20/").json()["text"], "You coded.")
            self.post("/api/weeks/2026-12-20/")
            self.assertEqual(generate.call_count, 1)
            self.patch(f"/api/logs/{log.id}/", {"day_title": "Changed"})
            self.post("/api/weeks/2026-12-20/")
            self.assertEqual(generate.call_count, 2)
            self.assertEqual(WeekReview.objects.count(), 1)

    def test_ai_failure_leaves_the_numbers(self):
        self.fill_week()
        self.use_ai()
        with (
            patch("django.utils.timezone.now", return_value=SUNDAY),
            patch("journal.services.weeks.providers.generate", side_effect=ProviderError("Claude is away.")),
        ):
            week = self.post("/api/weeks/2026-12-20/").json()
        self.assertEqual((week["notice"], week["text"], week["scored_days"]), ("Claude is away.", "", 3))

    def test_dump_offers_the_finished_week_and_the_same_day_in_the_past(self):
        self.fill_week()
        self.day(date(2026, 11, 20), "A month back", ("Tests", 0))
        with patch("django.utils.timezone.now", return_value=SUNDAY):
            data = self.look_back()
            self.assertEqual(data["week_start"], "2026-12-14")
            self.assertEqual((data["memory"]["label"], data["memory"]["day_title"]), ("A month ago", "A month back"))
            self.day(date(2025, 12, 20), "A year back", ("Tests", 0))
            self.assertEqual(self.look_back()["memory"]["day_title"], "A year back")
        with patch("django.utils.timezone.now", return_value=SUNDAY + timedelta(days=2)):
            self.assertIsNone(self.look_back()["week_start"])

    def test_dump_page_gets_its_day_in_one_answer(self):
        day = date(2026, 12, 1)
        log = self.day(day, "Tests day", ("Tests", 0))
        DayNote.objects.create(user=self.user, date=day, text="Mine")
        DayNote.objects.create(user=self.other, date=day, text="Not yours")
        project = Project.objects.create(user=self.user, name="Folio")
        Project.objects.create(user=self.other, name="Foreign")
        data = self.client.get(f"/api/dump/{day}/").json()
        self.assertEqual(data["log"], self.client.get(f"/api/logs/by-date/{day}/").json()["log"])
        self.assertEqual(data["log"]["id"], log.id)
        self.assertEqual(data["pillars"], self.client.get("/api/pillars/").json()["pillars"])
        self.assertEqual([note["text"] for note in data["notes"]], ["Mine"])
        self.assertEqual(data["projects"], [{"id": project.id, "name": "Folio", "status": project.status}])
        self.assertIsNone(data["look_back"])
        self.assertIsNone(self.client.get("/api/dump/2026-12-02/").json()["log"])
        self.client.logout()
        self.assertEqual(self.client.get(f"/api/dump/{day}/").status_code, 403)

    def test_question_without_ai_finds_other_forms_of_the_word(self):
        self.day(date(2026, 12, 1), "Пробіг 5 км", ("Пробіг 5 км", 2))
        self.day(date(2026, 12, 3), "Latest news", ("Читав книгу", 1))
        res = self.post("/api/logs/ask/", {"question": "Коли я востаннє бігав?"}).json()
        self.assertEqual([lg["day_title"] for lg in res["logs"]], ["Пробіг 5 км"])
        self.assertIn("Dec 1, 2026", res["answer"])
        self.assertEqual(self.post("/api/logs/ask/", {"question": "When did I test?"}).json()["logs"], [])
        self.assertEqual(self.post("/api/logs/ask/", {"question": " "}).status_code, 400)

    def test_question_with_ai_returns_only_own_days(self):
        log = self.day(date(2026, 12, 1), "Run", ("Ran", 2))
        foreign = DailyLog.objects.create(user=self.other, date=date(2026, 12, 1), day_title="Not yours")
        self.use_ai()
        with patch("journal.services.archive.providers.generate") as generate:
            generate.return_value = {"answer": "On December 1.", "entry_ids": [foreign.id, log.id, log.id]}
            res = self.post("/api/logs/ask/", {"question": "When did I run?"}).json()
            self.assertNotIn("Not yours", generate.call_args.args[2])
        self.assertEqual((res["answer"], [lg["id"] for lg in res["logs"]]), ("On December 1.", [log.id]))

    def test_export_has_everything_of_one_user(self):
        self.day(date(2026, 12, 1), "Пробіжка", ("Ran", 2), article_markdown="Text")
        DailyLog.objects.create(user=self.other, date=date(2026, 12, 9), day_title="Not yours")
        project = Project.objects.create(user=self.user, name="Folio")
        self.post(f"/api/projects/{project.id}/changelogs/", {"raw_input": "Added it.", "photos": [JPEG]})
        self.use_ai()
        res = self.client.get("/api/settings/export/")
        archive = zipfile.ZipFile(io.BytesIO(res.content))
        self.assertIsNone(archive.testzip())
        names = archive.namelist()
        self.assertIn("days/2026-12-01.md", names)
        self.assertIn(f"projects/folio-{project.id}.md", names)
        self.assertEqual(sum(n.endswith(".jpg") for n in names), 1)
        self.assertIn("# Пробіжка", archive.read("days/2026-12-01.md").decode())
        data = json.loads(archive.read("folio.json"))
        self.assertEqual([d["title"] for d in data["days"]], ["Пробіжка"])
        self.assertNotIn("llm_api_key", archive.read("folio.json").decode())


@override_settings(EMAIL_AVAILABLE=True)
class EmailAndPasswordTests(Base):
    def remind(self, hour):
        # 18:00 UTC is 20:00 in Kyiv.
        with patch("accounts.management.commands.send_reminders.datetime") as clock:
            clock.now.side_effect = lambda zone: datetime(2026, 12, 20, hour, 0, tzinfo=UTC).astimezone(zone)
            call_command("send_reminders", stdout=io.StringIO())
        return len(mail.outbox)

    def test_reminder_comes_once_and_only_for_an_empty_day(self):
        self.user.reminder_time = time(20, 0)
        self.user.save()
        # An address that nobody confirmed may belong to a stranger.
        self.assertEqual(self.remind(18), 0)
        User.objects.update(reminded_on=None, email_confirmed=True)
        self.assertEqual(self.remind(17), 0)
        self.assertEqual(self.remind(18), 1)
        self.assertEqual(self.remind(19), 1)
        User.objects.update(reminded_on=None)
        self.day(date(2026, 12, 20), "Written", ("Ran", 2))
        self.assertEqual(self.remind(19), 1)

    def test_reminder_setting(self):
        res = self.patch("/api/settings/", {"reminder_time": "20:30"})
        self.assertEqual(res.json()["user"]["reminder_time"], "20:30")
        self.assertEqual(self.patch("/api/settings/", {"reminder_time": "25:00"}).status_code, 400)
        self.assertIsNone(self.patch("/api/settings/", {"reminder_time": None}).json()["user"]["reminder_time"])

    def test_forgotten_password(self):
        self.client.logout()
        unknown = self.post("/api/auth/password/forgot/", {"email": "nobody@example.com"})
        known = self.post("/api/auth/password/forgot/", {"email": "O@example.com"})
        self.assertEqual((unknown.status_code, unknown.json()), (known.status_code, known.json()))
        self.assertEqual(len(mail.outbox), 1)
        uid, token = re.search(r"uid=(\S+)&token=(\S+)", mail.outbox[0].body).groups()

        body = {"uid": uid, "token": token}
        self.assertIn("password", self.post("/api/auth/password/reset/", {**body, "password": "123"}).json())
        done = self.post("/api/auth/password/reset/", {**body, "password": "BrandNewNotebook!9"})
        self.assertTrue(done.json()["authenticated"])
        again = self.post("/api/auth/password/reset/", {**body, "password": "BrandNewNotebook!10"})
        self.assertEqual(again.status_code, 400)
        self.assertEqual(self.post("/api/auth/password/reset/", {"uid": "%%", "token": "x"}).status_code, 400)

    def test_guessing_a_password_is_stopped(self):
        self.client.logout()
        wrong = {"email": "o@example.com", "password": "nope"}
        right = {"email": "O@example.com", "password": "QuietNotebook!2026"}
        for _ in range(9):
            self.assertEqual(self.post("/api/auth/login/", wrong).status_code, 400)
        self.assertEqual(self.post("/api/auth/login/", right).status_code, 200)
        for _ in range(10):
            self.post("/api/auth/login/", wrong)
        self.assertEqual(self.post("/api/auth/login/", right).status_code, 429)
        other = {"email": "x@example.com", "password": "QuietNotebook!2026"}
        self.assertEqual(self.post("/api/auth/login/", other).status_code, 200)

    def test_asking_for_links_is_limited(self):
        codes = [self.post("/api/auth/password/forgot/", {"email": "o@example.com"}).status_code for _ in range(6)]
        self.assertEqual(codes, [200] * 5 + [429])


class PillarNamesStayUsed(Base):
    def test_removed_pillar_without_points_is_not_in_the_balance(self):
        self.day(date(2026, 12, 14), "Code", ("Tests", 0))
        Pillar.objects.filter(pk=self.pillars[2].pk).update(is_active=False)
        names = [p["name"] for p in self.client.get("/api/weeks/2026-12-14/").json()["balance"]]
        self.assertEqual(names, ["Engineering", "Study"])


class StickerTests(Base):
    def test_only_a_day_that_beat_the_one_before_gets_one(self):
        first = self.day(date(2026, 12, 14), "First", ("Code", 0))
        better = self.day(date(2026, 12, 15), "Better", ("Code", 0), ("Ran", 2), ("Walked", 2), ("Swam", 2))
        weaker = self.day(date(2026, 12, 16), "Weaker", ("Ran", 2))
        stickers = [self.client.get(f"/api/logs/{log.id}/").json()["sticker"] for log in (first, better, weaker)]
        self.assertEqual(stickers[0], "")
        self.assertEqual(stickers[1], "ceramic-matcha-mug")
        self.assertEqual(stickers[2], "")
