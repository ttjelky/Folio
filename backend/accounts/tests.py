from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings

User = get_user_model()


class WorkspaceSmokeTests(TestCase):
    def test_health_endpoint_returns_ok(self):
        response = self.client.get("/api/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "service": "folio"})

    def test_reminders_by_ping(self):
        cache.clear()
        with patch("config.urls.call_command") as command:
            self.assertEqual(self.client.get("/api/reminders/").status_code, 404)
            with override_settings(REMINDERS_BY_PING=True), patch("config.urls.time.time") as now:
                for now.return_value in (1800, 1900, 3599):
                    self.assertEqual(self.client.get("/api/reminders/").json(), {"status": "ok"})
                command.assert_called_once_with("send_reminders")
                now.return_value = 3600
                self.client.get("/api/reminders/")
                self.assertEqual(command.call_count, 2)
        cache.clear()

    def test_custom_user_supports_google_calendar_id(self):
        user = User.objects.create_user(
            username="folio-user",
            password="test-password-123",
            google_calendar_id="folio-cal-123@group.calendar.google.com",
        )
        self.assertEqual(user.google_calendar_id, "folio-cal-123@group.calendar.google.com")


class AuthApiTests(TestCase):
    def test_csrf_endpoint_sets_cookie(self):
        response = self.client.get("/api/auth/csrf/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("csrftoken", response.cookies)

    def test_me_endpoint_when_anonymous(self):
        response = self.client.get("/api/auth/me/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"authenticated": False, "user": None})

    def test_register_needs_only_email_and_password(self):
        response = self.client.post(
            "/api/auth/register/",
            data={"email": "short@example.com", "password": "QuietNotebook!2026"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["user"]["first_name"], "")

    def test_register_creates_user_and_starts_session(self):
        response = self.client.post(
            "/api/auth/register/",
            data={
                "first_name": "Oleksii",
                "email": "Oleksii@Example.com",
                "password": "QuietNotebook!2026",
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201)
        payload = response.json()
        self.assertTrue(payload["authenticated"])
        self.assertEqual(payload["user"]["first_name"], "Oleksii")
        self.assertEqual(payload["user"]["email"], "oleksii@example.com")

        me_response = self.client.get("/api/auth/me/")
        self.assertEqual(me_response.status_code, 200)
        self.assertTrue(me_response.json()["authenticated"])
        self.assertEqual(me_response.json()["user"]["email"], "oleksii@example.com")

    def test_register_rejects_duplicate_email_case_insensitively(self):
        User.objects.create_user(
            username="oleksii@example.com",
            email="oleksii@example.com",
            first_name="Oleksii",
            password="QuietNotebook!2026",
        )
        response = self.client.post(
            "/api/auth/register/",
            data={
                "first_name": "Another",
                "email": "OLEKSII@example.com",
                "password": "AnotherPassword!2026",
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("email", response.json())

    def test_register_rejects_weak_password(self):
        response = self.client.post(
            "/api/auth/register/",
            data={
                "first_name": "Oleksii",
                "email": "weak@example.com",
                "password": "password123",
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("password", response.json())

    def test_login_and_logout_flow(self):
        User.objects.create_user(
            username="oleksii@example.com",
            email="oleksii@example.com",
            first_name="Oleksii",
            password="QuietNotebook!2026",
        )

        bad_response = self.client.post(
            "/api/auth/login/",
            data={
                "email": "oleksii@example.com",
                "password": "WrongPassword!2026",
            },
            content_type="application/json",
        )
        self.assertEqual(bad_response.status_code, 400)

        login_response = self.client.post(
            "/api/auth/login/",
            data={
                "email": "OLEKSII@example.com",
                "password": "QuietNotebook!2026",
            },
            content_type="application/json",
        )
        self.assertEqual(login_response.status_code, 200)
        self.assertTrue(login_response.json()["authenticated"])
        self.assertEqual(login_response.json()["user"]["first_name"], "Oleksii")

        logout_response = self.client.post("/api/auth/logout/")
        self.assertEqual(logout_response.status_code, 200)
        self.assertFalse(logout_response.json()["authenticated"])

        me_after = self.client.get("/api/auth/me/")
        self.assertEqual(me_after.json(), {"authenticated": False, "user": None})
