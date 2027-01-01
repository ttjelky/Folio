import logging
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.core.validators import validate_email
from django.db import transaction
from django.shortcuts import redirect
from django.utils import translation
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from journal.services.gcal import create_calendar

from . import google, mail
from .attempts import Attempts
from .middleware import is_valid_timezone
from .models import PushDevice
from .push import is_push_address
from .serializers import LoginSerializer, RegisterSerializer, UserSerializer, build_unique_username
from .texts import language_of_request, tr

User = get_user_model()
logger = logging.getLogger(__name__)


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def csrf_token_view(request):
    """Issue a CSRF cookie so the SPA can submit session-authenticated POST requests."""
    return Response({"detail": "CSRF cookie set."})


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def current_user_view(request):
    """Return the active session user, or an unauthenticated envelope."""
    if request.user.is_authenticated:
        return Response(
            {
                "authenticated": True,
                "user": UserSerializer(request.user).data,
            }
        )
    return Response({"authenticated": False, "user": None})


@api_view(["POST"])
@permission_classes([AllowAny])
def register_view(request):
    """Create a new Folio account with first name, email, and password, and start a session."""
    attempts = Attempts("register", request, "", per_address=settings.SIGN_UPS_PER_ADDRESS, per_email=None)
    attempts.check()
    serializer = RegisterSerializer(data=request.data, context={"request": request})
    serializer.is_valid(raise_exception=True)
    user = serializer.save()
    attempts.add()
    login(request, user)
    if settings.EMAIL_AVAILABLE:
        mail.send_confirmation(user, user.email)
    return Response(
        {
            "authenticated": True,
            "user": UserSerializer(user).data,
        },
        status=status.HTTP_201_CREATED,
    )


@api_view(["POST"])
@permission_classes([AllowAny])
def login_view(request):
    """Authenticate an existing Folio user by email and password and start a session."""
    attempts = Attempts("login", request, str(request.data.get("email", "")), per_address=10, per_email=50)
    attempts.check()
    serializer = LoginSerializer(data=request.data, context={"request": request})
    if not serializer.is_valid():
        attempts.add()
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
    attempts.clear()
    user = serializer.validated_data["user"]
    login(request, user)
    return Response(
        {
            "authenticated": True,
            "user": UserSerializer(user).data,
        }
    )


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    """Terminate the current session."""
    logout(request)
    return Response({"authenticated": False, "user": None})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def delete_account_view(request):
    """Deletes the account with everything in it. Asks for the password, or else for the email."""
    user = request.user
    attempts = Attempts("delete", request, user.email, per_address=5, per_email=10)
    attempts.check()
    answer = str(request.data.get("confirm", ""))
    if user.has_usable_password():
        is_right, detail = user.check_password(answer), tr("This is not your password.")
    else:
        is_right = bool(user.email) and answer.strip().lower() == user.email.lower()
        detail = tr("This is not the email of your account.")
    if not is_right:
        attempts.add()
        return Response({"detail": detail}, status=status.HTTP_400_BAD_REQUEST)
    google.revoke(user)
    user_id = user.pk
    logout(request)
    User.objects.get(pk=user_id).delete()
    return Response({"authenticated": False, "user": None})


@api_view(["POST", "DELETE"])
@permission_classes([IsAuthenticated])
def push_device_view(request):
    """Turns the evening notification of this browser on or off."""
    endpoint = str(request.data.get("endpoint", ""))
    if request.method == "DELETE":
        PushDevice.objects.filter(user=request.user, endpoint=endpoint).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if len(endpoint) > 1000 or not is_push_address(endpoint):
        return Response(
            {"detail": tr("This browser uses a notification service that Folio does not know.")},
            status=status.HTTP_400_BAD_REQUEST,
        )
    # A browser belongs to whoever is signed in there now.
    PushDevice.objects.update_or_create(endpoint=endpoint, defaults={"user": request.user})
    return Response(status=status.HTTP_204_NO_CONTENT)


def _wrong_password(request, attempts: Attempts, password: object) -> Response | None:
    """Asked again before what would hand the account over to whoever found it open."""
    attempts.check()
    if request.user.check_password(str(password or "")):
        attempts.clear()
        return None
    attempts.add()
    return Response({"detail": tr("This is not your password.")}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def email_change_view(request):
    """
    Another address, with the password. It counts once the link sent there is opened; a server that
    cannot send email changes it at once.
    """
    user = request.user
    if not user.has_usable_password():
        return Response({"detail": tr("Set a password first.")}, status=status.HTTP_400_BAD_REQUEST)
    wrong = _wrong_password(
        request, Attempts("password", request, user.email, per_address=5, per_email=10), request.data.get("password")
    )
    if wrong:
        return wrong
    email = str(request.data.get("email", "")).strip().lower()
    try:
        validate_email(email)
    except DjangoValidationError as exc:
        return Response({"email": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
    if len(email) > 254 or User.objects.filter(email__iexact=email).exclude(pk=user.pk).exists():
        return Response(
            {"email": [tr("Another account already uses this email.")]}, status=status.HTTP_400_BAD_REQUEST
        )
    if email == user.email.lower():
        return Response({"sent": False, "user": UserSerializer(user).data})
    if settings.EMAIL_AVAILABLE:
        letters = Attempts("letters", request, str(user.pk), per_address=5, per_email=5)
        letters.check()
        letters.add()
        if not mail.send_confirmation(user, email):
            return _not_sent()
        return Response({"sent": True, "user": UserSerializer(user).data})
    user.email = email
    user.email_confirmed = False
    user.save(update_fields=["email", "email_confirmed"])
    return Response({"sent": False, "user": UserSerializer(user).data})


def _not_sent() -> Response:
    return Response(
        {"detail": tr("The email could not be sent. Try again later.")}, status=status.HTTP_502_BAD_GATEWAY
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def email_send_view(request):
    """The link that confirms the address of the account, once more."""
    user = request.user
    if not settings.EMAIL_AVAILABLE:
        return Response(
            {"detail": tr("This server cannot send email yet.")}, status=status.HTTP_503_SERVICE_UNAVAILABLE
        )
    letters = Attempts("letters", request, str(user.pk), per_address=5, per_email=5)
    letters.check()
    letters.add()
    if not user.email_confirmed and not mail.send_confirmation(user, user.email):
        return _not_sent()
    return Response({"detail": tr("Check your email.")})


@api_view(["POST"])
@permission_classes([AllowAny])
def email_confirm_view(request):
    """Opened from the letter, maybe in another browser, so nobody is signed in by it."""
    claim = mail.read_confirmation(str(request.data.get("token", "")))
    expired = Response(
        {"detail": tr("This link has expired. Ask for a new one.")}, status=status.HTTP_400_BAD_REQUEST
    )
    if not claim:
        return expired
    with transaction.atomic():
        user = User.objects.select_for_update().filter(pk=claim["user"], is_active=True).first()
        if not user:
            return expired
        old, new = user.email, claim["to"]
        # Opened twice: what it asked for is already so.
        if old == new and user.email_confirmed:
            return Response({"email": new})
        if old != claim["from"] or User.objects.filter(email__iexact=new).exclude(pk=user.pk).exists():
            return expired
        user.email = new
        user.email_confirmed = True
        user.save(update_fields=["email", "email_confirmed"])
    if old and old != new:
        mail.tell_old_address(user, old)
    return Response({"email": new})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def password_change_view(request):
    """A new password in place of the present one. This session stays, every other one ends."""
    user = request.user
    if not user.has_usable_password():
        return Response({"detail": tr("Set a password first.")}, status=status.HTTP_400_BAD_REQUEST)
    wrong = _wrong_password(
        request, Attempts("password", request, user.email, per_address=5, per_email=10), request.data.get("current")
    )
    if wrong:
        return wrong
    password = str(request.data.get("password", ""))
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        return Response({"password": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
    user.set_password(password)
    user.save(update_fields=["password"])
    update_session_auth_hash(request, user)
    return Response({"user": UserSerializer(user).data})


@api_view(["POST"])
@permission_classes([AllowAny])
def password_forgot_view(request):
    """Emails a link for a new password. The answer never tells whether the account exists."""
    if not settings.EMAIL_AVAILABLE:
        return Response(
            {"detail": tr("This server cannot send email yet.")}, status=status.HTTP_503_SERVICE_UNAVAILABLE
        )
    email = str(request.data.get("email", "")).strip()
    attempts = Attempts("forgot", request, email, per_address=5, per_email=10)
    attempts.check()
    attempts.add()
    user = User.objects.filter(email__iexact=email, is_active=True).first() if email else None
    if user:
        uid = urlsafe_base64_encode(force_bytes(user.pk))
        link = f"{settings.FRONTEND_URL}/reset?uid={uid}&token={default_token_generator.make_token(user)}"
        try:
            with translation.override(user.language or translation.get_language()):
                send_mail(
                    tr("A new password for Folio"),
                    tr(
                        "Choose a new password here:\n{link}\n\n"
                        "The link works for one hour. If you did not ask for it, ignore this email.\n",
                        link=link,
                    ),
                    None,
                    [user.email],
                )
        except OSError:
            logger.exception("The password email could not be sent.")
    return Response({"detail": tr("Check your email.")})


@api_view(["POST"])
@permission_classes([AllowAny])
def password_reset_view(request):
    """Sets the new password and signs in; every other session of the account ends."""
    try:
        user = User.objects.get(pk=force_str(urlsafe_base64_decode(str(request.data.get("uid", "")))))
    except (User.DoesNotExist, ValueError, OverflowError):
        user = None
    if not user or not user.is_active or not default_token_generator.check_token(user, str(request.data.get("token", ""))):
        return Response(
            {"detail": tr("This link has expired. Ask for a new one.")}, status=status.HTTP_400_BAD_REQUEST
        )
    password = str(request.data.get("password", ""))
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        return Response({"password": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
    user.set_password(password)
    # The link came by email, so the address is theirs.
    user.email_confirmed = True
    user.save(update_fields=["password", "email_confirmed"])
    login(request, user)
    return Response({"authenticated": True, "user": UserSerializer(user).data})


# ==============================================================================
# GOOGLE SIGN-IN AND CALENDAR ACCESS
# ==============================================================================

GOOGLE_STATE_KEY = "google_oauth"
GOOGLE_NEXT_PATHS = {"/app", "/app/settings", "/app/settings?section=connections", "/app/calendar", "/onboarding"}


@api_view(["GET", "POST"])
@permission_classes([AllowAny])
def google_start_view(request):
    """GET tells whether Google is set up on this server; POST returns the consent page URL."""
    if request.method == "GET":
        return Response({"available": google.is_configured()})
    if not google.is_configured():
        return Response(
            {"detail": tr("Google is not set up on this server yet.")},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    next_path = request.data.get("next")
    zone = str(request.data.get("timezone_name", ""))
    state = secrets.token_urlsafe(32)
    request.session[GOOGLE_STATE_KEY] = {
        "state": state,
        "next": next_path if next_path in GOOGLE_NEXT_PATHS else "/app",
        "user_id": request.user.pk if request.user.is_authenticated else None,
        "timezone_name": zone if is_valid_timezone(zone) else "",
    }
    return Response(
        {"auth_url": google.build_auth_url(state, need_refresh_token=request.user.is_authenticated)}
    )


@require_GET
def google_callback_view(request):
    """Google redirects the browser here; always ends with a redirect back into the app."""
    pending = request.session.pop(GOOGLE_STATE_KEY, None)
    connecting = bool(pending and pending["user_id"])

    def back(result: str):
        path = pending["next"] if connecting else "/login"
        return redirect(f"{settings.FRONTEND_URL}{path}{'&' if '?' in path else '?'}google={result}")

    if not pending or not secrets.compare_digest(pending["state"], request.GET.get("state", "")):
        return redirect(f"{settings.FRONTEND_URL}/login?google=expired")
    if connecting and request.user.pk != pending["user_id"]:
        return redirect(f"{settings.FRONTEND_URL}/login?google=expired")
    if "code" not in request.GET:
        return back("cancelled")

    try:
        tokens = google.exchange_code(request.GET["code"])
        claims = google.read_id_token(tokens.get("id_token", ""))
    except google.GoogleError:
        return back("failed")

    owner = User.objects.filter(google_sub=claims["sub"]).first()
    if connecting:
        user = request.user
        if owner and owner.pk != user.pk:
            return back("in_use")
    elif owner:
        user = owner
    else:
        email = str(claims.get("email", "")).lower()
        if not email or not claims.get("email_verified"):
            return back("failed")
        if User.objects.filter(email__iexact=email).exists():
            # An account may be opened with an address that was never confirmed, so a matching email
            # proves nothing about who owns it. The owner can link Google from Settings after signing in.
            return back("email_taken")
        user = User(
            username=build_unique_username(email),
            email=email,
            email_confirmed=True,
            first_name=str(claims.get("given_name", ""))[:150],
            language=language_of_request(request),
        )
        if pending["timezone_name"]:
            user.timezone_name = pending["timezone_name"]
        user.set_unusable_password()

    if user.google_sub != claims["sub"]:
        # Another Google account: its calendar and tokens are not the ones stored so far.
        user.google_calendar_id = ""
        user.google_refresh_token = ""
    user.google_sub = claims["sub"]
    user.google_connected_email = str(claims.get("email", ""))[:254]
    if claims.get("email_verified") and user.google_connected_email.lower() == user.email.lower():
        user.email_confirmed = True
    user.save()

    calendar_ok = google.CALENDAR_SCOPE in tokens.get("scope", "").split()
    if calendar_ok:
        google.store_tokens(user, tokens)
        if user.google_refresh_token and not user.google_calendar_id:
            try:
                create_calendar(user)
            except google.GoogleError:
                calendar_ok = False

    if connecting:
        return back("connected" if calendar_ok and user.google_calendar_connected else "no_calendar")
    if not user.is_active:
        return back("failed")
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return redirect(f"{settings.FRONTEND_URL}{'/app' if user.onboarding_completed else '/onboarding'}")
