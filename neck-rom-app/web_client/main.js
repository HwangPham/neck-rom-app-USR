import "../static/app.css";
import { Flow } from "./core.js";
import { Renderer } from "./renderer.js";

const canvas = document.getElementById("screen");
const camera = document.getElementById("camera");
const overlay = document.getElementById("camera-overlay");
const cameraButton = document.getElementById("camera-button");
const cameraError = document.getElementById("camera-error");

const state = { lang: "zh", soundOn: true, soundVisible: true, screen: "live", ready: false };
const initialStrings = {
  zh: {
    canvas_label: "頸部活動度檢測畫面",
    camera_start: "開啟攝影機",
    camera_loading: "正在載入影像辨識模型……",
    camera_retry: "重新載入模型",
    camera_https_error: "攝影機功能需要 HTTPS 安全連線，請使用支援的瀏覽器。",
    camera_config_error: "無法載入應用程式設定（HTTP {status}）。",
    camera_permission_error: "無法使用攝影機，請允許瀏覽器存取攝影機後重試。",
    camera_not_found_error: "找不到可用的攝影機，請確認裝置已連接。",
    camera_start_error: "無法啟動攝影機，請確認裝置與權限設定後重試。",
    camera_frame_error: "無法讀取攝影機畫面，請重新載入頁面後再試。",
    camera_vision_error: "影像辨識發生錯誤，請重新載入頁面後再試。",
  },
  en: {
    canvas_label: "Neck mobility measurement screen",
    camera_start: "Enable camera",
    camera_loading: "Loading vision models...",
    camera_retry: "Retry model loading",
    camera_https_error: "Camera access requires HTTPS and a supported browser.",
    camera_config_error: "Could not load app settings (HTTP {status}).",
    camera_permission_error: "Camera access was denied. Allow camera access in your browser and try again.",
    camera_not_found_error: "No camera was found. Check that a camera is connected.",
    camera_start_error: "Could not start the camera. Check the device and permissions, then try again.",
    camera_frame_error: "Could not read the camera frame. Reload the page and try again.",
    camera_vision_error: "Vision processing failed. Reload the page and try again.",
  },
};
let strings = initialStrings;
let flow = new Flow();
let renderer;
let worker;
let cameraStream;
let inferenceBusy = false;
let frameCaptureMode = "bitmap";
let fallbackCanvas;
let fallbackCanvasContext;
let lastSpeech = "";
let voiceAudioContext;
let activeVoiceSource;
let voicePlaybackId = 0;
const voiceBuffers = new Map();
let animationFrame;
let cameraCallback;
let fallbackTimer;
let sessionRecorded = false;
let history = [];

function syncCanvasLayout() {
  const portraitMobile = window.matchMedia("(max-width: 700px) and (orientation: portrait)").matches;
  const width = portraitMobile ? 720 : 1280;
  const height = portraitMobile ? 1280 : 720;
  if (canvas.width === width && canvas.height === height) return false;
  canvas.width = width;
  canvas.height = height;
  if (renderer) renderer.ctx = canvas.getContext("2d", { alpha: false });
  return true;
}

syncCanvasLayout();

function tr(key, params = {}) {
  const text = strings[state.lang]?.[key] || strings.en?.[key] || key;
  return text.replace(/\{([^}]+)\}/g, (_match, name) => String(params[name] ?? `{${name}}`));
}

function showError(message) {
  cameraError.textContent = message;
  cameraError.hidden = !message;
}

function speechKey() {
  if (flow.phase === "calib_prep") return "v_calib_prep";
  if (flow.phase === "calib") {
    if (flow.message === "msg_calib_still") return "v_calib_still";
    if (flow.message === "msg_calib_noface") return "v_calib_noface";
  }
  if (flow.phase === "prep" && flow.movement) {
    if (flow.message === "msg_again") return "v_again";
    if (flow.reminder) return "v_remind";
    if (flow.wrongDir) return "v_wrong_dir";
    return `v_do_${flow.movement.key}`;
  }
  if (flow.phase === "measure" && flow.recorder?.trunkNow > 10) return "v_keep_shoulders";
  if (flow.phase === "return") return "v_done";
  if (flow.phase === "result") return "v_finished";
  return "";
}

function getVoiceAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  voiceAudioContext ||= new AudioContextClass();
  return voiceAudioContext;
}

function unlockVoiceAudio() {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  const context = getVoiceAudioContext();
  if (context?.state === "suspended") {
    context.resume().catch((error) => console.error("Could not unlock audio:", error));
  }
}

function stopVoiceOutput() {
  voicePlaybackId += 1;
  if (activeVoiceSource) {
    activeVoiceSource.stop();
    activeVoiceSource.disconnect();
    activeVoiceSource = null;
  }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

async function loadVoiceBuffer(key, lang, context) {
  const url = `/audio/${lang}/${key}.wav`;
  if (!voiceBuffers.has(url)) {
    const request = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`Could not load voice audio (HTTP ${response.status}).`);
      return context.decodeAudioData(await response.arrayBuffer());
    });
    voiceBuffers.set(url, request);
    request.catch(() => voiceBuffers.delete(url));
  }
  return voiceBuffers.get(url);
}

function speakWithSynthesis(text) {
  if (!("speechSynthesis" in window)) {
    console.error("Speech synthesis is not supported by this browser.");
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = state.lang === "zh" ? "zh-TW" : "en-US";
  utterance.rate = 0.9;
  window.speechSynthesis.speak(utterance);
}

async function playRecordedVoice(key, lang, playbackId) {
  const context = getVoiceAudioContext();
  if (!context) {
    speakWithSynthesis(tr(key));
    return;
  }
  try {
    if (context.state === "suspended") await context.resume();
    const buffer = await loadVoiceBuffer(key, lang, context);
    if (playbackId !== voicePlaybackId || !state.soundOn) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => {
      if (activeVoiceSource === source) activeVoiceSource = null;
    };
    activeVoiceSource = source;
    source.start();
  } catch (error) {
    console.error("Could not play recorded voice:", error);
    if (playbackId === voicePlaybackId && state.soundOn) speakWithSynthesis(tr(key));
  }
}

function speakIfNeeded() {
  const key = state.soundOn ? speechKey() : "";
  if (!key) {
    if (lastSpeech) stopVoiceOutput();
    lastSpeech = "";
  } else {
    const signature = `${state.lang}:${key}`;
    if (signature === lastSpeech) return;
    lastSpeech = signature;
    stopVoiceOutput();
    if (window.matchMedia("(pointer: coarse)").matches) {
      void playRecordedVoice(key, state.lang, voicePlaybackId);
    } else {
      speakWithSynthesis(tr(key));
    }
  }
}

function rememberResult() {
  if (!flow.finished || sessionRecorded) return;
  history.push({
    started_at: flow.startedAt?.toISOString() || new Date().toISOString(),
    results: flow.results,
  });
  history = history.slice(-12);
  sessionRecorded = true;
}

function nowSeconds() {
  return performance.now() / 1000;
}

function useVideoFrameCallback() {
  return "requestVideoFrameCallback" in camera
    && !window.matchMedia("(pointer: coarse)").matches;
}

function isTouchDevice() {
  return window.matchMedia("(pointer: coarse)").matches;
}

function handleCommand(command) {
  const now = nowSeconds();
  switch (command) {
    case "start":
      state.screen = "live";
      sessionRecorded = false;
      flow.start(now);
      break;
    case "next":
      flow.next(now);
      break;
    case "skip":
      flow.skip(now);
      break;
    case "again":
      flow = new Flow();
      flow.start(now);
      state.screen = "live";
      sessionRecorded = false;
      break;
    case "home":
      flow = new Flow();
      state.screen = "live";
      sessionRecorded = false;
      break;
    case "history":
      if (flow.phase === "home" || flow.phase === "result") state.screen = "history";
      break;
    case "back":
      state.screen = "live";
      break;
    case "lang":
      state.lang = state.lang === "zh" ? "en" : "zh";
      document.documentElement.lang = state.lang === "zh" ? "zh-Hant-TW" : "en-US";
      document.title = tr("app_title");
      canvas.setAttribute("aria-label", tr("canvas_label"));
      cameraButton.textContent = tr("camera_start");
      break;
    case "sound":
      state.soundOn = !state.soundOn;
      break;
    case "recalibrate":
      if (flow.phase === "home" || flow.phase === "result") {
        flow = new Flow();
        flow.start(now);
      } else {
        flow.recorder = null;
        flow.startCalibration(now);
      }
      state.screen = "live";
      break;
    default:
      break;
  }
  speakIfNeeded();
}

function onWorkerMessage({ data }) {
  if (data.type === "ready") {
    state.ready = true;
    overlay.hidden = true;
    showError("");
    return;
  }
  if (data.type === "error") {
    inferenceBusy = false;
    console.error("Vision worker error:", data.message);
    showError(tr("camera_vision_error"));
    if (!state.ready) {
      worker?.terminate();
      worker = null;
      cameraButton.disabled = false;
      cameraButton.textContent = tr("camera_retry");
      overlay.hidden = false;
    }
    return;
  }
  if (data.type === "measurement") {
    inferenceBusy = false;
    renderer.measurement = data.measurement;
    renderer.sample = flow.update(data.measurement, nowSeconds());
    rememberResult();
    speakIfNeeded();
  }
}

async function submitFrame() {
  if (camera.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && state.ready && !inferenceBusy && worker) {
    inferenceBusy = true;
    try {
      let bitmap;
      if (frameCaptureMode === "bitmap" && !isTouchDevice() && window.createImageBitmap) {
        try {
          bitmap = await window.createImageBitmap(camera);
        } catch (error) {
          frameCaptureMode = "imageData";
          console.warn("VideoFrame bitmap capture failed; switching to canvas pixels:", error);
        }
      } else {
        frameCaptureMode = "imageData";
      }
      const timestamp = camera.currentTime * 1000;
      if (bitmap) {
        worker.postMessage({ type: "frame", bitmap, timestamp }, [bitmap]);
      } else {
        const width = camera.videoWidth, height = camera.videoHeight;
        fallbackCanvas ||= document.createElement("canvas");
        fallbackCanvasContext ||= fallbackCanvas.getContext("2d", { willReadFrequently: true });
        if (!width || !height || !fallbackCanvasContext) {
          throw new Error("Could not create a canvas frame from the camera.");
        }
        if (fallbackCanvas.width !== width || fallbackCanvas.height !== height) {
          fallbackCanvas.width = width;
          fallbackCanvas.height = height;
        }
        fallbackCanvasContext.drawImage(camera, 0, 0, width, height);
        const pixels = fallbackCanvasContext.getImageData(0, 0, width, height);
        worker.postMessage({
          type: "frame",
          imageData: { width, height, pixels: pixels.data.buffer },
          timestamp,
        }, [pixels.data.buffer]);
      }
    } catch (error) {
      inferenceBusy = false;
      console.error("Could not read camera frame:", error);
      showError(tr("camera_frame_error"));
    }
  }
  if (cameraStream && worker && useVideoFrameCallback()) {
    cameraCallback = camera.requestVideoFrameCallback(submitFrame);
  }
}

function draw() {
  renderer.render(flow, state, nowSeconds(), history);
  animationFrame = requestAnimationFrame(draw);
}

async function enableCamera() {
  showError("");
  cameraButton.disabled = true;
  state.ready = false;
  try {
    syncCanvasLayout();
    const portraitMobile = window.matchMedia("(max-width: 700px) and (orientation: portrait)").matches;
    if (!navigator.mediaDevices?.getUserMedia) {
      const error = new Error("Camera access requires HTTPS and a supported browser.");
      error.userMessage = tr("camera_https_error");
      throw error;
    }
    const [configResponse] = await Promise.all([
      fetch("/api/config"),
      cameraStream ? Promise.resolve() : navigator.mediaDevices.getUserMedia({
        audio: false,
        video: portraitMobile
          ? { facingMode: "user", width: { ideal: 480, max: 640 }, height: { ideal: 640, max: 640 } }
          : { facingMode: "user", width: { ideal: 640, max: 640 }, height: { ideal: 480, max: 480 } },
      }).then((stream) => {
        cameraStream = stream;
        camera.srcObject = stream;
      }),
    ]);
    if (!configResponse.ok) {
      const error = new Error(`Could not load app settings (HTTP ${configResponse.status}).`);
      error.userMessage = tr("camera_config_error", { status: configResponse.status });
      throw error;
    }
    const config = await configResponse.json();
    strings = {
      zh: { ...initialStrings.zh, ...config.translations.zh },
      en: { ...initialStrings.en, ...config.translations.en },
    };
    await camera.play();
    cameraButton.textContent = tr("camera_loading");
    renderer = new Renderer(canvas, camera, tr);
    draw();
    worker = new Worker(new URL("./vision-worker.js", import.meta.url));
    worker.addEventListener("message", onWorkerMessage);
    worker.addEventListener("error", (event) => {
      console.error("Vision worker failed:", event.message);
      showError(tr("camera_vision_error"));
      if (!state.ready) {
        worker.terminate();
        worker = null;
        cameraButton.disabled = false;
        cameraButton.textContent = tr("camera_retry");
      }
    });
    worker.postMessage({ type: "init", preferCpu: isTouchDevice() });
    if (useVideoFrameCallback()) cameraCallback = camera.requestVideoFrameCallback(submitFrame);
    else {
      const fallback = () => {
        if (!inferenceBusy && camera.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          submitFrame();
        }
        fallbackTimer = window.setTimeout(fallback, 100);
      };
      fallback();
    }
  } catch (error) {
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    camera.srcObject = null;
    cameraButton.disabled = false;
    cameraButton.textContent = tr("camera_start");
    console.error("Camera startup failed:", error);
    if (error.userMessage) {
      showError(error.userMessage);
    } else if (["NotAllowedError", "PermissionDeniedError"].includes(error.name)) {
      showError(tr("camera_permission_error"));
    } else if (["NotFoundError", "DevicesNotFoundError"].includes(error.name)) {
      showError(tr("camera_not_found_error"));
    } else {
      showError(tr("camera_start_error"));
    }
  }
}

canvas.addEventListener("click", (event) => {
  if (!renderer) return;
  const bounds = canvas.getBoundingClientRect();
  const id = renderer.hit(
    (event.clientX - bounds.left) * canvas.width / bounds.width,
    (event.clientY - bounds.top) * canvas.height / bounds.height,
  );
  if (id === "history" && state.screen === "history") handleCommand("back");
  else if (id) handleCommand(id);
  else if (state.screen === "history") handleCommand("back");
});

window.addEventListener("resize", syncCanvasLayout);

document.addEventListener("keydown", (event) => {
  if (event.repeat) return;
  const commands = { " ": "next", s: "skip", c: "recalibrate", r: "again", h: "history", l: "lang", m: "sound" };
  const key = event.key.toLowerCase();
  if (commands[key]) {
    event.preventDefault();
    handleCommand(commands[key]);
  } else if (key === "f") {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.querySelector(".screen-frame").requestFullscreen();
  } else if (key === "q" || key === "escape") {
    if (state.screen === "history") handleCommand("back");
    else stopCamera();
  }
});

function stopCamera() {
  state.ready = false;
  if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
  if (cameraCallback !== undefined && camera.cancelVideoFrameCallback) {
    camera.cancelVideoFrameCallback(cameraCallback);
  }
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  camera.srcObject = null;
  worker?.terminate();
  worker = null;
  inferenceBusy = false;
  cancelAnimationFrame(animationFrame);
  overlay.hidden = false;
  cameraButton.disabled = false;
  cameraButton.textContent = tr("camera_start");
  stopVoiceOutput();
  lastSpeech = "";
}

canvas.addEventListener("pointerdown", unlockVoiceAudio, { passive: true });
cameraButton.addEventListener("pointerdown", unlockVoiceAudio, { passive: true });
cameraButton.addEventListener("click", enableCamera);
window.addEventListener("pagehide", stopCamera);
