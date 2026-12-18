export const MOVEMENTS = [
  { key: "flexion", axis: "pitch", sign: -1, ref: 50, compAxis: null },
  { key: "extension", axis: "pitch", sign: 1, ref: 60, compAxis: null },
  { key: "tilt_left", axis: "roll", sign: 1, ref: 45, compAxis: "roll" },
  { key: "tilt_right", axis: "roll", sign: -1, ref: 45, compAxis: "roll" },
  { key: "rot_left", axis: "yaw", sign: 1, ref: 80, compAxis: "yaw" },
  { key: "rot_right", axis: "yaw", sign: -1, ref: 80, compAxis: "yaw" },
];

const AXES = ["yaw", "pitch", "roll"];
const START_DEG = 6, T_START_HOLD = 0.2, WRONG_DIR_DEG = 10;
const T_REMIND = 10, T_WAIT_MAX = 20, PEAK_EPS_DEG = 1, T_HOLD = 1.5;
const RETURNED_FRAC = 0.5, FALSE_START_DEG = 12, T_MEASURE_MAX = 12;
const NEUTRAL_DEG = 8, T_NEUTRAL_HOLD = 0.4, T_RETURN_MIN = 1.5;
const T_RETURN_MAX = 6, COMP_THRESHOLD_DEG = 10, COMP_MIN_FRAMES = 5;
const TRUNK_DEADBAND_DEG = 8, TRUNK_MAX_FRAC = 0.5, WIDTH_TOL = 0.02;
const JUMP_REJECT_DEG = 35, CALIB_MAX_STD_DEG = 3, MIN_CALIBRATION_FRAMES = 4, MIN_VALID_FRAMES = 8;

const rad = (d) => d * Math.PI / 180;
const deg = (r) => r * 180 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const norm = (v) => Math.sqrt(dot(v, v));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (v) => {
  const n = norm(v);
  if (!Number.isFinite(n) || n < 1e-8) return null;
  return v.map((x) => x / n);
};
const transpose = (m) => m[0].map((_, j) => m.map((row) => row[j]));
const matMul = (a, b) => a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));
const inverse3 = (m) => {
  const det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
    - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
    + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [
    [(m[1][1] * m[2][2] - m[1][2] * m[2][1]) / det, (m[0][2] * m[2][1] - m[0][1] * m[2][2]) / det, (m[0][1] * m[1][2] - m[0][2] * m[1][1]) / det],
    [(m[1][2] * m[2][0] - m[1][0] * m[2][2]) / det, (m[0][0] * m[2][2] - m[0][2] * m[2][0]) / det, (m[0][2] * m[1][0] - m[0][0] * m[1][2]) / det],
    [(m[1][0] * m[2][1] - m[1][1] * m[2][0]) / det, (m[0][1] * m[2][0] - m[0][0] * m[2][1]) / det, (m[0][0] * m[1][1] - m[0][1] * m[1][0]) / det],
  ];
};

export function anglesFromMatrix(R) {
  return [
    deg(Math.atan2(R[0][2], R[2][2])),
    deg(Math.asin(clamp(R[1][2], -1, 1))),
    -deg(Math.atan2(R[1][0], R[1][1])),
  ];
}

export function headMatrixFromLandmarks(lms, width, height) {
  const point = (i) => [lms[i].x * width, -lms[i].y * height, -lms[i].z * width];
  const midpoint = (a, b) => point(a).map((v, i) => (v + point(b)[i]) / 2);
  const rightEye = midpoint(33, 133);
  const leftEye = midpoint(263, 362);
  const r = normalize(leftEye.map((v, i) => v - rightEye[i]));
  if (!r) return null;
  const u0 = point(10).map((v, i) => v - point(152)[i]);
  const u = normalize(u0.map((v, i) => v - dot(u0, r) * r[i]));
  if (!u) return null;
  const f = cross(r, u);
  return [[r[0], u[0], f[0]], [r[1], u[1], f[1]], [r[2], u[2], f[2]]];
}

function averageRotation(matrices) {
  let mean = Array.from({ length: 3 }, (_, i) =>
    Array.from({ length: 3 }, (_, j) =>
      matrices.reduce((sum, matrix) => sum + matrix[i][j], 0) / matrices.length));
  for (let iteration = 0; iteration < 12; iteration++) {
    const inverse = inverse3(mean);
    if (!inverse) return matrices[0];
    const inverseTranspose = transpose(inverse);
    const next = mean.map((row, i) => row.map((value, j) => (value + inverseTranspose[i][j]) / 2));
    const change = Math.max(...next.flatMap((row, i) => row.map((value, j) => Math.abs(value - mean[i][j]))));
    mean = next;
    if (change < 1e-12) break;
  }
  return mean;
}

function trunkAngles(world, normalized, width, height) {
  const ls = normalized[11], rs = normalized[12];
  if (Math.min(ls.visibility ?? 1, rs.visibility ?? 1) < 0.5) return null;
  const lsw = world[11], rsw = world[12];
  return [
    deg(Math.atan2(lsw.z - rsw.z, lsw.x - rsw.x)),
    deg(Math.atan2((ls.y - rs.y) * height, (ls.x - rs.x) * width)),
  ];
}

export function measurementFromLandmarks(face, pose, width, height) {
  const m = { faceFound: false, R: null, eyeDistFrac: 0, faceHFrac: 0,
    shoulderW: null, trunk: null, shouldersPx: null, qualityMsg: null };
  if (face?.length) {
    const lms = face[0];
    m.R = headMatrixFromLandmarks(lms, width, height);
    m.faceFound = m.R !== null;
    const le = lms[263], re = lms[33], forehead = lms[10], chin = lms[152];
    m.eyeDistFrac = Math.hypot(le.x - re.x, (le.y - re.y) * height / width);
    m.faceHFrac = Math.hypot((forehead.x - chin.x) * width / height, forehead.y - chin.y);
    if (m.faceHFrac < 0.12) m.qualityMsg = "q_too_far";
  } else {
    m.qualityMsg = "q_no_face";
  }
  if (pose?.landmarks?.[0]?.length && pose.worldLandmarks?.[0]?.length) {
    const pn = pose.landmarks[0];
    m.shouldersPx = [[pn[11].x * width, pn[11].y * height], [pn[12].x * width, pn[12].y * height]];
    m.trunk = trunkAngles(pose.worldLandmarks[0], pn, width, height);
    if (m.trunk) m.shoulderW = Math.hypot(
      (pn[11].x - pn[12].x) * width, (pn[11].y - pn[12].y) * height);
  }
  return m;
}

class OneEuro {
  constructor(minCutoff = 1, beta = 0.02, dCutoff = 1) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }
  reset() { this.xPrev = null; this.dxPrev = 0; this.tPrev = null; }
  alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(x, t) {
    if (this.xPrev === null) {
      this.xPrev = x; this.tPrev = t;
      return x;
    }
    const dt = Math.max(t - this.tPrev, 1e-3);
    const dx = (x - this.xPrev) / dt;
    const ad = this.alpha(this.dCutoff, dt);
    const dxHat = ad * dx + (1 - ad) * this.dxPrev;
    const a = this.alpha(this.minCutoff + this.beta * Math.abs(dxHat), dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat; this.dxPrev = dxHat; this.tPrev = t;
    return xHat;
  }
}

export class AngleProcessor {
  constructor() {
    this.R0 = null; this.trunk0 = null; this.width0 = null;
    this.filters = Object.fromEntries(AXES.map((k) => [k, new OneEuro(1.2, 0.03)]));
    this.trunkFilters = Object.fromEntries(["yaw", "roll"].map((k) => [k, new OneEuro()]));
    this.widthFilter = new OneEuro(1, 0);
    this.prev = null; this.rejects = 0;
  }
  resetFilters() {
    [...Object.values(this.filters), ...Object.values(this.trunkFilters), this.widthFilter].forEach((f) => f.reset());
    this.prev = null; this.rejects = 0;
  }
  setCalibration(R0, trunk0, width0) {
    this.R0 = R0; this.trunk0 = trunk0; this.width0 = width0;
    this.resetFilters();
  }
  update(m, t) {
    if (!m.faceFound || !m.R) return { t, valid: false, reason: m.qualityMsg || "q_no_face" };
    const hint = m.qualityMsg === "q_too_far" ? "q_too_far" : null;
    const rawValues = this.R0 ? anglesFromMatrix(matMul(transpose(this.R0), m.R)) : anglesFromMatrix(m.R);
    const raw = Object.fromEntries(AXES.map((k, i) => [k, rawValues[i]]));
    if (this.prev && this.rejects < 5
        && Math.max(...AXES.map((k) => Math.abs(raw[k] - this.prev[k]))) > JUMP_REJECT_DEG) {
      this.rejects++;
      return { t, valid: false, headRaw: raw, reason: "q_unstable", hint };
    }
    this.rejects = 0;
    const head = Object.fromEntries(AXES.map((k) => [k, this.filters[k].filter(raw[k], t)]));
    this.prev = head;
    let trunk = null, shoulderRatio = null;
    if (m.trunk) {
      let [yaw, roll] = m.trunk;
      if (this.trunk0) {
        yaw = ((yaw - this.trunk0[0] + 180) % 360 + 360) % 360 - 180;
        roll = ((roll - this.trunk0[1] + 180) % 360 + 360) % 360 - 180;
      }
      trunk = { yaw: this.trunkFilters.yaw.filter(yaw, t), roll: this.trunkFilters.roll.filter(roll, t) };
      if (m.shoulderW && this.width0) shoulderRatio = this.widthFilter.filter(m.shoulderW / this.width0, t);
    }
    return { t, valid: true, head, headRaw: raw, trunk, shoulderRatio, hint };
  }
}

class MovementRecorder {
  constructor(mv, tStart, manual = false) {
    this.mv = mv; this.tStart = tStart; this.manual = manual;
    this.result = { key: mv.key, rom_head: null, rom_head_raw: null, rom_neck: null,
      max_trunk: null, max_trunk_raw: null, compensation: false, valid_frames: 0,
      total_frames: 0, trunk_frames: 0, comp_frames: 0, rejected: {}, skipped: false,
      no_motion: false, wait_s: null, end_reason: null };
    this.tPeak = tStart; this.peakMark = null; this.current = null;
    this.currentNeck = null; this.trunkNow = null; this.wrongDir = false;
  }
  get peak() { return this.result.rom_head; }
  get liveMax() { return this.result.compensation && this.result.rom_neck !== null
    ? this.result.rom_neck : this.result.rom_head; }
  holdTime(t) { return this.peak === null || this.peak < START_DEG ? 0 : Math.max(0, t - this.tPeak); }
  add(s) {
    const mv = this.mv, r = this.result;
    r.total_frames++;
    if (!s.valid) { const key = s.reason || "unknown"; r.rejected[key] = (r.rejected[key] || 0) + 1; return; }
    r.valid_frames++;
    const head = mv.sign * s.head[mv.axis], raw = mv.sign * s.headRaw[mv.axis];
    this.current = head; this.wrongDir = head < -12;
    r.rom_head = r.rom_head === null ? head : Math.max(r.rom_head, head);
    r.rom_head_raw = r.rom_head_raw === null ? raw : Math.max(r.rom_head_raw, raw);
    if (this.peakMark === null || head >= this.peakMark + PEAK_EPS_DEG) {
      this.peakMark = head; this.tPeak = s.t;
    }
    this.trunkNow = null; this.currentNeck = null;
    if (mv.compAxis && s.trunk) {
      const rawTrunk = mv.sign * s.trunk[mv.compAxis];
      let trunk = rawTrunk;
      if (trunk < TRUNK_DEADBAND_DEG) trunk = 0;
      else if (mv.compAxis === "yaw") {
        if (s.shoulderRatio === null || s.shoulderRatio > 1 - WIDTH_TOL) trunk = 0;
        else trunk = Math.min(trunk, deg(Math.acos(Math.max(0, s.shoulderRatio))));
        if (trunk < TRUNK_DEADBAND_DEG) trunk = 0;
      }
      trunk = Math.min(trunk, TRUNK_MAX_FRAC * Math.max(head, 0));
      const neck = head - trunk;
      this.trunkNow = trunk; this.currentNeck = neck;
      r.trunk_frames++;
      r.max_trunk_raw = r.max_trunk_raw === null ? rawTrunk : Math.max(r.max_trunk_raw, rawTrunk);
      r.max_trunk = r.max_trunk === null ? trunk : Math.max(r.max_trunk, trunk);
      r.rom_neck = r.rom_neck === null ? neck : Math.max(r.rom_neck, neck);
      if (trunk > COMP_THRESHOLD_DEG && ++r.comp_frames >= COMP_MIN_FRAMES) r.compensation = true;
    }
  }
  finish() {
    const r = this.result;
    if (r.valid_frames < MIN_VALID_FRAMES) r.rom_head = r.rom_neck = null;
    else if (r.trunk_frames < 0.5 * r.valid_frames) r.rom_neck = null;
    if (r.rom_neck === null) r.compensation = false;
    for (const key of ["rom_head", "rom_head_raw", "rom_neck", "max_trunk", "max_trunk_raw"]) {
      if (r[key] !== null) r[key] = Math.round((key.startsWith("rom_") ? Math.max(0, r[key]) : r[key]) * 10) / 10;
    }
    r.rom = r.compensation && r.rom_neck !== null ? r.rom_neck : r.rom_head;
    return r;
  }
}

export class Flow {
  constructor() {
    this.proc = new AngleProcessor(); this.phase = "home"; this.tPhase = 0; this.idx = 0;
    this.results = []; this.recorder = null; this.message = null; this.calibR = [];
    this.calibTrunk = []; this.calibAbs = []; this.calibWidth = [];
    this.startedAt = null; this.finished = false; this.reminder = false;
    this.wrongDir = false; this.prepT0 = 0; this.aboveSince = null;
    this.pending = []; this.neutralSince = null; this.attempt = null;
  }
  get movement() { return MOVEMENTS[this.idx] ?? null; }
  elapsed(t) { return t - this.tPhase; }
  duration() {
    if (this.phase === "calib") return this.calibR.length >= MIN_CALIBRATION_FRAMES ? 2 : 5;
    return { calib_prep: 3 }[this.phase] ?? null;
  }
  directional(s) {
    return this.movement && s?.valid ? this.movement.sign * s.head[this.movement.axis] : null;
  }
  go(phase, t) { this.phase = phase; this.tPhase = t; }
  start(t) {
    this.idx = 0; this.results = []; this.finished = false; this.startedAt = new Date();
    this.message = null; this.startCalibration(t);
  }
  startCalibration(t) {
    this.calibR = []; this.calibTrunk = []; this.calibAbs = []; this.calibWidth = [];
    this.go("calib_prep", t);
  }
  next(t) {
    if (this.phase === "calib_prep") this.tPhase = t - 1000;
    else if (this.phase === "prep") this.startMeasure(t, true);
    else if (this.phase === "measure") this.finishMovement(t, "manual");
    else if (this.phase === "return") this.advance(t);
  }
  skip(t) {
    if (["prep", "measure", "return"].includes(this.phase) && this.movement) {
      if (this.phase !== "return") this.results.push({ key: this.movement.key, skipped: true, rom: null });
      this.recorder = null; this.advance(t);
    }
  }
  update(m, t) {
    const s = this.proc.update(m, t), ph = this.phase, el = this.elapsed(t);
    if (ph === "calib_prep" && el >= 3) this.go("calib", t);
    else if (ph === "calib") {
      if (s.valid && m.R) {
        this.calibR.push(m.R); this.calibAbs.push(anglesFromMatrix(m.R));
        if (m.trunk) { this.calibTrunk.push(m.trunk); if (m.shoulderW) this.calibWidth.push(m.shoulderW); }
      }
      if ((el >= 2 && this.calibR.length >= MIN_CALIBRATION_FRAMES) || el >= 5) {
        this.finishCalibration(t);
      }
    } else if (ph === "prep") this.updatePrep(s, t, el);
    else if (ph === "measure") this.updateMeasure(s, t);
    else if (ph === "return") this.updateReturn(s, t, el);
    return s;
  }
  updatePrep(s, t, el) {
    const d = this.directional(s);
    this.wrongDir = d !== null && d <= -WRONG_DIR_DEG;
    this.reminder = el >= T_REMIND;
    if (d !== null && d >= START_DEG) {
      if (this.aboveSince === null) { this.aboveSince = t; this.pending = []; }
      this.pending.push(s);
      if (t - this.aboveSince >= T_START_HOLD) {
        this.startMeasure(this.aboveSince);
        this.pending.forEach((ps) => this.recorder.add(ps)); this.pending = [];
        return;
      }
    } else { this.aboveSince = null; this.pending = []; }
    if (el >= T_WAIT_MAX) {
      if (this.attempt) {
        this.recorder = this.attempt; this.finishMovement(t, "small");
      } else {
        this.results.push({ key: this.movement.key, no_motion: true, end_reason: "no_motion", rom: null });
        this.recorder = null; this.enterReturn(t);
      }
    }
  }
  startMeasure(t, manual = false) {
    this.recorder = new MovementRecorder(this.movement, t, manual);
    this.recorder.result.wait_s = Math.round((t - this.prepT0) * 100) / 100;
    this.message = null; this.wrongDir = false; this.go("measure", t);
  }
  updateMeasure(s, t) {
    const rec = this.recorder; rec.add(s);
    const peak = rec.peak ?? 0, d = this.directional(s);
    if (d !== null && !rec.manual && peak < FALSE_START_DEG && d < START_DEG / 2) {
      if (!this.attempt || peak > (this.attempt.peak ?? 0)) this.attempt = rec;
      this.recorder = null; this.message = "msg_again"; this.aboveSince = null;
      this.pending = []; this.go("prep", this.prepT0); return;
    }
    if (d !== null && peak >= FALSE_START_DEG && d <= RETURNED_FRAC * peak) this.finishMovement(t, "returned");
    else if (rec.holdTime(t) >= T_HOLD) this.finishMovement(t, "hold");
    else if (t - rec.tStart >= T_MEASURE_MAX) this.finishMovement(t, "timeout");
  }
  updateReturn(s, t, el) {
    if (s.valid && Math.abs(s.head[this.movement.axis]) < NEUTRAL_DEG) {
      if (this.neutralSince === null) this.neutralSince = t;
    } else this.neutralSince = null;
    const back = this.neutralSince !== null && t - this.neutralSince >= T_NEUTRAL_HOLD;
    if ((el >= T_RETURN_MIN && back) || el >= T_RETURN_MAX) this.advance(t);
  }
  finishCalibration(t) {
    if (this.calibR.length < MIN_CALIBRATION_FRAMES) {
      this.message = "msg_calib_noface"; this.startCalibration(t); return;
    }
    const std = Math.max(...[0, 1, 2].map((i) => {
      const vals = this.calibAbs.map((a) => a[i]), mean = vals.reduce((s, v) => s + v, 0) / vals.length;
      return Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
    }));
    if (std > CALIB_MAX_STD_DEG) { this.message = "msg_calib_still"; this.startCalibration(t); return; }
    const median = (a) => {
      const s = [...a].sort((x, y) => x - y), mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };
    const trunk0 = this.calibTrunk.length >= MIN_VALID_FRAMES / 2
      ? [median(this.calibTrunk.map((v) => v[0])), median(this.calibTrunk.map((v) => v[1]))] : null;
    const width0 = this.calibWidth.length >= MIN_VALID_FRAMES / 2 ? median(this.calibWidth) : null;
    this.proc.setCalibration(averageRotation(this.calibR), trunk0, width0);
    this.message = null; this.enterPrep(t);
  }
  enterPrep(t) {
    this.go("prep", t); this.prepT0 = t; this.aboveSince = null; this.pending = [];
    this.attempt = null; this.reminder = false; this.wrongDir = false; this.message = null;
  }
  enterReturn(t) { this.go("return", t); this.neutralSince = null; }
  finishMovement(t, reason) {
    const r = this.recorder.finish(); r.end_reason = reason; this.results.push(r);
    this.recorder = null; this.attempt = null; this.enterReturn(t);
  }
  advance(t) {
    this.idx++; this.recorder = null;
    if (this.idx >= MOVEMENTS.length) { this.finished = true; this.go("result", t); }
    else this.enterPrep(t);
  }
}

export function resultNotes(results, tr) {
  const byKey = new Map(results.map((r) => [r.key, r]));
  const measured = new Map();
  for (const mv of MOVEMENTS) {
    const r = byKey.get(mv.key);
    if (r && !r.skipped && !r.no_motion && Number.isFinite(r.rom)) measured.set(mv.key, r.rom);
  }
  if (!measured.size) return [{ text: tr("fb_none"), level: "warn" }];
  const missing = MOVEMENTS.filter((m) => !measured.has(m.key)).map((m) => m.key);
  const status = (mv) => measured.get(mv.key) / mv.ref >= 0.75 ? "ok"
    : measured.get(mv.key) / mv.ref >= 0.5 ? "mid" : "low";
  const limited = MOVEMENTS.filter((m) => measured.has(m.key) && status(m) !== "ok").map((m) => m.key);
  const low = MOVEMENTS.some((m) => measured.has(m.key) && status(m) === "low");
  const notes = [];
  notes.push({ key: limited.length ? "fb_limited" : missing.length ? "fb_measured_good" : "fb_all_good",
    params: limited.length ? { names: limited } : {}, level: limited.length ? "warn" : "good", priority: 0, order: 0 });
  const asymmetry = [];
  for (const [i, pair] of [["tilt_left", "tilt_right"], ["rot_left", "rot_right"]].entries()) {
    if (!pair.every((k) => measured.has(k))) continue;
    const a = Math.round(measured.get(pair[0])), b = Math.round(measured.get(pair[1]));
    const d = Math.abs(a - b);
    if (d >= 10 && d >= 0.2 * Math.max(a, b)) {
      const [lo, hi] = a < b ? [pair[0], pair[1]] : [pair[1], pair[0]];
      asymmetry.push({ key: "fb_asym", params: { lo, hi, vlo: Math.min(a, b), vhi: Math.max(a, b), d },
        level: "warn", priority: 0, order: 1 + i });
    }
  }
  asymmetry.sort((a, b) => b.params.d - a.params.d);
  asymmetry.forEach((note, i) => { note.priority = 2 + 2 * i; note.order = 1 + i; });
  notes.push(...asymmetry);
  const comp = MOVEMENTS.filter((m) => measured.has(m.key) && byKey.get(m.key)?.compensation).map((m) => m.key);
  if (comp.length) notes.push({ key: "fb_comp", params: { names: comp }, level: "warn", priority: 3, order: 4 });
  if (missing.length) notes.push({ key: "fb_missing", params: { names: missing }, level: "info", priority: 5, order: 5 });
  notes.push({ key: low ? "fb_advice_pro" : limited.length || asymmetry.length ? "fb_advice_stretch" : "fb_advice_keep",
    params: {}, level: low || limited.length ? "info" : "good", priority: 1, order: 6 });
  notes.sort((a, b) => a.priority - b.priority);
  return notes.slice(0, 5).sort((a, b) => a.order - b.order).map((n) => {
    let text = tr(n.key, Object.fromEntries(Object.entries(n.params).map(([k, v]) => [
      k, k === "names" ? v.map((name) => tr(`${name}_n`)).join(tr("list_sep"))
        : ["lo", "hi"].includes(k) ? tr(`${v}_n`) : v,
    ])));
    return { text: text.charAt(0).toUpperCase() + text.slice(1), level: n.level };
  });
}
