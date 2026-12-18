import assert from "node:assert/strict";
import { test } from "node:test";
import { Flow, resultNotes } from "./core.js";
import { Renderer } from "./renderer.js";

globalThis.HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };

function createRenderer(width, height) {
  const calls = [];
  const contextState = {
    measureText: (text) => ({ width: String(text).length * 12 }),
  };
  contextState.fillText = (...args) => calls.push(["fillText", ...args, contextState.font]);
  const context = new Proxy(contextState, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => calls.push([key, ...args]);
    },
  });
  const canvas = { width, height, getContext: () => context };
  const video = { readyState: 0, videoWidth: 0 };
  return { renderer: new Renderer(canvas, video, (key) => key), calls };
}

test("portrait rendering keeps the original arrow schematic and touch controls", () => {
  const { renderer, calls } = createRenderer(720, 1280);
  const flow = new Flow();
  flow.phase = "prep";
  flow.idx = 2;

  renderer.render(flow, { screen: "live", soundVisible: false, soundOn: true }, 1, []);

  assert.deepEqual(renderer.buttons.map(({ id }) => id).sort(), ["lang", "next", "skip"]);
  assert.ok(renderer.buttons.every(({ w, h }) => w >= 100 && h >= 100));
  assert.ok(calls.some(([name]) => name === "arc"));
  assert.ok(!calls.some(([name]) => name === "ellipse" || name === "bezierCurveTo"));
});

test("English mobile home text stays between the status chips and action buttons", () => {
  const { renderer, calls } = createRenderer(720, 1280);
  const strings = {
    app_title: "Webcam Neck Mobility Check",
    chip_face: "Face",
    chip_shoulders: "Shoulders",
    home_hint: "Sit so your face and both shoulders are in view",
    home_sub: "Press Start when you are ready",
    btn_lang: "中文",
    btn_start: "Start",
    btn_history: "History",
    disclaimer: "For self-monitoring only.",
  };
  renderer.tr = (key) => strings[key] || key;
  renderer.renderLiveMobile(new Flow(), { soundVisible: true, soundOn: true }, 0);

  const homeLines = calls.filter(([name, text, x, y]) =>
    name === "fillText" && x === 360 && y > 892 && y < 984);
  assert.equal(homeLines.map(([, text]) => text).join(" "), strings.home_hint);
  assert.ok(homeLines.every(([, , , y]) => y > 892 && y < 984));
});

test("mobile message subtext uses the larger font size", () => {
  const { renderer, calls } = createRenderer(720, 1280);
  renderer.mobileMessage("Main instruction", "Yellow hint", { subColor: "#ffd700" });

  const subtext = calls.find(([name, text]) => name === "fillText" && text === "Yellow hint");
  assert.match(subtext[5], /30px/);

  renderer.tr = () => "Mobile safety notice";
  renderer.drawMobileDisclaimer();
  const footer = calls.find(([name, text]) => name === "fillText" && text === "Mobile safety notice");
  assert.match(footer[5], /17px/);
});

test("arrowheads point in the requested direction for all six movements", () => {
  const { renderer } = createRenderer(1280, 720);
  const expected = {
    flexion: [0, 1],
    extension: [0, -1],
    tilt_left: [-1, 1],
    tilt_right: [1, 1],
    rot_left: [-1, 0],
    rot_right: [1, 0],
  };
  let actual;
  renderer.arrowHead = (_x, _y, dx, dy) => { actual = [dx, dy]; };

  for (const [key, [x, y]] of Object.entries(expected)) {
    renderer.drawArrow(key, 0);
    assert.ok(actual[0] * x + actual[1] * y > 0, `${key} arrow points the wrong way`);
  }
});

test("English result notes wrap at word boundaries and stay inside their panel", () => {
  const { renderer, calls } = createRenderer(1280, 720);
  const results = [
    { key: "flexion", rom: 30 },
    { key: "extension", rom: 40 },
    { key: "tilt_left", rom: 35 },
    { key: "tilt_right", rom: 36 },
    { key: "rot_left", rom: 53, compensation: true, rom_head: 61, max_trunk: 13 },
    { key: "rot_right", rom: 37, compensation: true, rom_head: 51, max_trunk: 18 },
  ];
  const names = {
    flexion: "Flexion", extension: "extension", tilt_left: "left tilt", tilt_right: "right tilt",
    rot_left: "left rotation", rot_right: "right rotation",
  };
  const translate = (key, params = {}) => {
    if (key.endsWith("_n")) return names[key.slice(0, -2)] || key;
    if (key === "list_sep") return ", ";
    if (key === "fb_limited") return `${params.names}: below the common adult reference (a little lower is common with age).`;
    if (key === "fb_asym") return `${params.lo} (${params.vlo}°) is ${params.d}° less than ${params.hi} (${params.vhi}°): a large left-right difference.`;
    if (key === "fb_comp") return `Your shoulders moved during ${params.names}: try to move only the neck (already corrected).`;
    if (key === "fb_advice_pro") return "Some movements are clearly smaller: a doctor or physiotherapist can check this. Never force a stretch.";
    return key;
  };
  const expectedNotes = resultNotes(results, translate);
  renderer.tr = translate;
  renderer.renderResult({ results }, { screen: "live", soundVisible: false, soundOn: true });

  const noteCalls = calls.filter(([name, , x, y]) =>
    name === "fillText" && x === 862 && y >= 172 && y < 588);
  const lines = noteCalls.map(([, text]) => text);
  for (const note of expectedNotes) {
    let rendered = "";
    while (rendered.length < note.text.length) {
      const line = lines.shift();
      assert.ok(line, `missing result-note text for: ${note.text}`);
      rendered = rendered ? `${rendered} ${line}` : line;
    }
    assert.equal(rendered, note.text);
  }
  assert.equal(lines.length, 0);
  assert.ok(noteCalls.every(([, , , y]) => y < 588));
});
