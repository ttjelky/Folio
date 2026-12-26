"""Structured-output calls to the supported LLM providers."""

from __future__ import annotations

import json
import logging
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from accounts.texts import tr

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 90
ENV_KEYS = {"gemini": "GEMINI_API_KEY", "openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY"}
LABELS = {"gemini": "Gemini", "openai": "OpenAI", "anthropic": "Claude"}


class ProviderError(Exception):
    """The provider did not give a usable answer; the message is safe to show to the user."""


def resolve_api_key(user) -> str:
    """The user's own key, or the server-wide one for their provider. Empty means no AI."""
    if user.llm_provider not in ENV_KEYS:
        return ""
    return user.llm_api_key.strip() or os.environ.get(ENV_KEYS[user.llm_provider], "").strip()


def _post(label: str, url: str, headers: dict[str, str], payload: dict[str, Any]) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
            return json.loads(resp.read())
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
    except OSError as exc:
        logger.warning("%s could not be reached: %s", label, exc)
        raise ProviderError(tr("{ai} could not be reached.", ai=label)) from exc
    except json.JSONDecodeError as exc:
        raise ProviderError(tr("{ai} returned an unreadable answer.", ai=label)) from exc


def _gemini(key: str, model: str, system: str, prompt: str, schema: dict[str, Any]) -> str:
    body = _post(
        "Gemini",
        f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model, safe='')}:generateContent",
        {"x-goog-api-key": key},
        {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "responseJsonSchema": schema},
        },
    )
    return "".join(
        part.get("text", "") for part in body["candidates"][0]["content"]["parts"] if not part.get("thought")
    )


def _openai(key: str, model: str, system: str, prompt: str, schema: dict[str, Any]) -> str:
    body = _post(
        "OpenAI",
        "https://api.openai.com/v1/chat/completions",
        {"Authorization": f"Bearer {key}"},
        {
            "model": model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "folio_entry", "strict": True, "schema": schema},
            },
        },
    )
    return body["choices"][0]["message"]["content"]


def _anthropic(key: str, model: str, system: str, prompt: str, schema: dict[str, Any]) -> str:
    body = _post(
        "Claude",
        "https://api.anthropic.com/v1/messages",
        {"x-api-key": key, "anthropic-version": "2026-10-21"},
        {
            "model": model,
            "max_tokens": 16000,
            "system": system,
            "messages": [{"role": "user", "content": prompt}],
            "output_config": {"format": {"type": "json_schema", "schema": schema}},
        },
    )
    if body.get("stop_reason") != "end_turn":
        raise ProviderError(tr("Claude did not finish the answer."))
    return next(block["text"] for block in body["content"] if block["type"] == "text")


CALLS = {"gemini": _gemini, "openai": _openai, "anthropic": _anthropic}


def generate(user, system: str, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
    label = LABELS[user.llm_provider]
    try:
        text = CALLS[user.llm_provider](resolve_api_key(user), user.llm_model.strip(), system, prompt, schema)
        data = json.loads(text)
    except (KeyError, IndexError, TypeError, StopIteration, ValueError) as exc:
        logger.warning("%s returned an unreadable answer", label)
        raise ProviderError(tr("{ai} returned an unreadable answer.", ai=label)) from exc
    if not isinstance(data, dict):
        raise ProviderError(tr("{ai} returned an unreadable answer.", ai=label))
    return data
