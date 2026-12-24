from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase

from journal.models import ChecklistItem, DailyLog, Pillar, Project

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
        # Seed two earlier normal days to establish a deterministic rolling baseline
        self.client.get("/api/pillars/")
        eng = Pillar.objects.get(user=self.user, slug="engineering")
        study = Pillar.objects.get(user=self.user, slug="study")

        d1 = DailyLog.objects.create(user=self.user, date=date(2026, 12, 9), day_title="Day 1")
        ChecklistItem.objects.create(daily_log=d1, pillar=eng, title="API setup", effort=4)  # 8.0 pts
        ChecklistItem.objects.create(daily_log=d1, pillar=study, title="Algebra", effort=4)  # 6.0 pts -> 14.0

        d2 = DailyLog.objects.create(user=self.user, date=date(2026, 12, 10), day_title="Day 2")
        ChecklistItem.objects.create(daily_log=d2, pillar=eng, title="Tests", effort=4)  # 8.0 pts
        ChecklistItem.objects.create(daily_log=d2, pillar=study, title="Calculus", effort=4)  # 6.0 pts -> 14.0

        # Rest day in between must NOT dilute or penalize the rolling baseline!
        d_rest = DailyLog.objects.create(
            user=self.user,
            date=date(2026, 12, 8),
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
        self.assertEqual(log["day_title"], "Tests Before Rain")
        self.assertGreaterEqual(len(log["items"]), 3)
        self.assertEqual(log["baseline_score"], 14.0)
        self.assertGreater(log["total_score"], 14.0)
        self.assertGreater(log["delta_percent"], 0.0)

        # Sync to isolated secondary Google Calendar
        sync_res = self.client.post(f"/api/logs/{log['id']}/sync/")
        self.assertEqual(sync_res.status_code, 200)
        sync_payload = sync_res.json()
        self.assertTrue(sync_payload["log"]["google_event_id"].startswith("folio-evt-"))
        self.assertTrue(sync_payload["user"]["google_calendar_id"])

        # Verify Calendar month endpoint includes the synced entry & week summary
        cal_res = self.client.get("/api/calendar/?year=2026&month=12")
        self.assertEqual(cal_res.status_code, 200)
        cal_data = cal_res.json()
        self.assertTrue(cal_data["google_calendar_synced"])
        all_days = [day for wk in cal_data["weeks"] for day in wk["days"]]
        dec11 = next(d for d in all_days if d["date"] == "2026-12-11")
        self.assertEqual(dec11["log"]["day_title"], "Tests Before Rain")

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
        self.assertEqual(created["total_score"], 8.0)
        self.assertTrue(created["google_event_id"])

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

        demo_res = self.client.post("/api/settings/load-demo/")
        self.assertEqual(demo_res.status_code, 200)
        self.assertGreaterEqual(DailyLog.objects.filter(user=self.user).count(), 15)
        self.assertEqual(Project.objects.filter(user=self.user).count(), 3)
