import io
import json
import logging
import mimetypes
import os
import re
import secrets
import socket
import time
import unicodedata
import urllib.parse
import uuid
import zipfile
from datetime import datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional
import hmac
import hashlib
import base64 as _b64
import bcrypt
from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, field_validator


# ??????????????????????????????????????????????????????????????????
#  Configuration
# ??????????????????????????????????????????????????????????????????

BASE_DIR = Path(__file__).parent

# Persistent data directory.
# Defaults to the project directory so local development behaves exactly
# as before. Docker can override it with LOCALDROP_DATA_DIR=/srv/LocalDrop.
DATA_DIR = Path(os.getenv("LOCALDROP_DATA_DIR", str(BASE_DIR)))

STATIC_DIR = BASE_DIR / "static"

UPLOAD_FOLDER = DATA_DIR / "uploads"
CLIPBOARD_FILE = DATA_DIR / ".clipboard"
CONFIG_FILE = DATA_DIR / ".config"
LOG_DIR = DATA_DIR / "logs"
KEY_FILE = DATA_DIR / ".secret_key"
SESSIONS_DIR = DATA_DIR / ".sessions"

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
LOG_DIR.mkdir(parents=True, exist_ok=True)
SESSIONS_DIR.mkdir(parents=True, exist_ok=True)



MAX_FILE_SIZE      = int(os.environ.get("LOCALDROP_MAX_MB", 500)) * 1024 * 1024
_DEFAULT_MAX_MB    = int(os.environ.get("LOCALDROP_MAX_MB", 500))
APP_PASSWORD: Optional[str] = os.environ.get("LOCALDROP_PASSWORD") or None
ALLOWED_EXTENSIONS = None   # None = all types; set {"jpg","png",...} to restrict
PORT               = int(os.environ.get("LOCALDROP_PORT", 8080))
TOKEN_TTL       = int(os.environ.get("LOCALDROP_TOKEN_TTL_HOURS", 24)) * 3600

# In-memory token store - survives uvicorn --reload but clears on full restart.
# With Gunicorn multi-worker you need a shared store (Redis / file).
# For a typical single-machine LAN drop box, one worker is fine.
_VALID_TOKENS: set[str] = set()

# Runtime-settable global max upload size (overrides _DEFAULT_MAX_MB if set).
# Stored in .config so it's shared across Gunicorn workers.



def _read_config() -> dict:
    try:
        if _CONFIG_FILE.exists():
            return json.loads(_CONFIG_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _write_config(data: dict) -> None:
    tmp = _CONFIG_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.chmod(0o600)
    tmp.replace(_CONFIG_FILE)


def _get_max_mb() -> int:
    """Global max upload size in MB - from .config file, falls back to env var."""
    return int(_read_config().get("max_mb", _DEFAULT_MAX_MB))


def _set_max_mb(mb: int) -> None:
    cfg = _read_config()
    cfg["max_mb"] = mb
    _write_config(cfg)


class _JsonFormatter(logging.Formatter):
    _SKIP = {
        "msg", "args", "levelname", "levelno", "pathname", "filename",
        "module", "exc_info", "exc_text", "stack_info", "lineno",
        "funcName", "created", "msecs", "relativeCreated", "thread",
        "threadName", "processName", "process", "name", "message",
    }

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts":    datetime.utcnow().isoformat(timespec="seconds") + "Z",
            "level": record.levelname,
            "event": record.getMessage(),
        }
        for k, v in record.__dict__.items():
            if k not in self._SKIP:
                payload[k] = v
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


_handler = RotatingFileHandler(
    _LOG_DIR / "app.log", maxBytes=5_000_000, backupCount=3
)
_handler.setFormatter(_JsonFormatter())

log = logging.getLogger("localdrop")
log.setLevel(logging.INFO)
log.addHandler(_handler)
log.addHandler(logging.StreamHandler())

# Separate audit logger - writes session/auth events to logs/audit.log.
# Defined right here, right after `log`, so any route that calls
# audit.info(...) always has it available no matter what gets edited
# above or below this point.
_audit_handler = RotatingFileHandler(
    _LOG_DIR / "audit.log", maxBytes=5_000_000, backupCount=5
)
_audit_handler.setFormatter(_JsonFormatter())

audit = logging.getLogger("localdrop.audit")
audit.setLevel(logging.INFO)
audit.addHandler(_audit_handler)
audit.addHandler(logging.StreamHandler())


def safe_audit(event: str, **extra) -> None:
    """
    Never let an audit log call break a request.
    If `audit` is somehow unavailable, fall back to `log`,
    and if even that fails, swallow the error silently.
    """
    try:
        audit.info(event, extra=extra)
    except Exception:
        try:
            log.info(event, extra=extra)
        except Exception:
            pass


# ??????????????????????????????????????????????????????????????????
#  Secret key (file-persisted across uvicorn reloads)
# ??????????????????????????????????????????????????????????????????

if KEY_FILE.exists():
    SECRET_KEY = KEY_FILE.read_bytes()
else:
    SECRET_KEY = secrets.token_bytes(32)
    KEY_FILE.write_bytes(SECRET_KEY)

UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)


# ??????????????????????????????????????????????????????????????????
#  FastAPI app + CORS
# ??????????????????????????????????????????????????????????????????

app = FastAPI(title="LocalDrop", version="2.0.0", docs_url="/api/docs")

# ?? CORS ??????????????????????????????????????????????????????????
# Must be the FIRST middleware added.
# allow_credentials=False is required when allow_origins=["*"].
# Explicit methods list ensures OPTIONS preflight always gets 200.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD", "PATCH"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Content-Length", "Content-Range"],
    max_age=3600,
)


# ??????????????????????????????????????????????????????????????????
#  Helpers
# ??????????????????????????????????????????????????????????????????

def get_local_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(0)
            s.connect(("10.254.254.254", 1))
            return s.getsockname()[0]
    except Exception:
        pass
    try:
        return socket.gethostbyname(socket.gethostname())
    except Exception:
        return "127.0.0.1"


def get_server_url() -> str:
    return f"http://{get_local_ip()}:{PORT}"


def safe_filename(name: str) -> str:
    """
    Replaces werkzeug.utils.secure_filename.
    Strips path separators, null bytes, and control characters;
    normalises Unicode; keeps only safe chars.
    """
    name = unicodedata.normalize("NFKD", name)
    name = name.encode("ascii", "ignore").decode("ascii")
    name = re.sub(r"[^\w.\- ]", "_", name).strip()
    name = re.sub(r"[\\/]", "_", name)
    name = name.strip(". ")
    return name or "upload"


def allowed_file(filename: str) -> bool:
    if ALLOWED_EXTENSIONS is None:
        return True
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return ext in ALLOWED_EXTENSIONS


def unique_filename(original: str) -> str:
    safe   = safe_filename(original)
    stem   = Path(safe).stem or "file"
    suffix = Path(safe).suffix
    return f"{stem}_{uuid.uuid4().hex[:8]}{suffix}"


def _human_size(nbytes: int) -> str:
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if nbytes < 1024:
            return f"{nbytes:.1f} {unit}"
        nbytes /= 1024
    return f"{nbytes:.1f} PB"


def file_info(path: Path) -> dict:
    stat = path.stat()
    mime, _ = mimetypes.guess_type(path.name)
    kind = "other"
    if mime:
        if   mime.startswith("image"):                                     kind = "image"
        elif mime.startswith("video"):                                     kind = "video"
        elif mime.startswith("audio"):                                     kind = "audio"
        elif "pdf" in mime:                                                kind = "pdf"
        elif any(x in mime for x in ("zip", "tar", "gzip", "rar", "7z")): kind = "archive"
        elif mime.startswith("text"):                                      kind = "text"
    return {
        "name":       path.name,
        "size":       stat.st_size,          # raw bytes (for frontend)
        "size_human": _human_size(stat.st_size),
        "uploaded":   datetime.fromtimestamp(stat.st_mtime).strftime("%d %b %Y, %H:%M"),
        "timestamp":  stat.st_mtime,
        "kind":       kind,
        "mime":       mime or "application/octet-stream",
    }


def list_files(folder: Path = None) -> list:
    """
    Returns the latest version of every file in the room, keyed by
    DISPLAY NAME (not disk name). Falls back to scanning the folder
    directly for any file with no manifest entry (e.g. files from
    before versioning was added), so nothing already on disk vanishes.
    """
    folder = folder or UPLOAD_FOLDER
    if not folder.exists():
        return []

    manifest = _manifest_read(folder)
    results = []
    seen_disk_names = set()

    for display_name, entry in manifest.items():
        versions = entry.get("versions", [])
        if not versions:
            continue
        latest = max(versions, key=lambda v: v["version"])
        disk_path = folder / latest["disk_name"]
        if not disk_path.is_file():
            continue
        info = file_info(disk_path)
        info["name"]        = display_name      # show display name, not disk name
        info["disk_name"]   = latest["disk_name"]
        info["version"]     = latest["version"]
        info["version_count"] = len(versions)
        results.append(info)
        seen_disk_names.add(latest["disk_name"])
        for v in versions:
            seen_disk_names.add(v["disk_name"])

    # Backward-compat: surface any file on disk that has no manifest entry
    for f in folder.iterdir():
        if not f.is_file() or f.name.startswith('.'):
            continue
        if f.name in seen_disk_names:
            continue
        info = file_info(f)
        info["disk_name"]     = f.name
        info["version"]       = 1
        info["version_count"] = 1
        results.append(info)

    return sorted(results, key=lambda x: x["timestamp"], reverse=True)


def _parse_range(range_header: str, file_size: int) -> tuple[int, int]:
    """Parse a 'Range: bytes=start-end' header. Returns (start, end) inclusive."""
    match = re.match(r"bytes=(\d*)-(\d*)", range_header)
    if not match:
        return 0, file_size - 1
    s, e = match.group(1), match.group(2)
    start = int(s) if s else 0
    end   = int(e) if e else file_size - 1
    start = max(0, min(start, file_size - 1))
    end   = max(start, min(end, file_size - 1))
    return start, end


# ??????????????????????????????????????????????????????????????????
#  Clipboard
# ??????????????????????????????????????????????????????????????????

def clipboard_read(clip_file: Path = None) -> list:
    clip_file = clip_file or CLIPBOARD_FILE
    try:
        data = json.loads(clip_file.read_text(encoding="utf-8"))
        return data[::-1] if isinstance(data, list) else []
    except Exception:
        return []


def clipboard_write(text: str, clip_file: Path = None) -> dict:
    clip_file = clip_file or CLIPBOARD_FILE
    try:
        data = json.loads(clip_file.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            data = []
    except Exception:
        data = []
    item = {"text": text, "updated": time.time()}
    data.append(item)
    clip_file.write_text(json.dumps(data[-20:]), encoding="utf-8")
    return item


def clipboard_clear(clip_file: Path = None) -> None:
    clip_file = clip_file or CLIPBOARD_FILE
    try:
        clip_file.unlink()
    except Exception:
        pass


# ??????????????????????????????????????????????????????????????????
#  Chat
#
#  File-backed, polled chat per session (same pattern as clipboard).
#  Each message: {id, author, text, ts}
#  Stored as a JSON array, capped at the last 500 messages so the
#  file never grows unbounded. "author" is a client-supplied display
#  name (no accounts), stored verbatim but length-capped.
# ??????????????????????????????????????????????????????????????????

_CHAT_MAX_MESSAGES = 500
_CHAT_MAX_TEXT_LEN = 2000
_CHAT_MAX_NAME_LEN = 32


def chat_read(chat_file: Path, since: float = 0.0) -> list:
    """
    Read chat history. If `since` is given (unix timestamp), only
    messages with ts > since are returned (used for incremental polling).
    Returned oldest-first (natural chat order).
    """
    try:
        data = json.loads(chat_file.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            return []
    except Exception:
        return []
    if since > 0:
        data = [m for m in data if m.get("ts", 0) > since]
    return data


def chat_write(chat_file: Path, author: str, text: str) -> dict:
    """Append a message and return it. Caps file at _CHAT_MAX_MESSAGES."""
    try:
        data = json.loads(chat_file.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            data = []
    except Exception:
        data = []

    msg = {
        "id":     uuid.uuid4().hex[:12],
        "author": (author or "Anonymous").strip()[:_CHAT_MAX_NAME_LEN],
        "text":   text.strip()[:_CHAT_MAX_TEXT_LEN],
        "ts":     time.time(),
    }
    data.append(msg)
    data = data[-_CHAT_MAX_MESSAGES:]
    chat_file.write_text(json.dumps(data), encoding="utf-8")
    return msg


def chat_clear(chat_file: Path) -> None:
    try:
        chat_file.unlink()
    except Exception:
        pass


# ??????????????????????????????????????????????????????????????????
#  Auth - Bearer token + FastAPI dependency
# ??????????????????????????????????????????????????????????????????

def _extract_token(authorization: str = Header(default="")) -> Optional[str]:
    if authorization.startswith("Bearer "):
        return authorization[7:].strip()
    return None


def require_auth(authorization: str = Header(default="")) -> None:
    """FastAPI Depends() - raises 401 if not authenticated."""
    if not APP_PASSWORD:
        return   # open access
    token = _extract_token(authorization)
    if not token or token not in _VALID_TOKENS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized - please login first",
            headers={"WWW-Authenticate": "Bearer"},
        )


# ?? Pydantic request bodies ????????????????????????????????????????

class LoginBody(BaseModel):
    password: str = ""

class BulkFilenames(BaseModel):
    filenames: list[str]

class ClipboardBody(BaseModel):
    text: str

class ChatBody(BaseModel):
    text: str
    author: str = "Anonymous"

    @field_validator("text")
    @classmethod
    def validate_text(cls, v):
        if not v.strip():
            raise ValueError("Message cannot be empty")
        return v


# ??????????????????????????????????????????????????????????????????
#  Routes - Auth
# ??????????????????????????????????????????????????????????????????

@app.get("/api/auth/status")
def api_auth_status(authorization: str = Header(default="")):
    """
    React calls this on startup.
    - passwordRequired: false  -> skip login screen, go straight to app
    - authenticated: true      -> token in localStorage is still valid
    """
    token         = _extract_token(authorization)
    authenticated = (not APP_PASSWORD) or bool(token and token in _VALID_TOKENS)
    return {
        "passwordRequired": bool(APP_PASSWORD),
        "authenticated":    authenticated,
    }


@app.post("/api/auth/login")
def api_login(body: LoginBody, request: Request):
    if not APP_PASSWORD:
        # No password set - issue a free token so auth header flow is uniform
        token = secrets.token_urlsafe(32)
        _VALID_TOKENS.add(token)
        return {"token": token, "passwordRequired": False}

    if body.password == APP_PASSWORD:
        token = secrets.token_urlsafe(32)
        _VALID_TOKENS.add(token)
        log.info("auth_success", extra={"ip": request.client.host})
        return {"token": token, "passwordRequired": True}

    log.warning("auth_failure", extra={"ip": request.client.host})
    raise HTTPException(status_code=401, detail="Incorrect password")


@app.post("/api/auth/logout")
def api_logout(authorization: str = Header(default="")):
    token = _extract_token(authorization)
    if token:
        _VALID_TOKENS.discard(token)
    return {"success": True}


# ??????????????????????????????????????????????????????????????????
#  Routes - Files
# ??????????????????????????????????????????????????????????????????

@app.get("/api/files")
def api_files(request: Request, authorization: str = Header(default=""), _: None = Depends(require_auth)):
    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)
    return {"files": list_files(uploads)}


@app.post("/api/upload")
async def api_upload(
    request: Request,
    x_filename: str = Header(default="upload"),
    x_relative_path: str = Header(default=""),
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    """
    Streaming binary upload - one file per request.

    Headers:
        Content-Type:      application/octet-stream
        X-Filename:        <URL-encoded original filename, display name>
        X-Relative-Path:   <URL-encoded folder path within the room, optional>

    Streams directly to disk in 256 KB chunks. No temp file, O(1) memory
    regardless of file size.

    Versioning: if a file with the same display name already exists in
    this room, the new upload becomes the NEXT VERSION rather than
    overwriting. Old bytes are kept on disk for restore.

    Per-room limits: checked against the room's max_mb override (if
    set) before falling back to the server-wide MAX_FILE_SIZE.
    """
    try:
        filename = urllib.parse.unquote(x_filename, encoding="utf-8")
    except Exception:
        filename = x_filename
    filename = filename.strip() or "upload"

    try:
        rel_path = urllib.parse.unquote(x_relative_path, encoding="utf-8").strip()
    except Exception:
        rel_path = ""
    rel_path = rel_path.strip("/").replace("..", "")  # defang traversal

    if not allowed_file(filename):
        raise HTTPException(status_code=400, detail=f"{filename}: file type not allowed")

    session   = _get_session_name(request, authorization)
    uploads   = _session_uploads_dir(session)

    # Per-room size limit (falls back to global if no override is set)
    room_limit_mb = _get_room_limit_mb(session)
    max_bytes = room_limit_mb * 1024 * 1024

    # Display name includes the relative folder path (kept flat on disk,
    # but the manifest key preserves "subfolder/file.ext" for tree view).
    display_name = f"{rel_path}/{filename}" if rel_path else filename

    safe_disp = safe_filename(filename)
    stem      = Path(safe_disp).stem or "file"
    suffix    = Path(safe_disp).suffix
    disk_name = f"{stem}_{uuid.uuid4().hex[:8]}{suffix}"
    dest      = uploads / disk_name

    written = 0
    sha256  = hashlib.sha256()
    CHUNK   = 256 * 1024

    try:
        with open(dest, "wb") as out:
            async for chunk in request.stream():
                written += len(chunk)
                if written > max_bytes:
                    out.close()
                    dest.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=413,
                        detail=f"File exceeds the {room_limit_mb} MB limit for this room",
                    )
                sha256.update(chunk)
                out.write(chunk)
    except HTTPException:
        raise
    except OSError as e:
        dest.unlink(missing_ok=True)
        log.error("upload_disk_error", extra={"file": disk_name, "error": e.strerror})
        raise HTTPException(status_code=500, detail=f"Disk write failed: {e.strerror}")

    if written == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Received empty file")

    version_num = _manifest_add_version(uploads, display_name, disk_name, written, sha256.hexdigest())

    log.info("upload_complete", extra={"file": display_name, "version": version_num, "size": written})
    log_activity(session, "upload", display_name, request,
                 size=written, version=version_num)

    info = file_info(dest)
    info["name"]          = display_name
    info["disk_name"]     = disk_name
    info["version"]       = version_num
    info["version_count"] = version_num
    return {"uploaded": [info], "warnings": []}


# ?? Single delete ?????????????????????????????????????????????????

@app.delete("/api/delete/{filename:path}")
def api_delete(filename: str, request: Request, authorization: str = Header(default=""), _: None = Depends(require_auth)):
    """
    Delete a file by its DISPLAY NAME (what list_files() returns as "name").
    Removes ALL versions from disk and the manifest entry.
    """
    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)

    disk_names = _manifest_remove(uploads, filename)
    if not disk_names:
        # Fallback: maybe it's a pre-versioning file living directly on disk
        safe = safe_filename(filename)
        legacy_path = uploads / safe
        if legacy_path.is_file():
            legacy_path.unlink()
            log_activity(session, "delete", filename, request)
            return {"deleted": filename}
        raise HTTPException(status_code=404, detail="File not found")

    for disk_name in disk_names:
        (uploads / disk_name).unlink(missing_ok=True)

    log.info("file_deleted", extra={"file": filename, "session": session, "versions_removed": len(disk_names)})
    log_activity(session, "delete", filename, request, versions_removed=len(disk_names))
    return {"deleted": filename}


# ?? Bulk delete ???????????????????????????????????????????????????

@app.post("/api/delete")
def api_delete_bulk(body: BulkFilenames, request: Request, authorization: str = Header(default=""), _: None = Depends(require_auth)):
    if not body.filenames:
        raise HTTPException(status_code=400, detail="filenames must be a non-empty array")

    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)
    deleted, errors = [], []

    for name in body.filenames:
        display_name = str(name)
        disk_names = _manifest_remove(uploads, display_name)
        if not disk_names:
            safe = safe_filename(display_name)
            legacy_path = uploads / safe
            if legacy_path.is_file():
                try:
                    legacy_path.unlink()
                    deleted.append(display_name)
                    log_activity(session, "delete", display_name, request)
                except OSError as e:
                    errors.append({"file": display_name, "reason": e.strerror})
                continue
            errors.append({"file": display_name, "reason": "not found"})
            continue
        try:
            for disk_name in disk_names:
                (uploads / disk_name).unlink(missing_ok=True)
            deleted.append(display_name)
            log.info("file_deleted", extra={"file": display_name, "session": session})
            log_activity(session, "delete", display_name, request, versions_removed=len(disk_names))
        except OSError as e:
            errors.append({"file": display_name, "reason": e.strerror})

    return {"deleted": deleted, "errors": errors}


# ??????????????????????????????????????????????????????????????????
#  Routes - Downloads (single + bulk ZIP)
# ??????????????????????????????????????????????????????????????????

@app.get("/download/{filename:path}")
def download(
    filename: str,
    request: Request,
    version: Optional[int] = None,      # ?version=N to fetch an older version
    token: Optional[str] = None,       # ?token= query param (for <a> links)
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    """
    Resumable single-file download via HTTP Range.
    `filename` is the DISPLAY NAME; resolved to the latest version's
    disk file via the manifest unless ?version=N is given.
    Also accepts ?token= query param so plain <a href> links work.
    """
    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)

    disk_name = None
    if version is not None:
        versions = _manifest_get_versions(uploads, filename)
        match = next((v for v in versions if v["version"] == version), None)
        if match:
            disk_name = match["disk_name"]
    else:
        disk_name = _manifest_latest_disk_name(uploads, filename)

    if disk_name is None:
        # Legacy fallback: file living directly on disk, no manifest entry
        safe = safe_filename(filename)
        if (uploads / safe).is_file():
            disk_name = safe

    if disk_name is None:
        log.warning("download_not_found", extra={"file": filename, "session": session})
        raise HTTPException(status_code=404, detail="File not found")

    path = uploads / disk_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    file_size   = path.stat().st_size
    range_hdr   = request.headers.get("range", "")
    start, end  = _parse_range(range_hdr, file_size) if range_hdr else (0, file_size - 1)
    length      = end - start + 1
    is_partial  = start != 0 or end != file_size - 1
    http_status = 206 if is_partial else 200

    log.info("download_start", extra={
        "file": filename, "size": file_size,
        "start": start, "end": end, "partial": is_partial,
    })

    CHUNK = 256 * 1024

    def stream_file():
        remaining = length
        with open(path, "rb") as fh:
            fh.seek(start)
            while remaining > 0:
                data = fh.read(min(CHUNK, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data
        log.info("download_complete", extra={"file": filename, "bytes_sent": length})

    # Use only the basename for Content-Disposition (display_name may contain "/")
    download_basename = filename.rsplit("/", 1)[-1]
    mime = mimetypes.guess_type(download_basename)[0] or "application/octet-stream"
    headers = {
        "Content-Disposition": f'attachment; filename="{download_basename}"',
        "Content-Length":      str(length),
        "Accept-Ranges":       "bytes",
        "Content-Range":       f"bytes {start}-{end}/{file_size}",
        "Cache-Control":       "no-store",
    }

    return StreamingResponse(
        stream_file(),
        status_code=http_status,
        media_type=mime,
        headers=headers,
    )


@app.post("/api/download")
def api_download_bulk(
    body: BulkFilenames,
    request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    """
    POST /api/download
    Body: {"filenames": ["a.jpg", "b.pdf"]}  (display names)
    Returns a ZIP stream of the LATEST version of each file.
    Files missing on disk are skipped.
    """
    if not body.filenames:
        raise HTTPException(status_code=400, detail="filenames must be a non-empty array")

    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)
    paths, missing = [], []

    for name in body.filenames:
        display_name = str(name)
        disk_name = _manifest_latest_disk_name(uploads, display_name)
        if disk_name is None:
            safe = safe_filename(display_name)
            if (uploads / safe).is_file():
                disk_name = safe
        if disk_name and (uploads / disk_name).is_file():
            # arcname uses the display name's basename for a sane ZIP layout
            arcname = display_name.rsplit("/", 1)[-1]
            paths.append((arcname, uploads / disk_name))
        else:
            missing.append(display_name)

    if not paths:
        raise HTTPException(status_code=404, detail="None of the requested files were found")

    log.info("bulk_download_start", extra={
        "files": [p[0] for p in paths], "missing": missing,
        "ip": request.client.host,
    })

    # Build ZIP in memory (fine for LAN-scale file sizes)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
        for arcname, p in paths:
            zf.write(p, arcname=arcname)
    zip_bytes = buf.getvalue()

    log.info("bulk_download_ready", extra={"zip_size": len(zip_bytes)})

    CHUNK = 256 * 1024

    def stream_zip():
        offset = 0
        while offset < len(zip_bytes):
            yield zip_bytes[offset: offset + CHUNK]
            offset += CHUNK

    return StreamingResponse(
        stream_zip(),
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="localdrop_selection.zip"',
            "Content-Length":      str(len(zip_bytes)),
            "Cache-Control":       "no-store",
        },
    )



# ==========================================================================
#  Sessions  -  folder-isolated rooms with JSON database
#
#  Directory layout:
#    .sessions/
#      sessions.json          <- master DB: {name: {password_hash, created_at, display_name}}
#      <room-name>/
#        uploads/             <- ONLY this room's files
#        clipboard            <- this room's clipboard
#
#  The "main" session uses the top-level UPLOAD_FOLDER / CLIPBOARD_FILE.
#  Files in main are visible to everyone in main; files in a room are
#  only accessible to users holding a valid token for that room.
# ==========================================================================

SESSIONS_DB  = SESSIONS_DIR / "sessions.json"

MAIN_SESSION  = "main"


# ?? JSON database helpers ??????????????????????????????????????????

def _db_read() -> dict:
    """Read sessions.json. Returns {} if missing or corrupt."""
    try:
        if SESSIONS_DB.exists():
            return json.loads(SESSIONS_DB.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _db_write(db: dict) -> None:
    """Atomically write sessions.json."""
    tmp = SESSIONS_DB.with_suffix(".tmp")
    tmp.write_text(json.dumps(db, indent=2), encoding="utf-8")
    tmp.chmod(0o600)
    tmp.replace(SESSIONS_DB)


# ?? Per-room manifest ??????????????????????????????????????????????
#
#  manifest.json lives inside each room's directory (and at the top
#  level for "main"). It tracks, per DISPLAY NAME (what the user sees
#  and uploads as), the full version history:
#
#    {
#      "report.pdf": {
#        "versions": [
#          {"disk_name": "report_a1b2c3d4.pdf", "size": 1024, "ts": 169..., "sha256": "..."},
#          {"disk_name": "report_e5f6a7b8.pdf", "size": 2048, "ts": 169..., "sha256": "..."}
#        ],
#        "limits_override": null   # optional per-room override, unused at file level
#      }
#    }
#
#  The LATEST entry in "versions" is what list_files() surfaces.
#  Older versions stay on disk (never deleted) so users can restore
#  them. Deleting a file removes all versions + the manifest entry.
# ??????????????????????????????????????????????????????????????????

def _manifest_path(folder: Path) -> Path:
    return folder / ".manifest.json"


def _manifest_read(folder: Path) -> dict:
    p = _manifest_path(folder)
    try:
        if p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _manifest_write(folder: Path, manifest: dict) -> None:
    p = _manifest_path(folder)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    tmp.replace(p)


def _manifest_add_version(folder: Path, display_name: str, disk_name: str, size: int, sha256: str) -> int:
    """
    Record a new version for display_name. Returns the new version number (1-indexed).
    """
    manifest = _manifest_read(folder)
    entry = manifest.get(display_name, {"versions": []})
    version_num = len(entry["versions"]) + 1
    entry["versions"].append({
        "version":   version_num,
        "disk_name": disk_name,
        "size":      size,
        "ts":        time.time(),
        "sha256":    sha256,
    })
    manifest[display_name] = entry
    _manifest_write(folder, manifest)
    return version_num


def _manifest_get_versions(folder: Path, display_name: str) -> list:
    manifest = _manifest_read(folder)
    entry = manifest.get(display_name)
    if not entry:
        return []
    return sorted(entry["versions"], key=lambda v: v["version"], reverse=True)


def _manifest_latest_disk_name(folder: Path, display_name: str) -> Optional[str]:
    versions = _manifest_get_versions(folder, display_name)
    return versions[0]["disk_name"] if versions else None


def _manifest_remove(folder: Path, display_name: str) -> list:
    """Remove all versions of display_name from the manifest. Returns the disk_names that were removed (caller deletes the actual files)."""
    manifest = _manifest_read(folder)
    entry = manifest.pop(display_name, None)
    _manifest_write(folder, manifest)
    if not entry:
        return []
    return [v["disk_name"] for v in entry["versions"]]


def _manifest_restore(folder: Path, display_name: str, version_num: int) -> Optional[dict]:
    """
    "Restore" an older version by copying its bytes into a NEW latest
    version (so restoring never destroys history - it's additive,
    same philosophy as the rest of the version list).
    Returns the new version's manifest entry, or None if not found.
    """
    versions = _manifest_get_versions(folder, display_name)
    target = next((v for v in versions if v["version"] == version_num), None)
    if not target:
        return None

    src = folder / target["disk_name"]
    if not src.is_file():
        return None

    safe_disp = safe_filename(display_name)
    stem   = Path(safe_disp).stem or "file"
    suffix = Path(safe_disp).suffix
    new_disk_name = f"{stem}_{uuid.uuid4().hex[:8]}{suffix}"
    dst = folder / new_disk_name

    import shutil as _shutil
    _shutil.copyfile(src, dst)

    new_version = _manifest_add_version(folder, display_name, new_disk_name, target["size"], target["sha256"])
    return {"version": new_version, "disk_name": new_disk_name}


# -- Per-room limits & TTL --------------------------------------------
#
#  Stored as extra fields on each session's entry in sessions.json:
#    "max_mb":     int or None   (None = inherit global LOCALDROP_MAX_MB)
#    "expires_at": float or None (unix ts; None = never expires)
#
#  The main session never expires and always uses the global limit.
# ----------------------------------------------------------------------

def _get_room_limit_mb(safe_name):
    if safe_name == MAIN_SESSION:
        return _get_max_mb()
    db = _db_read()
    meta = db.get(safe_name, {})
    override = meta.get("max_mb")
    return int(override) if override else _get_max_mb()


def _set_room_limit_mb(safe_name, mb):
    if safe_name == MAIN_SESSION:
        raise ValueError("Use the global max-upload setting for the main session")
    db = _db_read()
    if safe_name not in db:
        raise ValueError("Session not found")
    db[safe_name]["max_mb"] = mb
    _db_write(db)


def _set_room_ttl(safe_name, hours):
    """Set (or clear with None) an expiry on a room. Returns the expires_at timestamp."""
    if safe_name == MAIN_SESSION:
        raise ValueError("The main session cannot expire")
    db = _db_read()
    if safe_name not in db:
        raise ValueError("Session not found")
    expires_at = (time.time() + hours * 3600) if hours else None
    db[safe_name]["expires_at"] = expires_at
    _db_write(db)
    return expires_at


def _sweep_expired_sessions():
    """
    Delete any room whose expires_at has passed. Called periodically
    by a background task. Returns the list of safe names disbanded.
    """
    db = _db_read()
    now = time.time()
    expired = [
        name for name, meta in db.items()
        if meta.get("expires_at") and meta["expires_at"] <= now
    ]
    for name in expired:
        try:
            _disband_session(name)
            log.info("session_expired", extra={"session": name})
        except Exception as e:
            log.error("session_expire_failed", extra={"session": name, "error": str(e)})
    return expired


# -- Activity log -------------------------------------------------------
#
#  Per-room, user-facing feed: "alice uploaded report.pdf", "bob joined".
#  Separate from app.log/audit.log (which are operator-facing).
#  Stored as activity.json inside each room's directory, capped at the
#  last 200 events.
# ----------------------------------------------------------------------

_ACTIVITY_MAX_EVENTS = 200


def _activity_path(safe_name):
    if safe_name == MAIN_SESSION:
        return Path(__file__).parent / ".activity_main"
    return _session_dir(safe_name) / "activity"


def log_activity(safe_name, event_type, target, request=None, **extra):
    """
    Append a user-facing activity event for this room.
    event_type: 'upload' | 'delete' | 'join' | 'create' | 'disband' | 'restore'
    target: the file name or other subject of the event
    """
    path = _activity_path(safe_name)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            data = []
    except Exception:
        data = []

    event = {
        "id":     uuid.uuid4().hex[:12],
        "type":   event_type,
        "target": target,
        "ts":     time.time(),
        "ip":     request.client.host if request and request.client else None,
    }
    event.update(extra)
    data.append(event)
    data = data[-_ACTIVITY_MAX_EVENTS:]
    try:
        path.write_text(json.dumps(data), encoding="utf-8")
    except Exception:
        pass
    return event


def read_activity(safe_name, limit=50):
    path = _activity_path(safe_name)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            return []
    except Exception:
        return []
    return list(reversed(data))[:limit]


# ?? Name sanitisation ??????????????????????????????????????????????

def _safe_session_name(name: str) -> str:
    """Produce a filesystem-safe identifier from a display name."""
    safe = re.sub(r"[^a-zA-Z0-9_\-]", "_", name.strip())[:48]
    safe = safe.strip("_-")
    return safe or "room"


# ?? Core session helpers ???????????????????????????????????????????

def _session_dir(safe_name: str) -> Path:
    return _SESSIONS_DIR / safe_name


def _session_exists(safe_name: str) -> bool:
    if safe_name == MAIN_SESSION:
        return True
    db = _db_read()
    return safe_name in db


def _list_sessions() -> list:
    db = _db_read()
    # Return list of dicts so frontend can show display name + safe key
    rooms = [{"id": MAIN_SESSION, "displayName": "Main", "main": True}]
    for safe, meta in sorted(db.items()):
        rooms.append({
            "id":          safe,
            "displayName": meta.get("display_name", safe),
            "created_at":  meta.get("created_at", 0),
            "main":        False,
        })
    return rooms


def _session_uploads_dir(safe_name: str) -> Path:
    if safe_name == MAIN_SESSION:
        return UPLOAD_FOLDER
    p = _session_dir(safe_name) / "uploads"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _session_clipboard_path(safe_name: str) -> Path:
    if safe_name == MAIN_SESSION:
        return CLIPBOARD_FILE
    return _session_dir(safe_name) / "clipboard"


def _session_chat_path(safe_name: str) -> Path:
    """Path to this session's chat log JSON file."""
    if safe_name == MAIN_SESSION:
        return Path(__file__).parent / ".chat_main"
    return _session_dir(safe_name) / "chat"


def _create_session(display_name: str, password: str) -> str:
    """
    Create a new session room.
    - Generates a safe filesystem key from display_name
    - Stores bcrypt hash in sessions.json (never raw password)
    - Creates isolated uploads/ subfolder
    Returns the safe key.
    Raises ValueError if the name is already taken.
    """
    safe = _safe_session_name(display_name)
    if not safe or safe == MAIN_SESSION:
        raise ValueError("Invalid session name")

    db = _db_read()
    if safe in db:
        raise ValueError(
            f'A session named "{display_name}" already exists. Please choose a different name.'
        )

    h = bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12))

    # Create isolated directory
    d = _session_dir(safe)
    d.mkdir(parents=True, exist_ok=True)
    (d / "uploads").mkdir(exist_ok=True)

    # Write to JSON DB
    db[safe] = {
        "display_name": display_name.strip(),
        "password_hash": h.decode("utf-8"),   # store as utf-8 string
        "created_at":   int(time.time()),
    }
    _db_write(db)

    log.info("session_created", extra={"session": safe, "display": display_name})
    return safe


def _verify_session_password(safe_name: str, password: str) -> bool:
    if safe_name == MAIN_SESSION:
        return True
    db = _db_read()
    if safe_name not in db:
        return False
    try:
        stored = db[safe_name]["password_hash"].encode("utf-8")
        return bcrypt.checkpw(password.encode(), stored)
    except Exception:
        return False


def _disband_session(safe_name: str) -> None:
    """
    Permanently delete a session:
    - Remove its entry from sessions.json
    - Delete its entire directory (uploads + clipboard)
    """
    import shutil
    if safe_name == MAIN_SESSION:
        raise ValueError("Cannot disband the main session")

    # Remove from DB first
    db = _db_read()
    db.pop(safe_name, None)
    _db_write(db)

    # Delete directory tree
    d = _session_dir(safe_name)
    if d.exists():
        shutil.rmtree(d, ignore_errors=True)

    log.info("session_disbanded", extra={"session": safe_name})


def _issue_session_token(session_name):
    jti = uuid.uuid4().hex
    now = int(time.time())
    exp = now + TOKEN_TTL
    payload = _b64.urlsafe_b64encode(
        json.dumps({"jti": jti, "iat": now, "exp": exp, "session": session_name}).encode()
    ).decode()
    sig = hmac.new(SECRET_KEY, payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _get_session_name(request, authorization=""):
    token = ""
    if authorization.startswith("Bearer "):
        token = authorization[7:].strip()
    if not token:
        token = request.query_params.get("token", "")
    if not token:
        return MAIN_SESSION
    try:
        payload_b64, sig = token.rsplit(".", 1)
        expected = hmac.new(SECRET_KEY, payload_b64.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return MAIN_SESSION
        payload = json.loads(_b64.urlsafe_b64decode(payload_b64 + "=="))
        if time.time() > payload["exp"]:
            return MAIN_SESSION
        return payload.get("session", MAIN_SESSION)
    except Exception:
        return MAIN_SESSION


class CreateSessionBody(BaseModel):
    name: str
    password: str

    @field_validator("name")
    @classmethod
    def validate_name(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("Session name cannot be empty")
        if len(v) > 48:
            raise ValueError("Session name too long (max 48 chars)")
        if not re.match(r"^[a-zA-Z0-9_\- ]+$", v):
            raise ValueError("Session name may only contain letters, numbers, spaces, hyphens and underscores")
        if v.lower() == MAIN_SESSION:
            raise ValueError("'main' is reserved for the default session")
        return v

    @field_validator("password")
    @classmethod
    def validate_pw(cls, v):
        if len(v) < 4:
            raise ValueError("Session password must be at least 4 characters")
        return v


class JoinSessionBody(BaseModel):
    name: str
    password: str = ""


@app.get("/api/sessions")
def api_list_sessions():
    """
    Public endpoint - returns list of session objects.
    Each has: id, displayName, created_at, main (bool).
    Frontend uses this to populate the session picker.
    """
    return {"sessions": _list_sessions(), "main": MAIN_SESSION}


@app.post("/api/sessions/create")
def api_create_session(body: CreateSessionBody, request: Request):
    """
    Create a new isolated room.
    - Generates safe filesystem key from display name
    - Writes bcrypt hash to sessions.json
    - Creates .sessions/<key>/uploads/ directory
    Returns a session-scoped HMAC token.
    409 if a room with that name already exists.
    """
    try:
        safe = _create_session(body.name, body.password)
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    token = _issue_session_token(safe)
    safe_audit("session_created", session=safe, ip=request.client.host)
    log_activity(safe, "create", safe, request, display_name=body.name.strip())
    return {
        "success":     True,
        "session":     safe,
        "displayName": body.name.strip(),
        "token":       token,
    }


@app.post("/api/sessions/join")
def api_join_session(body: JoinSessionBody, request: Request):
    """
    Join an existing session room.
    Main session: always open, no password.
    Other rooms: verify password against sessions.json hash.
    """
    name = body.name.strip()
    safe = _safe_session_name(name)

    if name == MAIN_SESSION or name == "":
        token = _issue_session_token(MAIN_SESSION)
        return {"success": True, "session": MAIN_SESSION, "token": token}

    if not _session_exists(safe):
        raise HTTPException(status_code=404, detail=f'Session "{name}" does not exist.')

    if not _verify_session_password(safe, body.password):
        raise HTTPException(status_code=401, detail="Incorrect session password.")

    token = _issue_session_token(safe)
    safe_audit("session_joined", session=safe, ip=request.client.host)
    log_activity(safe, "join", safe, request)
    return {"success": True, "session": safe, "token": token}


@app.post("/api/sessions/leave")
def api_leave_session():
    """Client drops its token and returns to main. Nothing to do server-side."""
    return {"success": True, "session": MAIN_SESSION}


@app.delete("/api/sessions/{session_name}")
def api_disband_session(
    session_name: str,
    request: Request,
    authorization: str = Header(default=""),
):
    """
    Permanently delete a session room and ALL its files.

    Auth: must hold a valid token for THAT session (the creator/member).
    The main session cannot be disbanded.

    What gets deleted:
      - Entry in sessions.json
      - .sessions/<name>/uploads/*   (all files)
      - .sessions/<name>/clipboard
      - .sessions/<name>/            (the directory itself)
    """
    safe = _safe_session_name(session_name)

    # Must be logged into this specific session to disband it
    current_session = _get_session_name(request, authorization)
    if current_session != safe:
        raise HTTPException(
            status_code=403,
            detail="You must be inside a session to disband it.",
        )

    if safe == MAIN_SESSION:
        raise HTTPException(status_code=400, detail="The main session cannot be disbanded.")

    if not _session_exists(safe):
        raise HTTPException(status_code=404, detail=f'Session "{session_name}" not found.')

    _disband_session(safe)
    safe_audit("session_disbanded", session=safe, ip=request.client.host)
    return {
        "success": True,
        "disbanded": safe,
        "message": f'Room "{session_name}" and all its files have been permanently deleted.',
    }


# ??????????????????????????????????????????????????????????????????
#  Routes - Clipboard
# ??????????????????????????????????????????????????????????????????

@app.get("/api/clipboard")
def api_clipboard_get(request: Request, authorization: str = Header(default="")):
    session   = _get_session_name(request, authorization)
    clip_path = _session_clipboard_path(session)
    return {"items": clipboard_read(clip_path)}


@app.post("/api/clipboard")
def api_clipboard_post(body: ClipboardBody, request: Request, authorization: str = Header(default=""), _: None = Depends(require_auth)):
    session   = _get_session_name(request, authorization)
    clip_path = _session_clipboard_path(session)
    if len(body.text) > 100_000:
        raise HTTPException(status_code=400, detail="Text too long (max 100 KB)")
    return clipboard_write(body.text, clip_path)


@app.delete("/api/clipboard")
def api_clipboard_delete(request: Request, authorization: str = Header(default=""), _: None = Depends(require_auth)):
    session   = _get_session_name(request, authorization)
    clip_path = _session_clipboard_path(session)
    clipboard_clear(clip_path)
    return {"text": "", "updated": 0}


# ??????????????????????????????????????????????????????????????????

# ==================================================================
#  Routes - File Versioning
# ==================================================================

@app.get("/api/files/{filename:path}/versions")
def api_file_versions(
    filename: str,
    request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)
    versions = _manifest_get_versions(uploads, filename)
    if not versions:
        raise HTTPException(status_code=404, detail="No versions found for this file")
    return {"name": filename, "versions": versions}


@app.post("/api/files/{filename:path}/restore/{version_num}")
def api_file_restore(
    filename: str,
    version_num: int,
    request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    session = _get_session_name(request, authorization)
    uploads = _session_uploads_dir(session)
    result  = _manifest_restore(uploads, filename, version_num)
    if not result:
        raise HTTPException(status_code=404, detail=f"Version {version_num} not found")
    safe_audit("file_restored", session=session, file=filename,
              from_version=version_num, new_version=result["version"], ip=request.client.host)
    log_activity(session, "restore", filename, request,
               from_version=version_num, new_version=result["version"])
    return {"restored": filename, "new_version": result["version"]}


# ==================================================================
#  Routes - Activity Feed
# ==================================================================

@app.get("/api/activity")
def api_activity(
    request: Request,
    limit: int = 50,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    session = _get_session_name(request, authorization)
    return {"events": read_activity(session, limit=min(limit, 200))}


# ==================================================================
#  Routes - Room Settings (per-room limits & TTL)
# ==================================================================

class RoomLimitBody(BaseModel):
    max_mb: Optional[int] = None

    @field_validator('max_mb')
    @classmethod
    def validate_mb(cls, v):
        if v is not None and v < 1:
            raise ValueError("max_mb must be at least 1")
        return v


class RoomTTLBody(BaseModel):
    hours: Optional[float] = None


@app.get("/api/sessions/{session_name}/info")
def api_session_info(
    session_name: str,
    request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    safe = _safe_session_name(session_name)
    if safe == MAIN_SESSION:
        return {
            "name": MAIN_SESSION, "displayName": "Main",
            "max_mb": _get_max_mb(), "expires_at": None,
            "file_count": len(list_files(UPLOAD_FOLDER)), "main": True,
        }
    db = _db_read()
    if safe not in db:
        raise HTTPException(status_code=404, detail="Session not found")
    meta = db[safe]
    uploads = _session_uploads_dir(safe)
    return {
        "name": safe, "displayName": meta.get("display_name", safe),
        "max_mb": meta.get("max_mb") or _get_max_mb(),
        "expires_at": meta.get("expires_at"), "created_at": meta.get("created_at"),
        "file_count": len(list_files(uploads)), "main": False,
    }


@app.post("/api/sessions/{session_name}/limit")
def api_set_room_limit(
    session_name: str, body: RoomLimitBody, request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    current = _get_session_name(request, authorization)
    safe = _safe_session_name(session_name)
    if current != safe and current != MAIN_SESSION:
        raise HTTPException(status_code=403, detail="Must be inside this room to change its settings")
    try:
        _set_room_limit_mb(safe, body.max_mb)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    safe_audit("room_limit_set", session=safe, max_mb=body.max_mb, ip=request.client.host)
    return {"session": safe, "max_mb": body.max_mb or _get_max_mb()}


@app.post("/api/sessions/{session_name}/ttl")
def api_set_room_ttl_route(
    session_name: str, body: RoomTTLBody, request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    current = _get_session_name(request, authorization)
    safe = _safe_session_name(session_name)
    if current != safe and current != MAIN_SESSION:
        raise HTTPException(status_code=403, detail="Must be inside this room to change its TTL")
    try:
        expires_at = _set_room_ttl(safe, body.hours)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    safe_audit("room_ttl_set", session=safe, hours=body.hours, expires_at=expires_at, ip=request.client.host)
    return {"session": safe, "expires_at": expires_at}


#  Routes - Chat
#
#  File-backed, room-scoped chat. Same auth and session-resolution
#  pattern as every other route: token determines which room's chat
#  file gets read/written, so chat is automatically isolated per room
#  exactly like files and clipboard.
#
#  GET  /api/chat?since=<unix_ts>   -> incremental poll (only new msgs)
#  POST /api/chat                   -> send a message
#  DELETE /api/chat                 -> clear chat history (this room)
# ??????????????????????????????????????????????????????????????????

@app.get("/api/chat")
def api_chat_get(
    request: Request,
    since: float = 0.0,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    """
    Poll chat messages. Pass ?since=<ts> to get only messages newer
    than that timestamp (the frontend polls this every few seconds).
    """
    session   = _get_session_name(request, authorization)
    chat_path = _session_chat_path(session)
    return {"messages": chat_read(chat_path, since=since)}


@app.post("/api/chat")
def api_chat_post(
    body: ChatBody,
    request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    session   = _get_session_name(request, authorization)
    chat_path = _session_chat_path(session)
    msg = chat_write(chat_path, body.author, body.text)
    safe_audit("chat_message", session=session, ip=request.client.host)
    return msg


@app.delete("/api/chat")
def api_chat_delete(
    request: Request,
    authorization: str = Header(default=""),
    _: None = Depends(require_auth),
):
    session   = _get_session_name(request, authorization)
    chat_path = _session_chat_path(session)
    chat_clear(chat_path)
    safe_audit("chat_cleared", session=session, ip=request.client.host)
    return {"success": True}


# ??????????????????????????????????????????????????????????????????
#  Routes - Server info & health
# ??????????????????????????????????????????????????????????????????

@app.get("/api/server-info")
def api_server_info(_: None = Depends(require_auth)):
    return {
        "url":              get_server_url(),
        "ip":               get_local_ip(),
        "port":             PORT,
        "passwordRequired": bool(APP_PASSWORD),
        "maxMB":            MAX_FILE_SIZE // (1024 * 1024),
    }


@app.get("/health")
def health():
    global _last_sweep
    now = time.time()
    if now - _last_sweep > _SWEEP_INTERVAL:
        _last_sweep = now
        try:
            expired = _sweep_expired_sessions()
            if expired:
                log.info("sessions_swept", extra={"expired": expired})
        except Exception:
            pass
    return {"status": "ok", "ip": get_local_ip(), "port": PORT}


_last_sweep: float = 0.0
_SWEEP_INTERVAL   = 60.0   # check for expired rooms at most once per minute


# ??????????????????????????????????????????????????????????????????
#  Global exception -> JSON (mirrors Flask's @app.errorhandler)
# ??????????????????????????????????????????????????????????????????

@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.detail},
    )


@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    log.exception("unhandled_error")
    return JSONResponse(
        status_code=500,
        content={"error": "Internal server error"},
    )


# ??????????????????????????????????????????????????????????????????
#  Static files - serve the React build
#
#  Expected layout after `npm run build`:
#
#      app.py
#      static/
#        react/
#          index.html          <- SPA entry point
#          assets/             <- JS/CSS bundles
#
#  This MUST be mounted LAST - after all /api/* and /download routes -
#  because the "/{full_path}" catch-all would otherwise swallow everything.
#
#  Flow:
#    /api/**         -> FastAPI routes above
#    /download/**    -> FastAPI routes above
#    /assets/**      -> StaticFiles (JS/CSS/images from the build)
#    anything else   -> index.html  (React Router handles client nav)
# ??????????????????????????????????????????????????????????????????

_STATIC_DIR = Path(__file__).parent / "static"

if _STATIC_DIR.is_dir():
    from starlette.staticfiles import StaticFiles
    from starlette.responses import FileResponse as _FileResponse

    _ASSETS_DIR = _STATIC_DIR / "assets"
    if _ASSETS_DIR.is_dir():
        app.mount(
            "/assets",
            StaticFiles(directory=str(_ASSETS_DIR)),
            name="assets",
        )

    # Serve favicon and other root-level static files
    @app.get("/favicon.ico", include_in_schema=False)
    async def favicon():
        f = _STATIC_DIR / "favicon.ico"
        if f.is_file():
            return _FileResponse(str(f))
        raise HTTPException(status_code=404, detail="No favicon")

    # SPA catch-all - every unmatched path returns index.html so
    # React Router can handle /files, /settings, etc. client-side.
    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        index = _STATIC_DIR / "index.html"
        if index.is_file():
            return _FileResponse(
                str(index),
                headers={"Cache-Control": "no-cache"},   # always fresh
            )
        return JSONResponse(
            status_code=503,
            content={
                "error": "Frontend not built yet.",
                "hint": "Run `npm run build` inside the frontend/ folder.",
            },
        )

    log.info("static_files_mounted", extra={"dir": str(_STATIC_DIR)})

else:
    log.warning(
        "static_dir_missing",
        extra={
            "path": str(_STATIC_DIR),
            "hint": "Run `npm run build` in frontend/ to generate static/react/",
        },
    )


# ??????????????????????????????????????????????????????????????????
#  Dev entry point
# ??????????????????????????????????????????????????????????????????

if __name__ == "__main__":
    import uvicorn
    ip = get_local_ip()
    print("\n" + "?" * 60)
    print("  ?  LocalDrop - FastAPI server")
    print("?" * 60)
    print(f"  Local   >  http://localhost:{PORT}")
    print(f"  Network >  http://{ip}:{PORT}")
    print(f"  Docs    >  http://localhost:{PORT}/api/docs")
    print(f"  Max     >  {MAX_FILE_SIZE // (1024 * 1024)} MB per file")
    print(f"  Auth    >  {'Password protected' if APP_PASSWORD else 'Open (no password)'}")
    print("?" * 60)
    print("  Endpoints:")
    print("  GET   /api/auth/status       -> {passwordRequired, authenticated}")
    print("  POST  /api/auth/login        -> {token, passwordRequired}")
    print("  POST  /api/auth/logout       -> {success}")
    print("  GET   /api/files             -> {files: [{name,size,size_human,...}]}")
    print("  POST  /api/upload            -> stream, X-Filename header")
    print("  DELETE /api/delete/{name}   -> delete one")
    print("  POST  /api/delete            -> {filenames:[...]} bulk delete")
    print("  GET   /download/{name}       -> resumable stream")
    print("  POST  /api/download          -> {filenames:[...]} ZIP stream")
    print("  GET   /api/clipboard         -> {items:[...]}")
    print("  POST  /api/clipboard         -> share text")
    print("  DELETE /api/clipboard        -> clear all")
    print("  GET   /api/server-info       -> {ip,port,passwordRequired,maxMB}")
    print("  GET   /health               -> health check (no auth)")
    print("?" * 60 + "\n")
    uvicorn.run("app:app", host="0.0.0.0", port=PORT, reload=False)