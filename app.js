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

  const MIN_POINT_SPACING = 2;
  const SIDE_BEARING_UNITS = 45;
  const DEFAULT_FONT_NAME = "My Speedy Font";
  let fontName = DEFAULT_FONT_NAME;

  // Snap grid for lines/boxes/ovals: 20 steps per em, so the baseline, x-height and cap height sit on it.
  const SNAP_STEP = CANVAS_H / 20;
  const SNAP_OX = (CANVAS_W - Math.floor(CANVAS_W / SNAP_STEP) * SNAP_STEP) / 2;

  // Export traces the rendered glyph, so the font matches the canvas exactly (erase included).
  const TRACE_RES = 3;        // raster pixels per canvas px
  const TRACE_TOL = 0.8;      // outline simplification tolerance, raster px

  // timer bar geometry (Figma "Time Bar": 292px line, 12px round caps)
  const BAR_LEN = 292;
  const BAR_CAP = 12;

  // ======================================================================
  // Tool system
  //   MARK    = what goes down. Picked on Set Up, fixed for the whole font.
  //   METHOD  = how you put it down. Picked in the Play tray (keys 1-4).
  //   ERASE   = any method can cut away instead of add (tray, key E).
  //   HELPERS = Set Up options; each one only applies to some marks.
  // To add a tool later: add a METHOD entry and list it under the marks that support it.
  // ======================================================================
  const MARKS = {
    stroke: { methods: ["free", "line", "box", "oval"], sizes: ["thin", "medium", "heavy"], smooth: true, snap: true, hint: "Round pen lines" },
    shape: { methods: ["free", "box", "oval"], sizes: null, smooth: true, snap: true, hint: "Solid filled shapes" },
    block: { methods: ["free", "line", "box"], sizes: ["big", "small"], smooth: false, snap: false, hint: "Pixel blocks on a grid" },
  };
  const METHODS = {
    free: { icon: { stroke: "icon_pen.svg", shape: "icon_lasso.svg", block: "icon_pen.svg" }, label: { stroke: "Pen", shape: "Lasso", block: "Pen" } },
    line: { icon: "icon_line.svg", label: "Line" },
    box: { icon: "icon_box.svg", label: "Box" },
    oval: { icon: "icon_oval.svg", label: "Oval" },
  };
  const perMark = (v, mark) => (typeof v === "string" ? v : v[mark]);
  // stroke sizes = pen width (px); block sizes = rows per em (10 / 20 keep baseline, x-height and caps on whole blocks)
  const SIZES = {
    thin: { label: "Thin", pen: 16, dot: 10 },
    medium: { label: "Medium", pen: 28, dot: 18 },
    heavy: { label: "Heavy", pen: 44, dot: 28 },
    big: { label: "Big", rows: 10, dot: 26 },
    small: { label: "Small", rows: 20, dot: 13 },
  };

  function blockGrid(rows) {
    const cell = CANVAS_H / rows;
    const cols = Math.floor(CANVAS_W / cell + 1e-6);
    return { rows, cols, cell, ox: (CANVAS_W - cols * cell) / 2 };
  }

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
    mark: "stroke",
    size: { stroke: "medium", block: "big" },
    smooth: true,
    snap: false,
    grid: true,
    test: new URLSearchParams(location.search).has("test"),   // TEMP TEST MODE
  };
  const TIMER_OPTIONS = [3, 5, 7, 10, 15, 20, 30, 60];

  const run = {
    chars: [],
    index: 0,
    glyphs: {},        // char -> { ops: [...] }  (an op is one mark: a stroke, a shape or a set of blocks)
    redo: null,
    backup: null,
    isDrawing: false,
    current: null,     // the op being drawn right now
    active: false,
    mark: settings.mark,                       // frozen when a game starts
    grid: blockGrid(SIZES[settings.size.block].rows),
    method: "free",
    erase: false,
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
    ["A glyph shows up.\nDraw it before the timer runs out!", "Pick Pen, Line, Box or Oval beside the canvas. Flip on Erase to cut away."],
    ["Messed up?\nUndo the last mark, or Clear the whole glyph.", "Hit Next when you're done. At the end, click a glyph to redo it, then export!"],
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
  }
  function setAvailable(btn, ok) {
    btn.classList.toggle("na", !ok);
    btn.disabled = !ok;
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

  // tools: one mark (radio) + helpers that grey out when the mark can't use them
  function applyToolUI() {
    const m = settings.mark, mk = MARKS[m];
    for (const key of Object.keys(MARKS)) setToggle($("mark-" + key), key === m);

    const size = mk.sizes ? settings.size[m] : null;
    setAvailable($("help-size"), !!size);
    $("size-label").textContent = size ? SIZES[size].label : "Size";
    $("size-dot").style.setProperty("--d", size ? SIZES[size].dot : 16);
    $("size-dot").classList.toggle("sq", m === "block");
    $("help-size").setAttribute("aria-label", size ? "Size: " + SIZES[size].label : "Size (not used by shapes)");

    setToggle($("help-smooth"), settings.smooth);
    setAvailable($("help-smooth"), mk.smooth);
    setToggle($("help-snap"), settings.snap);
    setAvailable($("help-snap"), mk.snap);
    setToggle($("help-grid"), settings.grid);
    $("mark-hint").textContent = mk.hint;
  }
  for (const key of Object.keys(MARKS)) {
    $("mark-" + key).addEventListener("click", () => { settings.mark = key; applyToolUI(); });
  }
  $("help-size").addEventListener("click", () => {
    const sizes = MARKS[settings.mark].sizes;
    if (!sizes) return;
    const i = sizes.indexOf(settings.size[settings.mark]);
    settings.size[settings.mark] = sizes[(i + 1) % sizes.length];
    applyToolUI();
  });
  $("help-smooth").addEventListener("click", () => { settings.smooth = !settings.smooth; applyToolUI(); });
  $("help-snap").addEventListener("click", () => { settings.snap = !settings.snap; applyToolUI(); });
  $("help-grid").addEventListener("click", () => { settings.grid = !settings.grid; applyToolUI(); });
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
  const inkCv = document.createElement("canvas");      // ink lives on its own layer so Erase can't cut the guides
  const inkCtx = inkCv.getContext("2d");
  let pixelK = 1;

  function sizeCanvas() {
    pixelK = (window.devicePixelRatio || 1) * stageScale;
    cv.width = inkCv.width = Math.max(1, Math.round(CANVAS_W * pixelK));
    cv.height = inkCv.height = Math.max(1, Math.round(CANVAS_H * pixelK));
    ctx.setTransform(pixelK, 0, 0, pixelK, 0, 0);
  }

  function resetGlyphs() {
    run.glyphs = {};
    for (const ch of run.chars) run.glyphs[ch] = { ops: [] };
  }
  const currentChar = () => (run.redo !== null ? run.redo : run.chars[run.index]);
  const currentData = () => run.glyphs[currentChar()];

  function startGame() {
    run.chars = settings.test ? testSample(charsetFromSettings()) : charsetFromSettings();   // TEMP TEST MODE
    run.index = 0;
    run.redo = null;
    run.mark = settings.mark;
    run.grid = blockGrid(SIZES[settings.size.block].rows);
    run.method = MARKS[run.mark].methods[0];
    run.erase = false;
    resetGlyphs();
    buildTray();
    go("play");
    beginGlyph();
  }

  // ---- tool tray (left of the canvas) ----
  const TRAY_X = 232, TRAY_W = 150, TRAY_H = 66, TRAY_Y0 = 168, TRAY_STEP = 86, ERASE_Y = 552;
  const tray = $("tray");

  function buildTray() {
    const items = MARKS[run.mark].methods.map((m, i) => ({
      tool: m, key: String(i + 1), y: TRAY_Y0 + i * TRAY_STEP,
      icon: perMark(METHODS[m].icon, run.mark), label: perMark(METHODS[m].label, run.mark),
    }));
    items.push({ tool: "erase", key: "E", y: ERASE_Y, icon: "icon_eraser.svg", label: "Erase" });
    tray.innerHTML = items.map((it) =>
      `<div class="r k" style="--x:${TRAY_X - 6};--y:${it.y + 5};--w:${TRAY_W};--h:${TRAY_H}"></div>` +
      `<button class="btn tog" data-tool="${it.tool}" style="--px:-6;--py:5" aria-label="${it.label} (key ${it.key})" title="${it.label}  [${it.key}]">` +
      `<span class="r g" style="--x:${TRAY_X};--y:${it.y};--w:${TRAY_W};--h:${TRAY_H}"></span>` +
      `<span class="mi" style="--x:${TRAY_X - 48};--y:${it.y};--w:34;--h:34;--i:url(assets/${it.icon})"></span>` +
      `<span class="t" style="--x:${TRAY_X + 17};--y:${it.y};--w:100;--h:50;--fs:30">${it.label}</span></button>`
    ).join("");
    applyTrayUI();
  }
  function applyTrayUI() {
    for (const b of tray.querySelectorAll(".btn")) {
      const t = b.dataset.tool;
      setToggle(b, t === "erase" ? run.erase : t === run.method);
    }
  }
  function pickTool(t) {
    if (t === "erase") run.erase = !run.erase;
    else if (MARKS[run.mark].methods.includes(t)) run.method = t;
    applyTrayUI();
  }
  tray.addEventListener("click", (e) => {
    const b = e.target.closest(".btn");
    if (!b) return;
    b.blur();
    pickTool(b.dataset.tool);
  });

  // ---- vector helpers ----
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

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

  function snapPt(p) {
    return {
      x: clamp(SNAP_OX + Math.round((p.x - SNAP_OX) / SNAP_STEP) * SNAP_STEP, 0, CANVAS_W),
      y: clamp(Math.round(p.y / SNAP_STEP) * SNAP_STEP, 0, CANVAS_H),
    };
  }
  const snapOn = (method) => settings.snap && MARKS[run.mark].snap && method !== "free";

  // Shift: lines lock to 45 degrees, boxes and ovals go square
  function constrain(a, b, method) {
    const d = sub(b, a);
    if (method === "line") {
      const ang = Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(d.x, d.y);
      return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
    }
    const s = Math.max(Math.abs(d.x), Math.abs(d.y));
    return { x: a.x + Math.sign(d.x || 1) * s, y: a.y + Math.sign(d.y || 1) * s };
  }

  function outlinePoints(method, a, b) {
    if (method === "line") return [a, b];
    if (method === "box") return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
    const n = 72, pts = [];
    for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; pts.push({ x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry }); }
    return pts;
  }

  // ---- blocks ----
  const cellKey = (c) => c.r * 1000 + c.c;
  function cellAt(p) {
    const G = run.grid;
    return { c: clamp(Math.floor((p.x - G.ox) / G.cell), 0, G.cols - 1), r: clamp(Math.floor(p.y / G.cell), 0, G.rows - 1) };
  }
  function cellLine(a, b) {                     // Bresenham
    const out = [];
    let x = a.c, y = a.r;
    const dx = Math.abs(b.c - a.c), dy = -Math.abs(b.r - a.r), sx = a.c < b.c ? 1 : -1, sy = a.r < b.r ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      out.push({ c: x, r: y });
      if (x === b.c && y === b.r) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    return out;
  }
  function cellBox(a, b) {
    const out = [];
    for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++)
      for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push({ c, r });
    return out;
  }
  function constrainCell(a, b, method) {
    const G = run.grid;
    const p = constrain({ x: a.c, y: a.r }, { x: b.c, y: b.r }, method);
    return { c: clamp(Math.round(p.x), 0, G.cols - 1), r: clamp(Math.round(p.y), 0, G.rows - 1) };
  }
  // replay block ops in order (erase removes) -> set of filled cell keys
  function blockCells(ops) {
    const on = new Set();
    for (const op of ops) for (const c of op.cells || []) { if (op.erase) on.delete(cellKey(c)); else on.add(cellKey(c)); }
    return on;
  }

  // ---- making marks ----
  function startOp(p) {
    const op = { mark: run.mark, method: run.method, erase: run.erase };
    if (op.mark === "block") {
      op.start = cellAt(p);
      op.last = p;
      op.cells = [op.start];
      op.seen = new Set([cellKey(op.start)]);
      return op;
    }
    const q = snapOn(op.method) ? snapPt(p) : p;
    op.start = q;
    op.end = q;
    op.pts = [q];
    op.w = SIZES[settings.size.stroke].pen;
    return op;
  }

  function moveOp(op, p, shift) {
    if (op.mark === "block") {
      if (op.method === "free") {                      // paint every cell the pointer passes over
        const G = run.grid, n = Math.max(1, Math.ceil(distance(op.last, p) / (G.cell / 3)));
        for (let i = 1; i <= n; i++) {
          const c = cellAt({ x: op.last.x + ((p.x - op.last.x) * i) / n, y: op.last.y + ((p.y - op.last.y) * i) / n });
          const k = cellKey(c);
          if (!op.seen.has(k)) { op.seen.add(k); op.cells.push(c); }
        }
        op.last = p;
      } else {
        let c = cellAt(p);
        if (shift) c = constrainCell(op.start, c, op.method);
        op.cells = op.method === "line" ? cellLine(op.start, c) : cellBox(op.start, c);
      }
      return;
    }
    if (op.method === "free") {
      if (distance(p, op.pts[op.pts.length - 1]) >= MIN_POINT_SPACING) op.pts.push(p);
      return;
    }
    let q = snapOn(op.method) ? snapPt(p) : p;
    if (shift) q = constrain(op.start, q, op.method);
    op.end = q;
    op.pts = outlinePoints(op.method, op.start, q);
    op.closed = op.method !== "line";
  }

  // the stored op: just what's needed to draw it
  function finishOp(op) {
    if (op.mark === "block") return op.cells.length ? { mark: "block", erase: op.erase, cells: op.cells } : null;
    const dot = { mark: "stroke", erase: op.erase, pts: [op.start], w: op.w };
    if (op.method === "free") {
      const pts = settings.smooth ? smoothPoints(op.pts, 2) : op.pts;
      if (op.mark === "shape") return pts.length >= 3 ? { mark: "shape", erase: op.erase, pts } : null;
      return { mark: "stroke", erase: op.erase, pts, w: op.w };
    }
    const dx = Math.abs(op.end.x - op.start.x), dy = Math.abs(op.end.y - op.start.y);
    if (op.mark === "shape") return dx >= 3 && dy >= 3 ? { mark: "shape", erase: op.erase, pts: op.pts } : null;
    if (Math.max(dx, dy) < 3) return dot;
    return { mark: "stroke", erase: op.erase, pts: op.pts, w: op.w, closed: op.closed };
  }

  // ---- rendering ----
  // Draws a glyph's ink onto a transparent context (whatever transform it has maps canvas px).
  function renderInk(g, ops, color) {
    g.save();
    g.fillStyle = color;
    g.strokeStyle = color;
    g.lineCap = "round";
    g.lineJoin = "round";
    if (run.mark === "block") {
      const G = run.grid;
      g.beginPath();                                // one path, so neighbouring blocks have no seams
      for (const k of blockCells(ops)) g.rect(G.ox + (k % 1000) * G.cell, Math.floor(k / 1000) * G.cell, G.cell, G.cell);
      g.fill();
    } else {
      for (const op of ops) {
        const pts = op.pts;
        if (!pts || !pts.length) continue;
        g.globalCompositeOperation = op.erase ? "destination-out" : "source-over";
        g.beginPath();
        if (op.mark === "shape") {
          if (pts.length < 3) continue;
          g.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
          g.closePath();
          g.fill();
        } else if (pts.length === 1) {
          g.arc(pts[0].x, pts[0].y, op.w / 2, 0, Math.PI * 2);
          g.fill();
        } else {
          g.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
          if (op.closed) g.closePath();
          g.lineWidth = op.w;
          g.stroke();
        }
      }
    }
    g.restore();
  }

  function drawGuides(c) {
    c.save();
    if (run.mark === "block") {
      const G = run.grid;
      c.strokeStyle = "rgba(51,74,190,0.16)";
      c.lineWidth = 1;
      c.beginPath();
      for (let i = 0; i <= G.cols; i++) { const x = G.ox + i * G.cell; c.moveTo(x, 0); c.lineTo(x, CANVAS_H); }
      for (let j = 0; j <= G.rows; j++) { const y = j * G.cell; c.moveTo(G.ox, y); c.lineTo(G.ox + G.cols * G.cell, y); }
      c.stroke();
    } else {
      c.lineWidth = 1;
      c.strokeStyle = "rgba(51,74,190,0.28)";
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(MARGIN_LEFT, 0); c.lineTo(MARGIN_LEFT, CANVAS_H);
      c.moveTo(MARGIN_RIGHT, 0); c.lineTo(MARGIN_RIGHT, CANVAS_H);
      c.stroke();
      c.setLineDash([]);
    }
    for (const [y, a, w] of [[GUIDES.ascender, 0.25, 1], [GUIDES.capHeight, 0.4, 1], [GUIDES.xHeight, 0.4, 1], [GUIDES.baseline, 0.85, 1.5], [GUIDES.descender, 0.25, 1]]) {
      c.strokeStyle = `rgba(51,74,190,${a})`;
      c.lineWidth = w;
      c.beginPath(); c.moveTo(0, y); c.lineTo(CANVAS_W, y); c.stroke();
    }
    c.restore();
  }

  function drawSnapDots(c) {
    c.save();
    c.fillStyle = "rgba(51,74,190,0.5)";
    for (let x = SNAP_OX; x <= CANVAS_W + 0.01; x += SNAP_STEP)
      for (let y = 0; y <= CANVAS_H + 0.01; y += SNAP_STEP) c.fillRect(x - 1.5, y - 1.5, 3, 3);
    c.restore();
  }

  function redraw() {
    ctx.fillStyle = "#d9d9d9";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    if (settings.grid) drawGuides(ctx);
    if (settings.snap && MARKS[run.mark].snap) drawSnapDots(ctx);
    const ch = currentChar();
    const ops = ch !== undefined && run.glyphs[ch] ? run.glyphs[ch].ops : [];
    inkCtx.setTransform(1, 0, 0, 1, 0, 0);
    inkCtx.clearRect(0, 0, inkCv.width, inkCv.height);
    inkCtx.setTransform(pixelK, 0, 0, pixelK, 0, 0);
    renderInk(inkCtx, run.current ? ops.concat([run.current]) : ops, "#111");
    ctx.drawImage(inkCv, 0, 0, CANVAS_W, CANVAS_H);
    if (run.current && run.current.erase) {               // show where the eraser is going, in pink
      ctx.save();
      ctx.globalAlpha = 0.3;
      renderInk(ctx, [Object.assign({}, run.current, { erase: false })], "#ff0084");
      ctx.restore();
    }
  }

  // ---- pointer input ----
  function pointFrom(e) {
    const r = cv.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) * (CANVAS_W / r.width), 0, CANVAS_W);
    const y = clamp((e.clientY - r.top) * (CANVAS_H / r.height), 0, CANVAS_H);
    return { x, y };
  }

  cv.addEventListener("pointerdown", (e) => {
    if (!run.active || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    run.isDrawing = true;
    run.current = startOp(pointFrom(e));
    redraw();
  });

  cv.addEventListener("pointermove", (e) => {
    if (!run.isDrawing || !run.current) return;
    moveOp(run.current, pointFrom(e), e.shiftKey);
    redraw();
  });

  function endStroke() {
    if (!run.isDrawing) return;
    run.isDrawing = false;
    const op = run.current;
    run.current = null;
    const done = op && finishOp(op);
    if (done) currentData().ops.push(done);
    redraw();
  }
  cv.addEventListener("pointerup", endStroke);
  cv.addEventListener("pointercancel", endStroke);

  $("btn-undo").addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (run.active) { currentData().ops.pop(); redraw(); }
  });
  $("btn-clear").addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (run.active) { currentData().ops = []; redraw(); }
  });
  $("btn-next").addEventListener("click", (e) => { e.currentTarget.blur(); finishGlyph(); });
  document.addEventListener("keydown", (e) => {
    if (!$("screen-play").classList.contains("active") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Enter" && document.activeElement === document.body) { finishGlyph(); return; }
    const methods = MARKS[run.mark].methods, n = parseInt(e.key, 10);
    if (n >= 1 && n <= methods.length) pickTool(methods[n - 1]);
    else if (e.key === "e" || e.key === "E") pickTool("erase");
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
    run.backup = run.glyphs[ch].ops;
    run.glyphs[ch] = { ops: [] };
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
      if (!currentData().ops.length && run.backup) currentData().ops = run.backup;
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
      const ops = run.glyphs[ch].ops;
      const cell = document.createElement("div");
      cell.className = "cell" + (ops.some((o) => !o.erase) ? "" : " empty");
      cell.title = ch;
      const c = document.createElement("canvas");
      c.width = THUMB_W * k; c.height = THUMB_H * k;
      const g = c.getContext("2d");
      g.fillStyle = "#f1f1f1"; g.fillRect(0, 0, c.width, c.height);
      const ink = document.createElement("canvas");
      ink.width = c.width; ink.height = c.height;
      const ig = ink.getContext("2d");
      ig.setTransform(c.width / CANVAS_W, 0, 0, c.height / CANVAS_H, 0, 0);
      renderInk(ig, ops, "#111");
      g.drawImage(ink, 0, 0);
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
  // Glyph -> font outlines
  // Every mark type (and erase) is handled the same way: draw the glyph to a mask, then trace the
  // mask's edges into closed contours. Blocks are traced on the block grid itself, so pixel fonts
  // come out with perfectly square corners; everything else is traced at TRACE_RES and simplified.
  // ======================================================================
  function signedArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
    return a / 2;
  }

  // Follows the edges between filled and empty pixels. Outer contours come out with positive area
  // (y down), holes negative, which is what the font needs. At a pixel corner where two diagonal
  // pixels touch, it turns toward the filled side so they stay separate contours.
  function traceMask(mask, W, H) {
    const VW = W + 1, out = new Uint8Array(VW * (H + 1));   // per vertex: outgoing edges 1=right 2=down 4=left 8=up
    const at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (mask[y * W + x] !== 1) continue;
      if (!at(x, y - 1)) out[y * VW + x] |= 1;
      if (!at(x + 1, y)) out[y * VW + x + 1] |= 2;
      if (!at(x, y + 1)) out[(y + 1) * VW + x + 1] |= 4;
      if (!at(x - 1, y)) out[(y + 1) * VW + x] |= 8;
    }
    const DX = [0, 1, 0, 0, -1, 0, 0, 0, 0], DY = [0, 0, 1, 0, 0, 0, 0, 0, -1];
    const loops = [];
    for (let pass = 0; pass < 2; pass++) for (let v = 0; v < out.length; v++) {
      const o = out[v];
      if (!o || (pass === 0 && (o & (o - 1)))) continue;   // first pass: start only where exactly one edge leaves
      const d0 = o & -o;
      const sx = v % VW, sy = (v / VW) | 0;
      let x = sx, y = sy, d = d0, prev = 0;
      const pts = [];
      for (let guard = 0; guard < out.length * 2; guard++) {
        out[y * VW + x] &= ~d;
        if (d !== prev) pts.push({ x, y });
        prev = d;
        x += DX[d]; y += DY[d];
        if (x === sx && y === sy) break;
        const n = out[y * VW + x];
        const right = d === 8 ? 1 : d << 1, left = d === 1 ? 8 : d >> 1;
        d = n & right ? right : n & d ? d : n & left ? left : 0;
        if (!d) break;
      }
      if (prev === d0 && pts.length > 1) pts.shift();  // start point sat mid-edge
      if (pts.length >= 3) loops.push(pts);
      if (out[v]) v--;                              // more edges leave this vertex: look again
    }
    return loops;
  }

  // Douglas-Peucker on a closed loop
  function simplifyClosed(pts, tol) {
    if (pts.length < 5) return pts;
    let far = 0, fd = -1;
    for (let i = 1; i < pts.length; i++) { const d = distance(pts[0], pts[i]); if (d > fd) { fd = d; far = i; } }
    const a = simplifyOpen(pts.slice(0, far + 1), tol), b = simplifyOpen(pts.slice(far).concat([pts[0]]), tol);
    return a.slice(0, -1).concat(b.slice(0, -1));
  }
  function simplifyOpen(pts, tol) {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [i0, i1] = stack.pop();
      const a = pts[i0], b = pts[i1], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      let best = -1, bd = tol;
      for (let i = i0 + 1; i < i1; i++) {
        const d = Math.abs((pts[i].x - a.x) * dy - (pts[i].y - a.y) * dx) / len;
        if (d > bd) { bd = d; best = i; }
      }
      if (best >= 0) { keep[best] = 1; stack.push([i0, best], [best, i1]); }
    }
    return pts.filter((_, i) => keep[i]);
  }

  const traceCv = document.createElement("canvas");
  const traceCtx = traceCv.getContext("2d", { willReadFrequently: true });

  // Returns the glyph's contours in canvas px, or [].
  function glyphContours(ops) {
    if (!ops.some((o) => !o.erase)) return [];
    if (run.mark === "block") {
      const G = run.grid, mask = new Uint8Array(G.cols * G.rows);
      for (const k of blockCells(ops)) mask[Math.floor(k / 1000) * G.cols + (k % 1000)] = 1;
      return traceMask(mask, G.cols, G.rows).map((l) => l.map((v) => ({ x: G.ox + v.x * G.cell, y: v.y * G.cell })));
    }
    const W = CANVAS_W * TRACE_RES, H = CANVAS_H * TRACE_RES;
    traceCv.width = W; traceCv.height = H;
    traceCtx.setTransform(TRACE_RES, 0, 0, TRACE_RES, 0, 0);
    renderInk(traceCtx, ops, "#000");
    const px = traceCtx.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H);
    for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3] >= 128 ? 1 : 0;
    return traceMask(mask, W, H)
      .map((l) => simplifyClosed(l, TRACE_TOL))
      .filter((l) => l.length >= 3 && Math.abs(signedArea(l)) >= 6)
      .map((l) => l.map((v) => ({ x: v.x / TRACE_RES, y: v.y / TRACE_RES })));
  }

  function buildGlyph(ops) {
    const path = new opentype.Path();
    const contours = glyphContours(ops);
    const block = run.mark === "block";
    if (!contours.length) return { path, advanceWidth: block ? 500 : 300 };
    let minX = Infinity, maxX = -Infinity;
    for (const c of contours) for (const p of c) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
    // outlines: same side bearing wherever it was drawn. blocks: flush left, one block of space on the right
    const lsb = block ? 0 : SIDE_BEARING_UNITS / SCALE;
    const rsb = block ? run.grid.cell : SIDE_BEARING_UNITS / SCALE;
    const shift = lsb - minX;
    const f = (p) => ({ x: Math.round((p.x + shift) * SCALE), y: Math.round((BASELINE_Y - p.y) * SCALE) });
    for (const c of contours) {
      const p0 = f(c[0]);
      path.moveTo(p0.x, p0.y);
      for (let i = 1; i < c.length; i++) { const p = f(c[i]); path.lineTo(p.x, p.y); }
      path.close();
    }
    const advanceWidth = Math.max(Math.round((maxX - minX + lsb + rsb) * SCALE), block ? 0 : 150);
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
      const { path, advanceWidth } = buildGlyph((run.glyphs[ch] || { ops: [] }).ops);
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
