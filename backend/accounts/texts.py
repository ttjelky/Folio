"""What the server says to people, in their language. English texts in the code are the keys."""

from __future__ import annotations

from datetime import date

from django.conf import settings
from django.http import HttpRequest
from django.utils import translation

LANGUAGES = tuple(code for code, _ in settings.LANGUAGES)

UK_MONTHS = ("січ.", "лют.", "бер.", "квіт.", "трав.", "черв.", "лип.", "серп.", "вер.", "жовт.", "лист.", "груд.")


def is_ukrainian() -> bool:
    return (translation.get_language() or "").startswith("uk")


def tr(text: str, **values: object) -> str:
    """Call it while answering a request, never at the top of a module."""
    if is_ukrainian():
        from .texts_uk import TEXTS  # noqa: PLC0415 - only when somebody needs it

        text = TEXTS.get(text, text)
    return text.format(**values) if values else text


def tr_many(n: int, one: str, other: str, **values: object) -> str:
    """A text with a number. Ukrainian has three forms, kept under the English plural."""
    if is_ukrainian():
        from .texts_uk import PLURALS  # noqa: PLC0415

        tens, ones = n % 100, n % 10
        form = 0 if ones == 1 and tens != 11 else 1 if 2 <= ones <= 4 and not 12 <= tens <= 14 else 2
        text = PLURALS[other][form]
    else:
        text = one if n == 1 else other
    return text.format(n=n, **values)


def short_date(day: date) -> str:
    """Dec 9, or 9 груд."""
    return f"{day.day} {UK_MONTHS[day.month - 1]}" if is_ukrainian() else f"{day.strftime('%b')} {day.day}"


def number(value: float, sign: str = "") -> str:
    """One decimal: 17.5, or 17,5."""
    text = f"{value:{sign}.1f}"
    return text.replace(".", ",") if is_ukrainian() else text


def language_of(user) -> str:
    """For messages sent without a request, such as the evening reminder."""
    return user.language or "en"


def language_of_request(request: HttpRequest) -> str:
    """The user's choice, or else the cookie of the interface, or the browser's language."""
    if request.user.is_authenticated and request.user.language:
        return request.user.language
    return translation.get_language_from_request(request)[:2]
