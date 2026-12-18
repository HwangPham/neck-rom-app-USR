import "../static/app.css";
import { Flow } from "./core.js";
import { Renderer } from "./renderer.js";

const canvas = document.getElementById("screen");
const camera = document.getElementById("camera");
const overlay = document.getElementById("camera-overlay");
const cameraButton = document.getElementById("camera-button");
const cameraError = document.getElementById("camera-error");

const state = { lang: "zh", soundOn: true, soundVisible: true, screen: "live", ready: false };
let strings = {};
let flow = new Flow();
let renderer;
let worker;
let cameraStream;
let inferenceBusy = false;
let lastSpeech = "";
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

function speakIfNeeded() {
  const text = state.soundOn ? tr(speechKey()) : "";
  if (!("speechSynthesis" in window)) return;
  if (!text) {
    window.speechSynthesis.cancel();
    lastSpeech = "";
  } else if (text !== lastSpeech) {
    lastSpeech = text;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = state.lang === "zh" ? "zh-TW" : "en-US";
    utterance.rate = 0.9;
    window.speechSynthesis.speak(utterance);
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
      document.documentElement.lang = state.lang;
      cameraButton.textContent = state.lang === "zh" ? "開啟攝影機 / Enable camera" : "Enable camera / 開啟攝影機";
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
    showError(data.message);
    if (!state.ready) {
      worker?.terminate();
      worker = null;
      cameraButton.disabled = false;
      cameraButton.textContent = state.lang === "zh" ? "重試載入模型 / Retry models" : "Retry model loading / 重試";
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
      const bitmap = await createImageBitmap(camera);
      worker.postMessage({
        type: "frame",
        bitmap,
        timestamp: camera.currentTime * 1000,
      }, [bitmap]);
    } catch (error) {
      inferenceBusy = false;
      showError(`Could not read the camera frame: ${error.message}`);
    }
  }
  if (cameraStream && worker && "requestVideoFrameCallback" in camera) {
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
      throw new Error("Camera access requires HTTPS and a supported browser.");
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
    if (!configResponse.ok) throw new Error(`Could not load app settings (${configResponse.status}).`);
    const config = await configResponse.json();
    strings = config.translations;
    await camera.play();
    cameraButton.textContent = "Loading vision models...";
    renderer = new Renderer(canvas, camera, tr);
    draw();
    worker = new Worker(new URL("./vision-worker.js", import.meta.url));
    worker.addEventListener("message", onWorkerMessage);
    worker.addEventListener("error", (event) => {
      showError(event.message || "Vision worker failed.");
      if (!state.ready) {
        worker.terminate();
        worker = null;
        cameraButton.disabled = false;
        cameraButton.textContent = state.lang === "zh" ? "重試載入模型 / Retry models" : "Retry model loading / 重試";
      }
    });
    worker.postMessage({ type: "init" });
    if ("requestVideoFrameCallback" in camera) cameraCallback = camera.requestVideoFrameCallback(submitFrame);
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
    showError(error.message || "Could not start the camera.");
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
  cameraButton.textContent = state.lang === "zh" ? "開啟攝影機 / Enable camera" : "Enable camera / 開啟攝影機";
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

cameraButton.addEventListener("click", enableCamera);
window.addEventListener("pagehide", stopCamera);
