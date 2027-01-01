import logging
import re
import sys
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings

from accounts.crashes import MailCrashes
from config import urls

User = get_user_model()
PASSWORD = "QuietNotebook!2026"


def token_in(letter) -> str:
    return re.search(r"token=(\S+)", letter.body).group(1)


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.user = User.objects.create_user(username="o@example.com", email="o@example.com", password=PASSWORD)
        self.client.force_login(self.user)

    def post(self, url, body=None, client=None):
        return (client or self.client).post(f"/api/{url}/", body or {}, content_type="application/json")

    def confirm(self, token):
        return self.post("auth/email/confirm", {"token": token}, self.client_class())


@override_settings(EMAIL_AVAILABLE=True)
class EmailAddressTests(Base):
    def test_a_new_account_confirms_its_address(self):
        new = self.client_class()
        res = self.post("auth/register", {"email": "new@example.com", "password": PASSWORD}, new)
        self.assertFalse(res.json()["user"]["email_confirmed"])
        token = token_in(mail.outbox[0])
        self.assertEqual(self.confirm(token + "x").status_code, 400)
        self.assertEqual(self.confirm(token).json(), {"email": "new@example.com"})
        self.assertEqual(self.confirm(token).status_code, 200)
        self.assertTrue(new.get("/api/auth/me/").json()["user"]["email_confirmed"])

    def test_another_address_needs_the_password_and_its_own_letter(self):
        # The old way around the password.
        self.client.patch("/api/settings/", {"email": "n@example.com"}, content_type="application/json")
        res = self.post("auth/email/change", {"email": "n@example.com", "password": "wrong"})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(len(mail.outbox), 0)
        res = self.post("auth/email/change", {"email": "N@example.com", "password": PASSWORD})
        self.assertTrue(res.json()["sent"])
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "o@example.com")
        self.assertEqual(mail.outbox[0].to, ["n@example.com"])

        token = token_in(mail.outbox[0])
        self.assertEqual(self.confirm(token).status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual((self.user.email, self.user.email_confirmed), ("n@example.com", True))
        self.assertEqual(mail.outbox[1].to, ["o@example.com"])

    def test_an_address_taken_meanwhile_or_a_letter_from_before_is_refused(self):
        self.post("auth/email/change", {"email": "a@example.com", "password": PASSWORD})
        self.post("auth/email/change", {"email": "b@example.com", "password": PASSWORD})
        first, second = (token_in(letter) for letter in mail.outbox)
        other = User.objects.create_user(username="a", email="a@example.com")
        self.assertEqual(self.confirm(first).status_code, 400)
        other.delete()
        self.assertEqual(self.confirm(second).status_code, 200)
        self.assertEqual(self.confirm(first).status_code, 400)

    def test_letters_are_limited(self):
        codes = [self.post("auth/email/send").status_code for _ in range(6)]
        self.assertEqual(codes, [200] * 5 + [429])

    def test_without_email_it_changes_at_once(self):
        with override_settings(EMAIL_AVAILABLE=False):
            res = self.post("auth/email/change", {"email": "n@example.com", "password": PASSWORD})
        self.assertEqual(res.json()["user"]["email"], "n@example.com")
        self.assertFalse(res.json()["user"]["email_confirmed"])

    def test_an_account_without_a_password_sets_one_first(self):
        self.user.set_unusable_password()
        self.user.save()
        self.client.force_login(self.user)
        for url in ("auth/email/change", "auth/password/change"):
            self.assertEqual(self.post(url, {"email": "n@example.com", "password": PASSWORD}).status_code, 400)


class PasswordChangeTests(Base):
    def test_it_needs_the_present_one_and_ends_other_sessions(self):
        elsewhere = self.client_class()
        elsewhere.force_login(self.user)
        new = "BrandNewNotebook!9"
        self.assertEqual(self.post("auth/password/change", {"current": "wrong", "password": new}).status_code, 400)
        weak = self.post("auth/password/change", {"current": PASSWORD, "password": "123"})
        self.assertIn("password", weak.json())
        self.assertEqual(self.post("auth/password/change", {"current": PASSWORD, "password": new}).status_code, 200)
        self.assertTrue(self.client.get("/api/auth/me/").json()["authenticated"])
        self.assertFalse(elsewhere.get("/api/auth/me/").json()["authenticated"])

    def test_guessing_is_stopped(self):
        codes = [self.post("auth/password/change", {"current": "x", "password": "y"}).status_code for _ in range(6)]
        self.assertEqual(codes, [400] * 5 + [429])

    @override_settings(SIGN_UPS_PER_ADDRESS=2)
    def test_sign_ups_from_one_address_are_limited(self):
        def sign_up(n):
            body = {"email": f"n{n}@example.com", "password": PASSWORD}
            return self.post("auth/register", body, self.client_class()).status_code

        self.assertEqual([sign_up(n) for n in range(3)], [201, 201, 429])


class CrashTests(Base):
    def test_only_names_and_places_are_logged(self):
        with self.assertLogs("folio.crash", "ERROR") as logs:
            good = {"kind": "TypeError", "place": "LogPage-a_1.js:1:204", "page": "/app/log"}
            self.assertEqual(self.post("crash", good).status_code, 204)
            self.post("crash", {"kind": "my secret day", "place": "x\nFAKE", "page": "/p/token123"})
        self.assertIn("TypeError at LogPage-a_1.js:1:204 on /app/log", logs.output[0])
        self.assertIn("? at ? on ?", logs.output[1])

    @override_settings(ERRORS_TO="owner@example.com", EMAIL_AVAILABLE=True)
    def test_the_owner_gets_one_letter_without_the_message(self):
        handler = MailCrashes()
        for _ in range(2):
            try:
                raise ValueError("words of a user")
            except ValueError:
                record = logging.LogRecord("django.request", logging.ERROR, "", 0, "x", None, sys.exc_info())
            with patch.object(threading.Thread, "start", threading.Thread.run):
                handler.emit(record)
        handler.emit(logging.LogRecord("django.request", logging.ERROR, "", 0, "Bad Gateway", None, None))
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("ValueError at", mail.outbox[0].body)
        self.assertNotIn("words", mail.outbox[0].body)


class PageTests(TestCase):
    def test_the_page_names_its_scripts_and_hides_shared_projects(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "index.html").write_text("<script>a()</script><i>__FOLIO_URL__</i>", encoding="utf-8")
            urls.built_page.cache_clear()
            self.addCleanup(urls.built_page.cache_clear)
            with override_settings(FRONTEND_DIST=folder, FRONTEND_URL="https://folio.test"):
                page = urls.interface(RequestFactory().get("/app"))
                shared = urls.interface(RequestFactory().get("/p/abc"))
        self.assertIn(b"https://folio.test", page.content)
        self.assertRegex(page._csp_config["script-src"][1], r"^'sha256-.{44}'$")
        self.assertNotIn("X-Robots-Tag", page)
        self.assertEqual(shared["X-Robots-Tag"], "noindex")
