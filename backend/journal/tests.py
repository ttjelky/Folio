import base64
import json
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase, override_settings
from django.utils import timezone

from accounts.google import GoogleError
from journal.models import ChecklistItem, DailyLog, Pillar, Project, item_points

User = get_user_model()


class FolioJournalApiTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="oleksii@example.com",
            email="oleksii@example.com",
            first_name="Oleksii",
            password="QuietNotebook!2026",
        )
        self.client.force_login(self.user)

    def test_default_pillars_auto_seed_and_bulk_update(self):
        res = self.client.get("/api/pillars/")
        self.assertEqual(res.status_code, 200)
        pillars = res.json()["pillars"]
        self.assertEqual(len(pillars), 3)
        self.assertEqual(pillars[0]["name"], "Engineering")
        self.assertEqual(pillars[0]["weight"], 2.0)

        bulk_res = self.client.put(
            "/api/pillars/bulk/",
            data={
                "pillars": [
                    {
                        "id": pillars[0]["id"],
                        "name": "Engineering",
                        "description": "Backend & UI",
                        "weight": 2.5,
                        "theme": "eng",
                        "sticker_slug": "pixel-cursor",
                    },
                    {
                        "name": "Creative",
                        "description": "Shaders & design",
                        "weight": 1.5,
                        "theme": "lavender",
                        "sticker_slug": "mini-desk-synth",
                    },
                ]
            },
            content_type="application/json",
        )
        self.assertEqual(bulk_res.status_code, 200)
        updated = bulk_res.json()["pillars"]
        self.assertEqual(len(updated), 2)
        self.assertEqual(updated[0]["weight"], 2.5)
        self.assertEqual(updated[1]["name"], "Creative")

    def test_parse_brain_dump_baseline_math_and_calendar_sync(self):
        # Two earlier normal days: enough for a comparison, too few for a usual level
        self.client.get("/api/pillars/")
        eng = Pillar.objects.get(user=self.user, slug="engineering")
        study = Pillar.objects.get(user=self.user, slug="study")

        d1 = DailyLog.objects.create(user=self.user, date=date(2026, 12, 9), day_title="Day 1")
        ChecklistItem.objects.create(daily_log=d1, pillar=eng, title="API setup", effort=4)  # 10.0 pts
        ChecklistItem.objects.create(daily_log=d1, pillar=study, title="Algebra", effort=4)  # 7.5 pts -> 17.5

        d2 = DailyLog.objects.create(user=self.user, date=date(2026, 12, 8), day_title="Day 2")
        ChecklistItem.objects.create(daily_log=d2, pillar=eng, title="Tests", effort=4)  # 10.0 pts
        ChecklistItem.objects.create(daily_log=d2, pillar=study, title="Calculus", effort=4)  # 7.5 pts -> 17.5

        # A rest day is never the day that others are compared with.
        d_rest = DailyLog.objects.create(
            user=self.user,
            date=date(2026, 12, 10),
            day_title="Rest Walk",
            day_type=DailyLog.DayType.REST,
        )
        ChecklistItem.objects.create(daily_log=d_rest, pillar=study, title="Light reading", effort=1)

        parse_res = self.client.post(
            "/api/logs/parse/",
            data={
                "date": "2026-12-11",
                "raw_brain_dump": (
                    "Shipped the DRF serializer tests for DailyLog in 90m. "
                    "Solved 35 NMT math problems, and ran 5km right before the rain started."
                ),
            },
            content_type="application/json",
        )
        self.assertEqual(parse_res.status_code, 200)
        log = parse_res.json()["log"]
        self.assertEqual(log["day_title"], "Shipped the DRF serializer tests")
        self.assertEqual(log["items"][0]["duration_mins"], 90)
        self.assertIsNone(log["items"][1]["duration_mins"])
        self.assertGreaterEqual(len(log["items"]), 3)
        self.assertEqual(log["baseline_score"], 0.0)
        self.assertEqual(log["pace"]["state"], "calibrating")
        self.assertEqual(log["total_score"], 17.5)
        self.assertEqual(
            log["comparison"],
            {"previous_score": 17.5, "previous_date": "2026-12-09", "points": 0.0, "percent": 0.0},
        )

        # Verify Calendar month endpoint includes the entry & week summary
        cal_res = self.client.get("/api/calendar/?year=2026&month=12")
        self.assertEqual(cal_res.status_code, 200)
        cal_data = cal_res.json()
        all_days = [day for wk in cal_data["weeks"] for day in wk["days"]]
        dec11 = next(d for d in all_days if d["date"] == "2026-12-11")
        self.assertEqual(dec11["log"]["day_title"], log["day_title"])

    def _parse(self, text):
        res = self.client.post(
            "/api/logs/parse/",
            data={"date": "2026-12-11", "raw_brain_dump": text},
            content_type="application/json",
        )
        return res.json()["log"]

    def _append(self, log_id, text):
        return self.client.post(
            f"/api/logs/{log_id}/append/", data={"text": text}, content_type="application/json"
        )

    def test_append_keeps_existing_items_and_adds_new_ones(self):
        log = self._parse("Shipped the DRF serializer tests in 90m. Solved 35 NMT math problems.")
        first = log["items"][0]
        self.client.patch(
            f"/api/logs/{log['id']}/items/{first['id']}/",
            data={"is_completed": False, "effort": 1},
            content_type="application/json",
        )

        res = self._append(log["id"], "Ran 5km before the rain.")
        self.assertEqual(res.status_code, 200)
        after = res.json()
        self.assertEqual([i["id"] for i in after["items"][:2]], [i["id"] for i in log["items"]])
        self.assertFalse(after["items"][0]["is_completed"])
        self.assertEqual(after["items"][0]["effort"], 1)
        self.assertEqual(len(after["items"]), 3)
        self.assertIn("Ran 5km", after["items"][2]["title"])
        self.assertIn("serializer tests", after["raw_brain_dump"])
        self.assertIn("Ran 5km", after["raw_brain_dump"])
        self.assertIn("Ran 5km", after["article_markdown"])

        # Sending the same note twice must not count it twice.
        again = self._append(log["id"], "Ran 5km before the rain.").json()
        self.assertEqual(len(again["items"]), 3)
        self.assertEqual(again["total_score"], after["total_score"])

    def test_append_does_not_rewrite_a_manual_article(self):
        log = self._parse("Shipped the DRF serializer tests in 90m.")
        self.client.patch(
            f"/api/logs/{log['id']}/",
            data={
                "authoring_mode": "manual",
                "day_title": "My Own Title",
                "article_blocks": [{"id": "b-1", "type": "paragraph", "text": "My own words."}],
            },
            content_type="application/json",
        )
        after = self._append(log["id"], "Ran 5km before the rain.").json()
        self.assertEqual(after["day_title"], "My Own Title")
        self.assertEqual(
            [b["text"] for b in after["article_blocks"]], ["My own words.", "Ran 5km before the rain."]
        )

    def test_excerpt_has_no_markdown_marks(self):
        log = self._parse("Shipped the DRF serializer tests in 90m.")
        after = self.client.patch(
            f"/api/logs/{log['id']}/",
            data={
                "lead_subtitle": "",
                "article_blocks": [
                    {"id": "b-1", "type": "paragraph", "text": "**Shipped** `v2` and *slept*, 2 * 3 * 4."}
                ],
            },
            content_type="application/json",
        ).json()
        self.assertEqual(after["excerpt"], "Shipped v2 and slept, 2 * 3 * 4.")

    def test_append_rejects_empty_text_and_other_users_logs(self):
        log = self._parse("Shipped the DRF serializer tests in 90m.")
        self.assertEqual(self._append(log["id"], "   ").status_code, 400)
        other = User.objects.create_user(username="b@example.com", email="b@example.com", password="Quiet!2026x")
        self.client.force_login(other)
        self.assertEqual(self._append(log["id"], "Ran 5km.").status_code, 404)

    def test_manual_editor_create_and_log_archive_filtering(self):
        self.client.get("/api/pillars/")
        eng = Pillar.objects.get(user=self.user, slug="engineering")
        create_res = self.client.post(
            "/api/logs/",
            data={
                "date": "2026-12-11",
                "day_title": "Manual Deep Work",
                "lead_subtitle": "Wrote structured notes with inline photo blocks.",
                "authoring_mode": "manual",
                "article_blocks": [
                    {"id": "b-1", "type": "h2", "text": "Architecture"},
                    {"id": "b-2", "type": "paragraph", "text": "Refactored serializer layer."},
                ],
                "items": [
                    {"title": "Refactored serializer", "pillar_id": eng.id, "effort": 4, "duration_mins": 60}
                ],
                "sync_to_calendar": True,
            },
            content_type="application/json",
        )
        self.assertEqual(create_res.status_code, 201)
        created = create_res.json()
        self.assertEqual(created["total_score"], 10.0)
        # Google is not connected: the entry is saved, but nothing pretends to be synced.
        self.assertEqual(created["google_event_id"], "")
        self.assertIn("not connected", created["sync_error"])

        archive_res = self.client.get("/api/logs/?q=Manual&pillar=engineering")
        self.assertEqual(archive_res.status_code, 200)
        self.assertEqual(len(archive_res.json()["logs"]), 1)

    def test_projects_and_dual_mode_changelogs(self):
        proj_res = self.client.post(
            "/api/projects/",
            data={
                "name": "Folio",
                "description": "Retrospective execution log.",
                "status": "active",
                "latest_version": "v0.4.2",
            },
            content_type="application/json",
        )
        self.assertEqual(proj_res.status_code, 201)
        proj = proj_res.json()
        self.assertEqual(proj["monogram"], "F")
        self.assertEqual(proj["next_version_suggestion"], "v0.4.3")

        # Mode 1: AI Brain-Dump -> Structured Changelog
        cl_ai = self.client.post(
            f"/api/projects/{proj['id']}/changelogs/",
            data={
                "authoring_mode": "ai_dump",
                "raw_input": "Added calendar heatmap day cells. Fixed rolling baseline division bug when fewer than 14 days exist.",
            },
            content_type="application/json",
        )
        self.assertEqual(cl_ai.status_code, 201)
        cl_data = cl_ai.json()["changelog"]
        self.assertEqual(cl_data["version_or_tag"], "v0.4.3")
        tags = {s["tag"] for s in cl_data["sections"]}
        self.assertIn("ADDED", tags)
        self.assertIn("FIXED", tags)

        # Mode 2: Manual Writing
        cl_manual = self.client.post(
            f"/api/projects/{proj['id']}/changelogs/",
            data={
                "authoring_mode": "manual",
                "version_or_tag": "v0.4.4",
                "title": "Manual Markdown Patch Notes",
                "content_markdown": "- ADDED: Rich formatting toolbar\n- IMPROVED: Faster load times",
            },
            content_type="application/json",
        )
        self.assertEqual(cl_manual.status_code, 201)
        proj_after = Project.objects.get(pk=proj["id"])
        self.assertEqual(proj_after.latest_version, "v0.4.4")

    def test_settings_update_and_demo_seeder(self):
        patch_res = self.client.patch(
            "/api/settings/",
            data={
                "first_name": "Oleksii K",
                "llm_provider": "gemini",
                "llm_model": "gemini-2.5-pro",
                "llm_api_key": "secret-test-key",
                "article_tone": "reflective",
            },
            content_type="application/json",
        )
        self.assertEqual(patch_res.status_code, 200)
        user_payload = patch_res.json()["user"]
        self.assertEqual(user_payload["first_name"], "Oleksii K")
        self.assertEqual(user_payload["llm_model"], "gemini-2.5-pro")
        self.assertTrue(user_payload["has_custom_api_key"])
        self.assertNotIn("llm_api_key", user_payload)

        # The saved key must not be sent to a different provider.
        same = self._patch("/api/settings/", {"llm_provider": "gemini", "article_tone": "concise"})
        self.assertTrue(same.json()["user"]["has_custom_api_key"])
        other = self._patch("/api/settings/", {"llm_provider": "openai"})
        self.assertFalse(other.json()["user"]["has_custom_api_key"])

        demo_res = self.client.post("/api/settings/load-demo/")
        self.assertEqual(demo_res.status_code, 200)
        self.assertGreaterEqual(DailyLog.objects.filter(user=self.user).count(), 15)
        self.assertEqual(Project.objects.filter(user=self.user).count(), 3)
        self.assertEqual(DailyLog.objects.exclude(google_event_id="").count(), 0)

        mine = DailyLog.objects.create(user=self.user, date=date(2020, 1, 1), day_title="Mine")
        self.assertEqual(self.client.delete("/api/settings/load-demo/").status_code, 200)
        self.assertEqual(list(DailyLog.objects.filter(user=self.user)), [mine])
        self.assertFalse(Project.objects.filter(user=self.user).exists())

    def _patch(self, url, data):
        return self.client.patch(url, data=data, content_type="application/json")

    def test_invalid_numbers_are_rejected_with_400(self):
        log = self._parse("Shipped the DRF serializer tests.")
        item = log["items"][0]["id"]
        self.assertEqual(self._patch(f"/api/logs/{log['id']}/items/{item}/", {"effort": "abc"}).status_code, 400)
        self.assertEqual(
            self._patch(f"/api/logs/{log['id']}/items/{item}/", {"duration_mins": "x"}).status_code, 400
        )
        self.assertEqual(self._patch(f"/api/logs/{log['id']}/items/{item}/", {"pillar_id": "x"}).status_code, 400)
        bulk = self.client.put(
            "/api/pillars/bulk/", {"pillars": [{"name": "A", "weight": "abc"}]}, content_type="application/json"
        )
        self.assertEqual(bulk.status_code, 400)
        self.assertEqual(self.client.get("/api/calendar/?year=0&month=1").status_code, 400)
        self.assertEqual(self.client.get("/api/logs/by-date/garbage/").status_code, 400)
        self.assertEqual(self._patch("/api/settings/", {"timezone_name": "Mars/Base"}).status_code, 400)

    # --- Scores ---------------------------------------------------------------

    def _day(self, day, efforts, day_type="normal"):
        """Saves a day whose items weigh 1.0x, so its points are the plain effort points."""
        pillar, _ = Pillar.objects.get_or_create(user=self.user, slug="p", defaults={"name": "P"})
        items = [{"title": f"t{i}", "pillar_id": pillar.id, "effort": e} for i, e in enumerate(efforts)]
        res = self.client.post(
            "/api/logs/",
            {"date": day.isoformat(), "day_title": "D", "article_markdown": "x", "day_type": day_type, "items": items},
            content_type="application/json",
        )
        return res.json()

    def _week_of(self, day):
        weeks = self.client.get(f"/api/calendar/?year={day.year}&month={day.month}").json()["weeks"]
        return next(w for w in weeks if any(d["date"] == day.isoformat() for d in w["days"]))

    def test_item_points_grow_with_effort_and_long_hours(self):
        self.assertEqual([item_points(e, None, 1.0) for e in range(1, 6)], [1, 2, 3, 5, 8])
        self.assertEqual(item_points(5, 120, 2.0), 16.0)
        self.assertEqual(item_points(5, 480, 2.0), 40.0)

    def test_day_is_compared_with_the_previous_scored_day(self):
        monday = date(2026, 12, 7)
        self.assertIsNone(self._day(monday, [5, 5])["comparison"])
        self._day(monday + timedelta(days=1), [1], "rest")
        self._day(monday + timedelta(days=2), [])
        log = self._day(monday + timedelta(days=3), [5, 4])
        self.assertEqual(
            log["comparison"],
            {"previous_score": 16.0, "previous_date": "2026-12-07", "points": -3.0, "percent": -18.8},
        )
        for day in (1, 2):
            other = self.client.get(f"/api/logs/by-date/2026-12-{7 + day:02d}/").json()["log"]
            self.assertIsNone(other["comparison"])

    def test_week_average_ignores_rest_and_is_compared_with_the_week_before(self):
        monday = date(2026, 11, 30)  # its week before starts outside the December grid
        for i in range(3):
            self._day(monday - timedelta(days=7 - i), [5])
            self._day(monday + timedelta(days=i), [5, 2])
        self._day(monday + timedelta(days=3), [1], "rest")
        week = self._week_of(date(2026, 12, 1))
        self.assertEqual((week["logged_days"], week["scored_days"]), (4, 3))
        self.assertEqual((week["total_pts"], week["avg_pts_per_day"]), (30.0, 10.0))
        self.assertEqual(week["comparison"], {"previous_score": 8.0, "points": 2.0, "percent": 25.0})
        self._day(monday + timedelta(days=7), [5])  # one day is too little to judge a week
        self.assertIsNone(self._week_of(monday + timedelta(days=7))["comparison"])

    def test_every_page_shows_the_same_numbers(self):
        today = timezone.localdate()
        for i in range(8, 0, -1):
            self._day(today - timedelta(days=i), [5] if i % 2 else [5, 1])
        log = self._day(today, [5, 5])
        archive = self.client.get("/api/logs/").json()
        week = self._week_of(today)
        cell = next(d for d in week["days"] if d["date"] == today.isoformat())
        by_date = self.client.get(f"/api/logs/by-date/{today.isoformat()}/").json()
        for other in (archive["logs"][0], archive["chart_points"][-1], cell["log"], by_date["log"]):
            for field in ("total_score", "baseline_score", "comparison"):
                self.assertEqual(other[field], log[field])
        self.assertEqual(archive["summary"]["baseline_score"], log["baseline_score"])
        self.assertEqual(by_date["previous"]["previous_score"], log["comparison"]["previous_score"])
        self.assertEqual((log["pace"]["state"], cell["heatmap"]), ("above", "high"))
        for field, value in archive["summary"]["this_week"].items():
            self.assertEqual(week[field], value)

    def test_removed_pillar_keeps_past_points(self):
        self.client.get("/api/pillars/")
        eng, study = Pillar.objects.filter(user=self.user, slug__in=["engineering", "study"])
        log = DailyLog.objects.create(user=self.user, date=date(2026, 12, 11))
        ChecklistItem.objects.create(daily_log=log, pillar=eng, title="t", effort=5)
        self.client.delete(f"/api/pillars/{eng.id}/")
        self.client.delete(f"/api/pillars/{study.id}/")
        log.refresh_from_db()
        self.assertEqual(log.total_score, 16.0)
        self.assertEqual([p["slug"] for p in self.client.get("/api/pillars/").json()["pillars"]], ["health"])
        self.assertFalse(Pillar.objects.filter(pk=study.pk).exists())
        added = self.client.post(f"/api/logs/{log.id}/items/", {"title": "New"}, content_type="application/json")
        self.assertEqual(added.json()["items"][-1]["pillar_name"], "Health")

    def test_editing_a_day_also_updates_the_event_of_the_next_one(self):
        self._connect_google()
        first, second = self._day(date(2026, 12, 7), [5]), self._day(date(2026, 12, 8), [4])
        with patch("accounts.google._send", side_effect=[{"id": "a"}, {"id": "b"}]):
            for log in (first, second):
                self.client.post(f"/api/logs/{log['id']}/sync/")
        self._day(date(2026, 12, 7), [4])
        with patch("accounts.google._send", return_value={"id": "x"}) as send:
            self.client.post(f"/api/logs/{first['id']}/sync/")
        events = [json.loads(call[0][0].data)["description"].splitlines()[0] for call in send.call_args_list]
        self.assertEqual(events, ["5.0 pts", "5.0 pts (+0.0% vs Dec 7)"])

    def test_baseline_uses_seven_normal_days(self):
        pillar = Pillar.objects.create(user=self.user, name="P", weight=1.0)
        for i, effort in enumerate([5, 1, 1, 1, 1, 1, 1, 1, 2]):
            log = DailyLog.objects.create(user=self.user, date=date(2026, 12, 1) + timedelta(days=i))
            ChecklistItem.objects.create(daily_log=log, pillar=pillar, title="t", effort=effort)
        self._patch(f"/api/logs/{log.id}/", {"day_title": "x"})
        log.refresh_from_db()
        self.assertEqual(log.baseline_score, 1.0)
        self.assertEqual(log.delta_percent, 100.0)

    def test_today_follows_the_user_timezone(self):
        moment = datetime(2026, 12, 10, 23, 30, tzinfo=UTC)
        for zone, expected in (("Asia/Tokyo", "2026-12-11"), ("America/New_York", "2026-12-10")):
            self.user.timezone_name = zone
            self.user.save()
            with patch("django.utils.timezone.now", return_value=moment):
                self.assertEqual(self.client.get("/api/calendar/").json()["today"], expected)

    def test_parse_does_not_silently_replace_a_manual_article(self):
        DailyLog.objects.create(
            user=self.user, date=date(2026, 12, 11), authoring_mode="manual", day_title="By hand"
        )
        body = {"date": "2026-12-11", "raw_brain_dump": "Ran 5km."}
        res = self.client.post("/api/logs/parse/", body, content_type="application/json")
        self.assertEqual(res.status_code, 409)
        self.assertEqual(DailyLog.objects.get().day_title, "By hand")
        res = self.client.post("/api/logs/parse/", {**body, "overwrite": True}, content_type="application/json")
        self.assertEqual(res.status_code, 200)

    # --- AI -----------------------------------------------------------------

    def test_ai_answer_is_used_and_cleaned(self):
        self.user.llm_provider, self.user.llm_model, self.user.llm_api_key = "anthropic", "claude-opus-5-6", "k"
        self.user.save()
        answer = {
            "day_title": "Дощ і тести",
            "lead_subtitle": "Один рядок.",
            "blocks": [{"type": "h2", "text": "Код"}, {"type": "paragraph", "text": "Написав тести."}],
            "items": [{"title": "Тести", "pillar_id": 999999, "effort": 9, "duration_mins": 0}],
        }
        with patch("journal.services.providers._post") as post:
            post.return_value = {
                "stop_reason": "end_turn",
                "content": [{"type": "text", "text": json.dumps(answer)}],
            }
            res = self.client.post(
                "/api/logs/parse/", {"raw_brain_dump": "Написав тести."}, content_type="application/json"
            ).json()
        self.assertEqual(res["notice"], "")
        self.assertEqual(res["log"]["synthesis_source"], "anthropic")
        self.assertEqual(res["log"]["items"][0]["effort"], 5)
        self.assertIsNone(res["log"]["items"][0]["duration_mins"])

    def test_ai_failure_is_reported_not_hidden(self):
        self.user.llm_api_key = "bad"
        self.user.save()
        from journal.services.providers import ProviderError

        with patch("journal.services.providers._post", side_effect=ProviderError("Gemini rejected the API key.")):
            res = self.client.post(
                "/api/logs/parse/", {"raw_brain_dump": "Ran 5km."}, content_type="application/json"
            ).json()
            polish = self.client.post("/api/logs/polish/", {"text": "Ran."}, content_type="application/json")
        self.assertIn("rejected the API key", res["notice"])
        self.assertEqual(res["log"]["synthesis_source"], "builtin")
        self.assertEqual(polish.status_code, 409)

    def test_rules_add_no_text_of_their_own(self):
        text = "Полагодив баг у бекенді за 2 години. Пробіг 5 км."
        log = self._parse(text)
        self.assertEqual(log["article_markdown"], text)
        self.assertEqual(log["day_title"], "Полагодив баг у бекенді")
        self.assertEqual([i["duration_mins"] for i in log["items"]], [120, None])

    # --- Google Calendar ----------------------------------------------------

    def _connect_google(self):
        self.user.google_refresh_token = "refresh"
        self.user.google_access_token = "access"
        self.user.google_token_expires_at = timezone.now() + timedelta(hours=1)
        self.user.google_calendar_id = "cal@group.calendar.google.com"
        self.user.save()

    def test_a_deleted_dump_can_be_written_again(self):
        def parse(text):
            res = self.client.post(
                "/api/logs/parse/",
                data={"raw_brain_dump": text, "date": "2026-07-01"},
                content_type="application/json",
            )
            self.assertEqual(res.status_code, 200)
            return res.json()["log"]

        first = parse("Fixed the login bug in 40m.")
        self.assertEqual(self.client.delete(f"/api/logs/{first['id']}/").status_code, 200)
        self.assertFalse(self.client.get("/api/logs/by-date/2026-07-01/").json()["exists"])

        second = parse("Ran 5km before the rain.")
        self.assertNotEqual(second["id"], first["id"])
        self.assertEqual(second["raw_brain_dump"], "Ran 5km before the rain.")
        self.assertEqual(ChecklistItem.objects.count(), len(second["items"]))

    def test_sync_creates_updates_and_deletes_the_event(self):
        self._connect_google()
        log = self._parse("Shipped the DRF serializer tests.")
        with patch("accounts.google._send", return_value={"id": "evt1"}) as send:
            res = self.client.post(f"/api/logs/{log['id']}/sync/")
            self.assertEqual(res.json()["log"]["google_event_id"], "evt1")
            event = json.loads(send.call_args[0][0].data)
            self.assertEqual((event["start"]["date"], event["end"]["date"]), ("2026-12-11", "2026-12-12"))
            self.client.post(f"/api/logs/{log['id']}/sync/")
            self.assertEqual(send.call_args[0][0].get_method(), "PUT")
            self.assertEqual(self.client.delete(f"/api/logs/{log['id']}/").json()["sync_error"], "")
            self.assertEqual(send.call_args[0][0].get_method(), "DELETE")

    def test_failed_sync_is_not_marked_as_synced(self):
        log = self._parse("Shipped the DRF serializer tests.")
        self.assertEqual(self.client.post(f"/api/logs/{log['id']}/sync/").status_code, 409)
        self._connect_google()
        with patch("accounts.google._send", side_effect=GoogleError("Google said no.", 500)):
            self.assertEqual(self.client.post(f"/api/logs/{log['id']}/sync/").status_code, 502)
        saved = DailyLog.objects.get(pk=log["id"])
        self.assertEqual((saved.google_event_id, saved.synced_at), ("", None))

    # --- Changelog editing --------------------------------------------------

    def test_changelog_edit_and_delete_keep_latest_version_right(self):
        project = self.client.post("/api/projects/", {"name": "Folio"}, content_type="application/json").json()
        url = f"/api/projects/{project['id']}/changelogs/"
        ids = []
        for day, version in (("2026-12-01", "v0.1.0"), ("2026-12-05", "v0.2.0")):
            body = {
                "authoring_mode": "manual", "version_or_tag": version, "title": version,
                "content_markdown": "- FIXED: a", "published_at": day,
            }
            ids.append(self.client.post(url, body, content_type="application/json").json()["changelog"]["id"])
        res = self._patch(f"{url}{ids[0]}/", {"title": "Old one", "sections": [{"tag": "ADDED", "text": "b"}]})
        self.assertEqual(res.json()["changelog"]["content_markdown"], "- ADDED: b")
        self.assertEqual(res.json()["project"]["latest_version"], "v0.2.0")
        self.assertEqual(self._patch(f"{url}{ids[0]}/", {"title": " "}).status_code, 400)
        self.assertEqual(self.client.delete(f"{url}{ids[1]}/").json()["project"]["latest_version"], "v0.1.0")

    def test_api_key_is_encrypted_in_the_database(self):
        self._patch("/api/settings/", {"llm_api_key": "secret-test-key"})
        with connection.cursor() as cursor:
            cursor.execute("SELECT llm_api_key FROM accounts_user WHERE id = %s", [self.user.pk])
            stored = cursor.fetchone()[0]
        self.assertTrue(stored.startswith("enc:v1:"))
        self.assertNotIn("secret-test-key", stored)
        self.user.refresh_from_db()
        self.assertEqual(self.user.llm_api_key, "secret-test-key")


@override_settings(GOOGLE_CLIENT_ID="client", GOOGLE_CLIENT_SECRET="secret")
class GoogleSignInTests(TestCase):
    def _finish(
        self, claims, scope="openid https://www.googleapis.com/auth/calendar.app.created", next_path="/app/settings"
    ):
        start = self.client.post("/api/auth/google/start/", {"next": next_path}, content_type="application/json")
        self.assertIn("accounts.google.com", start.json()["auth_url"])
        state = self.client.session["google_oauth"]["state"]
        payload = base64.urlsafe_b64encode(json.dumps({"aud": "client", **claims}).encode()).decode().rstrip("=")
        tokens = {
            "id_token": f"h.{payload}.s", "access_token": "a", "refresh_token": "r", "expires_in": 3600, "scope": scope,
        }
        with patch("accounts.google.exchange_code", return_value=tokens), patch(
            "accounts.google._send", return_value={"id": "cal1"}
        ):
            return self.client.get("/api/auth/google/callback/", {"state": state, "code": "c"})

    def test_new_account_gets_its_calendar(self):
        res = self._finish({"sub": "1", "email": "New@example.com", "email_verified": True, "given_name": "N"})
        self.assertTrue(res.url.endswith("/onboarding"))
        user = User.objects.get(google_sub="1")
        self.assertEqual((user.email, user.google_calendar_id), ("new@example.com", "cal1"))
        self.assertTrue(user.google_calendar_connected)

    def test_existing_email_is_not_taken_over(self):
        User.objects.create_user(username="a", email="a@example.com", password="Quiet!2026x")
        res = self._finish({"sub": "2", "email": "a@example.com", "email_verified": True})
        self.assertTrue(res.url.endswith("google=email_taken"))
        self.assertFalse(self.client.get("/api/auth/me/").json()["authenticated"])

    def test_connecting_from_settings(self):
        user = User.objects.create_user(username="a", email="a@example.com", password="Quiet!2026x")
        self.client.force_login(user)
        res = self._finish({"sub": "3", "email": "other@gmail.com", "email_verified": True})
        self.assertTrue(res.url.endswith("/app/settings?google=connected"))
        user.refresh_from_db()
        self.assertEqual((user.google_connected_email, user.google_refresh_token), ("other@gmail.com", "r"))

        res = self._finish({"sub": "3", "email": "other@gmail.com"}, next_path="/app/settings?section=connections")
        self.assertTrue(res.url.endswith("/app/settings?section=connections&google=connected"))

    def test_wrong_state_and_missing_setup_are_refused(self):
        self.client.post("/api/auth/google/start/", {}, content_type="application/json")
        res = self.client.get("/api/auth/google/callback/", {"state": "forged", "code": "c"})
        self.assertTrue(res.url.endswith("google=expired"))
        with override_settings(GOOGLE_CLIENT_ID=""):
            self.assertEqual(self.client.post("/api/auth/google/start/").status_code, 503)
