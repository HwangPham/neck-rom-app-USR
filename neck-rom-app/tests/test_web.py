import web_app


def test_health_page_and_browser_bundle():
    client = web_app.app.test_client()
    page = client.get("/")
    assert page.status_code == 200
    assert b"/static/dist/app.js" in page.data
    assert b"<canvas id=\"screen\"" in page.data
    assert client.get("/api/health").json == {"status": "ok"}


def test_config_serves_both_languages():
    config = web_app.app.test_client().get("/api/config")
    assert config.status_code == 200
    assert {"zh", "en"} <= config.json["translations"].keys()
    assert config.json["translations"]["zh"]["app_title"]
    assert config.json["translations"]["en"]["app_title"]
    assert config.json["translations"]["zh"]["camera_start"] == "開啟攝影機"


def test_home_page_defaults_to_taiwan_traditional_chinese():
    page = web_app.app.test_client().get("/")

    assert page.status_code == 200
    assert b'<html lang="zh-Hant-TW">' in page.data
    assert "頸部活動度檢測畫面".encode() in page.data
    assert "開啟攝影機</button>".encode() in page.data
    assert b"Enable camera" not in page.data


def test_model_route_is_whitelisted_and_cacheable(tmp_path, monkeypatch):
    (tmp_path / "face_landmarker.task").write_bytes(b"test model")
    monkeypatch.setattr(web_app, "MODEL_DIR", tmp_path)
    client = web_app.app.test_client()

    response = client.get("/models/face_landmarker.task")
    assert response.status_code == 200
    assert response.data == b"test model"
    assert "immutable" in response.headers["Cache-Control"]
    assert client.get("/models/unknown.task").status_code == 404


def test_voice_route_serves_only_bundled_audio():
    client = web_app.app.test_client()

    response = client.get("/audio/zh/v_calib_prep.wav")
    assert response.status_code == 200
    assert response.data.startswith(b"RIFF")
    assert "immutable" in response.headers["Cache-Control"]
    assert client.get("/audio/fr/v_calib_prep.wav").status_code == 404
    assert client.get("/audio/zh/not-a-voice.wav").status_code == 404


def test_server_does_not_accept_per_frame_camera_uploads():
    response = web_app.app.test_client().post("/api/session/test/frame", data=b"frame")
    assert response.status_code == 404
