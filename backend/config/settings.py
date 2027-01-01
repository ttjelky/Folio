"""
Django settings for Folio.

Environment-specific values are loaded from the environment or backend/.env.
See backend/.env.example for local defaults.
"""

from pathlib import Path

import environ
from django.core.exceptions import ImproperlyConfigured
from django.utils.csp import CSP

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env(
    DEBUG=(bool, False),
    ALLOWED_HOSTS=(list, ["localhost", "127.0.0.1"]),
    CSRF_TRUSTED_ORIGINS=(list, ["http://localhost:5173", "http://127.0.0.1:5173"]),
    FIELD_ENCRYPTION_KEYS=(list, []),
    GOOGLE_CLIENT_ID=(str, ""),
    GOOGLE_CLIENT_SECRET=(str, ""),
    FRONTEND_URL=(str, "http://localhost:5173"),
    EMAIL_FROM=(str, "Folio <folio@localhost>"),
    NUM_PROXIES=(int, 0),
    SIGN_UPS_PER_ADDRESS=(int, 10),
    ERRORS_TO=(str, ""),
    FRONTEND_DIST=(str, ""),
    REMINDERS_BY_PING=(bool, False),
    RENDER_EXTERNAL_HOSTNAME=(str, ""),
)
environ.Env.read_env(BASE_DIR / ".env")

SECRET_KEY = env("SECRET_KEY")
DEBUG = env("DEBUG")
ALLOWED_HOSTS = env("ALLOWED_HOSTS")
# Render tells the site its own address, so nobody has to type it in (render.yaml).
RENDER_HOST = env("RENDER_EXTERNAL_HOSTNAME")
if RENDER_HOST:
    ALLOWED_HOSTS = [*ALLOWED_HOSTS, RENDER_HOST]

# Fernet keys for API keys and Google tokens stored in the database. The first one encrypts.
# Fernet wants the URL-safe alphabet, while Render generates keys in the ordinary one.
FIELD_ENCRYPTION_KEYS = [key.translate(str.maketrans("+/", "-_")) for key in env("FIELD_ENCRYPTION_KEYS")]
if not FIELD_ENCRYPTION_KEYS:
    raise ImproperlyConfigured("Set FIELD_ENCRYPTION_KEYS in backend/.env (see backend/.env.example).")

# Google sign-in and Calendar sync stay switched off until both values are set.
GOOGLE_CLIENT_ID = env("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = env("GOOGLE_CLIENT_SECRET")
FRONTEND_URL = env("FRONTEND_URL", default=f"https://{RENDER_HOST}" if RENDER_HOST else "http://localhost:5173").rstrip("/")
GOOGLE_REDIRECT_URI = f"{FRONTEND_URL}/api/auth/google/callback/"

# Reminders and new passwords go by email. In development without EMAIL_URL it is printed to the terminal.
EMAIL_URL = env.str("EMAIL_URL", default="")
EMAIL_AVAILABLE = bool(EMAIL_URL) or DEBUG
DEFAULT_FROM_EMAIL = env("EMAIL_FROM")
_mail = env.email_url("EMAIL_URL", default="consolemail://" if DEBUG else "dummymail://")
MAILERS = {"default": {"BACKEND": _mail["EMAIL_BACKEND"]}}
if _mail["EMAIL_BACKEND"].endswith("smtp.EmailBackend"):
    MAILERS["default"]["OPTIONS"] = {
        "host": _mail["EMAIL_HOST"],
        "port": _mail["EMAIL_PORT"] or 587,
        "username": _mail["EMAIL_HOST_USER"],
        "password": _mail["EMAIL_HOST_PASSWORD"],
        "use_tls": _mail.get("EMAIL_USE_TLS", False),
        "use_ssl": _mail.get("EMAIL_USE_SSL", False),
        "timeout": 15,
    }
PASSWORD_RESET_TIMEOUT = 60 * 60
# New accounts from one address in 15 minutes (accounts/attempts.py).
SIGN_UPS_PER_ADDRESS = env("SIGN_UPS_PER_ADDRESS")
# Who is told when something breaks (accounts/crashes.py); empty means only the log knows.
ERRORS_TO = env("ERRORS_TO")
# Where no command can run on a schedule, an outside timer opens /api/reminders/ instead.
REMINDERS_BY_PING = env("REMINDERS_BY_PING")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "accounts",
    "journal",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "accounts.middleware.UserTimezoneMiddleware",
    "accounts.middleware.UserLanguageMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

# The built interface (frontend/dist). With it Django serves the whole site; in development Vite does.
FRONTEND_DIST = env("FRONTEND_DIST")
if FRONTEND_DIST:
    MIDDLEWARE.insert(1, "whitenoise.middleware.WhiteNoiseMiddleware")
    WHITENOISE_ROOT = FRONTEND_DIST
    # Vite puts a hash of the content into these names.
    WHITENOISE_IMMUTABLE_FILE_TEST = r"^/assets/"
    WHITENOISE_MIMETYPES = {".webmanifest": "application/manifest+json"}

    # What a page may load and run. The scripts inside index.html are added by their hashes
    # (config/urls.py). Styles are free because the editor writes its own; pictures, because an
    # article may show one from any address.
    MIDDLEWARE.insert(1, "django.middleware.csp.ContentSecurityPolicyMiddleware")
    SECURE_CSP = {
        "default-src": [CSP.SELF],
        "script-src": [CSP.SELF],
        "style-src": [CSP.SELF, CSP.UNSAFE_INLINE, "https://fonts.googleapis.com"],
        "font-src": [CSP.SELF, "https://fonts.gstatic.com"],
        "img-src": [CSP.SELF, "data:", "blob:", "https:"],
        "connect-src": [CSP.SELF],
        "object-src": [CSP.NONE],
        "base-uri": [CSP.NONE],
        "form-action": [CSP.SELF],
        "frame-ancestors": [CSP.NONE],
    }

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# PostgreSQL by default; override via DATABASE_URL in backend/.env.
DATABASES = {
    "default": env.db("DATABASE_URL", default="postgres:///folio"),
}
if not DEBUG:
    # Opening a connection costs more than most requests, so each thread keeps its own. One that the
    # database closed meanwhile (Neon does when it goes to sleep) is noticed and replaced.
    DATABASES["default"]["CONN_MAX_AGE"] = 10 * 60
    DATABASES["default"]["CONN_HEALTH_CHECKS"] = True

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en"
LANGUAGES = [("en", "English"), ("uk", "Українська")]
# Written by the interface (frontend/src/lib/i18n.ts).
LANGUAGE_COOKIE_NAME = "folio_language"
TIME_ZONE = "Europe/Kyiv"
USE_I18N = True
USE_TZ = True

# Articles carry their photos inline, so a request can be a few megabytes.
DATA_UPLOAD_MAX_MEMORY_SIZE = 15 * 1024 * 1024

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

MEDIA_URL = "media/"
MEDIA_ROOT = env.path("MEDIA_ROOT", default=BASE_DIR / "media")

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Session + CSRF auth: Vite proxies /api on the same origin in development.
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_HTTPONLY = False
CSRF_TRUSTED_ORIGINS = env("CSRF_TRUSTED_ORIGINS")
if RENDER_HOST:
    CSRF_TRUSTED_ORIGINS = [*CSRF_TRUSTED_ORIGINS, f"https://{RENDER_HOST}"]

if not DEBUG:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    # The health check comes from inside, past the proxy.
    SECURE_REDIRECT_EXEMPT = [r"^api/health/$"]
    SECURE_HSTS_SECONDS = 30 * 24 * 60 * 60

    # Django alone would only email errors to ADMINS. Here everything goes to the container's log;
    # requests are logged by gunicorn, without their query (docker-entry.sh).
    LOGGING = {
        "version": 1,
        "disable_existing_loggers": False,
        "formatters": {"line": {"format": "{asctime} {levelname} {name}: {message}", "style": "{"}},
        "handlers": {
            "console": {"class": "logging.StreamHandler", "formatter": "line"},
            "crashes": {"class": "accounts.crashes.MailCrashes", "level": "ERROR"},
        },
        "root": {"handlers": ["console"], "level": "INFO"},
        "loggers": {
            "django": {"handlers": [], "level": "INFO"},
            "django.request": {"level": "ERROR", "handlers": ["crashes"]},
            "folio.crash": {"handlers": ["crashes"]},
        },
    }

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    # How many proxies in front of Django may be trusted to name the visitor's address.
    "NUM_PROXIES": env("NUM_PROXIES"),
}
