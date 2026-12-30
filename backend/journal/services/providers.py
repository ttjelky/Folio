"""Structured-output calls to the supported LLM providers."""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from http.client import HTTPException
from typing import Any

from accounts.texts import tr

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 90
# An answer that is being written may take longer than one that is waited for.
LIVE_SECONDS = 240
ENV_KEYS = {"gemini": "GEMINI_API_KEY", "openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY"}
LABELS = {"gemini": "Gemini", "openai": "OpenAI", "anthropic": "Claude"}


class ProviderError(Exception):
    """The provider did not give a usable answer; the message is safe to show to the user."""


def resolve_api_key(user) -> str:
    """The user's own key, or the server-wide one for their provider. Empty means no AI."""
    if user.llm_provider not in ENV_KEYS:
        return ""
    return user.llm_api_key.strip() or os.environ.get(ENV_KEYS[user.llm_provider], "").strip()


@contextmanager
def _open(label: str, url: str, headers: dict[str, str], payload: dict[str, Any]) -> Iterator[Any]:
    """The answer of the provider while it is still coming in."""
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
            yield resp
    except urllib.error.HTTPError as exc:
        reason = {
            400: "{ai} rejected the request. Check the key and the model name.",
            401: "{ai} rejected the API key.",
            403: "{ai} rejected the API key.",
            404: "{ai} does not know this model.",
            429: "{ai} is rate limiting this key.",
        }.get(exc.code, "{ai} failed with error {code}.")
        logger.warning("%s answered with error %s", label, exc.code)
        raise ProviderError(tr(reason, ai=label, code=exc.code)) from exc
    except (OSError, HTTPException) as exc:
        logger.warning("%s could not be reached: %s", label, type(exc).__name__)
        raise ProviderError(tr("{ai} could not be reached.", ai=label)) from exc


def _post(label: str, url: str, headers: dict[str, str], payload: dict[str, Any]) -> dict[str, Any]:
    with _open(label, url, headers, payload) as resp:
        return json.loads(resp.read())


class Gemini:
    @staticmethod
    def request(key: str, model: str, system: str, prompt: str, schema: dict[str, Any], streams: bool):
        method = "streamGenerateContent?alt=sse" if streams else "generateContent"
        return (
            f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model, safe='')}:{method}",
            {"x-goog-api-key": key},
            {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json", "responseJsonSchema": schema},
            },
        )

    @staticmethod
    def read(body: dict[str, Any]) -> str:
        return "".join(
            part.get("text", "") for part in body["candidates"][0]["content"]["parts"] if not part.get("thought")
        )

    @staticmethod
    def read_piece(event: dict[str, Any]) -> str:
        # The last event may carry only the reason why it is the last.
        parts = ((event.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        return "".join(part.get("text", "") for part in parts if not part.get("thought"))


class OpenAI:
    @staticmethod
    def request(key: str, model: str, system: str, prompt: str, schema: dict[str, Any], streams: bool):
        return (
            "https://api.openai.com/v1/chat/completions",
            {"Authorization": f"Bearer {key}"},
            {
                "model": model,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {"name": "folio_entry", "strict": True, "schema": schema},
                },
                **({"stream": True} if streams else {}),
            },
        )

    @staticmethod
    def read(body: dict[str, Any]) -> str:
        return body["choices"][0]["message"]["content"]

    @staticmethod
    def read_piece(event: dict[str, Any]) -> str:
        return ((event.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""


class Anthropic:
    @staticmethod
    def request(key: str, model: str, system: str, prompt: str, schema: dict[str, Any], streams: bool):
        return (
            "https://api.anthropic.com/v1/messages",
            {"x-api-key": key, "anthropic-version": "2026-10-21"},
            {
                "model": model,
                "max_tokens": 16000,
                "system": system,
                "messages": [{"role": "user", "content": prompt}],
                "output_config": {"format": {"type": "json_schema", "schema": schema}},
                **({"stream": True} if streams else {}),
            },
        )

    @staticmethod
    def read(body: dict[str, Any]) -> str:
        if body.get("stop_reason") != "end_turn":
            raise ProviderError(tr("Claude did not finish the answer."))
        return next(block["text"] for block in body["content"] if block["type"] == "text")

    @staticmethod
    def read_piece(event: dict[str, Any]) -> str:
        delta = event.get("delta") or {}
        if event.get("type") == "message_delta" and delta.get("stop_reason") not in (None, "end_turn"):
            raise ProviderError(tr("Claude did not finish the answer."))
        return delta.get("text", "") if delta.get("type") == "text_delta" else ""


SERVICES = {"gemini": Gemini, "openai": OpenAI, "anthropic": Anthropic}


def _request(user, system: str, prompt: str, schema: dict[str, Any], streams: bool) -> tuple[str, str, dict, dict]:
    service = SERVICES[user.llm_provider]
    asked = service.request(resolve_api_key(user), user.llm_model.strip(), system, prompt, schema, streams)
    return LABELS[user.llm_provider], *asked


def _unreadable(label: str) -> ProviderError:
    logger.warning("%s returned an unreadable answer", label)
    return ProviderError(tr("{ai} returned an unreadable answer.", ai=label))


def _read_object(label: str, text: str) -> dict[str, Any]:
    try:
        data = json.loads(text)
    except (TypeError, ValueError) as exc:
        raise _unreadable(label) from exc
    if not isinstance(data, dict):
        raise _unreadable(label)
    return data


def generate(user, system: str, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
    label = LABELS[user.llm_provider]
    try:
        text = SERVICES[user.llm_provider].read(_post(*_request(user, system, prompt, schema, streams=False)))
    except (KeyError, IndexError, TypeError, StopIteration, ValueError) as exc:
        raise _unreadable(label) from exc
    return _read_object(label, text)


def generate_live(
    user, system: str, prompt: str, schema: dict[str, Any]
) -> Generator[str, None, dict[str, Any]]:
    """The same answer, but yields its JSON as far as it is written; it is returned whole at the end."""
    label = LABELS[user.llm_provider]
    read_piece = SERVICES[user.llm_provider].read_piece
    text = ""
    until = time.monotonic() + LIVE_SECONDS
    with _open(*_request(user, system, prompt, schema, streams=True)) as resp:
        for raw in resp:
            line = raw.strip()
            if not line.startswith(b"data:") or line == b"data: [DONE]":
                continue
            if time.monotonic() > until:
                raise ProviderError(tr("{ai} could not be reached.", ai=label))
            try:
                event = json.loads(line[5:])
                failed = "error" in event and event["error"]
                piece = "" if failed else read_piece(event)
            except (AttributeError, IndexError, KeyError, TypeError, ValueError) as exc:
                raise _unreadable(label) from exc
            if failed:
                # The answer had begun, so the error could not come as a status.
                logger.warning("%s broke off its answer", label)
                raise ProviderError(tr("{ai} could not be reached.", ai=label))
            if piece:
                text += piece
                yield text
    return _read_object(label, text)
