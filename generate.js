"use strict";
/**
 * cat-night-shift-cashier
 *
 * Pure Node, zero dependencies. Draws a flat-illustration scene (an orange
 * tabby working the night shift as a convenience-store cashier) with shape
 * primitives on a supersampled RGB buffer, downsamples to 1024x1024, and
 * encodes a PNG by hand (CRC32 table + zlib deflate from node:zlib).
 *
 * Deterministic: same bytes on every run.
 */
const zlib = require("node:zlib");
const fs = require("node:fs");
const path = require("node:path");

const SIZE = 1024;
const SS = 2; // supersampling factor for smooth edges
const W = SIZE * SS;
const H = SIZE * SS;

/* ---------------- framebuffer + shape primitives ---------------- */

const buf = new Uint8Array(W * H * 3);

function hex(c) {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}

function px(x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  if (a === undefined || a >= 1) {
    buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2];
  } else if (a > 0) {
    buf[i] += (rgb[0] - buf[i]) * a;
    buf[i + 1] += (rgb[1] - buf[i + 1]) * a;
    buf[i + 2] += (rgb[2] - buf[i + 2]) * a;
  }
}

// All drawing helpers take logical 1024-space coordinates.
function rect(x, y, w, h, color, a) {
  const rgb = hex(color);
  const x0 = Math.round(x * SS), y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS), y1 = Math.round((y + h) * SS);
  for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) px(xx, yy, rgb, a);
}

function rrect(x, y, w, h, r, color, a) {
  const rgb = hex(color);
  const x0 = Math.floor(x * SS), y0 = Math.floor(y * SS);
  const x1 = Math.ceil((x + w) * SS), y1 = Math.ceil((y + h) * SS);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const lx = xx / SS, ly = yy / SS;
      const cx = Math.max(x + r, Math.min(lx, x + w - r));
      const cy = Math.max(y + r, Math.min(ly, y + h - r));
      if ((lx - cx) ** 2 + (ly - cy) ** 2 <= r * r) px(xx, yy, rgb, a);
    }
  }
}

function ellipse(cx, cy, rx, ry, color, a) {
  const rgb = hex(color);
  const x0 = Math.floor((cx - rx) * SS), x1 = Math.ceil((cx + rx) * SS);
  const y0 = Math.floor((cy - ry) * SS), y1 = Math.ceil((cy + ry) * SS);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const dx = (xx / SS - cx) / rx, dy = (yy / SS - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(xx, yy, rgb, a);
    }
  }
}

function circle(cx, cy, r, color, a) {
  ellipse(cx, cy, r, r, color, a);
}

function ring(cx, cy, r, width, color, a) {
  const rgb = hex(color);
  const outer = r + width / 2, inner = r - width / 2;
  const x0 = Math.floor((cx - outer) * SS), x1 = Math.ceil((cx + outer) * SS);
  const y0 = Math.floor((cy - outer) * SS), y1 = Math.ceil((cy + outer) * SS);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const d = Math.hypot(xx / SS - cx, yy / SS - cy);
      if (d <= outer && d >= inner) px(xx, yy, rgb, a);
    }
  }
}

function poly(points, color, a) {
  const rgb = hex(color);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const x0 = Math.floor(minX * SS), x1 = Math.ceil(maxX * SS);
  const y0 = Math.floor(minY * SS), y1 = Math.ceil(maxY * SS);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const lx = xx / SS, ly = yy / SS;
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i], [xj, yj] = points[j];
        if (yi > ly !== yj > ly && lx < ((xj - xi) * (ly - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      if (inside) px(xx, yy, rgb, a);
    }
  }
}

function line(x1, y1, x2, y2, width, color, a) {
  const rgb = hex(color);
  const r = width / 2;
  const bx0 = Math.floor((Math.min(x1, x2) - r) * SS), bx1 = Math.ceil((Math.max(x1, x2) + r) * SS);
  const by0 = Math.floor((Math.min(y1, y2) - r) * SS), by1 = Math.ceil((Math.max(y1, y2) + r) * SS);
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  for (let yy = by0; yy < by1; yy++) {
    for (let xx = bx0; xx < bx1; xx++) {
      const lx = xx / SS, ly = yy / SS;
      let t = ((lx - x1) * dx + (ly - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(lx - (x1 + t * dx), ly - (y1 + t * dy)) <= r) px(xx, yy, rgb, a);
    }
  }
}

// Smooth thick curve through points (Catmull-Rom spline).
function curve(points, width, color, a) {
  const p = [points[0], ...points, points[points.length - 1]];
  let prev = null;
  for (let i = 1; i < p.length - 2; i++) {
    const [x0, y0] = p[i - 1], [x1, y1] = p[i], [x2, y2] = p[i + 1], [x3, y3] = p[i + 2];
    const steps = 28;
    for (let sIdx = 0; sIdx <= steps; sIdx++) {
      const t = sIdx / steps, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * (2 * x1 + (-x0 + x2) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t2 + (-x0 + 3 * x1 - 3 * x2 + x3) * t3);
      const y = 0.5 * (2 * y1 + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (-y0 + 3 * y1 - 3 * y2 + y3) * t3);
      if (prev) line(prev[0], prev[1], x, y, width, color, a);
      prev = [x, y];
    }
  }
}

// Gentle arc (parabola through endpoints with a sagging midpoint).
function arc(x1, y1, x2, y2, sag, width, color, a) {
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t + sag * 4 * t * (1 - t)]);
  }
  curve(pts, width, color, a);
}

// Deterministic pseudo-random generator (mulberry32).
function rng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- palette ---------------- */

const C = {
  wallTop: "#182747", wallBot: "#2b3f6b",
  shelfBack: "#33497a", shelfBoard: "#a06a3f", shelfEdge: "#7c4f2a",
  counterFront: "#14616e", counterPanel: "#0f4f5a", counterTop: "#f2d8a7",
  counterEdge: "#d9b87c",
  cat: "#f29a3c", catDark: "#d97c26", catStripe: "#c2611a", catCream: "#ffe3ba",
  pink: "#ff9db0", blush: "#ff8f7a", ink: "#2b2438",
  apron: "#1f8a8c", apronDark: "#166b6d", shirt: "#fdf3dd",
  register: "#39415c", registerDark: "#2a3049", screen: "#b8f1d4",
  scanner: "#2a3049", scanRed: "#ff4757",
  wood: "#8a5a3b", lamp: "#ffb84d", glow: "#ffd98a",
  white: "#fffaf0", moon: "#ffe9a8", sky: "#0d1730",
};
const SNACK = ["#ff5d73", "#ffb84d", "#4ecdc4", "#ffe66d", "#7c6ff0", "#ff8fab",
  "#5cc8ff", "#95d95e", "#ff7b54", "#f9c6d3", "#3ec1d3", "#ffd166"];

/* ---------------- scene pieces ---------------- */

function background() {
  const top = hex(C.wallTop), bot = hex(C.wallBot);
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const rgb = [
      Math.round(top[0] + (bot[0] - top[0]) * t),
      Math.round(top[1] + (bot[1] - top[1]) * t),
      Math.round(top[2] + (bot[2] - top[2]) * t),
    ];
    for (let x = 0; x < W; x++) px(x, y, rgb);
  }
  // subtle wall dots (wallpaper)
  for (let gy = 30; gy < 240; gy += 44) {
    for (let gx = 30; gx < 1024; gx += 44) {
      circle(gx + ((gy / 44) % 2) * 22, gy, 3, "#ffffff", 0.05);
    }
  }
}

function clock() {
  const cx = 148, cy = 128;
  circle(cx, cy, 74, C.wood);
  circle(cx, cy, 64, C.white);
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    circle(cx + Math.sin(ang) * 52, cy - Math.cos(ang) * 52, i % 3 === 0 ? 5 : 3, C.ink);
  }
  // 3:00 — deep night shift
  line(cx, cy, cx, cy - 44, 8, C.ink);        // minute hand up
  line(cx, cy, cx + 36, cy, 10, C.ink);       // hour hand on 3
  circle(cx, cy, 7, C.scanRed);
}

function windowMoon() {
  const x = 772, y = 52, w = 196, h = 196;
  rrect(x - 10, y - 10, w + 20, h + 20, 18, C.wood);
  rrect(x, y, w, h, 12, C.sky);
  const rand = rng(42);
  for (let i = 0; i < 26; i++) {
    circle(x + 14 + rand() * (w - 28), y + 14 + rand() * (h - 28), 2 + rand() * 2.4, "#ffffff", 0.85);
  }
  // crescent moon
  circle(x + 128, y + 66, 38, C.moon);
  circle(x + 150, y + 52, 34, C.sky);
  // distant rooftops
  poly([[x, y + h], [x, y + 150], [x + 52, y + 150], [x + 52, y + 128],
        [x + 108, y + 128], [x + 108, y + 158], [x + 152, y + 158],
        [x + 152, y + 138], [x + w, y + 138], [x + w, y + h]], "#1c2c52");
  rect(x + w / 2 - 4, y, 8, h, C.wood);
  rect(x, y + h / 2 - 4, w, 8, C.wood);
  // tiny lit windows
  rect(x + 66, y + 142, 10, 12, C.lamp);
  rect(x + 164, y + 152, 10, 12, C.lamp);
}

function lamp() {
  line(512, 0, 512, 66, 6, C.ink);
  poly([[452, 118], [572, 118], [540, 62], [484, 62]], C.lamp);
  poly([[452, 118], [572, 118], [564, 104], [460, 104]], "#e89b35");
  circle(512, 122, 17, "#fff3c4");
  // warm cone of light over the counter
  poly([[470, 128], [554, 128], [760, 720], [264, 720]], C.glow, 0.10);
  ellipse(512, 520, 430, 330, C.glow, 0.07);
}

function snackRow(rand, x0, x1, baseY, maxH) {
  let x = x0;
  while (x < x1 - 30) {
    const kind = rand();
    const color = SNACK[Math.floor(rand() * SNACK.length)];
    const accent = SNACK[Math.floor(rand() * SNACK.length)];
    if (kind < 0.55) {
      // box
      const w = 40 + rand() * 30, h = maxH * (0.72 + rand() * 0.28);
      rrect(x, baseY - h, w, h, 5, color);
      rect(x, baseY - h, w, 12, accent);
      circle(x + w / 2, baseY - h / 2 + 4, Math.min(w, h) * 0.2, C.white, 0.9);
      circle(x + w / 2, baseY - h / 2 + 4, Math.min(w, h) * 0.11, accent);
      x += w + 8;
    } else if (kind < 0.82) {
      // can / jar
      const w = 30 + rand() * 12, h = maxH * (0.55 + rand() * 0.3);
      rrect(x, baseY - h, w, h, 7, color);
      rect(x + 3, baseY - h - 7, w - 6, 9, "#cfd6e4");
      rect(x, baseY - h * 0.62, w, h * 0.3, C.white, 0.85);
      circle(x + w / 2, baseY - h * 0.47, w * 0.16, accent);
      x += w + 8;
    } else {
      // bottle
      const w = 30 + rand() * 10, h = maxH * (0.8 + rand() * 0.2);
      rrect(x, baseY - h * 0.72, w, h * 0.72, 9, color);
      poly([[x + 4, baseY - h * 0.72], [x + w - 4, baseY - h * 0.72],
            [x + w / 2 + 7, baseY - h + 12], [x + w / 2 - 7, baseY - h + 12]], color);
      rect(x + w / 2 - 8, baseY - h, 16, 14, accent);
      circle(x + w / 2, baseY - h * 0.38, w * 0.2, C.white, 0.9);
      x += w + 9;
    }
  }
}

function shelves() {
  rrect(44, 238, 936, 336, 16, C.shelfBack);
  rrect(44, 238, 936, 336, 16, "#ffffff", 0.04);
  const rand = rng(20261222);
  const rows = [
    { base: 342, maxH: 88, x0: 70, x1: 954 },
    { base: 452, maxH: 92, x0: 70, x1: 954 },
    { base: 562, maxH: 92, x0: 70, x1: 330 },
    { base: 562, maxH: 92, x0: 694, x1: 954 },
  ];
  for (const row of rows) {
    snackRow(rand, row.x0, row.x1, row.base, row.maxH);
    // board
    const bx = row.x1 - row.x0 > 500 ? 58 : row.x0 - 12;
    const bw = row.x1 - row.x0 > 500 ? 908 : row.x1 - row.x0 + 24;
    rrect(bx, row.base, bw, 16, 6, C.shelfBoard);
    rect(bx, row.base + 11, bw, 5, C.shelfEdge);
  }
  // price-tag dots along the top board (tiny shapes only, no lettering)
  for (let x = 96; x < 940; x += 84) {
    rrect(x, 346, 30, 12, 4, "#ffe66d");
  }
}

function tail() {
  // draped over the counter front on the right, tip curling up
  const pts = [[852, 724], [892, 796], [884, 886], [822, 934], [772, 916]];
  curve(pts, 46, C.cat);
  line(868, 806, 912, 824, 14, C.catStripe);
  line(862, 884, 900, 862, 14, C.catStripe);
  circle(772, 916, 24, C.catCream);
}

function catBody() {
  // torso (shirt) peeking above the counter
  ellipse(512, 706, 158, 122, C.shirt);
  // apron
  poly([[424, 598], [600, 598], [636, 760], [388, 760]], C.apron);
  poly([[424, 598], [600, 598], [608, 634], [416, 634]], C.apronDark);
  // apron straps
  line(448, 604, 472, 562, 17, C.apronDark);
  line(576, 604, 552, 562, 17, C.apronDark);
  // pocket
  rrect(452, 640, 84, 44, 10, C.apronDark);
  rrect(452, 640, 84, 13, 6, C.apron);
  // name tag: little card + dot + two tiny lines (no lettering)
  rrect(550, 600, 66, 40, 8, C.white);
  circle(568, 620, 9, C.pink);
  line(584, 612, 606, 612, 6, "#9fb3c8");
  line(584, 626, 600, 626, 6, "#c3d2e2");
  // collar bow
  poly([[498, 622], [466, 606], [466, 638]], C.scanRed);
  poly([[498, 622], [530, 606], [530, 638]], C.scanRed);
  circle(498, 622, 10, "#d93647");
}

function catHead() {
  const cx = 512, cy = 468;
  // ears
  poly([[392, 398], [368, 272], [478, 336]], C.cat);
  poly([[632, 398], [656, 272], [546, 336]], C.cat);
  poly([[402, 378], [390, 308], [452, 344]], C.pink);
  poly([[622, 378], [634, 308], [572, 344]], C.pink);
  // head
  ellipse(cx, cy, 176, 144, C.cat);
  // forehead stripes
  line(cx - 52, cy - 128, cx - 44, cy - 90, 17, C.catStripe);
  line(cx, cy - 140, cx, cy - 96, 18, C.catStripe);
  line(cx + 52, cy - 128, cx + 44, cy - 90, 17, C.catStripe);
  // cheek stripes
  line(cx - 168, cy - 6, cx - 126, cy + 4, 14, C.catStripe);
  line(cx - 162, cy + 38, cx - 124, cy + 42, 14, C.catStripe);
  line(cx + 168, cy - 6, cx + 126, cy + 4, 14, C.catStripe);
  line(cx + 162, cy + 38, cx + 124, cy + 42, 14, C.catStripe);
  // muzzle
  ellipse(cx, cy + 74, 96, 64, C.catCream);
  // sleepy closed eyes (gentle downward arcs) + droopy brows
  arc(cx - 112, cy - 16, cx - 50, cy - 16, 17, 11, C.ink);
  arc(cx + 50, cy - 16, cx + 112, cy - 16, 17, 11, C.ink);
  arc(cx - 112, cy - 52, cx - 56, cy - 56, 6, 9, C.catStripe);
  arc(cx + 56, cy - 56, cx + 112, cy - 52, 6, 9, C.catStripe);
  // blush
  ellipse(cx - 122, cy + 52, 30, 17, C.blush, 0.55);
  ellipse(cx + 122, cy + 52, 30, 17, C.blush, 0.55);
  // nose + tiny yawn
  poly([[cx - 17, cy + 40], [cx + 17, cy + 40], [cx, cy + 60]], "#ff7d95");
  ellipse(cx, cy + 94, 24, 30, "#8c3b4a");
  ellipse(cx, cy + 108, 16, 14, C.pink);
  // whiskers
  line(cx - 100, cy + 50, cx - 178, cy + 36, 5, "#ffffff", 0.6);
  line(cx - 102, cy + 72, cx - 180, cy + 76, 5, "#ffffff", 0.6);
  line(cx + 100, cy + 50, cx + 178, cy + 36, 5, "#ffffff", 0.6);
  line(cx + 102, cy + 72, cx + 180, cy + 76, 5, "#ffffff", 0.6);
}

function counter() {
  rect(0, 716, 1024, 308, C.counterFront);
  // front panels
  for (let x = 64; x < 1024; x += 160) {
    rrect(x, 756, 118, 218, 14, C.counterPanel);
    rrect(x, 756, 118, 218, 14, "#ffffff", 0.03);
  }
  // paw-print emblem on the front
  const px0 = 512, py0 = 872;
  ellipse(px0, py0 + 26, 44, 34, C.counterTop, 0.92);
  circle(px0 - 58, py0 - 14, 17, C.counterTop, 0.92);
  circle(px0 - 21, py0 - 34, 18, C.counterTop, 0.92);
  circle(px0 + 21, py0 - 34, 18, C.counterTop, 0.92);
  circle(px0 + 58, py0 - 14, 17, C.counterTop, 0.92);
  // counter top slab
  rrect(-16, 684, 1056, 44, 16, C.counterTop);
  rect(0, 716, 1024, 12, C.counterEdge);
  ellipse(512, 706, 470, 20, "#ffffff", 0.18);
}

function register() {
  // screen
  rrect(128, 462, 196, 146, 16, C.registerDark);
  rrect(144, 478, 164, 104, 10, C.screen);
  // simple shapes on screen: rows of bars + a total dot (no numbers)
  const bars = [92, 64, 110, 52];
  bars.forEach((w, i) => {
    rrect(160, 494 + i * 20, w, 10, 5, "#3f9d74");
    circle(160 + w + 22, 499 + i * 20, 6, "#3f9d74");
  });
  // receipt paper curling out of the top
  poly([[246, 478], [284, 462], [298, 396], [262, 384], [250, 430]], C.white);
  line(262, 452, 286, 442, 5, "#c3d2e2");
  line(264, 428, 288, 418, 5, "#c3d2e2");
  line(266, 404, 290, 396, 5, "#c3d2e2");
  // stand + base with keypad dots
  poly([[196, 608], [256, 608], [276, 648], [176, 648]], C.register);
  rrect(104, 640, 244, 58, 14, C.register);
  rrect(104, 640, 244, 18, 9, "#4a5478");
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 6; c++) {
      rrect(122 + c * 36, 664 + r * 16, 24, 10, 4, r === 0 && c === 5 ? "#7be0a3" : "#8fa0c4");
    }
  }
  // card reader nub
  rrect(330, 606, 34, 84, 10, C.registerDark);
  circle(347, 626, 8, "#7be0a3");
}

function coffee() {
  const x = 924, y = 606;
  // steam
  curve([[x + 16, y - 16], [x + 6, y - 38], [x + 18, y - 58]], 7, "#ffffff", 0.55);
  curve([[x + 40, y - 16], [x + 30, y - 38], [x + 42, y - 58]], 7, "#ffffff", 0.55);
  poly([[x, y], [x + 58, y], [x + 50, y + 78], [x + 8, y + 78]], C.white);
  rect(x - 3, y - 12, 64, 16, "#e8b04b");
  rect(x + 4, y + 26, 50, 26, "#ff8fab");
  circle(x + 29, y + 39, 9, C.white);
}

function scannerAndItem() {
  // snack carton being scanned
  const bx = 806, by = 556;
  poly([[bx, by + 26], [bx + 34, by], [bx + 96, by + 26], [bx + 96, by + 128], [bx, by + 128]], "#ff5d73");
  poly([[bx + 34, by], [bx + 96, by + 26], [bx + 62, by + 26]], "#e04a5f");
  circle(bx + 48, by + 74, 26, C.white);
  circle(bx + 48, by + 74, 15, "#ffb84d");
  rect(bx + 14, by + 108, 68, 10, "#ffe66d");
  // scanner base on the counter
  rrect(692, 668, 216, 40, 14, C.scanner);
  rrect(692, 668, 216, 14, 7, "#454f73");
  ellipse(800, 688, 76, 13, "#57628c");
  // red scan beam + glow line
  ellipse(800, 684, 84, 16, C.scanRed, 0.35);
  line(742, 686, 858, 686, 7, C.scanRed);
  circle(884, 682, 7, "#7be0a3");
}

function paws() {
  // right arm reaching to the scanner, paw resting on its edge
  curve([[612, 652], [672, 676], [726, 688]], 54, C.cat);
  line(648, 664, 640, 694, 13, C.catStripe);
  ellipse(742, 692, 42, 26, C.cat);
  ellipse(742, 700, 26, 15, C.catCream);
  line(724, 678, 722, 694, 6, C.catStripe);
  line(746, 676, 746, 692, 6, C.catStripe);
  line(768, 678, 770, 694, 6, C.catStripe);
  // left paw resting on the counter
  curve([[420, 656], [386, 682], [372, 696]], 50, C.cat);
  ellipse(366, 702, 40, 24, C.cat);
  ellipse(366, 710, 24, 13, C.catCream);
  line(350, 690, 348, 704, 6, C.catStripe);
  line(372, 688, 372, 702, 6, C.catStripe);
}

function draw() {
  background();
  windowMoon();
  clock();
  shelves();
  lamp();
  catBody();
  catHead();
  counter();
  tail();
  register();
  coffee();
  scannerAndItem();
  paws();
  // soft warm vignette corners
  ellipse(512, 470, 620, 520, C.glow, 0.05);
}

/* ---------------- PNG encoder (hand-written) ---------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG() {
  // downsample SSxSS blocks -> 1024x1024, prefix each row with filter byte 0
  const raw = Buffer.alloc(SIZE * (1 + SIZE * 3));
  let o = 0;
  for (let y = 0; y < SIZE; y++) {
    raw[o++] = 0;
    for (let x = 0; x < SIZE; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            sum += buf[((y * SS + dy) * W + (x * SS + dx)) * 3 + ch];
          }
        }
        raw[o++] = Math.round(sum / (SS * SS));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function render() {
  draw();
  return encodePNG();
}

module.exports = { render };

if (require.main === module) {
  const out = path.join(__dirname, "entry.png");
  const png = render();
  fs.writeFileSync(out, png);
  console.log(`wrote ${out} (${png.length} bytes)`);
}
