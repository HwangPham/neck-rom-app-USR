"""Serve the browser-based neck mobility app and its static vision models."""
from __future__ import annotations

from pathlib import Path

from flask import Flask, abort, jsonify, render_template, request, send_from_directory

from neck_rom.i18n import STRINGS

app = Flask(__name__)
MODEL_DIR = Path(__file__).resolve().parent / "models"
MODEL_FILES = {"face_landmarker.task", "pose_landmarker_lite.task"}
VOICE_DIR = Path(__file__).resolve().parent / "assets" / "voice"
VOICE_LANGUAGES = {"zh", "en"}
VOICE_FILES = {f"{key}.wav" for key in STRINGS["zh"] if key.startswith("v_")}


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.get("/api/config")
def config():
    return jsonify({"translations": STRINGS})


@app.get("/models/<filename>")
def model(filename: str):
    if filename not in MODEL_FILES:
        abort(404)
    response = send_from_directory(MODEL_DIR, filename, conditional=True, max_age=31536000)
    response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


@app.get("/audio/<lang>/<filename>")
def voice(lang: str, filename: str):
    if lang not in VOICE_LANGUAGES or filename not in VOICE_FILES:
        abort(404)
    response = send_from_directory(VOICE_DIR / lang, filename, conditional=True, max_age=31536000)
    response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


@app.after_request
def cache_bundled_assets(response):
    if request.path in {"/static/dist/app.js", "/static/dist/main.css"}:
        response.headers["Cache-Control"] = "no-cache"
    return response


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
