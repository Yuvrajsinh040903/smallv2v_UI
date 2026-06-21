import os
from pathlib import Path

# Paths relative to backend
BACKEND_DIR = Path(__file__).resolve().parent

# Check if we are running in the Docker container where backend is directly under /app
if BACKEND_DIR.parent.name == "smallv2v_UI":
    PROJECT_ROOT = BACKEND_DIR.parent.parent  # Video_To_Video
else:
    PROJECT_ROOT = BACKEND_DIR.parent        # /app (inside container)

SMALLV2V_ROOT = PROJECT_ROOT / "smallvideo2video"
WORK_ROOT = SMALLV2V_ROOT / "work"
UPLOAD_DIR = BACKEND_DIR / "uploads"

# Ensure directories exist
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(WORK_ROOT, exist_ok=True)

# Settings
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
DB_NAME = os.getenv("DB_NAME", "smallv2v")
SQLITE_PATH = str(BACKEND_DIR / "jobs.db")

PORT = int(os.getenv("PORT", "8000"))
HOST = os.getenv("HOST", "0.0.0.0")

# Predefined languages and engines
LANGUAGES = {
    "eng": "English",
    "hin": "Hindi",
    "tel": "Telugu",
    "tam": "Tamil",
    "kan": "Kannada",
    "mal": "Malayalam",
    "ben": "Bengali",
    "guj": "Gujarati",
}

ENGINES = ["ssmt", "gemini", "openai"]
ASR_BACKENDS = ["eleven", "oneasr"]
GENDERS = ["female", "male"]
