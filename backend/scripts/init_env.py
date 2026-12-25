"""
Creates backend/.env from .env.example with fresh secrets. With a domain it creates deploy/.env for a
server instead: python3 backend/scripts/init_env.py folio.example.com
Never touches an existing file.
"""

import base64
import os
import secrets
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
domain = sys.argv[1] if len(sys.argv) > 1 else ""
folder = root.parent / "deploy" if domain else root
target = folder / ".env"

if target.exists():
    print(f"{folder.name}/.env already exists, left as it is.")
else:
    values = {
        "SECRET_KEY=change-me": f"SECRET_KEY={secrets.token_urlsafe(50)}",
        "FIELD_ENCRYPTION_KEYS=": f"FIELD_ENCRYPTION_KEYS={base64.urlsafe_b64encode(os.urandom(32)).decode()}",
    }
    if domain:
        values["DOMAIN=folio.example.com"] = f"DOMAIN={domain}"
        values["POSTGRES_PASSWORD="] = f"POSTGRES_PASSWORD={secrets.token_urlsafe(32)}"
    lines = (folder / ".env.example").read_text(encoding="utf-8").splitlines()
    text = "\n".join(values.get(line, line) for line in lines) + "\n"
    # Only the owner may read the secrets.
    with open(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write(text)
    print(f"Created {folder.name}/.env.")
