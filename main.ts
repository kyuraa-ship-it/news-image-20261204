// The World Today — Friday 4 December 2026, on one page.
// A deterministic front-page renderer: hand-rolled rasterizer + stroke font,
// supersampled 2x, encoded as PNG with node:zlib. No network, no randomness,
// no clock: the same bytes come out on every run.

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------- canvas
const SS = 2; // supersample factor
const W = 1024, H = 1024;
const RW = W * SS, RH = H * SS;
const px = new Uint8ClampedArray(RW * RH * 4);

type RGBA = [number, number, number, number];
const PAPER: RGBA = [245, 239, 224, 255];
const INK: RGBA = [20, 26, 46, 255];
const RED: RGBA = [179, 57, 43, 255];
const AMBER: RGBA = [217, 142, 43, 255];
const TEAL: RGBA = [31, 111, 107, 255];
const SLATE: RGBA = [74, 85, 104, 255];
const CREAM: RGBA = [250, 246, 233, 255];
const GOLD: RGBA = [178, 138, 44, 255];
const NAVY2: RGBA = [32, 42, 72, 255];

function blend(x: number, y: number, c: RGBA): void {
  if (x < 0 || y < 0 || x >= RW || y >= RH) return;
  const i = (y * RW + x) * 4;
  const a = c[3] / 255;
  px[i] = px[i] * (1 - a) + c[0] * a;
  px[i + 1] = px[i + 1] * (1 - a) + c[1] * a;
  px[i + 2] = px[i + 2] * (1 - a) + c[2] * a;
  px[i + 3] = 255;
}

function fillAll(c: RGBA): void {
  for (let i = 0; i < px.length; i += 4) {
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  }
}

// All drawing below is in 1024-space; helpers scale by SS.
function rect(x: number, y: number, w: number, h: number, c: RGBA): void {
  const x0 = Math.round(x * SS), y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS), y1 = Math.round((y + h) * SS);
  for (let yy = y0; yy < y1; yy++)
    for (let xx = x0; xx < x1; xx++) blend(xx, yy, c);
}

function disc(cx: number, cy: number, r: number, c: RGBA): void {
  const R = r * SS, X = cx * SS, Y = cy * SS;
  const x0 = Math.floor(X - R), x1 = Math.ceil(X + R);
  const y0 = Math.floor(Y - R), y1 = Math.ceil(Y + R);
  for (let yy = y0; yy <= y1; yy++)
    for (let xx = x0; xx <= x1; xx++) {
      const dx = xx - X, dy = yy - Y;
      if (dx * dx + dy * dy <= R * R) blend(xx, yy, c);
    }
}

function ring(cx: number, cy: number, r: number, wdt: number, c: RGBA): void {
  const steps = Math.max(24, Math.floor(r * 6));
  for (let s = 0; s <= steps; s++) {
    const t = (s / steps) * Math.PI * 2;
    disc(cx + Math.cos(t) * r, cy + Math.sin(t) * r, wdt / 2, c);
  }
}

function line(x0: number, y0: number, x1: number, y1: number, wdt: number, c: RGBA): void {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len * SS * 2));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    disc(x0 + dx * t, y0 + dy * t, wdt / 2, c);
  }
}

function poly(pts: [number, number][], wdt: number, c: RGBA, close = false): void {
  for (let i = 0; i + 1 < pts.length; i++)
    line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wdt, c);
  if (close && pts.length > 2)
    line(pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1], wdt, c);
}

function fillPoly(pts: [number, number][], c: RGBA): void {
  // scanline fill in render space
  const P = pts.map(([x, y]) => [x * SS, y * SS] as [number, number]);
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of P) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < P.length; i++) {
      const [ax, ay] = P[i], [bx, by] = P[(i + 1) % P.length];
      if ((ay <= y && by > y) || (by <= y && ay > y))
        xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) blend(x, y, c);
  }
}

function star(cx: number, cy: number, r: number, c: RGBA): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * 0.45;
    const t = (i / 10) * Math.PI * 2 - Math.PI / 2;
    pts.push([cx + Math.cos(t) * rr, cy + Math.sin(t) * rr]);
  }
  fillPoly(pts, c);
}

// ---------------------------------------------------------------- font
// Stroke glyphs on a 6 x 10 grid (baseline y=10, descenders to 13).
// Format: polylines separated by ';', points "x,y" separated by spaces.
// A lone point draws a dot. Widths override the default advance.
const GLYPH: Record<string, string> = {
  A: "0,10 3,0 6,10;1.4,6.8 4.6,6.8",
  B: "0,0 0,10;0,0 3.6,0 4.8,1.6 4.8,3.4 3.6,5 0,5;3.6,5 5,6.4 5,8.4 3.6,10 0,10",
  C: "5.6,2.2 4.2,0.4 2,0.2 0.4,2 0.4,8 2,9.8 4.2,9.6 5.6,7.8",
  D: "0,0 0,10;0,0 3.2,0 5.2,2.4 5.2,7.6 3.2,10 0,10",
  E: "5.4,0 0,0 0,10 5.4,10;0,5 4.4,5",
  F: "5.4,0 0,0 0,10;0,5 4.2,5",
  G: "5.6,2.2 4.2,0.4 2,0.2 0.4,2 0.4,8 2,9.8 4.6,9.6 5.8,7.6 5.8,5.6 3.4,5.6",
  H: "0,0 0,10;6,0 6,10;0,5 6,5",
  I: "3,0 3,10;1.2,0 4.8,0;1.2,10 4.8,10",
  J: "5.4,0 5.4,7.6 4,9.8 1.8,9.8 0.4,8.2;3.4,0 6.2,0",
  K: "0,0 0,10;5.6,0 0.6,5.4;2,4.2 5.8,10",
  L: "0,0 0,10 5.4,10",
  M: "0,10 0,0 3,5.4 6,0 6,10",
  N: "0,10 0,0 6,10 6,0",
  O: "2,0.2 4,0.2 5.8,2 5.8,8 4,9.8 2,9.8 0.2,8 0.2,2 2,0.2",
  P: "0,10 0,0 3.8,0 5.2,1.8 5.2,3.8 3.8,5.4 0,5.4",
  Q: "2,0.2 4,0.2 5.8,2 5.8,8 4,9.8 2,9.8 0.2,8 0.2,2 2,0.2;3.8,7.4 6.2,10.4",
  R: "0,10 0,0 3.8,0 5.2,1.8 5.2,3.8 3.8,5.4 0,5.4;3.4,5.4 5.8,10",
  S: "5.4,1.8 4,0.3 1.8,0.3 0.5,2 0.7,4 2.6,5.2 4.4,6 5.4,7.4 5.2,9 3.6,9.8 1.4,9.6 0.4,8.2",
  T: "0,0 6,0;3,0 3,10",
  U: "0.2,0 0.2,7.4 1.6,9.7 4.4,9.7 5.8,7.4 5.8,0",
  V: "0,0 3,10 6,0",
  W: "0,0 1.4,10 3,4.6 4.6,10 6,0",
  X: "0,0 6,10;6,0 0,10",
  Y: "0,0 3,4.6 6,0;3,4.6 3,10",
  Z: "0,0 6,0 0,10 6,10",
  a: "5.2,6.8 4,3.7 1.8,3.7 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.2,8.6;5.2,3.6 5.2,10",
  b: "0.4,0 0.4,10;0.4,8.8 1.8,9.9 4,9.9 5.4,8.4 5.4,5.4 4,3.8 1.8,3.8 0.4,5",
  c: "5.2,5 4,3.8 1.8,3.8 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.2,8.8",
  d: "5.2,0 5.2,10;5.2,8.8 3.8,9.9 1.6,9.9 0.3,8.4 0.3,5.4 1.6,3.8 3.8,3.8 5.2,5",
  e: "0.4,6.6 5.4,6.6 5.2,4.8 3.8,3.7 1.8,3.8 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.4,8.8",
  f: "5.4,0.6 3.6,0 2,1.2 2,10;0.6,4.6 4.4,4.6",
  g: "5.2,6.8 4,3.7 1.8,3.7 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.2,8.6;5.2,3.6 5.2,11.4 4,13 1.6,12.8 0.6,11.8",
  h: "0.4,0 0.4,10;0.4,5.4 1.8,3.8 4,3.8 5.4,5.2 5.4,10",
  i: "1.7,3.6 1.7,10;1.7,1.3",
  j: "3.4,3.6 3.4,11.2 2.1,12.9 0.4,12.7 0,11.6;3.4,1.3",
  k: "0.4,0 0.4,10;5.2,3.6 0.8,7;2.2,5.8 5.4,10",
  l: "1.7,0 1.7,10",
  m: "0.3,10 0.3,3.6;0.3,5.2 1.4,3.8 2.8,3.9 3.4,5.4 3.4,10;3.4,5.2 4.5,3.8 5.7,4 6,5.4 6,10",
  n: "0.3,10 0.3,3.6;0.3,5.4 1.8,3.8 4,3.8 5.4,5.2 5.4,10",
  o: "1.8,3.8 4,3.8 5.4,5.4 5.4,8.4 4,9.9 1.8,9.9 0.4,8.4 0.4,5.4 1.8,3.8",
  p: "0.4,13 0.4,3.6;0.4,5 1.8,3.8 4,3.8 5.4,5.4 5.4,8.4 4,9.9 1.8,9.9 0.4,8.8",
  q: "5.2,13 5.2,3.6;5.2,5 3.8,3.8 1.6,3.8 0.3,5.4 0.3,8.4 1.6,9.9 3.8,9.9 5.2,8.8;5.2,11.8 6.1,13",
  r: "0.4,10 0.4,3.6;0.4,5.4 1.8,3.8 3.8,3.8 5.2,4.8",
  s: "5,4.8 3.8,3.7 1.6,3.8 0.5,5.2 0.8,6.8 2.6,7.6 4.2,8.2 5,9.2 4,10 1.6,9.9 0.4,9",
  t: "2.8,1.2 2.8,8.8 3.8,10 5.2,9.8;0.8,4.4 4.8,4.4",
  u: "0.4,3.6 0.4,8.4 1.8,9.9 4,9.9 5.4,8.6;5.4,3.6 5.4,10",
  v: "0.2,3.6 2.9,10 5.6,3.6",
  w: "0,3.6 1.3,10 2.9,5.6 4.5,10 5.8,3.6",
  x: "0.4,3.6 5.4,10;5.4,3.6 0.4,10",
  y: "0.2,3.6 2.9,8.6 5.6,3.6;2.9,8.6 2.2,12 0.8,12.9",
  z: "0.4,3.6 5.4,3.6 0.4,10 5.4,10",
  "0": "2,0.2 4,0.2 5.4,2 5.4,8 4,9.8 2,9.8 0.6,8 0.6,2 2,0.2",
  "1": "1.6,2 3.4,0 3.4,10;1.4,10 5.4,10",
  "2": "0.8,2.2 2.2,0.3 4.2,0.3 5.4,1.8 5.2,4 0.6,10 5.6,10",
  "3": "0.8,1.6 2.4,0.3 4.2,0.4 5.2,2 4.4,4.2 2.8,4.8;2.8,4.8 4.6,5.4 5.4,7.2 4.8,9.2 3,9.9 1.2,9.6 0.6,8.4",
  "4": "4.2,10 4.2,0 0.4,7.2 5.8,7.2",
  "5": "5.4,0.2 1,0.2 0.8,4.6 2.6,3.8 4.6,4.4 5.4,6.6 4.6,9.2 2.6,9.9 0.8,9 0.6,7.8",
  "6": "5,1.6 3.4,0.3 1.6,1.4 0.6,4.6 0.6,8 2,9.8 4.2,9.8 5.4,8.2 5.2,6 3.8,4.8 1.8,5 0.6,6.4",
  "7": "0.4,0.2 5.6,0.2 2.6,10",
  "8": "2,0.3 4,0.3 5,1.8 4.6,4 3,5 1.4,4 1,1.8 2,0.3;3,5 4.8,6 5.4,8 4.4,9.8 1.6,9.8 0.6,8 1.2,6 3,5",
  "9": "1,8.4 2.6,9.7 4.4,8.6 5.4,5.4 5.4,2 4,0.2 1.8,0.2 0.6,1.8 0.8,4 2.2,5.2 4.2,5 5.4,3.6",
  ".": "2.8,9.6",
  ",": "3,9.4 2.2,11.4",
  ":": "2.8,4;2.8,9.4",
  ";": "2.8,4;3,9.2 2.2,11.2",
  "'": "3.2,0.4 2.6,2.6",
  '"': "1.8,0.4 1.3,2.6;4.4,0.4 3.9,2.6",
  "!": "2.9,0.4 2.9,6.8;2.9,9.6",
  "?": "1,1.8 2.2,0.3 4.2,0.4 5.2,2 4.6,3.8 3,5 3,6.6;3,9.6",
  "%": "0.6,9.8 5.4,0.2;1.6,1 2.6,2.2 1.6,3.4 0.6,2.2 1.6,1;4.4,6.6 5.4,7.8 4.4,9 3.4,7.8 4.4,6.6",
  $: "5.4,1.8 4,0.3 1.8,0.3 0.5,2 0.7,4 2.6,5.2 4.4,6 5.4,7.4 5.2,9 3.6,9.8 1.4,9.6 0.4,8.2;3,-0.6 3,10.6",
  "€": "5.4,2 4,0.4 1.8,0.4 0.4,2.2 0.4,7.8 1.8,9.7 4,9.7 5.4,8;0.2,4 3.8,4;0.2,6.2 3.8,6.2",
  "·": "2.9,5",
  "—": "0,5.2 6,5.2",
  "–": "0.6,5.2 5.4,5.2",
  "-": "1,5.2 5,5.2",
  "−": "0.8,5.2 5.2,5.2",
  "(": "4.4,0.4 2.4,2 1.6,5 2.4,8 4.4,9.8",
  ")": "1.6,0.4 3.6,2 4.4,5 3.6,8 1.6,9.8",
  "/": "5.4,0 0.6,10",
  "+": "3,2.4 3,7.8;0.4,5.1 5.6,5.1",
  "&": "5.2,9.8 1,5.4 1.4,2.2 3,0.6 4.4,1.4 4.2,3.4 0.8,7.6 2,9.6 4,9.4 5.6,7.8",
  "*": "3,1 3,9;0.6,3 5.4,7;5.4,3 0.6,7",
  "á": "5.2,6.8 4,3.7 1.8,3.7 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.2,8.6;5.2,3.6 5.2,10;2.2,2.2 3.8,0.4",
  "í": "1.7,3.6 1.7,10;1.1,2.2 2.7,0.4",
  "é": "0.4,6.6 5.4,6.6 5.2,4.8 3.8,3.7 1.8,3.8 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.4,8.8;2.2,2.2 3.8,0.4",
  "“": "2,0.6 1.2,2.4 2.2,2.6;4.6,0.6 3.8,2.4 4.8,2.6",
  "”": "2.2,0.4 1.4,2.2 2.4,2.4;4.8,0.4 4,2.2 5,2.4",
};
const ADV: Record<string, number> = {
  " ": 3.2, i: 3.2, l: 3.2, j: 3.4, ".": 3.4, ",": 3.4, "'": 3.2, ":": 3.4,
  ";": 3.4, "!": 3.4, m: 7.4, w: 7.2, W: 7.4, M: 7.4, "·": 3.4, "—": 7,
  r: 5.6, f: 4.8, t: 5.4, I: 5.6, "−": 6, "-": 5.6,
};
const adv = (ch: string): number => ADV[ch] ?? 6.5;

interface TextOpts { size: number; color: RGBA; weight?: number; tracking?: number }
function textWidth(s: string, o: TextOpts): number {
  const u = o.size / 10;
  let w = 0;
  for (const ch of s) w += adv(ch) * u + (o.tracking ?? 0);
  return w;
}

function drawText(s: string, x: number, yTop: number, o: TextOpts): void {
  const u = o.size / 10;
  const wdt = (o.weight ?? 1) * Math.max(1.1, o.size * 0.085);
  let cx = x;
  for (const ch of s) {
    const g = GLYPH[ch];
    if (g) {
      for (const seg of g.split(";")) {
        const pts = seg.trim().split(/\s+/).map((p) => {
          const [gx, gy] = p.split(",").map(Number);
          return [cx + gx * u, yTop + gy * u] as [number, number];
        });
        if (pts.length === 1) disc(pts[0][0], pts[0][1], wdt * 0.62, o.color);
        else poly(pts, wdt, o.color);
      }
    }
    cx += adv(ch) * u + (o.tracking ?? 0);
  }
}

function centerText(s: string, cx: number, yTop: number, o: TextOpts): void {
  drawText(s, cx - textWidth(s, o) / 2, yTop, o);
}

function wrap(s: string, maxW: number, o: TextOpts): string[] {
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(t, o) > maxW && cur) { lines.push(cur); cur = w; }
    else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function para(s: string, x: number, yTop: number, maxW: number, o: TextOpts, lh: number): number {
  let y = yTop;
  for (const ln of wrap(s, maxW, o)) { drawText(ln, x, y, o); y += lh; }
  return y;
}

// ---------------------------------------------------------------- page
const M = 42; // page margin
const CW = W - 2 * M; // content width

function rule(x: number, y: number, w: number, h: number, c: RGBA = INK): void {
  rect(x, y, w, h, c);
}

function kicker(s: string, x: number, y: number, c: RGBA, size = 16): void {
  drawText(s, x, y, { size, color: c, weight: 1.5, tracking: 2.2 });
}

function masthead(): void {
  fillAll(PAPER);
  rule(M, 34, CW, 5);
  rule(M, 43, CW, 1.6);
  centerText("THE WORLD TODAY", W / 2, 56, { size: 56, color: INK, weight: 1.7, tracking: 3 });
  const dy = 126;
  rule(M, dy + 12, 250, 1.6);
  rule(W - M - 250, dy + 12, 250, 1.6);
  centerText("FRIDAY 4 DECEMBER 2026", W / 2, dy, { size: 27, color: RED, weight: 1.6, tracking: 2.4 });
  centerText("The day's world news on one page", W / 2, dy + 36, { size: 16.5, color: SLATE, tracking: 0.6 });
  rule(M, dy + 62, CW, 1.6);
}

function leadStory(): void {
  const x = M, y = 208;
  kicker("UNITED STATES · ECONOMY", x, y, RED);
  drawText("JOBS ENGINE STALLS", x - 2, y + 22, { size: 62, color: INK, weight: 1.8, tracking: 0.5 });
  para("US payrolls fell by 6,000 in November, against forecasts of a 90,000 gain — yet the jobless rate dipped to 4.0%. Wage growth slowed to 3.0% a year, complicating the Federal Reserve's next move on rates.",
    x, y + 98, 496, { size: 20, color: INK, weight: 1.12 }, 27);

  // chart panel: forecast vs actual
  const px0 = 580, py0 = y + 92, pw = W - M - px0, ph = 156;
  rect(px0, py0, pw, ph, NAVY2);
  drawText("NOVEMBER PAYROLLS", px0 + 18, py0 + 13, { size: 15, color: AMBER, weight: 1.5, tracking: 1.8 });
  const bx = px0 + 18, bw = pw - 36;
  drawText("FORECAST", bx, py0 + 40, { size: 13.5, color: CREAM, tracking: 1.2 });
  rect(bx, py0 + 59, bw * 0.62, 17, SLATE);
  drawText("+90K", bx + bw * 0.62 + 10, py0 + 59, { size: 17, color: CREAM, weight: 1.5 });
  drawText("ACTUAL", bx, py0 + 87, { size: 13.5, color: CREAM, tracking: 1.2 });
  rect(bx, py0 + 106, 7, 17, RED);
  drawText("−6K", bx + 16, py0 + 104, { size: 21, color: [240, 120, 95, 255], weight: 1.7 });
  drawText("JOBLESS 4.0% · WAGES +3.0% A YEAR", bx, py0 + 132, { size: 13.5, color: CREAM, tracking: 0.8 });
  rule(M, y + 262, CW, 2.4);
}

// ------------------------------------------------------------- pictograms
function picKyiv(x: number, y: number): void {
  // apartment block, burst, drone
  rect(x + 14, y + 26, 52, 62, NAVY2);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 3; c++)
      rect(x + 22 + c * 15, y + 34 + r * 14, 8, 8, r === 1 && c === 1 ? AMBER : CREAM);
  star(x + 74, y + 30, 17, RED);
  star(x + 74, y + 30, 9, AMBER);
  poly([[x + 66, y + 12], [x + 74, y + 6], [x + 82, y + 12], [x + 74, y + 18]], 2.4, INK, true);
  line(x + 62, y + 6, x + 70, y + 10, 2.2, INK);
  line(x + 86, y + 6, x + 78, y + 10, 2.2, INK);
  rect(x + 6, y + 88, 84, 3, INK);
}

function picVenezuela(x: number, y: number): void {
  // flag stripes + sun + crowd
  rect(x + 8, y + 10, 80, 14, AMBER);
  rect(x + 8, y + 24, 80, 14, NAVY2);
  rect(x + 8, y + 38, 80, 14, RED);
  disc(x + 48, y + 31, 8, CREAM);
  star(x + 48, y + 31, 5.5, NAVY2);
  for (let i = 0; i < 6; i++) {
    const cx = x + 14 + i * 14;
    disc(cx, y + 70, 4.6, INK);
    rect(cx - 4.4, y + 75, 8.8, 13, INK);
  }
  rect(x + 6, y + 88, 84, 3, INK);
}

function picGaza(x: number, y: number): void {
  // blue helmet + dove arc
  const BLUE: RGBA = [47, 102, 178, 255];
  for (let s = 0; s <= 20; s++) {
    const t = Math.PI + (s / 20) * Math.PI;
    disc(x + 40 + Math.cos(t) * 26, y + 52 + Math.sin(t) * 26, 7.5, BLUE);
  }
  rect(x + 8, y + 50, 64, 7, BLUE);
  rect(x + 36, y + 22, 8, 14, BLUE);
  poly([[x + 66, y + 34], [x + 80, y + 24], [x + 84, y + 36], [x + 74, y + 42], [x + 86, y + 46], [x + 72, y + 50]], 2.6, TEAL);
  disc(x + 84, y + 24, 3.4, TEAL);
  rect(x + 6, y + 88, 84, 3, INK);
}

function picChip(x: number, y: number): void {
  // processor chip + magnifier
  rect(x + 22, y + 24, 44, 44, NAVY2);
  rect(x + 34, y + 36, 20, 20, AMBER);
  for (let i = 0; i < 4; i++) {
    const o = 28 + i * 11;
    rect(x + o, y + 14, 4, 10, INK);
    rect(x + o, y + 68, 4, 10, INK);
    rect(x + 12, y + o, 10, 4, INK);
    rect(x + 66, y + o, 10, 4, INK);
  }
  ring(x + 68, y + 66, 13, 3.4, RED);
  line(x + 77, y + 75, x + 88, y + 86, 4.4, RED);
}

function picClipper(x: number, y: number): void {
  // Jupiter with bands + red spot, Europa, Clipper riding its orbit arc
  const cx = x + 58, cy = y + 56;
  for (let s = 0; s <= 18; s++) {
    const t = -2.95 + (s / 18) * 2.5;
    disc(cx + Math.cos(t) * 43, cy + Math.sin(t) * 25, 1.7, NAVY2);
  }
  disc(cx, cy, 25, GOLD);
  line(cx - 20, cy - 11, cx + 20, cy - 11, 5, CREAM);
  line(cx - 23, cy, cx + 23, cy, 6, AMBER);
  line(cx - 20, cy + 11, cx + 20, cy + 11, 5, CREAM);
  disc(cx + 10, cy + 5, 5, RED);
  disc(x + 17, y + 30, 8.5, CREAM);
  ring(x + 17, y + 30, 8.5, 1.6, NAVY2);
  line(x + 12, y + 26, x + 20, y + 32, 1.6, NAVY2);
  line(x + 15, y + 35, x + 22, y + 28, 1.6, NAVY2);
  poly([[x + 34, y + 30], [x + 40, y + 35], [x + 34, y + 40], [x + 28, y + 35]], 2, INK, true);
  rect(x + 20, y + 33, 7, 4, NAVY2);
  rect(x + 41, y + 33, 7, 4, NAVY2);
  star(x + 84, y + 14, 4, GOLD);
  star(x + 10, y + 66, 3.6, GOLD);
}

function picSarov(x: number, y: number): void {
  // warning triangle + trefoil
  poly([[x + 48, y + 6], [x + 90, y + 86], [x + 6, y + 86]], 4.6, RED, true);
  const cx = x + 48, cy = y + 56;
  disc(cx, cy, 5, INK);
  for (let k = 0; k < 3; k++) {
    const a0 = -Math.PI / 2 + (k * 2 * Math.PI) / 3;
    const pts: [number, number][] = [[cx, cy]];
    for (let s = 0; s <= 8; s++) {
      const t = a0 - 0.52 + (s / 8) * 1.04;
      pts.push([cx + Math.cos(t) * 19, cy + Math.sin(t) * 19]);
    }
    fillPoly(pts, INK);
  }
}

// ------------------------------------------------------------- story grid
interface Story { kick: string; head: string; body: string; pic: (x: number, y: number) => void; kc: RGBA }
const STORIES: Story[] = [
  { kick: "EUROPE · WAR", kc: RED, pic: picKyiv,
    head: "Kyiv mourns 13 killed in strikes",
    body: "Half-mast flags for 13 killed in two days of Russian strikes, four at the Obolon mall; Berlin summoned the envoy." },
  { kick: "VENEZUELA · POLITICS", kc: TEAL, pic: picVenezuela,
    head: "González returns home from exile",
    body: "He landed after Maduro's fall, greeted by María Corina Machado and crowds chanting “elections now”." },
  { kick: "MIDDLE EAST · GAZA", kc: TEAL, pic: picGaza,
    head: "500 peacekeepers for Gaza",
    body: "An international force of about 500 troops is to deploy within two months, officials outlined." },
  { kick: "TECHNOLOGY · CHIPS", kc: GOLD, pic: picChip,
    head: "Trump defends Nvidia chief",
    body: "Senators grilled Jensen Huang over chips smuggled to China; the president backed him a day later." },
  { kick: "SCIENCE · SPACE", kc: NAVY2, pic: picClipper,
    head: "Europa Clipper slingshots past Earth",
    body: "NASA's probe swung 3,200 km over the Atlantic, stealing Earth's gravity for Jupiter's ocean moon Europa." },
  { kick: "RUSSIA · NUCLEAR", kc: RED, pic: picSarov,
    head: "Blast kills five at nuclear centre",
    body: "An explosives accident at Sarov killed five staff; officials say radiation levels are normal." },
];

function storyGrid(): void {
  const y0 = 486, rowH = 148, colW = 458, gap = 24;
  // vertical divider
  rect(M + colW + gap / 2 - 0.8, y0 + 4, 1.6, rowH * 3 - 12, SLATE);
  STORIES.forEach((s, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = M + col * (colW + gap), y = y0 + row * rowH;
    s.pic(x, y + 10);
    const tx = x + 104, tw = colW - 104;
    kicker(s.kick, tx, y + 5, s.kc, 14);
    const hy = para(s.head, tx, y + 24, tw, { size: 24.5, color: INK, weight: 1.6 }, 27.5);
    para(s.body, tx, hy + 1, tw, { size: 16, color: INK, weight: 1.15 }, 19.5);
    if (row < 2) rule(x, y + rowH - 5, colW, 1.2, SLATE);
  });
}

function ticker(): void {
  const y = 934, h = 56;
  rect(M, y, CW, h, INK);
  const l1a = "ALSO TODAY";
  drawText(l1a, M + 16, y + 8, { size: 15, color: AMBER, weight: 1.6, tracking: 2 });
  const l1b = "EU agrees 30,000 migrant relocations for 2027 · Brent crude $92.94 as oil slides";
  drawText(l1b, M + 16 + textWidth(l1a, { size: 15, color: AMBER, tracking: 2 }) + 18, y + 8, { size: 15.5, color: CREAM });
  drawText("Extreme summer weather cost the EU €112bn · Bitcoin's sharpest fall in four years",
    M + 16, y + 29, { size: 15.5, color: CREAM });
}

// ---------------------------------------------------------------- png out
function downsample(): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * RW + (x * SS + dx)) * 4;
          r += px[i]; g += px[i + 1]; b += px[i + 2];
        }
      const o = (y * W + x) * 4, n = SS * SS;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePNG(img: Uint8ClampedArray): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0;
    Buffer.from(img.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- main
masthead();
leadStory();
storyGrid();
ticker();

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), encodePNG(downsample()));
console.log("entry.png written to " + outDir);
