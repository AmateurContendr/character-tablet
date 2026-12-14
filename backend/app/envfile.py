"""Read backend/.env (KEY=VALUE lines) into the environment before anything else reads settings.

Real environment variables always win. backend/.env is ignored by git; use it for SMTP settings and PUBLIC_URL.
"""

from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent


def load(path: Path = BACKEND_DIR / ".env") -> None:
    if os.environ.get("CHARACTER_TABLET_SKIP_DOTENV") or not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))
