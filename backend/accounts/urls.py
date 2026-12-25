from django.urls import path

from .views import (
    csrf_token_view,
    current_user_view,
    google_callback_view,
    google_start_view,
    login_view,
    logout_view,
    password_forgot_view,
    password_reset_view,
    register_view,
)

urlpatterns = [
    path("csrf/", csrf_token_view, name="auth-csrf"),
    path("me/", current_user_view, name="auth-me"),
    path("register/", register_view, name="auth-register"),
    path("login/", login_view, name="auth-login"),
    path("password/forgot/", password_forgot_view, name="auth-password-forgot"),
    path("password/reset/", password_reset_view, name="auth-password-reset"),
    path("google/start/", google_start_view, name="auth-google-start"),
    path("google/callback/", google_callback_view, name="auth-google-callback"),
    path("logout/", logout_view, name="auth-logout"),
]
