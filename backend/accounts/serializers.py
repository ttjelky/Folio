import uuid

from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

User = get_user_model()


class UserSerializer(serializers.ModelSerializer):
    has_custom_api_key = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "first_name",
            "last_name",
            "email",
            "username",
            "onboarding_completed",
            "timezone_name",
            "llm_provider",
            "llm_model",
            "has_custom_api_key",
            "article_tone",
            "auto_sync_calendar",
            "google_calendar_id",
            "google_connected_email",
            "date_joined",
        ]
        read_only_fields = fields

    def get_has_custom_api_key(self, obj) -> bool:
        return bool(obj.llm_api_key)


class RegisterSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=150, trim_whitespace=True)
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, min_length=8, style={"input_type": "password"})

    def validate_first_name(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Please enter your first name.")
        return cleaned

    def validate_email(self, value: str) -> str:
        normalized = value.strip().lower()
        if User.objects.filter(email__iexact=normalized).exists():
            raise serializers.ValidationError("An account with this email already exists.")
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

    def _build_unique_username(self, email: str) -> str:
        base = email[:150]
        if not User.objects.filter(username__iexact=base).exists():
            return base
        return f"user-{uuid.uuid4().hex[:16]}"

    def create(self, validated_data: dict):
        email = validated_data["email"]
        return User.objects.create_user(
            username=self._build_unique_username(email),
            email=email,
            first_name=validated_data["first_name"],
            password=validated_data["password"],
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
                {"detail": "Invalid email or password."}
            )
        attrs["user"] = user
        return attrs
