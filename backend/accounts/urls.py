from django.urls import path

from .views import (
    csrf_token_view,
    current_user_view,
    delete_account_view,
    email_change_view,
    email_confirm_view,
    email_send_view,
    google_callback_view,
    google_start_view,
    login_view,
    logout_view,
    password_change_view,
    password_forgot_view,
    password_reset_view,
    push_device_view,
    register_view,
)

urlpatterns = [
    path("csrf/", csrf_token_view, name="auth-csrf"),
    path("me/", current_user_view, name="auth-me"),
    path("delete/", delete_account_view, name="auth-delete"),
    path("push/", push_device_view, name="auth-push"),
    path("register/", register_view, name="auth-register"),
    path("login/", login_view, name="auth-login"),
    path("email/change/", email_change_view, name="auth-email-change"),
    path("email/send/", email_send_view, name="auth-email-send"),
    path("email/confirm/", email_confirm_view, name="auth-email-confirm"),
    path("password/change/", password_change_view, name="auth-password-change"),
    path("password/forgot/", password_forgot_view, name="auth-password-forgot"),
    path("password/reset/", password_reset_view, name="auth-password-reset"),
    path("google/start/", google_start_view, name="auth-google-start"),
    path("google/callback/", google_callback_view, name="auth-google-callback"),
    path("logout/", logout_view, name="auth-logout"),
]
