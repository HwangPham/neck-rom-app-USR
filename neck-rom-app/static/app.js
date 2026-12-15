const camera = document.getElementById("camera");
const screen = document.getElementById("screen");
const frameCanvas = document.getElementById("frame-canvas");
const context = frameCanvas.getContext("2d", { alpha: false });
const overlay = document.getElementById("camera-overlay");
const cameraButton = document.getElementById("camera-button");
const cameraError = document.getElementById("camera-error");

let sessionId = null;
let cameraStream = null;
let latestState = null;
let running = false;
let frameBusy = false;
let actionBusy = false;
let lastSpeech = "";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestScreen(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    if (response.headers.get("content-type")?.includes("application/json")) {
      message = (await response.json()).error || message;
    }
    throw new Error(message);
  }
  const stateHeader = response.headers.get("X-App-State");
  if (!stateHeader) throw new Error("The server returned no screen state.");
  const stateBytes = Uint8Array.from(atob(stateHeader), (char) => char.charCodeAt(0));
  return {
    state: JSON.parse(new TextDecoder().decode(stateBytes)),
    image: await response.blob()
  };
}

function showError(message) {
  cameraError.textContent = message;
  cameraError.hidden = !message;
}

function render(payload) {
  latestState = payload.state;
  const previousUrl = screen.src;
  const nextUrl = URL.createObjectURL(payload.image);
  screen.onload = () => {
    if (previousUrl.startsWith("blob:")) URL.revokeObjectURL(previousUrl);
    screen.onload = null;
  };
  screen.src = nextUrl;
  document.documentElement.lang = payload.state.lang;
  if (!payload.state.sound_on && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    lastSpeech = "";
  } else if (payload.state.speech && payload.state.speech !== lastSpeech
      && "speechSynthesis" in window) {
    lastSpeech = payload.state.speech;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(payload.state.speech);
    utterance.lang = payload.state.lang === "zh" ? "zh-TW" : "en-US";
    utterance.rate = 0.9;
    window.speechSynthesis.speak(utterance);
  }
}

async function enableCamera() {
  showError("");
  cameraButton.disabled = true;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 640, max: 640 },
        height: { ideal: 480, max: 480 }
      }
    });
    camera.srcObject = cameraStream;
    await camera.play();
    if (!camera.videoWidth) {
      await new Promise((resolve) => camera.addEventListener("loadedmetadata", resolve, { once: true }));
    }

    frameCanvas.width = camera.videoWidth;
    frameCanvas.height = camera.videoHeight;
    const created = await requestScreen("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lang: "zh" })
    });
    sessionId = created.state.session_id;
    render(created);
    overlay.hidden = true;
    running = true;
    pumpFrames();
  } catch (error) {
    if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    camera.srcObject = null;
    cameraButton.disabled = false;
    const denied = error.name === "NotAllowedError" || error.name === "NotFoundError";
    showError(denied
      ? "請允許瀏覽器使用攝影機，並使用 HTTPS 網址。 / Allow camera access and use HTTPS."
      : error.message || "無法連接服務。 / Could not connect to the service.");
  }
}

async function pumpFrames() {
  while (running) {
    if (actionBusy || frameBusy || camera.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await delay(35);
      continue;
    }
    frameBusy = true;
    try {
      context.drawImage(camera, 0, 0, frameCanvas.width, frameCanvas.height);
      const jpeg = await new Promise((resolve) => frameCanvas.toBlob(resolve, "image/jpeg", 0.68));
      if (!jpeg) throw new Error("Could not capture a camera frame.");
      const payload = await requestScreen(`/api/session/${sessionId}/frame`, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: jpeg
      });
      render(payload);
    } catch (error) {
      showError(error.message);
      running = false;
    } finally {
      frameBusy = false;
    }
    if (running) await delay(20);
  }
}

async function sendAction(command, coordinates = {}) {
  if (!sessionId || actionBusy) return;
  actionBusy = true;
  try {
    while (frameBusy) await delay(20);
    const payload = await requestScreen(`/api/session/${sessionId}/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command, ...coordinates })
    });
    render(payload);
  } catch (error) {
    showError(error.message);
  } finally {
    actionBusy = false;
  }
}

screen.addEventListener("click", (event) => {
  if (!sessionId || !latestState) return;
  const bounds = screen.getBoundingClientRect();
  const x = Math.round((event.clientX - bounds.left) * 1280 / bounds.width);
  const y = Math.round((event.clientY - bounds.top) * 720 / bounds.height);
  sendAction("click", { x, y });
});

document.addEventListener("keydown", (event) => {
  if (!sessionId || event.repeat) return;
  const key = event.key.toLowerCase();
  const commands = {
    " ": "next",
    s: "skip",
    c: "recalibrate",
    r: "again",
    h: "history",
    l: "toggle_language",
    m: "toggle_sound"
  };
  if (commands[key]) {
    event.preventDefault();
    sendAction(commands[key]);
  } else if (key === "f") {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.querySelector(".screen-frame").requestFullscreen();
  } else if (key === "q" || key === "escape") {
    stopSession();
  }
});

async function stopSession() {
  running = false;
  if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  if (sessionId) {
    fetch(`/api/session/${sessionId}`, { method: "DELETE", keepalive: true }).catch(() => {});
  }
  sessionId = null;
  overlay.hidden = false;
  cameraButton.disabled = false;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

cameraButton.addEventListener("click", enableCamera);
window.addEventListener("pagehide", stopSession);
