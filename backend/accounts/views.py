from django.contrib.auth import login, logout
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .serializers import LoginSerializer, RegisterSerializer, UserSerializer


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
    serializer = RegisterSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    user = serializer.save()
    login(request, user)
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
    serializer = LoginSerializer(data=request.data, context={"request": request})
    serializer.is_valid(raise_exception=True)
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
