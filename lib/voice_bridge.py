"""Serve VoiceStudio's installed audio APIs on a private loopback port for Nexus."""
import os
import json
import sqlite3
import secrets
import socket
import sys
import threading
import time
from pathlib import Path

root = Path(os.environ["NEXUS_VOICE_ROOT"])
sys.path[:0] = [str(root / "backend"), str(root)]
os.environ["HF_HUB_CACHE"] = os.environ["OMNIVOICE_CACHE_DIR"]
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("OMNIVOICE_DEVICE", "cuda" if sys.platform=="win32" else "auto")
if sys.platform=="win32":
    for key in ("TORCH_COMPILE_DISABLE","TORCHDYNAMO_DISABLE","TORCHINDUCTOR_DISABLE"):
        os.environ.setdefault(key,"1")
from core.omnivoice_path import ensure_omnivoice_importable
ensure_omnivoice_importable(str(root / "backend"))
from fastapi import FastAPI, Request
from fastapi.responses import Response
import uvicorn
from core.cudnn8 import preload
preload()
from api.routers.openai_compat import router

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
token = os.environ.pop("NEXUS_VOICE_TOKEN")

@app.middleware("http")
async def require_local_client(request: Request, call_next):
    if not secrets.compare_digest(request.headers.get("x-nexus-voice", ""), token):
        return Response(status_code=403)
    return await call_next(request)

app.include_router(router)

@app.get("/nexus/status")
async def voice_settings():
    data = Path(os.environ["OMNIVOICE_DATA_DIR"])
    prefs = json.loads((data / "prefs.json").read_text(encoding="utf-8-sig")) if (data / "prefs.json").exists() else {}
    db = sqlite3.connect((data / "omnivoice.db").as_uri() + "?mode=ro", uri=True, timeout=2)
    try:
        row = db.execute("SELECT id FROM voice_profiles WHERE lower(trim(name))='robot' ORDER BY rowid LIMIT 1").fetchone()
    finally:
        db.close()
    asr = prefs.get("asr_backend") or "faster-whisper"
    return {"online": True, "asr": asr, "whisper": "whisper" in asr.lower(),
            "tts": bool(prefs.get("tts_backend")), "robot": row[0] if row else None}

@app.post("/nexus/stop")
async def stop_helper():
    server.should_exit = True
    return {"ok": True}

server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))
# The Windows venv shim is a separate process. Monitor the Nexus server directly.
def watch_parent():
    owner = int(os.environ["NEXUS_VOICE_PARENT"])
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        handle = kernel.OpenProcess(0x00100000, False, owner)
        if handle:
            kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
            kernel.WaitForSingleObject(handle, 0xffffffff)
    else:
        while os.getppid() == owner:
            time.sleep(1)
    os._exit(0)

if "NEXUS_VOICE_PARENT" in os.environ:
    threading.Thread(target=watch_parent, daemon=True).start()
with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
    listener.bind(("127.0.0.1", 0))
    listener.listen(64)
    print("NEXUS_AUDIO_PORT=" + str(listener.getsockname()[1]), flush=True)
    server.run(sockets=[listener])
