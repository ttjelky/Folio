"""Creates backend/.env from .env.example with fresh secrets. Never touches an existing file."""

import base64
import os
import secrets
from pathlib import Path

root = Path(__file__).resolve().parent.parent
target = root / ".env"

if target.exists():
    print("backend/.env already exists, left as it is.")
else:
    text = (root / ".env.example").read_text(encoding="utf-8")
    text = text.replace("SECRET_KEY=change-me", f"SECRET_KEY={secrets.token_urlsafe(50)}")
    key = base64.urlsafe_b64encode(os.urandom(32)).decode()
    text = text.replace("FIELD_ENCRYPTION_KEYS=\n", f"FIELD_ENCRYPTION_KEYS={key}\n")
    target.write_text(text, encoding="utf-8")
    print("Created backend/.env.")
