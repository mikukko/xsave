from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

API_TOKEN = os.getenv("API_TOKEN", "").strip()
SHORTCUT_URL = os.getenv("SHORTCUT_URL", "").strip()
COOKIES_FILE = Path(os.getenv("COOKIES_FILE", str(BASE_DIR / "cookies.txt")))
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8765"))
REQUEST_TIMEOUT = float(os.getenv("REQUEST_TIMEOUT", "15"))

ALLOWED_MEDIA_HOSTS = {
    "video.twimg.com",
    "pbs.twimg.com",
}
