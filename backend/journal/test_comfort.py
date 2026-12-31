"""Answers shown while they are written, the wish for a new article, searching and asking further."""

import json
from datetime import date
from unittest.mock import patch

from journal.models import DailyLog, Project
from journal.services.live import read_draft, read_unfinished
from journal.services.providers import ProviderError
from journal.services.stopping import stop_request
from journal.test_more import Base

ANSWER = {
    "day_title": "Дощ і «тести»",
    "lead_subtitle": "One line.",
    "blocks": [{"type": "h2", "text": "Code"}, {"type": "paragraph", "text": 'Wrote "tests" \\ and\nran.'}],
    "items": [{"title": "Tests", "pillar_id": 0, "project_id": 0, "effort": 2, "duration_mins": 0}],
}


class FakeStream:
    """What urlopen gives: a context manager whose lines are server-sent events."""

    def __init__(self, events, broken=None):
        self.events, self.broken, self.closed = events, broken, False

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.closed = True

    def __iter__(self):
        for event in self.events:
            yield f"data: {json.dumps(event)}\n".encode()
            yield b"\n"
        if self.broken:
            raise self.broken


def pieces(text, size=9):
    return [text[i : i + size] for i in range(0, len(text), size)]


def claude(text, stop="end_turn"):
    return [
        {"type": "message_start", "message": {}},
        {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "Hm"}},
        *({"type": "content_block_delta", "delta": {"type": "text_delta", "text": p}} for p in pieces(text)),
        {"type": "message_delta", "delta": {"stop_reason": stop}},
    ]


def gemini(text):
    return [
        *({"candidates": [{"content": {"parts": [{"text": p}]}}]} for p in pieces(text)),
        {"candidates": [{"finishReason": "STOP"}]},
    ]


def openai(text):
    return [
        {"choices": [{"delta": {"role": "assistant"}}]},
        *({"choices": [{"delta": {"content": p}}]} for p in pieces(text)),
        {"choices": []},
    ]


class LiveBase(Base):
    def setUp(self):
        super().setUp()
        self.use_ai()
        self.text = json.dumps(ANSWER)
        self.asked = {"raw_brain_dump": "Wrote tests.", "date": "2026-12-01", "live": True}

    def use(self, provider):
        self.user.llm_provider = provider
        self.user.save()

    def live(self, url, body, stream):
        with (
            patch("journal.services.providers.urllib.request.urlopen", return_value=stream) as urlopen,
            patch("journal.services.live.PAUSE_SECONDS", 0),
        ):
            res = self.post(url, body)
            lines = [json.loads(line) for line in b"".join(res.streaming_content).splitlines()]
        self.sent = json.loads(urlopen.call_args.args[0].data)
        return lines


class LiveTests(LiveBase):
    def test_every_provider_is_read_while_it_writes(self):
        for provider, events in (("anthropic", claude), ("gemini", gemini), ("openai", openai)):
            with self.subTest(provider):
                self.use(provider)
                stream = FakeStream(events(self.text))
                *drafts, last = self.live("/api/logs/parse/", self.asked, stream)
                self.assertGreater(len(drafts), 5)
                titles = [line["draft"]["title"] for line in drafts]
                self.assertTrue(all(ANSWER["day_title"].startswith(title) for title in titles))
                self.assertEqual(drafts[-1]["draft"]["blocks"], ANSWER["blocks"])
                self.assertEqual(last["done"]["log"]["day_title"], ANSWER["day_title"])
                self.assertEqual(last["done"]["log"]["synthesis_source"], provider)
                self.assertTrue(stream.closed)

    def test_an_answer_that_breaks_off_is_written_by_rules(self):
        self.use("anthropic")
        half = claude(self.text)[:8]
        for stream in (
            FakeStream(half, broken=ConnectionResetError()),
            FakeStream([*half, {"type": "error", "error": {"type": "overloaded_error"}}]),
            FakeStream(half),
            FakeStream(claude(self.text, stop="max_tokens")),
        ):
            last = self.live("/api/logs/parse/", self.asked, stream)[-1]
            self.assertEqual(last["done"]["log"]["synthesis_source"], "builtin")
            self.assertIn("without AI", last["done"]["notice"])

    def test_stop_hangs_up_and_changes_nothing(self):
        self.use("anthropic")
        stop_request(self.user, "request-1")
        stream = FakeStream(claude(self.text))
        lines = self.live("/api/logs/parse/", {**self.asked, "request_id": "request-1"}, stream)
        self.assertEqual((len(lines), lines[0]["failed"]["code"]), (1, "stopped"))
        self.assertTrue(stream.closed)
        self.assertFalse(DailyLog.objects.exists())

    def test_the_day_is_written_even_when_nobody_waits(self):
        self.use("anthropic")
        with (
            patch("journal.services.providers.urllib.request.urlopen", return_value=FakeStream(claude(self.text))),
            patch("journal.services.live.PAUSE_SECONDS", 0),
        ):
            res = self.post("/api/logs/parse/", self.asked)
            next(iter(res.streaming_content))
            # The browser is gone, and the server closes the answer.
            res._iterator.close()
        self.assertEqual(DailyLog.objects.get().day_title, ANSWER["day_title"])

    def test_messages_are_in_the_language_of_the_user(self):
        self.use("anthropic")
        self.user.language = "uk"
        self.user.save()
        last = self.live("/api/logs/parse/", self.asked, FakeStream([]))[-1]
        self.assertIn("без ШІ", last["done"]["notice"])

    def test_without_a_key_the_answer_is_plain(self):
        self.user.llm_api_key = ""
        self.user.save()
        self.assertEqual(self.post("/api/logs/parse/", self.asked).json()["log"]["day_title"], "Wrote tests")

    def test_unfinished_json_is_read_at_every_place(self):
        for text in (self.text, json.dumps(ANSWER, ensure_ascii=False)):
            for end in range(1, len(text) + 1):
                data = read_unfinished(text[:end])
                self.assertIsInstance(data, dict)
                draft = read_draft(text[:end])
                if draft and draft["blocks"]:
                    known = ANSWER["blocks"][len(draft["blocks"]) - 1]
                    self.assertTrue(known["text"].startswith(draft["blocks"][-1]["text"]), text[:end])
            self.assertEqual(read_unfinished(text), ANSWER)


class WishTests(LiveBase):
    def setUp(self):
        super().setUp()
        self.log = self.day(date(2026, 12, 2), "Before", ("Ran", 2))
        DailyLog.objects.filter(pk=self.log.pk).update(raw_brain_dump="Ran.")
        self.url = f"/api/logs/{self.log.pk}/regenerate/"

    def test_a_wish_reaches_the_ai(self):
        with patch("journal.services.llm.providers.generate", return_value=ANSWER) as generate:
            res = self.post(self.url, {"wish": " Shorter "}).json()
        self.assertEqual(res["day_title"], ANSWER["day_title"])
        self.assertEqual(json.loads(generate.call_args.args[2])["wish"], "Shorter")
        self.assertIn("adds no facts", generate.call_args.args[1])

    def test_rules_do_not_replace_the_article_for_a_wish(self):
        self.use("anthropic")
        failed = self.live(self.url, {"wish": "Shorter", "live": True}, FakeStream([]))[-1]["failed"]
        self.assertEqual(failed["status"], 409)
        self.user.llm_api_key = ""
        self.user.save()
        self.assertEqual(self.post(self.url, {"wish": "Shorter"}).status_code, 409)
        self.log.refresh_from_db()
        self.assertEqual(self.log.day_title, "Before")


class SearchTests(Base):
    def find(self, query):
        return self.client.get("/api/logs/", {"q": query}).json()["logs"]

    def test_a_row_shows_what_was_found(self):
        log = self.day(date(2026, 12, 1), "Quiet day", ("Watered the tomatoes", 1))
        long = "Something else. " * 20
        DailyLog.objects.filter(pk=log.pk).update(
            lead_subtitle="A summary.",
            article_markdown=f"## Morning\n\n{long}Met **Olena** by the [old mill](https://example.com/mill). {long}",
            raw_brain_dump="bought a kettle",
        )
        self.assertIsNone(self.find("quiet")[0]["found"])
        self.assertIsNone(self.find("summary")[0]["found"])
        self.assertEqual(self.find("tomato")[0]["found"], {"where": "item", "text": "Watered the tomatoes"})
        self.assertEqual(self.find("KETTLE")[0]["found"], {"where": "notes", "text": "bought a kettle"})
        found = self.find("olena")[0]["found"]
        self.assertEqual(found["where"], "article")
        self.assertIn("Met Olena by the old mill.", found["text"])
        self.assertTrue(found["text"].startswith("…") and found["text"].endswith("…"))
        self.assertLess(len(found["text"]), 210)
        self.assertNotIn("found", self.client.get(f"/api/logs/{log.pk}/").json())

    def test_letters_of_a_photo_are_not_words(self):
        log = self.day(date(2026, 12, 1), "Lake", ("Swam", 1))
        DailyLog.objects.filter(pk=log.pk).update(
            article_markdown="Cold water.\n\n![At dawn|full](data:image/png;base64,AAcatBB==)"
        )
        self.assertEqual(self.find("cat"), [])
        self.assertEqual(len(self.find("cold")), 1)

    def test_quick_search(self):
        for n in range(1, 9):
            self.day(date(2026, 12, n), f"Day {n}", ("Ran", 1))
        Project.objects.create(user=self.user, name="Garden")
        Project.objects.create(user=self.other, name="Garden of others")
        recent = self.client.get("/api/find/").json()
        self.assertEqual([d["day_title"] for d in recent["days"]], [f"Day {n}" for n in range(8, 2, -1)])
        found = self.client.get("/api/find/", {"q": "gard"}).json()
        self.assertEqual(([p["name"] for p in found["projects"]], found["days"]), (["Garden"], []))
        self.assertEqual(self.client.get("/api/find/", {"q": "ran"}).json()["days"][0]["found"]["text"], "Ran")


class AskFurtherTests(Base):
    def test_a_question_goes_on_from_the_one_before(self):
        log = self.day(date(2026, 11, 3), "At the lake", ("Swam", 2))
        earlier = [{"question": "When did I swim?", "answer": "On Nov 3.", "entry_ids": [log.pk, "x"]}, "junk"]
        self.use_ai()
        with patch("journal.services.archive.providers.generate") as generate:
            generate.return_value = {"answer": "For an hour.", "entry_ids": [log.pk]}
            res = self.post("/api/logs/ask/", {"question": "How long was it?", "earlier": earlier}).json()
            sent = json.loads(generate.call_args.args[2])
        self.assertEqual(res["answer"], "For an hour.")
        self.assertEqual(sent["earlier"], [{"question": "When did I swim?", "answer": "On Nov 3."}])
        self.assertIn("goes on", generate.call_args.args[1])

    def test_without_ai_the_subject_is_kept(self):
        self.day(date(2026, 11, 3), "At the lake", ("Swam", 2))
        earlier = [{"question": "Who swam?", "answer": "…"}]
        self.assertEqual(len(self.post("/api/logs/ask/", {"question": "And when?", "earlier": earlier}).json()["logs"]), 1)


class PunctuationTests(Base):
    def ask(self, **body):
        return self.post("/api/logs/punctuate/", body).json()

    def test_words_get_punctuation_from_the_ai_only_with_a_key(self) -> None:
        with patch("journal.services.providers.generate") as generate:
            self.assertEqual(self.ask(words="ran then slept"), {"text": "", "has_ai": False})
            generate.assert_not_called()
            self.use_ai()
            generate.return_value = {"text": "Ran, then slept."}
            answer = self.ask(words="ran then slept", before="Monday. ")
            self.assertEqual(answer, {"text": "Ran, then slept.", "has_ai": True})
            self.assertIn("<dictated>ran then slept</dictated>", generate.call_args.args[2])
            generate.side_effect = ProviderError("busy")
            self.assertEqual(self.ask(words="ran"), {"text": "", "has_ai": True})
