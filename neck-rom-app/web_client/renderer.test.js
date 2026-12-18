import assert from "node:assert/strict";
import { test } from "node:test";
import { Flow } from "./core.js";
import { Renderer } from "./renderer.js";

globalThis.HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };

function createRenderer(width, height) {
  const calls = [];
  const context = new Proxy({
    measureText: (text) => ({ width: String(text).length * 12 }),
  }, {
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
