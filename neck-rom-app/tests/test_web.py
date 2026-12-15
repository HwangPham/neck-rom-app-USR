import base64
import json

import cv2
import numpy as np
import pytest

import web_app
from neck_rom.tracker import Measurement


def response_state(response):
    encoded = response.headers["X-App-State"]
    return json.loads(base64.b64decode(encoded))


class FakeTracker:
    def __init__(self):
        self.closed = False

    def process(self, _frame, _timestamp_ms):
        return Measurement(face_found=False, quality_msg="q_no_face")

    def close(self):
        self.closed = True


@pytest.fixture
def web_session():
    tracker = FakeTracker()
    session_id = "web-test-session"
    session = web_app.WebSession(lang="en", tracker=tracker)
    web_app.SESSIONS[session_id] = session
    try:
        yield web_app.app.test_client(), session_id, tracker, session
    finally:
        web_app.SESSIONS.pop(session_id, None)


def test_health_page_and_rejects_invalid_language():
    client = web_app.app.test_client()
    assert client.get("/").status_code == 200
    assert client.get("/api/health").json == {"status": "ok"}
    assert client.post("/api/session", json={"lang": "fr"}).status_code == 400
    assert client.post("/api/session", json=[]).status_code == 400


def test_frame_endpoint_updates_flow_and_action_starts_calibration(web_session):
    client, session_id, tracker, session = web_session
    ok, encoded = cv2.imencode(".jpg", np.zeros((240, 320, 3), dtype=np.uint8))
    assert ok

    response = client.post(
        f"/api/session/{session_id}/frame",
        data=encoded.tobytes(),
        content_type="image/jpeg",
    )
    assert response.status_code == 200
    assert response.mimetype == "image/jpeg"
    assert response_state(response)["phase"] == "home"
    assert response_state(response)["face_found"] is False

    _, x0, y0, x1, y1 = next(button for button in session.ui.buttons if button[0] == "start")
    response = client.post(
        f"/api/session/{session_id}/action",
        json={"command": "click", "x": (x0 + x1) // 2, "y": (y0 + y1) // 2},
    )
    assert response.status_code == 200
    assert response_state(response)["phase"] == "calib_prep"
    assert tracker.closed is False


def test_frame_endpoint_rejects_invalid_image(web_session):
    client, session_id, _, _ = web_session
    response = client.post(
        f"/api/session/{session_id}/frame",
        data=b"not a jpeg",
        content_type="image/jpeg",
    )
    assert response.status_code == 400
    assert response.json["error"] == "invalid JPEG frame"


def test_frame_endpoint_rejects_oversized_dimensions_before_decode(web_session):
    client, session_id, _, _ = web_session
    ok, encoded = cv2.imencode(".jpg", np.zeros((10, 1281, 3), dtype=np.uint8))
    assert ok
    response = client.post(
        f"/api/session/{session_id}/frame",
        data=encoded.tobytes(),
        content_type="image/jpeg",
    )
    assert response.status_code == 413


def test_delete_closes_tracker_and_invalidates_session(web_session):
    client, session_id, tracker, _ = web_session
    response = client.delete(f"/api/session/{session_id}")
    assert response.status_code == 200
    assert tracker.closed is True
    assert client.post(
        f"/api/session/{session_id}/action",
        json={"command": "start"},
    ).status_code == 404
