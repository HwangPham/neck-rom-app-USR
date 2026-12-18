import test from "node:test";
import assert from "node:assert/strict";
import { AngleProcessor, Flow, MOVEMENTS, anglesFromMatrix, measurementFromLandmarks, resultNotes } from "./core.js";

const mul = (a, b) => a.map((row) => b[0].map((_, j) => row.reduce((sum, value, k) => sum + value * b[k][j], 0)));
const matrixFromAngles = (yaw, pitch, roll) => {
  const y = yaw * Math.PI / 180, p = -pitch * Math.PI / 180, r = -roll * Math.PI / 180;
  const ry = [[Math.cos(y), 0, Math.sin(y)], [0, 1, 0], [-Math.sin(y), 0, Math.cos(y)]];
  const rx = [[1, 0, 0], [0, Math.cos(p), -Math.sin(p)], [0, Math.sin(p), Math.cos(p)]];
  const rz = [[Math.cos(r), -Math.sin(r), 0], [Math.sin(r), Math.cos(r), 0], [0, 0, 1]];
  return mul(mul(ry, rx), rz);
};
const measurement = (R) => ({
  faceFound: true, R, trunk: null, shoulderW: null, qualityMsg: null,
});

test("angle signs and relative calibration match the project convention", () => {
  const expected = [18, -12, 7];
  const actual = anglesFromMatrix(matrixFromAngles(...expected));
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-8));

  const neutral = matrixFromAngles(12, -5, 3);
  const relative = matrixFromAngles(22, 14, -9);
  const processor = new AngleProcessor();
  processor.setCalibration(neutral, null, null);
  const sample = processor.update(measurement(mul(neutral, relative)), 1);
  [22, 14, -9].forEach((value, i) => {
    assert.ok(Math.abs(sample.head[["yaw", "pitch", "roll"][i]] - value) < 1e-8);
  });
});

test("browser landmarks produce head and shoulder measurements", () => {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  face[33] = { x: 0.42, y: 0.4, z: 0 };
  face[133] = { x: 0.45, y: 0.4, z: 0 };
  face[263] = { x: 0.58, y: 0.4, z: 0 };
  face[362] = { x: 0.55, y: 0.4, z: 0 };
  face[10] = { x: 0.5, y: 0.35, z: 0 };
  face[152] = { x: 0.5, y: 0.65, z: 0 };
  const normalized = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
  normalized[11] = { x: 0.65, y: 0.55, visibility: 0.9 };
  normalized[12] = { x: 0.35, y: 0.45, visibility: 0.9 };
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
  world[11] = { x: 0.2, y: 0, z: 0.1 };
  world[12] = { x: -0.2, y: 0, z: 0 };

  const result = measurementFromLandmarks([[...face]], {
    landmarks: [normalized], worldLandmarks: [world],
  }, 640, 480);
  assert.equal(result.faceFound, true);
  assert.ok(result.R);
  assert.ok(result.trunk);
  assert.ok(result.shoulderW > 0);
  assert.equal(result.qualityMsg, null);
});

test("client flow calibrates and completes a manually started movement", () => {
  for (const fps of [15, 30, 60]) {
    const flow = new Flow();
    flow.start(0);
    const neutral = measurement(matrixFromAngles(0, 0, 0));
    for (let frame = 0; frame <= Math.ceil(5.5 * fps); frame++) flow.update(neutral, frame / fps);
    assert.equal(flow.phase, "prep");

    flow.next(5.6);
    const flexion = measurement(matrixFromAngles(0, -22, 0));
    for (let frame = Math.ceil(5.6 * fps); frame <= Math.ceil(12 * fps) && flow.phase === "measure"; frame++) {
      flow.update(flexion, frame / fps);
    }
    assert.equal(flow.phase, "return");
    assert.equal(flow.results[0].key, "flexion");
    assert.ok(flow.results[0].rom_head >= 15, `unexpected ROM at ${fps} fps`);
  }
});

test("calibration waits for four valid frames from a slower camera", () => {
  const flow = new Flow();
  const neutral = measurement(matrixFromAngles(0, 0, 0));
  flow.start(0);
  flow.update(neutral, 3);
  for (const t of [3.2, 4.1, 5.1]) flow.update(neutral, t);
  assert.equal(flow.phase, "calib");
  flow.update(neutral, 5.6);

  assert.equal(flow.phase, "prep");
});

test("result comments distinguish missing measurements from limited motion", () => {
  const results = MOVEMENTS.slice(0, 5).map((movement) => ({
    key: movement.key, rom: movement.ref * 0.9, compensation: false,
  }));
  const translate = (key, params = {}) => `${key}:${JSON.stringify(params)}`;
  const texts = resultNotes(results, translate).map((note) => note.text);
  assert.ok(texts.some((text) => text.startsWith("Fb_measured_good:")));
  assert.ok(texts.some((text) => text.startsWith("Fb_missing:")));
  assert.ok(texts.some((text) => text.startsWith("Fb_advice_keep:")));

  results[0].rom = MOVEMENTS[0].ref * 0.4;
  const limited = resultNotes(results, translate).map((note) => note.text);
  assert.ok(limited.some((text) => text.startsWith("Fb_limited:")));
  assert.ok(limited.some((text) => text.startsWith("Fb_advice_pro:")));
});
