(function () {
  "use strict";

  // ======================================================================
  // Drawing surface / font geometry
  // The drawing window in Figma is 484x429 with a 3px border -> 478x423 of ink area.
  // The whole canvas height is the em box (ascender 800 above baseline, descender 200 below).
  // ======================================================================
  const CANVAS_W = 478;
  const CANVAS_H = 423;
  const UPM = 1000;
  const SCALE = UPM / CANVAS_H;                  // canvas px -> font units
  const BASELINE_Y = CANVAS_H * 0.8;
  const GUIDES = {
    ascender: 1.5,
    capHeight: BASELINE_Y - 700 / SCALE,
    xHeight: BASELINE_Y - 500 / SCALE,
    baseline: BASELINE_Y,
    descender: CANVAS_H - 1.5,
  };
  const MARGIN_LEFT = 28;
  const MARGIN_RIGHT = CANVAS_W - 28;

  const PEN_WIDTH = 28;                          // px, about 66 font units (no pen-size control in the design)
  const MIN_POINT_SPACING = 2;
  const SIDE_BEARING_UNITS = 45;
  const DEFAULT_FONT_NAME = "My Speedy Font";
  let fontName = DEFAULT_FONT_NAME;

  // timer bar geometry (Figma "Time Bar": 292px line, 12px round caps)
  const BAR_LEFT = 341.5;
  const BAR_LEN = 292;
  const BAR_CAP = 12;

  // ======================================================================
  // Character sets
  // ======================================================================
  const SETS = {
    upper: [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"],
    lower: [..."abcdefghijklmnopqrstuvwxyz"],
    digits: [..."0123456789"],
    punct: [...".,!?-()"],
  };
  const SET_ORDER = ["upper", "lower", "digits", "punct"];
  const DIGIT_NAMES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const PUNCT_NAMES = { ".": "period", ",": "comma", "!": "exclam", "?": "question", "-": "hyphen", "(": "parenleft", ")": "parenright" };

  function glyphName(ch) {
    if (/[0-9]/.test(ch)) return DIGIT_NAMES[+ch];
    if (PUNCT_NAMES[ch]) return PUNCT_NAMES[ch];
    return ch;
  }

  // ======================================================================
  // Settings (Set Up screen) and run state
  // ======================================================================
  const settings = {
    seconds: 7,
    cats: { upper: true, lower: false, digits: true, punct: true },
    tool: "pen",       // "pen" | "line"
    smooth: true,
    grid: true,
    test: new URLSearchParams(location.search).has("test"),   // TEMP TEST MODE
  };
  const TIMER_OPTIONS = [3, 5, 7, 10, 15, 20, 30, 60];

  const run = {
    chars: [],
    index: 0,
    glyphs: {},        // char -> { strokes: [{points, penWidth}] }
    redo: null,
    backup: null,
    isDrawing: false,
    currentStroke: null,
    active: false,
  };

  const $ = (id) => document.getElementById(id);

  // ======================================================================
  // Router + stage scaling
  // ======================================================================
  const SCREENS = ["front", "instructions", "setup", "countdown", "play", "final"];
  let stageScale = 1;

  function go(name) {
    for (const n of SCREENS) $("screen-" + n).classList.toggle("active", n === name);
    if (name === "play") { sizeCanvas(); redraw(); }
    if (name === "final") { buildGrid(); }
  }

  function fit() {
    stageScale = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    document.documentElement.style.setProperty("--s", stageScale);
    sizeCanvas();
    redraw();
    updateScrollbar();
  }
  window.addEventListener("resize", fit);

  // ======================================================================
  // 1. Front + 2. Instructions
  // ======================================================================
  $("btn-front-start").addEventListener("click", () => { insPage = 0; renderInstructions(); go("instructions"); });

  const INS_PAGES = [
    ["A glyph shows up.\nDraw it before the timer runs out!", "Messed up?\nUndo the last stroke, or Clear the whole glyph."],
    ["Hit Next when you're done,\nor let the clock decide.", "At the end, click any glyph to redraw it, then export your .otf!"],
  ];
  let insPage = 0;

  function renderInstructions() {
    $("ins-l").textContent = INS_PAGES[insPage][0];
    $("ins-r").textContent = INS_PAGES[insPage][1];
    const dots = $("ins-dots");
    dots.innerHTML = "";
    INS_PAGES.forEach((_, i) => {
      const d = document.createElement("div");
      d.className = "dot" + (i === insPage ? " on" : "");
      d.style.left = "639.5px";
      d.style.top = 367.5 + (i - (INS_PAGES.length - 1) / 2) * 62 + "px";
      dots.appendChild(d);
    });
    $("ins-fwd").disabled = insPage >= INS_PAGES.length - 1;
    $("ins-back").hidden = insPage === 0;          // no way back to the title page from here
  }
  $("ins-back").addEventListener("click", () => {
    if (insPage > 0) { insPage--; renderInstructions(); }
  });
  $("ins-fwd").addEventListener("click", () => {
    if (insPage < INS_PAGES.length - 1) { insPage++; renderInstructions(); }
  });
  $("btn-letsgo").addEventListener("click", () => go("setup"));
  renderInstructions();

  // ======================================================================
  // 3. Set Up
  // ======================================================================
  function setToggle(btn, on) {
    btn.classList.toggle("on", on);
    btn.classList.toggle("off", !on);
    btn.setAttribute("aria-pressed", String(on));
    const ico = btn.querySelector(".ico");              // selected icons use the pink copy of the SVG
    if (ico) {
      const base = ico.dataset.base || (ico.dataset.base = ico.getAttribute("src"));
      ico.setAttribute("src", on ? base.replace(".svg", "_pink.svg") : base);
    }
  }

  function charsetFromSettings() {
    return SET_ORDER.filter((k) => settings.cats[k]).flatMap((k) => SETS[k]);
  }

  // TEMP TEST MODE: 5 glyphs spread evenly across whatever is selected (e.g. A, L, V, 6, ")")
  function testSample(chars) {
    if (chars.length <= 5) return chars;
    return [0, 1, 2, 3, 4].map((i) => chars[Math.round((i * (chars.length - 1)) / 4)]);
  }

  function updateSetupCount() {
    const n = charsetFromSettings().length;
    $("setup-count").textContent = !n ? "pick at least one!" : settings.test ? `test: ${Math.min(5, n)} of ${n} glyphs` : `${n} glyphs`;
  }
  $("test-mode").checked = settings.test;                                  // TEMP TEST MODE
  $("test-mode").addEventListener("change", (e) => { settings.test = e.target.checked; updateSetupCount(); });

  // tools: pen and straight line are mutually exclusive; smooth + guides are on/off
  function applyToolUI() {
    setToggle($("tool-pen"), settings.tool === "pen");
    setToggle($("tool-line"), settings.tool === "line");
    setToggle($("tool-smooth"), settings.smooth);
    setToggle($("tool-grid"), settings.grid);
  }
  $("tool-pen").addEventListener("click", () => { settings.tool = "pen"; applyToolUI(); });
  $("tool-line").addEventListener("click", () => { settings.tool = "line"; applyToolUI(); });
  $("tool-smooth").addEventListener("click", () => { settings.smooth = !settings.smooth; applyToolUI(); });
  $("tool-grid").addEventListener("click", () => { settings.grid = !settings.grid; applyToolUI(); });
  applyToolUI();

  for (const key of SET_ORDER) {
    const btn = $("cat-" + key);
    setToggle(btn, settings.cats[key]);
    btn.addEventListener("click", () => {
      settings.cats[key] = !settings.cats[key];
      setToggle(btn, settings.cats[key]);
      updateSetupCount();
    });
  }
  updateSetupCount();

  // timer dropdown
  const timerList = $("timer-list");
  function buildTimerList() {
    timerList.innerHTML = TIMER_OPTIONS.map((v, i) => {
      const x = 510 + (i % 4) * 90, y = 446 + Math.floor(i / 4) * 72;
      return `<div class="r k" style="--x:${x - 4};--y:${y + 8};--w:80;--h:56"></div>` +
        `<button class="btn opt${v === settings.seconds ? " sel" : ""}" data-v="${v}" style="--px:-4;--py:8">` +
        `<span class="r g" style="--x:${x};--y:${y};--w:80;--h:56"></span>` +
        `<span class="t" style="--x:${x};--y:${y};--w:70;--h:50;--fs:36">${v}</span></button>`;
    }).join("");
  }
  function toggleTimerList(open) {
    const show = open === undefined ? timerList.hidden : open;
    if (show) buildTimerList();
    timerList.hidden = !show;
  }
  $("timer-dd").addEventListener("click", () => toggleTimerList());
  timerList.addEventListener("click", (e) => {
    const b = e.target.closest(".opt");
    if (!b) return;
    settings.seconds = +b.dataset.v;
    $("timer-val").textContent = settings.seconds;
    toggleTimerList(false);
  });
  document.addEventListener("click", (e) => {
    if (!timerList.hidden && !e.target.closest("#timer-list") && !e.target.closest("#timer-dd")) toggleTimerList(false);
  });

  $("btn-setup-go").addEventListener("click", () => {
    if (!charsetFromSettings().length) {
      const lbl = $("glyphs-label");
      lbl.classList.remove("shake"); void lbl.offsetWidth; lbl.classList.add("shake");
      return;
    }
    startCountdown();
  });

  // ======================================================================
  // 4. Countdown: 3, 2, 1, START! - each centred, one at a time, one second each
  // ======================================================================
  const COUNTDOWN = ["cd-3", "cd-2", "cd-1", "cd-go"];
  function startCountdown() {
    for (const id of COUNTDOWN) $(id).classList.remove("show");
    go("countdown");
    COUNTDOWN.forEach((id, i) => setTimeout(() => {
      if (i > 0) $(COUNTDOWN[i - 1]).classList.remove("show");
      $(id).classList.add("show");
    }, i * 1000));
    setTimeout(startGame, COUNTDOWN.length * 1000);
  }

  // ======================================================================
  // 5. Play
  // ======================================================================
  const cv = $("draw-canvas");
  const ctx = cv.getContext("2d");

  function sizeCanvas() {
    const k = (window.devicePixelRatio || 1) * stageScale;
    cv.width = Math.round(CANVAS_W * k);
    cv.height = Math.round(CANVAS_H * k);
    ctx.setTransform(k, 0, 0, k, 0, 0);
  }

  function resetGlyphs() {
    run.glyphs = {};
    for (const ch of run.chars) run.glyphs[ch] = { strokes: [] };
  }
  const currentChar = () => (run.redo !== null ? run.redo : run.chars[run.index]);
  const currentData = () => run.glyphs[currentChar()];

  function startGame() {
    run.chars = settings.test ? testSample(charsetFromSettings()) : charsetFromSettings();   // TEMP TEST MODE
    run.index = 0;
    run.redo = null;
    resetGlyphs();
    go("play");
    beginGlyph();
  }

  // ---- vector helpers ----
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const normalize = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function dedupe(points, minDist) {
    if (!points || !points.length) return [];
    const out = [points[0]];
    for (let i = 1; i < points.length; i++) if (distance(points[i], out[out.length - 1]) >= minDist) out.push(points[i]);
    return out;
  }

  function smoothPoints(pts, passes) {
    let p = pts;
    for (let k = 0; k < passes; k++) {
      if (p.length < 5) break;
      const q = [p[0]];
      for (let i = 1; i < p.length - 1; i++) {
        const a = p[Math.max(0, i - 2)], b = p[i - 1], c = p[i], d = p[i + 1], e = p[Math.min(p.length - 1, i + 2)];
        q.push({ x: (a.x + b.x + c.x + d.x + e.x) / 5, y: (a.y + b.y + c.y + d.y + e.y) / 5 });
      }
      q.push(p[p.length - 1]);
      p = q;
    }
    return p;
  }

  // ---- rendering ----
  function drawGuides(c) {
    c.save();
    c.lineWidth = 1;
    c.strokeStyle = "rgba(51,74,190,0.28)";
    c.setLineDash([4, 4]);
    c.beginPath();
    c.moveTo(MARGIN_LEFT, 0); c.lineTo(MARGIN_LEFT, CANVAS_H);
    c.moveTo(MARGIN_RIGHT, 0); c.lineTo(MARGIN_RIGHT, CANVAS_H);
    c.stroke();
    c.setLineDash([]);
    for (const [y, a, w] of [[GUIDES.ascender, 0.25, 1], [GUIDES.capHeight, 0.4, 1], [GUIDES.xHeight, 0.4, 1], [GUIDES.baseline, 0.85, 1.5], [GUIDES.descender, 0.25, 1]]) {
      c.strokeStyle = `rgba(51,74,190,${a})`;
      c.lineWidth = w;
      c.beginPath(); c.moveTo(0, y); c.lineTo(CANVAS_W, y); c.stroke();
    }
    c.restore();
  }

  function drawStrokesNative(c, strokes, sx, sy, color) {
    sx = sx || 1; sy = sy || 1;
    const avg = (sx + sy) / 2;
    c.save();
    c.strokeStyle = color || "#111";
    c.fillStyle = color || "#111";
    c.lineCap = "round";
    c.lineJoin = "round";
    for (const s of strokes) {
      const pts = s.points;
      if (!pts || !pts.length) continue;
      const w = Math.max(s.penWidth * avg, 1);
      if (pts.length === 1) {
        c.beginPath(); c.arc(pts[0].x * sx, pts[0].y * sy, w / 2, 0, Math.PI * 2); c.fill();
        continue;
      }
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(pts[0].x * sx, pts[0].y * sy);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x * sx, pts[i].y * sy);
      c.stroke();
    }
    c.restore();
  }

  function redraw() {
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = "#d9d9d9";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    if (settings.grid) drawGuides(ctx);
    const ch = currentChar();
    if (ch !== undefined && run.glyphs[ch]) drawStrokesNative(ctx, run.glyphs[ch].strokes);
    if (run.currentStroke) drawStrokesNative(ctx, [run.currentStroke]);
  }

  // ---- pointer input ----
  function pointFrom(e) {
    const r = cv.getBoundingClientRect();
    const x = Math.min(Math.max((e.clientX - r.left) * (CANVAS_W / r.width), 0), CANVAS_W);
    const y = Math.min(Math.max((e.clientY - r.top) * (CANVAS_H / r.height), 0), CANVAS_H);
    return { x, y };
  }

  cv.addEventListener("pointerdown", (e) => {
    if (!run.active || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    const p = pointFrom(e);
    run.isDrawing = true;
    run.currentStroke = { points: [p], penWidth: PEN_WIDTH, kind: settings.tool };
    redraw();
  });

  cv.addEventListener("pointermove", (e) => {
    if (!run.isDrawing || !run.currentStroke) return;
    const p = pointFrom(e);
    const s = run.currentStroke;
    if (s.kind === "line") {
      s.points = [s.points[0], p];
      redraw();
    } else if (distance(p, s.points[s.points.length - 1]) >= MIN_POINT_SPACING) {
      s.points.push(p);
      redraw();
    }
  });

  function endStroke() {
    if (!run.isDrawing) return;
    run.isDrawing = false;
    const s = run.currentStroke;
    run.currentStroke = null;
    if (s && s.points.length) {
      if (s.kind === "line") {
        if (s.points.length === 2 && distance(s.points[0], s.points[1]) < 3) s.points = [s.points[0]];
      } else if (settings.smooth) {
        s.points = smoothPoints(s.points, 2);
      }
      currentData().strokes.push(s);
    }
    redraw();
  }
  cv.addEventListener("pointerup", endStroke);
  cv.addEventListener("pointercancel", endStroke);

  $("btn-undo").addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (run.active) { currentData().strokes.pop(); redraw(); }
  });
  $("btn-clear").addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (run.active) { currentData().strokes = []; redraw(); }
  });
  $("btn-next").addEventListener("click", (e) => { e.currentTarget.blur(); finishGlyph(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && $("screen-play").classList.contains("active") && document.activeElement === document.body) finishGlyph();
  });

  // ---- timer ----
  let timerRunning = false, timerStart = 0, timerMs = 0, rafId = null;

  function setBar(frac) {
    $("bar-fill").style.width = BAR_CAP + BAR_LEN * Math.max(0, Math.min(1, frac)) + "px";
  }

  function startTimer(seconds) {
    if (rafId) cancelAnimationFrame(rafId);
    timerStart = performance.now();
    timerMs = seconds * 1000;
    timerRunning = true;
    setBar(1);
    tick();
  }
  function tick() {
    if (!timerRunning) return;
    const remain = Math.max(0, timerMs - (performance.now() - timerStart));
    setBar(remain / timerMs);
    if (remain <= 0) { timerRunning = false; finishGlyph(); return; }
    rafId = requestAnimationFrame(tick);
  }

  function beginGlyph() {
    run.active = true;
    $("cur-glyph").textContent = currentChar();
    redraw();
    startTimer(settings.seconds);
  }

  // "Try again" starts from a blank glyph; if you leave without drawing, the old one is restored.
  function startRedo(ch) {
    run.redo = ch;
    run.backup = run.glyphs[ch].strokes;
    run.glyphs[ch] = { strokes: [] };
    go("play");
    beginGlyph();
  }

  function finishGlyph() {
    if (!run.active) return;
    run.active = false;
    timerRunning = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (run.isDrawing) endStroke();
    if (run.redo !== null) {
      if (!currentData().strokes.length && run.backup) currentData().strokes = run.backup;
      run.backup = null;
      run.redo = null;
      go("final");
    } else {
      run.index++;
      if (run.index >= run.chars.length) go("final");
      else beginGlyph();
    }
  }

  // ======================================================================
  // 6. Final page: glyph grid (scrollable), custom scrollbar, export
  // ======================================================================
  const grid = $("glyph-grid");
  const THUMB_W = 86, THUMB_H = 76;

  function buildGrid() {
    grid.innerHTML = "";
    const k = 2;
    for (const ch of run.chars) {
      const data = run.glyphs[ch];
      const has = data.strokes.some((s) => s.points && s.points.length);
      const cell = document.createElement("div");
      cell.className = "cell" + (has ? "" : " empty");
      cell.title = ch;
      const c = document.createElement("canvas");
      c.width = THUMB_W * k; c.height = THUMB_H * k;
      const g = c.getContext("2d");
      g.fillStyle = "#f1f1f1"; g.fillRect(0, 0, c.width, c.height);
      drawStrokesNative(g, data.strokes, c.width / CANVAS_W, c.height / CANVAS_H);
      cell.appendChild(c);
      const lbl = document.createElement("div");
      lbl.className = "lbl"; lbl.textContent = ch;
      cell.appendChild(lbl);
      cell.addEventListener("click", () => startRedo(ch));
      grid.appendChild(cell);
    }
    grid.scrollTop = 0;
    updateScrollbar();
  }

  const SB_TOP = 198, SB_LEN = 292, SB_CAP = 12;
  const sbThumb = $("sb-thumb"), sbTrack = $("sb-track");
  function sbMetrics() {
    const vh = grid.clientHeight, ch = grid.scrollHeight;
    const scrollable = ch > vh + 1;
    const len = scrollable ? Math.max(40, SB_LEN * (vh / ch)) : SB_LEN;
    const range = ch - vh;
    const frac = scrollable ? grid.scrollTop / range : 0;
    return { scrollable, len, range, frac };
  }
  function updateScrollbar() {
    const m = sbMetrics();
    sbThumb.style.height = m.len + SB_CAP + "px";
    sbThumb.style.top = SB_TOP - SB_CAP / 2 + m.frac * (SB_LEN - m.len) + "px";
    sbThumb.style.opacity = m.scrollable ? 1 : 0.35;
  }
  grid.addEventListener("scroll", updateScrollbar);

  let drag = null;
  sbThumb.addEventListener("pointerdown", (e) => {
    const m = sbMetrics();
    if (!m.scrollable) return;
    drag = { y: e.clientY, top: grid.scrollTop, m };
    sbThumb.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  sbThumb.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dy = (e.clientY - drag.y) / stageScale;
    grid.scrollTop = drag.top + (dy / (SB_LEN - drag.m.len)) * drag.m.range;
  });
  const endDrag = () => { drag = null; };
  sbThumb.addEventListener("pointerup", endDrag);
  sbThumb.addEventListener("pointercancel", endDrag);
  sbTrack.addEventListener("pointerdown", (e) => {
    const m = sbMetrics();
    if (!m.scrollable) return;
    const r = sbTrack.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    grid.scrollTop = frac * m.range;
  });

  // ---- start over (back to the front page) ----
  $("btn-restart").addEventListener("click", () => {
    run.active = false;
    run.redo = null;
    go("front");
  });

  // ---- name-your-font popup ----
  const popup = $("name-popup"), nameInput = $("font-name");
  function openNamePopup() {
    popup.hidden = false;
    nameInput.value = fontName;
    nameInput.focus();
    nameInput.select();
  }
  function closeNamePopup() { popup.hidden = true; }
  function confirmName() {
    fontName = nameInput.value.trim() || DEFAULT_FONT_NAME;
    closeNamePopup();
    exportFont();
  }
  $("btn-export").addEventListener("click", openNamePopup);
  $("name-ok").addEventListener("click", confirmName);
  $("name-cancel").addEventListener("click", closeNamePopup);
  $("name-scrim").addEventListener("click", closeNamePopup);
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); confirmName(); }
    else if (e.key === "Escape") { e.preventDefault(); closeNamePopup(); }
  });

  // ======================================================================
  // Stroke -> outline geometry (monoline pen -> filled contours for the font)
  // ======================================================================
  function signedArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
    return a / 2;
  }
  function ensureWinding(pts, sign) {
    const a = signedArea(pts);
    return (a < 0 && sign > 0) || (a > 0 && sign < 0) ? pts.slice().reverse() : pts;
  }
  function circlePolygon(center, r, steps) {
    const pts = [];
    for (let i = 0; i < steps; i++) { const t = (i / steps) * Math.PI * 2; pts.push({ x: center.x + Math.cos(t) * r, y: center.y + Math.sin(t) * r }); }
    return pts;
  }

  function miterNormal(prev, curr, next) {
    const d1 = normalize(sub(curr, prev)), d2 = normalize(sub(next, curr));
    let mx = d1.x + d2.x, my = d1.y + d2.y;
    let ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = d1.x; my = d1.y; ml = Math.hypot(mx, my) || 1; }
    mx /= ml; my /= ml;
    const cosHalf = mx * d1.x + my * d1.y;
    const k = Math.min(1 / Math.max(cosHalf, 0.35), 3);
    return { x: -my * k, y: mx * k };
  }

  function computeOpenNormals(pts) {
    const n = pts.length, out = [];
    for (let i = 0; i < n; i++) {
      if (i === 0) { const d = normalize(sub(pts[1], pts[0])); out.push({ x: -d.y, y: d.x }); }
      else if (i === n - 1) { const d = normalize(sub(pts[n - 1], pts[n - 2])); out.push({ x: -d.y, y: d.x }); }
      else out.push(miterNormal(pts[i - 1], pts[i], pts[i + 1]));
    }
    return out;
  }

  function capArc(center, v, hw, steps) {
    const pts = [];
    for (let t = 0; t <= steps; t++) {
      const th = -Math.PI * (t / steps), c = Math.cos(th), s = Math.sin(th);
      pts.push({ x: center.x + (v.x * c - v.y * s) * hw, y: center.y + (v.x * s + v.y * c) * hw });
    }
    return pts;
  }

  function buildOpenRibbon(pts, hw) {
    const n = pts.length, nm = computeOpenNormals(pts);
    const left = pts.map((p, i) => ({ x: p.x + nm[i].x * hw, y: p.y + nm[i].y * hw }));
    const right = pts.map((p, i) => ({ x: p.x - nm[i].x * hw, y: p.y - nm[i].y * hw }));
    const endCap = capArc(pts[n - 1], nm[n - 1], hw, 6);
    const startCap = capArc(pts[0], { x: -nm[0].x, y: -nm[0].y }, hw, 6);
    return [...left, ...endCap.slice(1, -1), ...right.slice().reverse(), ...startCap.slice(1, -1)];
  }

  function buildClosedRing(pts, hw) {
    const n = pts.length, left = [], right = [];
    for (let i = 0; i < n; i++) {
      const nm = miterNormal(pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n]);
      left.push({ x: pts[i].x + nm.x * hw, y: pts[i].y + nm.y * hw });
      right.push({ x: pts[i].x - nm.x * hw, y: pts[i].y - nm.y * hw });
    }
    return { outer: left, inner: right.slice().reverse() };
  }

  // Returns the glyph's contours (canvas space, winding already normalised) or [].
  function glyphContours(strokes) {
    const contours = [];
    for (const stroke of strokes) {
      const raw = dedupe(stroke.points || [], 1.0);
      if (!raw.length) continue;
      const hw = Math.max(stroke.penWidth, 4) / 2;
      if (raw.length === 1) { contours.push(ensureWinding(circlePolygon(raw[0], hw, 14), 1)); continue; }
      const closed = raw.length >= 6 && distance(raw[0], raw[raw.length - 1]) < Math.max(24, hw * 1.6);
      if (closed) {
        const { outer, inner } = buildClosedRing(raw.slice(0, -1), hw);
        contours.push(ensureWinding(outer, 1), ensureWinding(inner, -1));
      } else {
        contours.push(ensureWinding(buildOpenRibbon(raw, hw), 1));
      }
    }
    return contours;
  }

  function buildGlyph(strokes) {
    const path = new opentype.Path();
    const contours = glyphContours(strokes);
    if (!contours.length) return { path, advanceWidth: 300 };
    let minX = Infinity, maxX = -Infinity;
    for (const c of contours) for (const p of c) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
    const shift = SIDE_BEARING_UNITS / SCALE - minX;       // consistent left side bearing wherever it was drawn
    for (const c of contours) {
      if (c.length < 3) continue;
      const f = (p) => ({ x: (p.x + shift) * SCALE, y: (BASELINE_Y - p.y) * SCALE });
      const p0 = f(c[0]);
      path.moveTo(p0.x, p0.y);
      for (let i = 1; i < c.length; i++) { const p = f(c[i]); path.lineTo(p.x, p.y); }
      path.close();
    }
    const advanceWidth = Math.max(Math.round((maxX - minX) * SCALE + 2 * SIDE_BEARING_UNITS), 150);
    return { path, advanceWidth };
  }

  function exportFont() {
    const notdef = new opentype.Path();
    notdef.moveTo(80, 0); notdef.lineTo(80, 700); notdef.lineTo(520, 700); notdef.lineTo(520, 0); notdef.close();
    const glyphs = [
      new opentype.Glyph({ name: ".notdef", advanceWidth: 600, path: notdef }),
      new opentype.Glyph({ name: "space", unicode: 32, advanceWidth: 500, path: new opentype.Path() }),
    ];
    for (const ch of run.chars) {
      const { path, advanceWidth } = buildGlyph((run.glyphs[ch] || { strokes: [] }).strokes);
      glyphs.push(new opentype.Glyph({ name: glyphName(ch), unicode: ch.codePointAt(0), advanceWidth, path }));
    }
    let buf;
    try {
      const font = new opentype.Font({ familyName: fontName, styleName: "Regular", unitsPerEm: UPM, ascender: 800, descender: -200, glyphs });
      buf = font.toArrayBuffer();
    } catch (err) {
      alert("Could not export the font: " + err.message);
      return;
    }
    const url = URL.createObjectURL(new Blob([buf], { type: "font/otf" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = (fontName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "font") + ".otf";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ======================================================================
  fit();
})();
