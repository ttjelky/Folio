from zoneinfo import ZoneInfo

from django.utils import timezone


def is_valid_timezone(name: str) -> bool:
    try:
        ZoneInfo(name)
    except (KeyError, ValueError, OSError):
        return False
    return bool(name)


class UserTimezoneMiddleware:
    """Makes `timezone.localdate()` mean the signed-in user's "today" for the whole request."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = request.user
        name = user.timezone_name if user.is_authenticated else ""
        if not name or not is_valid_timezone(name):
            return self.get_response(request)
        with timezone.override(ZoneInfo(name)):
            return self.get_response(request)
