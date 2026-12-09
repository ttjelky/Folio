from django.contrib.auth import get_user_model
from django.test import TestCase

User = get_user_model()


class WorkspaceSmokeTests(TestCase):
    def test_health_endpoint_returns_ok(self):
        response = self.client.get("/api/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "service": "folio"})

    def test_custom_user_supports_google_calendar_id(self):
        user = User.objects.create_user(
            username="folio-user",
            password="test-password-123",
            google_calendar_id="folio-cal-123@group.calendar.google.com",
        )
        self.assertEqual(user.google_calendar_id, "folio-cal-123@group.calendar.google.com")
