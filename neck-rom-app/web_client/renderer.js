import { MOVEMENTS, resultNotes } from "./core.js";

const W = 1280, H = 720;
const C = {
  white: "#ffffff", light: "#d7d7d7", grey: "#969696", dark: "#464646",
  bg: "#1c2026", cell: "#2d323a", track: "#4a5058",
  green: "#50c85a", yellow: "#ffd700", red: "#e63c3c",
  orange: "#ff9600", blue: "#1e8cff", btn: "#284b6e",
  go: "#3c9646", dim: "#5a5a5a", black: "#000000",
};

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function romOf(result) {
  if (!result || result.skipped || result.no_motion) return null;
  return Number.isFinite(result.rom) ? result.rom
    : result.compensation && Number.isFinite(result.rom_neck) ? result.rom_neck : result.rom_head;
}

function colorFor(value, ref) {
  if (value === null || !Number.isFinite(value)) return C.grey;
  const fraction = value / ref;
  return fraction >= 0.75 ? C.green : fraction >= 0.5 ? C.yellow : C.red;
}

export class Renderer {
  constructor(canvas, video, translate) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.video = video;
    this.tr = translate;
    this.buttons = [];
    this.measurement = null;
    this.sample = null;
  }

  button(id, x, y, w, h, label, fill = C.btn, size = 28) {
    const c = this.ctx;
    c.globalAlpha = 0.92;
    c.fillStyle = fill;
    roundedRect(c, x, y, w, h, 12);
    c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = fill === C.go ? "#66d272" : "#5790ba";
    c.lineWidth = 2;
    c.stroke();
    this.text(label, x + w / 2, y + h / 2, size, C.white, "center", "middle", true);
    this.buttons.push({ id, x, y, w, h });
  }

  text(text, x, y, size, color = C.white, align = "left", baseline = "alphabetic", bold = false) {
    const c = this.ctx;
    c.fillStyle = color;
    c.font = `${bold ? 700 : 400} ${size}px "Noto Sans CJK TC", "Microsoft JhengHei", "Segoe UI", sans-serif`;
    c.textAlign = align;
    c.textBaseline = baseline;
    c.fillText(String(text ?? ""), x, y, 1170);
  }

  panel(x, y, w, h, alpha = 0.72, color = C.black, radius = 16) {
    const c = this.ctx;
    c.globalAlpha = alpha;
    c.fillStyle = color;
    roundedRect(c, x, y, w, h, radius);
    c.fill();
    c.globalAlpha = 1;
  }

  drawVideo(flow) {
    const c = this.ctx;
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !this.video.videoWidth) return;
    const scale = Math.min(W / this.video.videoWidth, H / this.video.videoHeight);
    const vw = this.video.videoWidth * scale, vh = this.video.videoHeight * scale;
    const x = (W - vw) / 2, y = (H - vh) / 2;
    c.save();
    c.translate(x + vw, 0);
    c.scale(-1, 1);
    c.drawImage(this.video, 0, y, vw, vh);
    c.restore();
    const shoulders = flow.phase === "measure" && flow.movement?.compAxis
      ? this.measurement?.shouldersPx : null;
    if (shoulders) {
      const warn = flow.recorder?.trunkNow > 10;
      c.strokeStyle = warn ? C.red : C.green;
      c.fillStyle = c.strokeStyle;
      c.lineWidth = warn ? 8 : 4;
      const pts = shoulders.map(([sx, sy]) => [x + vw - sx * scale, y + sy * scale]);
      c.beginPath(); c.moveTo(...pts[0]); c.lineTo(...pts[1]); c.stroke();
      for (const [px, py] of pts) { c.beginPath(); c.arc(px, py, warn ? 9 : 7, 0, Math.PI * 2); c.fill(); }
    }
  }

  drawVideoMobile(flow) {
    const c = this.ctx, videoHeight = 850;
    c.fillStyle = C.bg;
    c.fillRect(0, 0, 720, 1280);
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !this.video.videoWidth) return;
    const scale = Math.min(720 / this.video.videoWidth, videoHeight / this.video.videoHeight);
    const vw = this.video.videoWidth * scale, vh = this.video.videoHeight * scale;
    const x = (720 - vw) / 2, y = (videoHeight - vh) / 2;
    c.save();
    c.beginPath(); c.rect(0, 0, 720, videoHeight); c.clip();
    c.translate(x + vw, 0);
    c.scale(-1, 1);
    c.drawImage(this.video, 0, y, vw, vh);
    c.restore();
    const shoulders = flow.phase === "measure" && flow.movement?.compAxis
      ? this.measurement?.shouldersPx : null;
    if (shoulders) {
      const warn = flow.recorder?.trunkNow > 10;
      c.strokeStyle = warn ? C.red : C.green;
      c.fillStyle = c.strokeStyle;
      c.lineWidth = warn ? 8 : 4;
      const pts = shoulders.map(([sx, sy]) => [x + vw - sx * scale, y + sy * scale]);
      c.beginPath(); c.moveTo(...pts[0]); c.lineTo(...pts[1]); c.stroke();
      for (const [px, py] of pts) { c.beginPath(); c.arc(px, py, warn ? 9 : 7, 0, Math.PI * 2); c.fill(); }
    }
  }

  drawTop(flow, state) {
    const c = this.ctx, tr = this.tr, moving = ["prep", "measure", "return"].includes(flow.phase);
    this.panel(0, 0, W, 76, 0.62);
    this.buttons = [];
    const specs = [];
    if (moving) specs.push(["skip", tr("btn_skip"), C.dim], ["next", tr("btn_next"), C.go]);
    else if (flow.phase === "calib_prep") specs.push(["next", tr("btn_next"), C.go]);
    if (state.soundVisible) specs.push(["sound", state.soundOn ? "♪" : "×", state.soundOn ? C.btn : C.dim]);
    specs.push(["lang", tr("btn_lang"), C.btn]);
    let right = W - 14;
    c.font = `28px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    for (const [id, label, fill] of specs.reverse()) {
      const width = id === "sound" ? 64 : Math.max(96, c.measureText(label).width + 40);
      this.button(id, right - width, 12, width, 52, label, fill, id === "sound" ? 28 : 28);
      right -= width + 10;
    }
    if (moving && flow.movement) {
      for (let i = 0; i < MOVEMENTS.length; i++) {
        const x = 34 + i * 30, done = romOf(flow.results.find((r) => r.key === MOVEMENTS[i].key)) !== null;
        c.beginPath(); c.arc(x, 38, i === flow.idx ? 10 : 8, 0, Math.PI * 2);
        c.fillStyle = i < flow.idx ? (done ? C.green : C.grey) : i === flow.idx ? C.white : "transparent";
        c.fill();
        c.strokeStyle = i < flow.idx || i === flow.idx ? c.fillStyle : C.grey;
        if (i > flow.idx) { c.lineWidth = 2; c.stroke(); }
      }
      this.text(tr(`${flow.movement.key}_s`), 230, 38, 40, C.white, "left", "middle", true);
    } else {
      this.text(tr("app_title"), 30, 38, 44, C.white, "left", "middle", true);
    }
  }

  drawDisclaimer() {
    this.panel(0, 676, W, 44, 0.84);
    this.text(this.tr("disclaimer"), W / 2, 698, 24, C.yellow, "center", "middle");
  }

  drawTopMobile(flow, state) {
    const c = this.ctx, tr = this.tr, moving = ["prep", "measure", "return"].includes(flow.phase);
    this.panel(0, 0, 720, 150, 0.68);
    this.buttons = [];
    const specs = [];
    if (moving) specs.push(["skip", tr("btn_skip"), C.dim], ["next", tr("btn_next"), C.go]);
    else if (flow.phase === "calib_prep") specs.push(["next", tr("btn_next"), C.go]);
    if (state.soundVisible) specs.push(["sound", state.soundOn ? "♪" : "×", state.soundOn ? C.btn : C.dim]);
    specs.push(["lang", tr("btn_lang"), C.btn]);
    let right = 708;
    for (const [id, label, fill] of specs.reverse()) {
      const width = id === "lang" || id === "sound" ? 100 : 102;
      this.button(id, right - width, 4, width, 100, label, fill, 28);
      right -= width + 8;
    }
    const title = moving && flow.movement
      ? tr(`${flow.movement.key}_s`) : tr("app_title");
    this.text(title, 24, 132, 24, C.white, "left", "middle", true);
  }

  mobileMessage(main, sub = null, options = {}) {
    const c = this.ctx, maxWidth = 664, mainSize = options.size ?? 37, subSize = 30;
    c.font = `700 ${mainSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const mainLines = wrapText(c, main, maxWidth);
    c.font = `${subSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const subLines = sub ? wrapText(c, sub, maxWidth) : [];
    const mainLineH = Math.round(mainSize * 1.2), subLineH = Math.round(subSize * 1.25);
    const total = mainLines.length * mainLineH + (subLines.length ? 8 + subLines.length * subLineH : 0);
    let y = options.y ?? 1085;
    if (options.center !== false) y -= total / 2;
    mainLines.forEach((line, i) => this.text(line, 360, y + mainLineH * (i + 0.5),
      mainSize, options.color ?? C.white, "center", "middle", true));
    subLines.forEach((line, i) => this.text(line, 360,
      y + mainLineH * mainLines.length + 8 + subLineH * (i + 0.5),
      subSize, options.subColor ?? C.light, "center", "middle"));
  }

  drawMobileDisclaimer() {
    const c = this.ctx, text = this.tr("disclaimer");
    this.panel(0, 1236, 720, 44, 0.9);
    c.font = `17px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const lines = wrapText(c, text, 688).slice(0, 2);
    lines.forEach((line, i) => this.text(line, 360, 1247 + i * 18, 17, C.yellow, "center", "middle"));
  }

  drawMobileGauge(value, color, progress = null, caption = null) {
    const c = this.ctx, x = 132, y = 1104, w = 456;
    this.text(`${caption ? `${caption} ` : ""}${value}`, 360, y - 22, 38, color, "center", "middle", true);
    if (progress === null) return;
    c.fillStyle = C.track; roundedRect(c, x, y + 5, w, 12, 6); c.fill();
    c.fillStyle = color; roundedRect(c, x, y + 5, w * Math.min(1, progress), 12, 6); c.fill();
  }

  drawGauge(side, value, color, ring = null, caption = null) {
    const c = this.ctx, cx = side === "left" ? 160 : W - 160, cy = 340, radius = 108;
    c.globalAlpha = 0.64; c.fillStyle = C.black; c.beginPath(); c.arc(cx, cy, radius, 0, 2 * Math.PI); c.fill(); c.globalAlpha = 1;
    if (ring !== null) {
      c.strokeStyle = C.track; c.lineWidth = 9; c.beginPath(); c.arc(cx, cy, radius - 12, 0, 2 * Math.PI); c.stroke();
      c.strokeStyle = color; c.beginPath(); c.arc(cx, cy, radius - 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, ring)); c.stroke();
    }
    this.text(value, cx, cy - (caption ? 8 : 0), 76, color, "center", "middle", true);
    if (caption) this.text(caption, cx, cy + 50, 26, C.light, "center", "middle");
  }

  drawArrow(key, t) {
    const dirs = { flexion: "down", extension: "up", tilt_left: "ccw", tilt_right: "cw", rot_left: "left", rot_right: "right" };
    const dir = dirs[key], side = dir === "left" ? "left" : "right";
    const mobile = this.canvas.height > this.canvas.width;
    const x0 = mobile ? 252 : side === "left" ? 52 : W - 268;
    const x1 = x0 + 216, y0 = mobile ? 850 : 232, y1 = y0 + 216;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    this.panel(x0, y0, x1 - x0, y1 - y0, 0.55, C.black, 22);
    const c = this.ctx, pulse = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 1.2 * t));
    c.strokeStyle = C.yellow; c.fillStyle = C.yellow; c.globalAlpha = pulse; c.lineWidth = 16; c.lineCap = "round";
    if (dir === "left" || dir === "right") {
      const d = dir === "left" ? -1 : 1;
      c.beginPath(); c.moveTo(cx - d * 45, cy); c.lineTo(cx + d * 70, cy); c.stroke();
      this.arrowHead(cx + d * 80, cy, d, 0);
    } else if (dir === "up" || dir === "down") {
      const d = dir === "up" ? -1 : 1;
      c.beginPath(); c.moveTo(cx, cy - d * 45); c.lineTo(cx, cy + d * 70); c.stroke();
      this.arrowHead(cx, cy + d * 80, 0, d);
    } else {
      c.fillStyle = C.light; c.beginPath(); c.arc(cx, cy + 15, 30, 0, 2 * Math.PI); c.fill();
      c.strokeStyle = C.yellow; c.lineWidth = 12; c.beginPath();
      const start = dir === "ccw" ? 295 : 245, end = dir === "ccw" ? 205 : 335;
      c.arc(cx, cy + 15, 66, start * Math.PI / 180, end * Math.PI / 180, dir === "ccw"); c.stroke();
      const a = end * Math.PI / 180;
      const dx = dir === "ccw" ? Math.sin(a) : -Math.sin(a);
      const dy = dir === "ccw" ? -Math.cos(a) : Math.cos(a);
      this.arrowHead(cx + 66 * Math.cos(a) + 22 * dx, cy + 15 + 66 * Math.sin(a) + 22 * dy, dx, dy);
    }
    c.globalAlpha = 1; c.lineCap = "butt";
  }

  arrowHead(x, y, dx, dy) {
    const c = this.ctx, a = Math.atan2(dy, dx);
    c.beginPath(); c.moveTo(x, y);
    c.lineTo(x - 40 * Math.cos(a - 0.55), y - 40 * Math.sin(a - 0.55));
    c.lineTo(x - 40 * Math.cos(a + 0.55), y - 40 * Math.sin(a + 0.55));
    c.closePath(); c.fill();
  }

  message(main, sub = null, options = {}) {
    const c = this.ctx, pad = 22, maxWidth = 1010, innerWidth = maxWidth - pad * 2;
    const mainSize = options.size ?? 56, subSize = 32, mainLineH = Math.round(mainSize * 1.22);
    const subLineH = Math.round(subSize * 1.3), gap = 6;
    c.font = `700 ${mainSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const mainLines = wrapText(c, main, innerWidth);
    c.font = `${subSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const subLines = sub ? wrapText(c, sub, innerWidth) : [];
    c.font = `700 ${mainSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const mainW = Math.max(...mainLines.map((line) => c.measureText(line).width));
    c.font = `${subSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    const subW = subLines.length ? Math.max(...subLines.map((line) => c.measureText(line).width)) : 0;
    const width = Math.min(maxWidth, Math.max(560, Math.max(mainW, subW) + pad * 2 + 20));
    const height = pad * 2 + mainLines.length * mainLineH
      + (subLines.length ? gap + subLines.length * subLineH : 0);
    const x = (W - width) / 2, y = 676 - height - 14;
    this.panel(x, y, width, height, options.alpha ?? 0.78, options.bg ?? C.black, 18);
    if (options.border) { c.strokeStyle = options.border; c.lineWidth = 3; roundedRect(c, x, y, width, height, 18); c.stroke(); }
    mainLines.forEach((line, i) => this.text(line, W / 2, y + pad + mainLineH * (i + 0.5),
      mainSize, options.color ?? C.white, "center", "middle", true));
    subLines.forEach((line, i) => this.text(line, W / 2,
      y + pad + mainLineH * mainLines.length + gap + subLineH * (i + 0.5),
      subSize, options.subColor ?? C.light, "center", "middle"));
    if (options.progress !== undefined) {
      c.fillStyle = C.dark; c.fillRect(x + 18, y + height - 10, width - 36, 4);
      c.fillStyle = C.yellow; c.fillRect(x + 18, y + height - 10, (width - 36) * options.progress, 4);
    }
  }

  renderLive(flow, state, t) {
    this.drawVideo(flow);
    this.drawTop(flow, state);
    const tr = this.tr, sample = this.sample, bad = sample && !sample.valid && sample.reason;
    const hint = sample?.valid ? sample.hint : null;
    if (flow.phase === "home") {
      const face = this.measurement?.faceFound, shoulders = !!this.measurement?.trunk;
      this.panel(24, 92, 140, 46, 0.6, C.black, 23);
      this.text(`${face ? "●" : "○"} ${tr("chip_face")}`, 42, 116, 24, face ? C.green : C.grey, "left", "middle");
      this.panel(174, 92, 210, 46, 0.6, C.black, 23);
      this.text(`${shoulders ? "●" : "○"} ${tr("chip_shoulders")}`, 192, 116, 24, shoulders ? C.green : C.grey, "left", "middle");
      this.button("start", W - 300, 238, 260, 104, tr("btn_start"), C.go, 52);
      this.button("history", W - 300, 358, 260, 60, tr("btn_history"), C.btn, 28);
      this.message(tr("home_hint"), tr("home_sub"));
    } else if (flow.phase === "calib_prep") {
      const dur = flow.duration(), remaining = Math.max(0, dur - flow.elapsed(t));
      this.drawGauge("right", String(Math.max(1, Math.ceil(remaining - 1e-6))), C.white, remaining / dur);
      this.message(tr("calib_prep"), flow.message ? tr(flow.message) : null, { subColor: C.yellow });
    } else if (flow.phase === "calib") {
      const progress = Math.min(1, flow.elapsed(t) / flow.duration());
      this.drawGauge("right", "", C.white, progress, null);
      this.message(tr("calib"), null, { progress });
    } else if (flow.phase === "prep" && flow.movement) {
      this.drawArrow(flow.movement.key, t);
      const instruction = tr(`do_${flow.movement.key}`);
      if (bad) this.message(tr(sample.reason), instruction, { color: C.yellow });
      else if (flow.wrongDir) this.message(tr("wrong_dir"), instruction, { bg: C.orange, alpha: 0.85 });
      else if (flow.message === "msg_again") this.message(instruction, tr("msg_again"), { subColor: C.yellow, border: C.yellow });
      else if (flow.reminder) this.message(instruction, tr("remind"), { subColor: C.yellow, border: C.yellow });
      else this.message(instruction, hint ? tr(hint) : tr("prep_sub"), { subColor: hint ? C.yellow : C.light });
    } else if (flow.phase === "measure" && flow.movement) {
      this.drawArrow(flow.movement.key, t);
      const rec = flow.recorder, side = flow.movement.key === "rot_left" ? "right" : "left";
      const max = rec?.liveMax, hold = rec?.holdTime(t) ?? 0;
      this.drawGauge(side, max === null || max === undefined ? "--" : `${Math.max(0, max).toFixed(0)}°`,
        C.white, hold / 1.5, tr("max"));
      if (rec?.trunkNow > 10) this.message(tr("keep_shoulders"), null, { bg: C.red, alpha: 0.88, size: 60 });
      else if (rec?.wrongDir) this.message(tr("wrong_dir"), tr(`do_${flow.movement.key}`), { bg: C.orange, alpha: 0.85 });
      else if (bad) this.message(tr(sample.reason), null, { color: C.yellow });
      else if (hold >= 0.35) this.message(tr("hold"), null, { color: C.green });
      else this.message(tr("measuring"), hint ? tr(hint) : null, { subColor: C.yellow });
    } else if (flow.phase === "return" && flow.movement) {
      const last = flow.results.at(-1), noMotion = last?.key === flow.movement.key && last.no_motion;
      if (noMotion) this.message(tr("no_motion"), tr("no_motion_sub"), { color: C.yellow });
      else {
        const value = last?.key === flow.movement.key ? romOf(last) : null;
        const side = flow.movement.key === "rot_left" ? "right" : "left";
        this.drawGauge(side, value === null ? "--" : `${value.toFixed(0)}°`,
          colorFor(value, flow.movement.ref), value === null ? null : 1, tr("max"));
        this.message(tr("return"), value === null ? tr("no_data") : null);
      }
    }
    this.drawDisclaimer();
  }

  resultTile(result, mv, x, y, w = 372, h = 160) {
    const c = this.ctx, tr = this.tr, rom = romOf(result);
    c.fillStyle = C.cell; roundedRect(c, x, y, w, h, 14); c.fill();
    this.text(tr(`${mv.key}_s`), x + 22, y + 32, 30, C.white, "left", "middle", true);
    this.text(tr("ref_short", { v: mv.ref.toFixed(0) }), x + w - 20, y + 32, 24, C.grey, "right", "middle");
    if (rom === null) {
      const label = result?.skipped ? tr("skipped") : result?.no_motion ? tr("no_motion_s") : tr("no_data");
      this.text(label, x + 22, y + 100, 34, C.grey, "left", "middle");
      return;
    }
    const col = colorFor(rom, mv.ref), barX = x + 172, barW = w - 194, by = y + 74, bh = 18, max = mv.ref * 1.3;
    this.text(`${rom.toFixed(0)}°`, x + 20, y + 92, 64, col, "left", "middle", true);
    c.fillStyle = C.track; c.fillRect(barX, by, barW, bh);
    c.fillStyle = col; c.fillRect(barX, by, Math.max(0, barW * Math.min(1, rom / max)), bh);
    const refX = barX + barW * mv.ref / max;
    c.strokeStyle = C.light; c.lineWidth = 3; c.beginPath(); c.moveTo(refX, by - 7); c.lineTo(refX, by + bh + 7); c.stroke();
    const status = rom / mv.ref >= 0.75 ? "ok" : rom / mv.ref >= 0.5 ? "mid" : "low";
    this.text(`${tr(`status_${status}`)}  ${Math.round(rom / mv.ref * 100)}%`, barX, by + 45, 22, col);
    if (result?.compensation && result.rom_head !== null) {
      const note = tr("comp_note", { raw: result.rom_head.toFixed(0), v: (result.max_trunk || 0).toFixed(0) });
      this.text(note, x + 22, y + h - 15, 20, C.orange);
    }
  }

  renderResult(flow, state) {
    const c = this.ctx, tr = this.tr;
    c.fillStyle = C.bg; c.fillRect(0, 0, W, H);
    this.buttons = [];
    this.text(tr("result_title"), 34, 48, 46, C.white, "left", "middle", true);
    const specs = [["history", tr("btn_history"), C.btn], ["home", tr("btn_home"), C.btn],
      ["again", tr("btn_again"), C.go], ...(state.soundVisible ? [["sound", state.soundOn ? "♪" : "×", C.btn]] : []),
      ["lang", tr("btn_lang"), C.btn]];
    let right = W - 14;
    c.font = `25px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    for (const [id, label, fill] of specs.reverse()) {
      const width = id === "sound" ? 64 : Math.max(96, c.measureText(label).width + 40);
      this.button(id, right - width, 16, width, 52, label, fill, 25);
      right -= width + 10;
    }
    const resultMap = new Map(flow.results.map((r) => [r.key, r]));
    MOVEMENTS.forEach((mv, i) => this.resultTile(resultMap.get(mv.key), mv, 24 + i % 2 * 386, 96 + Math.floor(i / 2) * 174));
    c.fillStyle = C.cell; roundedRect(c, 814, 96, 442, 508, 14); c.fill();
    this.text(tr("fb_title"), 838, 130, 32, C.white, "left", "middle", true);
    const notes = resultNotes(flow.results, (key, params = {}) => tr(key, params));
    const levels = { good: C.green, warn: C.yellow, info: C.blue };
    const noteTop = 172, noteBottom = 588, noteWidth = 380;
    let noteSize = 23, noteLines, noteLineHeight, noteGap;
    for (; noteSize >= 17; noteSize--) {
      c.font = `${noteSize}px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
      noteLines = notes.map((note) => wrapText(c, note.text, noteWidth));
      noteLineHeight = Math.ceil(noteSize * 1.35);
      noteGap = Math.max(5, Math.round(noteSize * 0.35));
      const requiredHeight = noteLines.reduce((height, lines) =>
        height + lines.length * noteLineHeight + noteGap, 0);
      if (requiredHeight <= noteBottom - noteTop) break;
    }
    c.save();
    c.beginPath(); c.rect(814, 96, 442, 508); c.clip();
    let y = noteTop;
    for (const [i, note] of notes.entries()) {
      const lines = noteLines[i];
      if (y + lines.length * noteLineHeight > noteBottom) break;
      c.fillStyle = levels[note.level] || C.light;
      c.beginPath(); c.arc(842, y + noteSize / 2, 6, 0, Math.PI * 2); c.fill();
      lines.forEach((line) => {
        this.text(line, 862, y + noteLineHeight / 2, noteSize, C.light, "left", "middle");
        y += noteLineHeight;
      });
      y += noteGap;
    }
    c.restore();
    const legend = [[C.green, tr("legend_ok")], [C.yellow, tr("legend_mid")], [C.red, tr("legend_low")]];
    let x = 24;
    for (const [color, label] of legend) {
      c.fillStyle = color; roundedRect(c, x, 636, 28, 22, 5); c.fill();
      this.text(label, x + 38, 647, 20, C.light, "left", "middle");
      x += c.measureText(label).width + 72;
    }
    c.fillStyle = C.light;
    c.fillRect(x, 637, 3, 20);
    this.text(tr("legend_ref"), x + 14, 647, 19, C.light, "left", "middle");
    this.drawDisclaimer();
  }

  renderHistory(history) {
    const c = this.ctx, tr = this.tr;
    c.fillStyle = C.bg; c.fillRect(0, 0, W, H);
    this.buttons = [];
    this.text(tr("history_title"), 34, 48, 42, C.white, "left", "middle", true);
    this.text(tr("history_keys"), W - 30, 48, 24, C.light, "right", "middle");
    if (!history.length) this.text(tr("history_empty"), W / 2, H / 2, 52, C.grey, "center", "middle");
    else {
      const recent = history.slice(-6).reverse();
      recent.forEach((session, row) => {
        const y = 100 + row * 86;
        this.panel(24, y, W - 48, 72, 1, C.cell, 12);
        const date = new Date(session.started_at).toLocaleString();
        this.text(date, 44, y + 36, 22, C.light, "left", "middle");
        session.results.slice(0, 6).forEach((r, i) => {
          const value = romOf(r), mv = MOVEMENTS[i];
          this.text(`${this.tr(`${mv.key}_s`)} ${value === null ? "--" : `${value.toFixed(0)}°`}`,
            350 + i * 145, y + 36, 20, value === null ? C.grey : colorFor(value, mv.ref), "left", "middle");
        });
      });
    }
    this.drawDisclaimer();
  }

  renderLiveMobile(flow, state, t) {
    const c = this.ctx, tr = this.tr, sample = this.sample;
    const bad = sample && !sample.valid && sample.reason;
    const hint = sample?.valid ? sample.hint : null;
    this.drawVideoMobile(flow);
    this.drawTopMobile(flow, state);
    this.panel(10, 838, 700, 390, 0.92, C.black, 20);

    if (flow.phase === "home") {
      const face = this.measurement?.faceFound, shoulders = !!this.measurement?.trunk;
      this.panel(22, 846, 326, 46, 0.68, C.black, 20);
      this.text(`${face ? "●" : "○"} ${tr("chip_face")}`, 42, 869, 22,
        face ? C.green : C.grey, "left", "middle");
      this.panel(364, 846, 326, 46, 0.68, C.black, 20);
      this.text(`${shoulders ? "●" : "○"} ${tr("chip_shoulders")}`, 384, 869, 22,
        shoulders ? C.green : C.grey, "left", "middle");
      this.mobileMessage(tr("home_hint"), null, { y: 946, size: 30 });
      this.button("start", 40, 984, 640, 100, tr("btn_start"), C.go, 42);
      this.button("history", 40, 1092, 640, 100, tr("btn_history"), C.btn, 28);
    } else if (flow.phase === "calib_prep") {
      const dur = flow.duration(), remaining = Math.max(0, dur - flow.elapsed(t));
      this.mobileMessage(tr("calib_prep"), flow.message ? tr(flow.message) : null,
        { y: 936, subColor: C.yellow });
      this.drawMobileGauge(String(Math.max(1, Math.ceil(remaining - 1e-6))), C.white,
        remaining / dur);
    } else if (flow.phase === "calib") {
      const progress = Math.min(1, flow.elapsed(t) / flow.duration());
      this.mobileMessage(tr("calib"), null, { y: 930 });
      this.drawMobileGauge("", C.white, progress);
    } else if (flow.phase === "prep" && flow.movement) {
      this.drawArrow(flow.movement.key, t);
      const instruction = tr(`do_${flow.movement.key}`);
      if (bad) this.mobileMessage(tr(sample.reason), instruction, { color: C.yellow, y: 1142 });
      else if (flow.wrongDir) this.mobileMessage(tr("wrong_dir"), instruction,
        { color: C.white, y: 1142 });
      else if (flow.message === "msg_again") this.mobileMessage(instruction, tr("msg_again"),
        { subColor: C.yellow, y: 1142 });
      else if (flow.reminder) this.mobileMessage(instruction, tr("remind"),
        { subColor: C.yellow, y: 1142 });
      else this.mobileMessage(instruction, hint ? tr(hint) : tr("prep_sub"),
        { subColor: hint ? C.yellow : C.light, y: 1142 });
    } else if (flow.phase === "measure" && flow.movement) {
      this.drawArrow(flow.movement.key, t);
      const rec = flow.recorder, hold = rec?.holdTime(t) ?? 0;
      const max = rec?.liveMax;
      this.drawMobileGauge(max === null || max === undefined ? "--" : `${Math.max(0, max).toFixed(0)}°`,
        C.white, hold / 1.5, tr("max"));
      if (rec?.trunkNow > 10) this.mobileMessage(tr("keep_shoulders"), null,
        { color: C.red, size: 34, y: 1180 });
      else if (rec?.wrongDir) this.mobileMessage(tr("wrong_dir"), tr(`do_${flow.movement.key}`),
        { color: C.white, y: 1180 });
      else if (bad) this.mobileMessage(tr(sample.reason), null, { color: C.yellow, y: 1180 });
      else if (hold >= 0.35) this.mobileMessage(tr("hold"), null, { color: C.green, y: 1180 });
      else this.mobileMessage(tr("measuring"), hint ? tr(hint) : null,
        { subColor: C.yellow, y: 1180 });
    } else if (flow.phase === "return" && flow.movement) {
      const last = flow.results.at(-1), noMotion = last?.key === flow.movement.key && last.no_motion;
      if (noMotion) this.mobileMessage(tr("no_motion"), tr("no_motion_sub"),
        { color: C.yellow, y: 1040 });
      else {
        const value = last?.key === flow.movement.key ? romOf(last) : null;
        this.drawMobileGauge(value === null ? "--" : `${value.toFixed(0)}°`,
          colorFor(value, flow.movement.ref), value === null ? null : 1, tr("max"));
        this.mobileMessage(tr("return"), value === null ? tr("no_data") : null, { y: 1170 });
      }
    }
    this.drawMobileDisclaimer();
  }

  renderResultMobile(flow, state) {
    const c = this.ctx, tr = this.tr;
    c.fillStyle = C.bg; c.fillRect(0, 0, 720, 1280);
    this.buttons = [];
    this.panel(0, 0, 720, 110, 0.78);
    this.text(tr("result_title"), 18, 50, 30, C.white, "left", "middle", true);
    const specs = [["history", tr("btn_history"), C.btn], ["home", tr("btn_home"), C.btn],
      ["again", tr("btn_again"), C.go], ...(state.soundVisible ? [["sound", state.soundOn ? "♪" : "×", C.btn]] : []),
      ["lang", tr("btn_lang"), C.btn]];
    const widths = { history: 100, home: 100, again: 100, sound: 100, lang: 100 };
    let right = 708;
    for (const [id, label, fill] of specs.reverse()) {
      const width = widths[id];
      this.button(id, right - width, 4, width, 100, label, fill, 18);
      right -= width + 6;
    }

    const resultMap = new Map(flow.results.map((r) => [r.key, r]));
    MOVEMENTS.forEach((mv, i) => this.resultTile(resultMap.get(mv.key), mv,
      12 + i % 2 * 356, 118 + Math.floor(i / 2) * 162, 340, 150));
    c.fillStyle = C.cell; roundedRect(c, 12, 612, 696, 398, 14); c.fill();
    this.text(tr("fb_title"), 32, 642, 25, C.white, "left", "middle", true);
    const notes = resultNotes(flow.results, (key, params = {}) => tr(key, params));
    const levels = { good: C.green, warn: C.yellow, info: C.blue };
    let y = 672;
    c.font = `20px "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    for (const note of notes) {
      const lines = wrapText(c, note.text, 640);
      c.fillStyle = levels[note.level] || C.light;
      c.beginPath(); c.arc(36, y + 10, 5, 0, Math.PI * 2); c.fill();
      for (const line of lines) {
        this.text(line, 54, y + 10, 20, C.light, "left", "middle");
        y += 26;
      }
      y += 6;
      if (y > 970) break;
    }
    const legend = [[C.green, tr("legend_ok")], [C.yellow, tr("legend_mid")], [C.red, tr("legend_low")]];
    let legendY = 1030;
    for (const [color, label] of legend) {
      c.fillStyle = color; roundedRect(c, 22, legendY - 9, 18, 18, 4); c.fill();
      this.text(label, 50, legendY, 18, C.light, "left", "middle");
      legendY += 24;
    }
    this.text(tr("legend_ref"), 265, 1054, 17, C.light, "left", "middle");
    this.drawMobileDisclaimer();
  }

  renderHistoryMobile(history) {
    const c = this.ctx, tr = this.tr;
    c.fillStyle = C.bg; c.fillRect(0, 0, 720, 1280);
    this.buttons = [];
    this.panel(0, 0, 720, 112, 0.78);
    this.text(tr("history_title"), 22, 42, 27, C.white, "left", "middle", true);
    this.text(tr("history_keys"), 22, 84, 19, C.light, "left", "middle");
    if (!history.length) {
      this.text(tr("history_empty"), 360, 640, 38, C.grey, "center", "middle");
    } else {
      history.slice(-5).reverse().forEach((session, row) => {
        const y = 126 + row * 216;
        this.panel(14, y, 692, 202, 1, C.cell, 14);
        const date = new Date(session.started_at).toLocaleString(undefined,
          { dateStyle: "short", timeStyle: "short" });
        this.text(date, 30, y + 28, 20, C.light, "left", "middle");
        session.results.slice(0, 6).forEach((result, i) => {
          const value = romOf(result), mv = MOVEMENTS[i], col = i % 3, line = Math.floor(i / 3);
          this.text(`${tr(`${mv.key}_s`)} ${value === null ? "--" : `${value.toFixed(0)}°`}`,
            30 + col * 226, y + 82 + line * 54, 18,
            value === null ? C.grey : colorFor(value, mv.ref), "left", "middle");
        });
      });
    }
    this.drawMobileDisclaimer();
  }

  render(flow, state, t, history) {
    const mobile = this.canvas.height > this.canvas.width;
    if (mobile && state.screen === "history") this.renderHistoryMobile(history);
    else if (mobile && flow.phase === "result") this.renderResultMobile(flow, state);
    else if (mobile) this.renderLiveMobile(flow, state, t);
    else if (state.screen === "history") this.renderHistory(history);
    else if (flow.phase === "result") this.renderResult(flow, state);
    else this.renderLive(flow, state, t);
  }

  hit(x, y) {
    return [...this.buttons].reverse().find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.id ?? null;
  }
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const char of String(text)) {
    if (line && ctx.measureText(line + char).width > maxWidth) {
      const space = line.lastIndexOf(" ");
      if (space > 0) {
        lines.push(line.slice(0, space));
        line = line.slice(space + 1).trimStart();
      } else {
        lines.push(line);
        line = "";
      }
    }
    line += char;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}
