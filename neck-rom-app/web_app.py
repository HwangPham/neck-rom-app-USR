"""Serve the original OpenCV interface as a browser webcam app."""
from __future__ import annotations

import base64
from io import BytesIO
import json
import secrets
import threading
import time
from dataclasses import dataclass, field

import cv2
import numpy as np
from flask import Flask, Response, jsonify, render_template, request
from PIL import Image, UnidentifiedImageError

from neck_rom import ui as U
from neck_rom.i18n import T
from neck_rom.session import AngleProcessor, Flow
from neck_rom.tracker import Tracker

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024

SESSION_TTL_SECONDS = 30 * 60
SESSIONS: dict[str, "WebSession"] = {}
SESSIONS_LOCK = threading.Lock()
IMAGE_WIDTH, IMAGE_HEIGHT = U.W, U.H

BUTTON_COMMANDS = {
    "start": "start",
    "next": "next",
    "skip": "skip",
    "history": "history",
    "again": "again",
    "home": "home",
    "lang": "toggle_language",
    "sound": "toggle_sound",
}


@dataclass
class WebSession:
    lang: str
    tracker: Tracker
    flow: Flow = field(default_factory=lambda: Flow(AngleProcessor()))
    lock: threading.Lock = field(default_factory=threading.Lock)
    created_at: float = field(default_factory=time.monotonic)
    last_seen: float = field(default_factory=time.monotonic)
    sample: object | None = None
    measurement: object | None = None
    last_frame: np.ndarray = field(
        default_factory=lambda: np.zeros((480, 640, 3), dtype=np.uint8))
    screen: str = "live"
    history: list[dict] = field(default_factory=list)
    recorded_flow: Flow | None = None
    closed: bool = False
    translator: T = field(init=False)
    ui: U.UI = field(init=False)

    def __post_init__(self):
        self.translator = T(self.lang)
        self.ui = U.UI(self.translator, mirror=True)
        self.ui.sound_on = True

    def elapsed(self) -> float:
        return time.monotonic() - self.created_at

    def close(self) -> None:
        if not self.closed:
            self.tracker.close()
            self.closed = True


def _session_for(session_id: str) -> WebSession | None:
    with SESSIONS_LOCK:
        session = SESSIONS.get(session_id)
        if session is not None:
            session.last_seen = time.monotonic()
        return session


def _render_original_ui(session: WebSession) -> np.ndarray:
    flow = session.flow
    ui = session.ui
    now = session.elapsed()
    if session.screen == "history":
        return ui.render_history(session.history[-12:])
    if flow.phase == "result":
        return ui.render_result(
            flow.results,
            started_at=flow.to_dict()["started_at"],
        )

    visible = cv2.flip(session.last_frame, 1)
    recorder = flow.recorder
    warn = bool(recorder and recorder.trunk_now is not None
                and recorder.trunk_now > U.COMP_THRESHOLD_DEG)
    if (flow.phase == "measure" and flow.movement and flow.movement.comp_axis):
        U.draw_shoulders(visible, session.measurement.shoulders_px if session.measurement else None,
                         warn, mirror=True)
    return ui.render_live(
        U.fit_canvas(visible),
        flow,
        session.sample,
        now,
        session.measurement,
        use_pose=True,
    )


def _speech_key(session: WebSession) -> str | None:
    flow = session.flow
    movement = flow.movement
    if flow.phase == "calib_prep":
        return "v_calib_prep"
    if flow.phase == "prep" and movement:
        if flow.message == "msg_again":
            return "v_again"
        if flow.reminder:
            return "v_remind"
        if flow.wrong_dir:
            return "v_wrong_dir"
        return f"v_do_{movement.key}"
    if flow.phase == "measure" and flow.recorder:
        if (flow.recorder.trunk_now is not None
                and flow.recorder.trunk_now > U.COMP_THRESHOLD_DEG):
            return "v_keep_shoulders"
    if flow.phase == "return":
        return "v_done"
    if flow.phase == "result":
        return "v_finished"
    return None


def _response(session: WebSession, session_id: str | None = None) -> Response:
    canvas = _render_original_ui(session)
    ok, encoded = cv2.imencode(
        ".jpg", canvas, [cv2.IMWRITE_JPEG_QUALITY, 84])
    if not ok:
        raise RuntimeError("Could not encode the rendered app screen")
    speech_key = _speech_key(session) if session.ui.sound_on else None
    state = {
        "phase": session.flow.phase,
        "lang": session.lang,
        "sound_on": bool(session.ui.sound_on),
        "face_found": bool(session.measurement and session.measurement.face_found),
        "speech": session.translator(speech_key) if speech_key else "",
    }
    if session_id:
        state["session_id"] = session_id
    response = Response(encoded.tobytes(), mimetype="image/jpeg")
    response.headers["X-App-State"] = base64.b64encode(
        json.dumps(state, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    response.headers["Cache-Control"] = "no-store"
    return response


def _remember_completed_flow(session: WebSession) -> None:
    if session.flow.finished and session.recorded_flow is not session.flow:
        session.history.append(session.flow.to_dict())
        session.history = session.history[-12:]
        session.recorded_flow = session.flow


def _run_command(session: WebSession, command: str, now: float) -> None:
    if command == "start" and session.flow.phase == "home":
        session.flow.start(now)
    elif command == "next":
        session.flow.next(now)
    elif command == "skip":
        session.flow.skip(now)
    elif command == "again":
        session.flow = Flow(AngleProcessor())
        session.flow.start(now)
        session.screen = "live"
    elif command == "home":
        session.flow = Flow(AngleProcessor())
        session.screen = "live"
    elif command == "history":
        if session.flow.phase in ("home", "result"):
            session.screen = "history"
    elif command == "toggle_language":
        session.translator.toggle()
        session.lang = session.translator.lang
    elif command == "toggle_sound":
        session.ui.sound_on = not bool(session.ui.sound_on)
    elif command == "recalibrate":
        if session.flow.phase in ("home", "result"):
            session.flow = Flow(AngleProcessor())
            session.flow.start(now)
        else:
            session.flow.recorder = None
            session.flow._start_calib(now)
        session.screen = "live"


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.post("/api/session")
def create_session():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "request body must be a JSON object"}), 400
    lang = payload.get("lang", "zh")
    if lang not in ("en", "zh"):
        return jsonify({"error": "lang must be 'en' or 'zh'"}), 400

    now = time.monotonic()
    expired = []
    with SESSIONS_LOCK:
        for session_id, session in list(SESSIONS.items()):
            if now - session.last_seen > SESSION_TTL_SECONDS:
                expired.append(SESSIONS.pop(session_id))
    for session in expired:
        with session.lock:
            session.close()

    session = WebSession(lang=lang, tracker=Tracker(pose_async=True, infer_width=640))
    session_id = secrets.token_urlsafe(24)
    with SESSIONS_LOCK:
        SESSIONS[session_id] = session
    with session.lock:
        return _response(session, session_id)


@app.delete("/api/session/<session_id>")
def delete_session(session_id: str):
    with SESSIONS_LOCK:
        session = SESSIONS.pop(session_id, None)
    if session is None:
        return jsonify({"error": "session not found"}), 404
    with session.lock:
        session.close()
    return jsonify({"status": "closed"})


@app.post("/api/session/<session_id>/action")
def action(session_id: str):
    session = _session_for(session_id)
    if session is None:
        return jsonify({"error": "session not found"}), 404
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "request body must be a JSON object"}), 400

    command = payload.get("command")
    if not isinstance(command, str):
        return jsonify({"error": "command must be a string"}), 400
    click_coordinates = None
    if command == "click":
        x, y = payload.get("x"), payload.get("y")
        if not isinstance(x, int) or not isinstance(y, int):
            return jsonify({"error": "click coordinates must be integers"}), 400
        click_coordinates = (x, y)

    with session.lock:
        if session.closed:
            return jsonify({"error": "session not found"}), 404
        if command == "click":
            if session.screen == "history":
                command = "back"
            else:
                button = session.ui.hit(*click_coordinates)
                command = BUTTON_COMMANDS.get(button, "noop")
        if command not in {
            "start", "next", "skip", "again", "home", "history",
            "toggle_language", "toggle_sound", "recalibrate", "back", "noop",
        }:
            return jsonify({"error": "unsupported command"}), 400
        if command == "back":
            session.screen = "live"
        elif command != "noop":
            _run_command(session, command, session.elapsed())
        return _response(session)


@app.post("/api/session/<session_id>/frame")
def frame(session_id: str):
    session = _session_for(session_id)
    if session is None:
        return jsonify({"error": "session not found"}), 404
    if request.mimetype != "image/jpeg":
        return jsonify({"error": "send a JPEG frame"}), 415
    encoded_bytes = request.get_data(cache=False)
    try:
        with Image.open(BytesIO(encoded_bytes)) as image_header:
            if image_header.format != "JPEG":
                return jsonify({"error": "send a JPEG frame"}), 415
            width, height = image_header.size
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        return jsonify({"error": "invalid JPEG frame"}), 400
    if width > 1280 or height > 960:
        return jsonify({"error": "frame dimensions must not exceed 1280x960"}), 413

    image = cv2.imdecode(np.frombuffer(encoded_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return jsonify({"error": "invalid JPEG frame"}), 400

    with session.lock:
        if session.closed:
            return jsonify({"error": "session not found"}), 404
        now = session.elapsed()
        session.last_frame = image
        session.measurement = session.tracker.process(image, int(now * 1000))
        session.sample = session.flow.update(session.measurement, now)
        _remember_completed_flow(session)
        return _response(session)


@app.errorhandler(413)
def request_too_large(_error):
    return jsonify({"error": "frame exceeds the 2 MB request limit"}), 413


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
