import uuid

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from journal.services.providers import resolve_api_key

from .google import is_configured
from .middleware import is_valid_timezone
from .push import public_key
from .texts import language_of_request, tr

User = get_user_model()


def build_unique_username(email: str) -> str:
    base = email[:150]
    if not User.objects.filter(username__iexact=base).exists():
        return base
    return f"user-{uuid.uuid4().hex[:16]}"


class UserSerializer(serializers.ModelSerializer):
    has_custom_api_key = serializers.SerializerMethodField()
    ai_ready = serializers.SerializerMethodField()
    google_calendar_connected = serializers.ReadOnlyField()
    google_available = serializers.SerializerMethodField()
    email_available = serializers.SerializerMethodField()
    reminder_time = serializers.TimeField(format="%H:%M", read_only=True)
    push_key = serializers.SerializerMethodField()
    has_github_token = serializers.SerializerMethodField()
    has_password = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "first_name",
            "last_name",
            "email",
            "email_confirmed",
            "username",
            "onboarding_completed",
            "timezone_name",
            "language",
            "llm_provider",
            "llm_model",
            "has_custom_api_key",
            "ai_ready",
            "article_tone",
            "auto_sync_calendar",
            "google_calendar_connected",
            "google_connected_email",
            "google_available",
            "email_available",
            "reminder_time",
            "reminder_by_email",
            "push_key",
            "has_github_token",
            "has_password",
            "date_joined",
        ]
        read_only_fields = fields

    def get_has_custom_api_key(self, obj) -> bool:
        return bool(obj.llm_api_key)

    def get_ai_ready(self, obj) -> bool:
        """Whether an AI writes for this user, with a key of their own or of the server."""
        return bool(resolve_api_key(obj))

    def get_google_available(self, obj) -> bool:
        return is_configured()

    def get_push_key(self, obj) -> str:
        return public_key()

    def get_has_github_token(self, obj) -> bool:
        return bool(obj.github_token)

    def get_has_password(self, obj) -> bool:
        return obj.has_usable_password()

    def get_email_available(self, obj) -> bool:
        return settings.EMAIL_AVAILABLE


class RegisterSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, min_length=8, style={"input_type": "password"})
    timezone_name = serializers.CharField(max_length=64, required=False)

    def validate_timezone_name(self, value: str) -> str:
        # Detected by the browser, not typed by the user: an unknown name must not block sign-up.
        return value if is_valid_timezone(value) else User._meta.get_field("timezone_name").default

    def validate_email(self, value: str) -> str:
        normalized = value.strip().lower()
        if User.objects.filter(email__iexact=normalized).exists():
            raise serializers.ValidationError(tr("An account with this email already exists."))
        return normalized

    def validate(self, attrs: dict) -> dict:
        candidate_user = User(
            first_name=attrs.get("first_name", ""),
            email=attrs.get("email", ""),
            username=attrs.get("email", "")[:150],
        )
        try:
            validate_password(attrs["password"], user=candidate_user)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)}) from exc
        return attrs

    def create(self, validated_data: dict):
        email = validated_data["email"]
        return User.objects.create_user(
            username=build_unique_username(email),
            email=email,
            first_name=validated_data.get("first_name", ""),
            password=validated_data["password"],
            language=language_of_request(self.context["request"]),
            **({"timezone_name": validated_data["timezone_name"]} if "timezone_name" in validated_data else {}),
        )


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, style={"input_type": "password"})

    def validate(self, attrs: dict) -> dict:
        email = attrs["email"].strip().lower()
        password = attrs["password"]
        request = self.context.get("request")

        user_match = User.objects.filter(email__iexact=email).first()
        user = (
            authenticate(request=request, username=user_match.username, password=password)
            if user_match is not None
            else None
        )
        if user is None:
            raise serializers.ValidationError(
                {"detail": tr("Invalid email or password.")}
            )
        attrs["user"] = user
        return attrs
