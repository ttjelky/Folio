from __future__ import annotations

import ast
import re
from datetime import date
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import translation

from accounts.texts import short_date, tr_many
from accounts.texts_uk import PLURALS, TEXTS
from journal.models import ChecklistItem, DailyLog, Project, ProjectChangelog
from journal.services.demo_uk import SAMPLE_UK

User = get_user_model()
BACKEND = Path(__file__).resolve().parent.parent
FIELD = re.compile(r"{\w+}")
CYRILLIC = re.compile("[а-яіїєґ]", re.IGNORECASE)


def _calls(name: str, position: int):
    """The literal texts given to `name` anywhere in the server's code."""
    for path in [*BACKEND.glob("accounts/**/*.py"), *BACKEND.glob("journal/**/*.py")]:
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Call) and getattr(node.func, "id", "") == name:
                text = node.args[position]
                if isinstance(text, ast.Constant):
                    yield text.value, path.name


class TranslationTests(SimpleTestCase):
    def test_every_text_has_a_translation(self):
        for text, where in _calls("tr", 0):
            self.assertIn(text, TEXTS, where)
        for text, where in _calls("tr_many", 2):
            self.assertIn(text, PLURALS, where)

    def test_translations_keep_the_same_values(self):
        for text, translated in TEXTS.items():
            self.assertEqual(sorted(FIELD.findall(text)), sorted(FIELD.findall(translated)), text)
        for text, forms in PLURALS.items():
            for form in forms:
                self.assertEqual(sorted(FIELD.findall(text)), sorted(FIELD.findall(form)), text)

    def test_the_sample_notebook_uses_every_translation(self):
        source = ast.parse((BACKEND / "journal/services/demo.py").read_text(encoding="utf-8"))
        texts = {n.value for n in ast.walk(source) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
        self.assertEqual(set(SAMPLE_UK) - texts, set())

    def test_ukrainian_numbers(self):
        def days(n):
            return tr_many(n, "{n} day mentions this, last on {date}.", "{n} days mention this, last on {date}.", date="-")

        with translation.override("uk"):
            self.assertIn("1 дні,", days(1))
            self.assertIn("3 днях", days(3))
            self.assertIn("11 днях", days(11))
            self.assertIn("21 дні,", days(21))
            self.assertEqual(short_date(date(2026, 12, 9)), "9 груд.")
        with translation.override("en"):
            self.assertEqual(short_date(date(2026, 12, 9)), "Dec 9")


@override_settings(EMAIL_AVAILABLE=True)
class LanguageTests(TestCase):
    def register(self, language: str, email: str = "a@example.com") -> dict:
        self.client.cookies["folio_language"] = language
        response = self.client.post(
            "/api/auth/register/",
            {"email": email, "password": "QuietNotebook!2026", "timezone_name": "Europe/Kyiv"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201)
        return response.json()["user"]

    def test_the_cookie_decides_before_signing_in(self):
        for language, expected in (("uk", "Неправильна пошта або пароль."), ("en", "Invalid email or password.")):
            self.client.cookies["folio_language"] = language
            response = self.client.post(
                "/api/auth/login/", {"email": "no@example.com", "password": "wrong"}, content_type="application/json"
            )
            self.assertContains(response, expected, status_code=400)

    def test_the_browser_decides_without_a_cookie(self):
        response = self.client.post(
            "/api/auth/login/",
            {"email": "no@example.com", "password": "wrong"},
            content_type="application/json",
            headers={"accept-language": "uk-UA,uk;q=0.9"},
        )
        self.assertContains(response, "Неправильна пошта", status_code=400)

    def test_a_new_account_keeps_the_language_and_can_change_it(self):
        self.assertEqual(self.register("uk")["language"], "uk")
        names = [p["name"] for p in self.client.get("/api/pillars/").json()["pillars"]]
        self.assertEqual(names, ["Розробка", "Навчання", "Здоров’я"])

        # The account's choice wins over the cookie of another device.
        self.client.cookies["folio_language"] = "en"
        self.assertContains(self.client.get("/api/calendar/?year=2026&month=12"), "Грудень 2026")

        response = self.client.patch("/api/settings/", {"language": "en"}, content_type="application/json")
        self.assertEqual(response.json()["user"]["language"], "en")
        self.assertContains(self.client.get("/api/calendar/?year=2026&month=12"), "December 2026")
        response = self.client.patch("/api/settings/", {"language": "xx"}, content_type="application/json")
        self.assertEqual(response.status_code, 400)

    def test_the_sample_notebook_is_in_ukrainian(self):
        self.register("uk")
        self.client.post("/api/settings/load-demo/")
        texts = [
            *DailyLog.objects.values_list("day_title", flat=True),
            *DailyLog.objects.values_list("article_markdown", flat=True),
            *ChecklistItem.objects.values_list("title", flat=True),
            *Project.objects.values_list("description", flat=True),
            *ProjectChangelog.objects.values_list("content_markdown", flat=True),
        ]
        for text in texts:
            self.assertRegex(text, CYRILLIC)

    def test_an_email_is_in_the_language_of_the_account(self):
        self.register("uk")
        self.client.logout()
        self.client.cookies["folio_language"] = "en"
        self.client.post("/api/auth/password/forgot/", {"email": "a@example.com"}, content_type="application/json")
        self.assertEqual(mail.outbox[0].subject, "Підтвердьте пошту для Folio")
        self.assertEqual(mail.outbox[1].subject, "Новий пароль для Folio")
        self.assertIn("/reset", mail.outbox[1].body)

    def test_ukrainian_words_tag_the_lines_of_an_update(self):
        from journal.views import _markdown_to_sections

        sections = _markdown_to_sections("- ДОДАНО: пошук\n- виправлено: вхід\n- FIXED: menu")
        self.assertEqual([s["tag"] for s in sections], ["ADDED", "FIXED", "FIXED"])
