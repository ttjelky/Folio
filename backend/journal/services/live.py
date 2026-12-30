"""
An answer of the AI shown while it is being written. The view answers with lines of JSON:
{"draft": …} as often as there is something new, and at the end {"done": …}, or {"failed": …} because
the status has been sent long before.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable, Generator
from typing import Any

from django.http import StreamingHttpResponse
from django.utils import timezone, translation
from rest_framework.exceptions import APIException
from rest_framework.utils.encoders import JSONEncoder

from journal.services import providers
from journal.services.stopping import claim_answer, is_stopped

logger = logging.getLogger(__name__)

# Drafts come no more often than this; the page draws the words in between by itself.
PAUSE_SECONDS = 0.12


def wants_live(request) -> bool:
    """Without a key there is nothing to wait for."""
    return request.data.get("live") is True and bool(providers.resolve_api_key(request.user))


def read_unfinished(text: str) -> Any:
    """The value of JSON that breaks off anywhere, as far as it is there."""
    closers: list[str] = []
    # The last place where everything before it was whole.
    whole = (0, "")
    in_string = escaped = False
    for i, char in enumerate(text):
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char in "{[":
            closers.append("}" if char == "{" else "]")
            whole = (i + 1, "".join(reversed(closers)))
        elif char in "}]":
            if closers:
                closers.pop()
            whole = (i + 1, "".join(reversed(closers)))
        elif char == ",":
            whole = (i, "".join(reversed(closers)))
    tail = text
    if in_string:
        # Half of an escaped character is no character yet.
        tail = re.sub(r"(?<!\\)((?:\\\\)*)\\(?:u[0-9a-fA-F]{0,3})?$", r"\1", text) + '"'
    for attempt in (tail + "".join(reversed(closers)), text[: whole[0]] + whole[1]):
        try:
            return json.loads(attempt, strict=False)
        except ValueError:
            continue
    return None


def read_draft(text: str) -> dict[str, Any] | None:
    data = read_unfinished(text)
    if not isinstance(data, dict):
        return None
    raw = data.get("blocks")
    blocks = [
        {"type": block["type"], "text": block["text"]}
        for block in (raw if isinstance(raw, list) else [])
        if isinstance(block, dict)
        and block.get("type") in ("paragraph", "h2", "quote")
        and isinstance(block.get("text"), str)
        and block["text"].strip()
    ]
    draft = {"title": str(data.get("day_title") or ""), "lead": str(data.get("lead_subtitle") or ""), "blocks": blocks}
    return draft if draft["title"] or blocks else None


def answer_live(
    request, steps: Generator[str, None, dict[str, Any]], finish: Callable[[dict[str, Any]], Any]
) -> StreamingHttpResponse:
    """`finish` saves what `steps` came to and gives the answer of the view."""
    # The body is written after the middleware has put these back.
    language, zone = translation.get_language(), timezone.get_current_timezone()

    def lines() -> Generator[str, None, None]:
        gone = False
        shown: dict[str, Any] | None = None
        shown_at = 0.0
        with translation.override(language), timezone.override(zone):
            try:
                while True:
                    try:
                        text = next(steps)
                    except StopIteration as end:
                        result = end.value
                        break
                    if time.monotonic() - shown_at < PAUSE_SECONDS:
                        continue
                    shown_at = time.monotonic()
                    if is_stopped(request):
                        # Tells it the way a finished answer would.
                        claim_answer(request)
                    draft = None if gone else read_draft(text)
                    if draft is None or draft == shown:
                        continue
                    shown = draft
                    try:
                        yield _line(draft=draft)
                    except GeneratorExit:
                        # Someone has left the page. Their day is still written to the end.
                        gone = True
                last = _line(done=finish(result))
            except APIException as exc:
                detail = exc.detail if isinstance(exc.detail, dict) else {"detail": exc.detail}
                last = _line(failed={"status": exc.status_code, **detail})
            except Exception:
                logger.exception("A live answer failed")
                last = _line(failed={"status": 500})
            finally:
                # Hangs up on the provider.
                steps.close()
        if not gone:
            yield last

    response = StreamingHttpResponse(lines(), content_type="application/x-ndjson")
    response["Cache-Control"] = "no-store"
    response["X-Accel-Buffering"] = "no"
    return response


def _line(**message: Any) -> str:
    return json.dumps(message, cls=JSONEncoder, ensure_ascii=False) + "\n"
