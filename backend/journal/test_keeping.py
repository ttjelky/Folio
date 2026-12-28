import io
import json
import urllib.error
import zipfile
from datetime import UTC, date, datetime, time
from unittest.mock import patch

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import override_settings

from accounts import push
from accounts.models import PushDevice
from journal.models import ChecklistItem, DailyLog, DayNote, Pillar, Project, ProjectChangelog, YearReview
from journal.services.archive import PAGE_DAYS
from journal.services.github import read_message
from journal.test_more import JPEG, Base, User

PUSH_URL = "https://fcm.googleapis.com/fcm/send/abc"


class LanguageOfTheNotesTests(Base):
    def rule_for(self, notes, **settings):
        self.user.llm_provider, self.user.llm_api_key = "anthropic", "k"
        for name, value in settings.items():
            setattr(self.user, name, value)
        self.user.save()
        with patch("journal.services.llm.providers.generate") as generate:
            generate.return_value = {
                "day_title": "A day", "lead_subtitle": "", "items": [], "blocks": [{"type": "paragraph", "text": "Text."}],
            }
            res = self.post("/api/logs/parse/", {"raw_brain_dump": notes, "overwrite": True})
        self.assertLess(res.status_code, 300)
        return generate.call_args.args[1]

    def test_the_entry_is_written_in_the_language_of_the_notes_not_of_the_interface(self):
        ukrainian = "Задеплоїв Folio на Render, полагодив login bug і пройшов тему з історії."
        self.assertIn("in Ukrainian, in its own alphabet", self.rule_for(ukrainian, language="en"))
        english = "Deployed Folio, fixed the login and read about Київ."
        rule = self.rule_for(english, language="uk")
        self.assertNotIn("Ukrainian", rule)
        self.assertIn("which is English", rule)
        self.assertNotIn("in Ukrainian", self.rule_for("Сегодня был хороший день, мы гуляли.", language="uk"))


class RegenerateTests(Base):
    def setUp(self):
        super().setUp()
        text = "Shipped the login page. Ran 5km. Read a chapter."
        self.log = self.post("/api/logs/parse/", {"raw_brain_dump": text}).json()["log"]
        self.url = f"/api/logs/{self.log['id']}/"

    def test_changed_items_survive_and_everything_can_be_put_back(self):
        login, run, _ = self.log["items"]
        self.patch(f"{self.url}items/{login['id']}/", {"title": "Login is live", "effort": 5})
        self.post(f"{self.url}items/", {"title": "Called mum", "effort": 1})
        before = self.client.get(self.url).json()

        body = {"raw_brain_dump": "Shipped the login page. Read a chapter. Wrote a letter."}
        after = self.post(f"{self.url}regenerate/", body).json()
        self.assertEqual(
            [i["title"] for i in after["items"]], ["Login is live", "Read a chapter", "Wrote a letter", "Called mum"]
        )
        self.assertEqual(after["items"][0]["effort"], 5)
        self.assertNotIn(run["title"], [i["title"] for i in after["items"]])

        restored = self.post(f"{self.url}restore/").json()
        for field in ("raw_brain_dump", "day_title", "article_markdown", "total_score"):
            self.assertEqual(restored[field], before[field])
        self.assertEqual([i["title"] for i in restored["items"]], [i["title"] for i in before["items"]])
        self.assertEqual(self.post(f"{self.url}restore/").status_code, 409)

    def test_undo_never_takes_a_later_edit_away(self):
        after = self.post(f"{self.url}regenerate/").json()
        self.patch(f"{self.url}items/{after['items'][0]['id']}/", {"effort": 1})
        self.assertEqual(self.post(f"{self.url}restore/").status_code, 409)

    def test_ai_is_told_what_stays_on_the_list(self):
        self.patch(f"{self.url}items/{self.log['items'][0]['id']}/", {"title": "Login is live"})
        self.use_ai()
        with patch("journal.services.llm.providers.generate") as generate:
            generate.return_value = {
                "day_title": "T",
                "lead_subtitle": "",
                "blocks": [{"type": "paragraph", "text": "x"}],
                "items": [],
            }
            res = self.post(f"{self.url}regenerate/").json()
            self.assertEqual(json.loads(generate.call_args.args[2])["already_listed"], ["Login is live"])
        self.assertEqual([i["title"] for i in res["items"]], ["Login is live"])

    def test_only_what_the_editor_changed_counts_as_changed(self):
        items = [{**i, "effort": 5 if n == 0 else i["effort"]} for n, i in enumerate(self.log["items"])]
        self.patch(self.url, {"items": items})
        edited = ChecklistItem.objects.filter(is_edited=True).values_list("title", flat=True)
        self.assertEqual(list(edited), [items[0]["title"]])


class ArchivePageTests(Base):
    def test_months_come_whole_and_one_after_another(self):
        for month, days in ((12, 20), (11, 20), (10, 20), (9, 5)):
            for day in range(1, days + 1):
                DailyLog.objects.create(user=self.user, date=date(2026, month, day), day_title="Day")
        first = self.client.get("/api/logs/").json()
        self.assertGreaterEqual(len(first["logs"]), PAGE_DAYS)
        self.assertEqual((len(first["logs"]), first["next_before"]), (40, "2026-11-01"))
        self.assertEqual((first["summary"]["total_dumps"], "article_markdown" in first["logs"][0]), (65, False))
        rest = self.client.get("/api/logs/?before=2026-11-01").json()
        self.assertEqual((len(rest["logs"]), rest["next_before"]), (25, None))
        # What is on the page stays there after a reload.
        again = self.client.get("/api/logs/?through=2026-10-01").json()
        self.assertEqual((len(again["logs"]), again["next_before"]), (60, "2026-10-01"))

    def test_question_reaches_old_days_of_a_long_archive(self):
        old = self.day(date(2020, 5, 1), "Swam across the lake", ("Swam", 2))
        for day in range(1, 29):
            DailyLog.objects.create(user=self.user, date=date(2026, 11, day), day_title="Work", lead_subtitle="x" * 300)
        self.use_ai()
        with (
            patch("journal.services.archive.MAX_ARCHIVE_CHARS", 3000),
            patch("journal.services.archive.providers.generate") as generate,
        ):
            generate.side_effect = [
                {"words": ["swam", "swim"], "from_date": "", "to_date": "soon"},
                {"answer": "In May 2020.", "entry_ids": [old.id]},
            ]
            res = self.post("/api/logs/ask/", {"question": "When did I do water sport?"}).json()
            sent = json.loads(generate.call_args.args[2])
        self.assertEqual([lg["id"] for lg in res["logs"]], [old.id])
        self.assertIn(old.id, [entry["id"] for entry in sent["entries"]])
        self.assertEqual(sent["entries_left_out"], 29 - len(sent["entries"]))


class DayNoteTests(Base):
    def test_notes_wait_until_an_entry_takes_them_in(self):
        day = "2026-12-01"
        first = self.post("/api/notes/", {"date": day, "text": " Fixed the login "}).json()
        second = self.post("/api/notes/", {"date": day, "text": "Ran 5km"}).json()
        foreign = DayNote.objects.create(user=self.other, date=date(2026, 12, 1), text="Not yours")
        self.assertEqual(self.post("/api/notes/", {"text": " "}).status_code, 400)
        self.assertEqual(self.client.delete(f"/api/notes/{foreign.id}/").status_code, 404)
        listed = self.client.get(f"/api/notes/?date={day}").json()["notes"]
        self.assertEqual([n["text"] for n in listed], ["Fixed the login", "Ran 5km"])
        self.assertEqual(self.look_back()["notes_date"], day)

        log = self.post(
            "/api/logs/parse/",
            {"raw_brain_dump": "Fixed the login", "date": day, "note_ids": [first["id"], foreign.id]},
        ).json()["log"]
        self.assertEqual(set(DayNote.objects.values_list("id", flat=True)), {second["id"], foreign.id})
        self.post(f"/api/logs/{log['id']}/append/", {"text": "Ran 5km", "note_ids": [second["id"]]})
        self.assertEqual(self.look_back()["notes_date"], None)


class YearTests(Base):
    def fill(self):
        for day in range(1, 22):
            self.day(date(2025, 3, day), f"March {day}", ("Ran", 2), *([("Shipped", 0)] if day == 9 else []))
        project = Project.objects.create(user=self.user, name="Folio")
        for version in ("v1", "v2"):
            ProjectChangelog.objects.create(
                project=project, version_or_tag=version, title=version, published_at=date(2025, 4, 1)
            )

    def test_year_without_scores_and_text_written_once(self):
        self.fill()
        self.use_ai()
        year = self.client.get("/api/years/2025/").json()
        self.assertEqual((year["logged_days"], year["items_done"], year["needs_text"]), (21, 22, True))
        self.assertEqual([m["day_title"] for m in year["months"]], ["March 9"])
        self.assertEqual(sum(row["share"] for row in year["effort"]), 100)
        self.assertEqual(
            year["projects"], [{"name": "Folio", "updates": 2, "first_version": "v1", "last_version": "v2"}]
        )
        with patch("journal.services.years.providers.generate", return_value={"text": "A year."}) as generate:
            self.assertEqual(self.post("/api/years/2025/").json()["text"], "A year.")
            self.assertFalse(self.post("/api/years/2025/").json()["needs_text"])
            self.assertEqual(generate.call_count, 1)

    def test_offered_only_around_new_year(self):
        self.fill()
        for now, year in ((datetime(2026, 1, 5, 9, tzinfo=UTC), 2025), (datetime(2026, 1, 20, 9, tzinfo=UTC), None)):
            with patch("django.utils.timezone.now", return_value=now):
                self.client.force_login(self.user)
                self.assertEqual(self.look_back()["year"], year)


def answer(body):
    return io.BytesIO(json.dumps(body).encode())


def commit(sha, message, parents=1):
    return {"sha": sha * 40, "commit": {"message": message, "committer": {"date": "2026-12-20T10:00:00Z"}}, "parents": [{}] * parents}


class GitHubTests(Base):
    def setUp(self):
        super().setUp()
        self.project = Project.objects.create(user=self.user, name="Folio")
        self.url = f"/api/projects/{self.project.id}/"

    def test_address_is_understood_and_never_public(self):
        res = self.patch(self.url, {"github_repo": "https://github.com/ttj/folio.git"}).json()
        self.assertEqual(res["github_repo"], "ttj/folio")
        for bad in ("https://example.com/a/b", "a/..", "folio", "a/b@evil.com?x"):
            self.assertEqual(self.patch(self.url, {"github_repo": bad}).status_code, 400, bad)
        token = self.post(f"{self.url}share/").json()["share_token"]
        self.assertNotIn("ttj", self.client.get(f"/api/public/projects/{token}/").content.decode())

    def test_the_whole_message_is_read(self):
        message = (
            "Keep unsent work\n\nWork that could be lost\n- A renamed item keeps its project, and\n  its update\n"
            "- Drafts\n\nThis paragraph is long enough to be broken into two lines by\nthe editor.\n\n"
            "Co-Authored-By: Someone <a@example.com>\nSigned-off-by: B <b@example.com>\n"
        )
        self.assertEqual(
            read_message(message),
            "Keep unsent work\nWork that could be lost\n- A renamed item keeps its project, and its update\n- Drafts\n"
            "This paragraph is long enough to be broken into two lines by the editor.",
        )
        self.assertEqual(read_message("\n"), "")

    def test_latest_commits_and_the_update_that_tells_about_them(self):
        self.assertEqual(self.client.get(f"{self.url}commits/").status_code, 409)
        self.patch(self.url, {"github_repo": "ttj/folio"})
        self.patch("/api/settings/", {"github_token": "secret"})
        self.assertTrue(self.client.get("/api/settings/").json()["user"]["has_github_token"])
        old = {"project": self.project, "version_or_tag": "v0", "title": "Old", "raw_input": "- Add it\n- More"}
        ProjectChangelog.objects.create(**old)
        self.post(f"{self.url}changelogs/", {"raw_input": "Something", "version_or_tag": "v1", "github_sha": "b" * 40})
        with patch("journal.services.github.urllib.request.urlopen") as urlopen:
            urlopen.return_value = answer(
                [commit("d", "Merge", 2), commit("c", "New\n\nBody"), commit("b", "Fix it"), commit("a", "Add it")]
            )
            found = self.client.get(f"{self.url}commits/").json()["commits"]
            self.assertEqual(
                [(c["sha"][0], c["subject"], c["told_in"]) for c in found],
                [("c", "New", ""), ("b", "Fix it", "v1"), ("a", "Add it", "v0")],
            )
            self.assertEqual(found[0]["text"], "New\nBody")
            self.assertEqual(urlopen.call_args.args[0].get_header("Authorization"), "Bearer secret")
            urlopen.return_value = answer({"message": "odd"})
            self.assertEqual(self.client.get(f"{self.url}commits/").status_code, 502)
            urlopen.side_effect = [urllib.error.HTTPError("", 401, "", {}, None)]
            res = self.client.get(f"{self.url}commits/")
        self.assertEqual(res.status_code, 502)
        self.assertIn("token", res.json()["detail"])


@override_settings(EMAIL_AVAILABLE=True)
class PushTests(Base):
    def remind(self):
        User.objects.update(reminded_on=None, reminder_time=time(20, 0))
        with patch("accounts.management.commands.send_reminders.datetime") as clock:
            clock.now.side_effect = lambda zone: datetime(2026, 12, 20, 19, tzinfo=UTC).astimezone(zone)
            call_command("send_reminders", stdout=io.StringIO(), stderr=io.StringIO())

    def test_only_real_push_services_are_accepted(self):
        for bad in (
            "http://fcm.googleapis.com/x", "https://localhost/x", "https://fcm.googleapis.com.evil.com/x",
            "https://fcm.googleapis.com:8080/x", "https://a@fcm.googleapis.com/x", "https://evilpush.apple.com/x", "",
        ):
            self.assertEqual(self.post("/api/auth/push/", {"endpoint": bad}).status_code, 400, bad)
        self.assertEqual(self.post("/api/auth/push/", {"endpoint": PUSH_URL}).status_code, 204)
        self.client.force_login(self.other)
        self.post("/api/auth/push/", {"endpoint": PUSH_URL})
        self.assertEqual(PushDevice.objects.get().user, self.other)

    def test_reminder_goes_to_devices_and_forgets_dead_ones(self):
        PushDevice.objects.create(user=self.user, endpoint=PUSH_URL)
        self.patch("/api/settings/", {"reminder_by_email": False})
        self.other.delete()
        with patch("accounts.push.send") as send:
            self.remind()
            send.assert_called_once_with(PUSH_URL)
            self.assertEqual(len(mail.outbox), 0)
            send.side_effect = push.DeviceGone
            self.remind()
        self.assertFalse(PushDevice.objects.exists())

    def test_request_is_signed_for_the_service(self):
        with patch("accounts.push.urllib.request.OpenerDirector.open") as opened:
            push.send(PUSH_URL)
        req = opened.call_args.args[0]
        scheme, token, key = req.get_header("Authorization").replace("t=", "").replace("k=", "").split(" ")
        header, claims, signature = token.rstrip(",").split(".")
        self.assertEqual((scheme, key), ("vapid", push.public_key()))
        self.assertEqual(json.loads(push.base64.urlsafe_b64decode(claims + "=="))["aud"], "https://fcm.googleapis.com")
        raw = push.base64.urlsafe_b64decode(signature + "==")
        from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

        der = encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
        public = push._key(push.settings.SECRET_KEY).public_key()
        public.verify(der, f"{header}.{claims}".encode(), push.ec.ECDSA(push.hashes.SHA256()))


class BackupTests(Base):
    def bring(self, content):
        return self.client.post("/api/settings/import/", {"file": SimpleUploadedFile("folio.zip", content)})

    def test_a_copy_comes_back_whole_and_only_once(self):
        Pillar.objects.filter(pk=self.pillars[0].pk).update(weight=2.5, name="Крафт")
        project = Project.objects.create(user=self.user, name="Folio", github_repo="a/b")
        log = self.post("/api/logs/parse/", {"raw_brain_dump": "Shipped the login for Folio. Ran 5km."}).json()["log"]
        self.post(
            f"/api/projects/{project.id}/changelogs/",
            {"raw_input": "Login.", "photos": [JPEG], "item_ids": [log["items"][0]["id"]]},
        )
        self.post("/api/notes/", {"text": "Later"})
        YearReview.objects.create(user=self.user, year=2025, text="A year.", facts="f")
        original = self.client.get(f"/api/logs/{log['id']}/").json()
        content = self.client.get("/api/settings/export/").content

        self.assertEqual(self.bring(content).json(), {"days": 0, "skipped_days": 1, "projects": 0, "updates": 0})
        self.client.force_login(self.other)
        self.assertEqual(self.bring(content).json(), {"days": 1, "skipped_days": 0, "projects": 1, "updates": 1})
        copy = self.client.get(f"/api/logs/by-date/{log['date']}/").json()["log"]
        for field in ("day_title", "raw_brain_dump", "article_blocks", "total_score", "authoring_mode"):
            self.assertEqual(copy[field], original[field], field)
        self.assertEqual([i["project_name"] for i in copy["items"]], ["Folio", None])
        mine = self.client.get("/api/projects/").json()["projects"][0]
        self.assertEqual((mine["github_repo"], mine["waiting_items"]), ("a/b", []))
        self.assertEqual(len(mine["changelogs"][0]["photos"]), 1)
        self.assertEqual(DayNote.objects.filter(user=self.other).count(), 1)
        self.assertEqual(YearReview.objects.get(user=self.other).text, "A year.")
        self.bring(content)
        self.assertEqual(ProjectChangelog.objects.filter(project__user=self.other).count(), 1)

    def test_strange_files_add_nothing(self):
        def pack(data):
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("folio.json", json.dumps(data))
            return buffer.getvalue()

        good = {"pillars": [], "projects": [], "days": [{"date": "2026-12-01", "title": "Old", "article": "# Hi"}]}
        broken = {**good, "days": [*good["days"], {"date": "yesterday"}]}
        for content in (b"nonsense", pack([]), pack({}), pack(broken), pack({**good, "pillars": [{"name": "x"}]})):
            self.assertEqual(self.bring(content).status_code, 400)
        self.assertEqual(self.client.post("/api/settings/import/").status_code, 400)
        self.assertFalse(DailyLog.objects.exists())
        # A file made before copies could be read back.
        self.assertEqual(self.bring(pack(good)).json()["days"], 1)


class DeleteAccountTests(Base):
    def test_needs_the_password_and_takes_everything_of_one_user(self):
        self.day(date(2026, 12, 1), "Mine", ("Ran", 2))
        DailyLog.objects.create(user=self.other, date=date(2026, 12, 1))
        self.assertEqual(self.post("/api/auth/delete/", {"confirm": "nope"}).status_code, 400)
        self.assertEqual(self.post("/api/auth/delete/", {"confirm": "QuietNotebook!2026"}).status_code, 200)
        self.assertEqual(list(User.objects.all()), [self.other])
        self.assertEqual(DailyLog.objects.count(), 1)
        self.assertFalse(self.client.get("/api/auth/me/").json()["authenticated"])

    def test_google_account_confirms_with_its_email(self):
        self.user.set_unusable_password()
        self.user.save()
        self.client.force_login(self.user)
        self.assertEqual(self.post("/api/auth/delete/", {"confirm": "x@example.com"}).status_code, 400)
        self.assertEqual(self.post("/api/auth/delete/", {"confirm": "O@example.com"}).status_code, 200)
