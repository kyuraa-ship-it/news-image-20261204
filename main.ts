// The World Today — Friday 4 December 2026, on one page.
// Revision: 25 dated stories across 6 continents + space. Every story
// happened or was first reported on 4 December 2026 in some timezone;
// Thursday-night events carry their timezone in the text.
// Deterministic front-page renderer: hand-rolled rasterizer + stroke font,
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
const GOLD: RGBA = [150, 110, 30, 255];
const NAVY2: RGBA = [32, 42, 72, 255];
const PURPLE: RGBA = [104, 62, 138, 255];
const GREEN: RGBA = [42, 112, 54, 255];
const BLUE: RGBA = [47, 102, 178, 255];
const SAND: RGBA = [232, 222, 196, 255];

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
  "°": "3,0.2 4.4,0.9 4.4,2.5 3,3.2 1.6,2.5 1.6,0.9 3,0.2",
  "á": "5.2,6.8 4,3.7 1.8,3.7 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.2,8.6;5.2,3.6 5.2,10;2.2,2.2 3.8,0.4",
  "í": "1.7,3.6 1.7,10;1.1,2.2 2.7,0.4",
  "é": "0.4,6.6 5.4,6.6 5.2,4.8 3.8,3.7 1.8,3.8 0.4,5.4 0.4,8.4 1.8,9.9 4,9.9 5.4,8.8;2.2,2.2 3.8,0.4",
  "“": "2,0.6 1.2,2.4 2.2,2.6;4.6,0.6 3.8,2.4 4.8,2.6",
  "”": "2.2,0.4 1.4,2.2 2.4,2.4;4.8,0.4 4,2.2 5,2.4",
};
const ADV: Record<string, number> = {
  " ": 3.2, i: 3.2, l: 3.2, j: 3.4, ".": 3.4, ",": 3.4, "'": 3.2, ":": 3.4,
  ";": 3.4, "!": 3.4, m: 7.4, w: 7.2, W: 7.4, M: 7.4, "·": 3.4, "—": 7,
  r: 5.6, f: 4.8, t: 5.4, I: 5.6, "−": 6, "-": 5.6, "°": 4.2,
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

// Fit text into at most maxLines by stepping the size down deterministically.
function fitPara(s: string, x: number, yTop: number, maxW: number,
  sizes: number[], color: RGBA, weight: number, maxLines: number, lhFactor = 1.08): number {
  for (const size of sizes) {
    const o: TextOpts = { size, color, weight };
    const lines = wrap(s, maxW, o);
    if (lines.length <= maxLines) {
      let y = yTop;
      for (const ln of lines) { drawText(ln, x, y, o); y += size * lhFactor; }
      return y;
    }
  }
  const size = sizes[sizes.length - 1];
  const o: TextOpts = { size, color, weight };
  let y = yTop;
  for (const ln of wrap(s, maxW, o).slice(0, maxLines)) { drawText(ln, x, y, o); y += size * lhFactor; }
  return y;
}

// ---------------------------------------------------------------- pictograms
// Each pictogram is drawn inside a 58 x 58 box at (x, y) and matches its story.
type Pic = (x: number, y: number) => void;

const picKyiv: Pic = (x, y) => { // mall tower, blast, half-mast flag
  rect(x + 8, y + 14, 26, 40, INK);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++)
    rect(x + 12 + c * 8, y + 19 + r * 9, 4.6, 5.4, CREAM);
  star(x + 40, y + 12, 11, RED);
  line(x + 48, y + 20, x + 48, y + 54, 2.2, INK);
  rect(x + 48, y + 26, 10, 7, BLUE);
  rect(x + 48, y + 33, 10, 3.4, AMBER);
};

const picHormuz: Pic = (x, y) => { // tanker + naval mine
  fillPoly([[x + 4, y + 38], [x + 40, y + 38], [x + 36, y + 48], [x + 9, y + 48]], INK);
  rect(x + 12, y + 30, 16, 8, RED);
  rect(x + 30, y + 26, 7, 12, INK);
  line(x + 2, y + 52, x + 56, y + 52, 2, BLUE);
  disc(x + 48, y + 18, 5.4, INK);
  for (let k = 0; k < 6; k++) {
    const t = (k / 6) * Math.PI * 2;
    line(x + 48 + Math.cos(t) * 5, y + 18 + Math.sin(t) * 5,
      x + 48 + Math.cos(t) * 10, y + 18 + Math.sin(t) * 10, 2.2, INK);
  }
};

const picPapua: Pic = (x, y) => { // flame over rooftops
  fillPoly([[x + 29, y + 2], [x + 38, y + 16], [x + 42, y + 26], [x + 36, y + 36],
    [x + 22, y + 36], [x + 16, y + 26], [x + 20, y + 16]], RED);
  fillPoly([[x + 29, y + 14], [x + 34, y + 24], [x + 31, y + 33], [x + 27, y + 33],
    [x + 24, y + 24]], AMBER);
  poly([[x + 4, y + 46], [x + 14, y + 38], [x + 24, y + 46]], 2.4, INK);
  poly([[x + 28, y + 46], [x + 40, y + 37], [x + 52, y + 46]], 2.4, INK);
  line(x + 3, y + 54, x + 55, y + 54, 2.4, INK);
};

const picVenezuela: Pic = (x, y) => { // flag + crowd
  rect(x + 8, y + 6, 42, 9, AMBER);
  rect(x + 8, y + 15, 42, 9, BLUE);
  rect(x + 8, y + 24, 42, 9, RED);
  star(x + 29, y + 19.5, 4.4, CREAM);
  for (let i = 0; i < 5; i++) {
    const cx = x + 9 + i * 10.5;
    disc(cx, y + 43, 2.6, INK);
    line(cx, y + 46, cx, y + 54, 2.6, INK);
  }
};

const picChip: Pic = (x, y) => { // AI chip under scrutiny
  rect(x + 14, y + 14, 30, 30, INK);
  rect(x + 22, y + 22, 14, 14, AMBER);
  for (let i = 0; i < 4; i++) {
    const p = 18 + i * 8;
    line(x + p, y + 6, x + p, y + 14, 2.6, INK);
    line(x + p, y + 44, x + p, y + 52, 2.6, INK);
    line(x + 6, y + p, x + 14, y + p, 2.6, INK);
    line(x + 44, y + p, x + 52, y + p, 2.6, INK);
  }
  ring(x + 47, y + 47, 8, 3, RED);
  line(x + 52, y + 52, x + 57, y + 57, 3.4, RED);
};

const picKospi: Pic = (x, y) => { // plunging market line
  line(x + 8, y + 6, x + 8, y + 50, 2.2, SLATE);
  line(x + 8, y + 50, x + 54, y + 50, 2.2, SLATE);
  poly([[x + 10, y + 16], [x + 22, y + 12], [x + 30, y + 20], [x + 38, y + 30], [x + 50, y + 44]], 3.2, RED);
  disc(x + 50, y + 44, 3.2, RED);
  drawText("-5%", x + 24, y + 2, { size: 13, color: RED, weight: 1.8 });
};

const picRbi: Pic = (x, y) => { // central bank, rates up
  poly([[x + 6, y + 18], [x + 29, y + 6], [x + 52, y + 18]], 3, INK);
  for (let i = 0; i < 4; i++) rect(x + 10 + i * 11, y + 22, 5, 22, INK);
  rect(x + 5, y + 46, 48, 4, INK);
  poly([[x + 38, y + 38], [x + 46, y + 28], [x + 52, y + 30]], 3, TEAL);
  poly([[x + 45, y + 25], [x + 53, y + 29], [x + 47, y + 35]], 3, TEAL);
};

const picKim: Pic = (x, y) => { // train home at dawn
  disc(x + 46, y + 12, 7, AMBER);
  rect(x + 8, y + 22, 34, 20, INK);
  rect(x + 12, y + 26, 8, 7, CREAM);
  rect(x + 23, y + 26, 8, 7, CREAM);
  rect(x + 34, y + 26, 5, 7, CREAM);
  disc(x + 15, y + 46, 4, INK); disc(x + 34, y + 46, 4, INK);
  line(x + 3, y + 52, x + 55, y + 52, 2.4, SLATE);
  line(x + 3, y + 56, x + 55, y + 56, 2, SLATE);
};

const picItaly: Pic = (x, y) => { // grounded plane, strike
  poly([[x + 6, y + 30], [x + 30, y + 22], [x + 52, y + 30], [x + 40, y + 34],
    [x + 38, y + 42], [x + 30, y + 37], [x + 20, y + 37], [x + 18, y + 42],
    [x + 16, y + 34]], 3, INK);
  ring(x + 29, y + 30, 17, 3.4, RED);
  line(x + 17, y + 42, x + 41, y + 18, 3.4, RED);
  line(x + 4, y + 54, x + 54, y + 54, 2.2, SLATE);
};

const picSydney: Pic = (x, y) => { // heatwave sun + thermometer
  disc(x + 20, y + 18, 9, AMBER);
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2;
    line(x + 20 + Math.cos(t) * 12, y + 18 + Math.sin(t) * 12,
      x + 20 + Math.cos(t) * 17, y + 18 + Math.sin(t) * 17, 2.6, AMBER);
  }
  rect(x + 41, y + 8, 6, 34, INK);
  rect(x + 42.6, y + 16, 2.8, 24, RED);
  disc(x + 44, y + 46, 6.4, RED);
  line(x + 4, y + 54, x + 30, y + 54, 2.4, RED);
  line(x + 8, y + 49, x + 26, y + 49, 2, AMBER);
};

const picWoolworths: Pic = (x, y) => { // shopping cart + breached lock
  poly([[x + 8, y + 14], [x + 15, y + 14], [x + 19, y + 36], [x + 46, y + 36], [x + 50, y + 18], [x + 17, y + 18]], 3, TEAL);
  disc(x + 22, y + 46, 3.4, INK); disc(x + 42, y + 46, 3.4, INK);
  rect(x + 33, y + 24, 15, 12, RED);
  poly([[x + 36, y + 24], [x + 36, y + 19], [x + 40, y + 16], [x + 45, y + 19], [x + 45, y + 24]], 2.6, RED);
  disc(x + 40.5, y + 30, 2.2, CREAM);
};

const picMercosur: Pic = (x, y) => { // two flags, trade table
  line(x + 14, y + 8, x + 14, y + 50, 2.4, INK);
  rect(x + 14, y + 8, 16, 10, TEAL);
  line(x + 44, y + 8, x + 44, y + 50, 2.4, INK);
  rect(x + 28, y + 8, 16, 10, BLUE);
  rect(x + 8, y + 42, 42, 4, INK);
  rect(x + 13, y + 46, 4, 8, INK); rect(x + 41, y + 46, 4, 8, INK);
  star(x + 22, y + 13, 3.4, CREAM);
  disc(x + 36, y + 13, 2.6, CREAM);
};

const picSarov: Pic = (x, y) => { // radiation trefoil in warning triangle
  poly([[x + 29, y + 6], [x + 54, y + 50], [x + 4, y + 50]], 3.2, RED, true);
  disc(x + 29, y + 37, 3.4, INK);
  for (const t of [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6]) {
    const cx = x + 29 + Math.cos(t) * 8.5, cy = y + 37 + Math.sin(t) * 8.5;
    fillPoly([[x + 29, y + 37],
      [cx + Math.cos(t - 0.5) * 5.4, cy + Math.sin(t - 0.5) * 5.4],
      [cx + Math.cos(t + 0.5) * 5.4, cy + Math.sin(t + 0.5) * 5.4]], INK);
  }
};

const picDuterte: Pic = (x, y) => { // scales of justice
  line(x + 29, y + 8, x + 29, y + 44, 3, INK);
  line(x + 10, y + 14, x + 48, y + 14, 3, INK);
  disc(x + 29, y + 10, 3.4, INK);
  poly([[x + 10, y + 14], [x + 4, y + 30], [x + 16, y + 30]], 2.2, GOLD);
  poly([[x + 4, y + 30], [x + 10, y + 35], [x + 16, y + 30]], 2.4, GOLD);
  poly([[x + 48, y + 14], [x + 42, y + 30], [x + 54, y + 30]], 2.2, GOLD);
  poly([[x + 42, y + 30], [x + 48, y + 35], [x + 54, y + 30]], 2.4, GOLD);
  rect(x + 18, y + 48, 22, 4, INK);
};

const picBitcoin: Pic = (x, y) => { // coin sliding down
  ring(x + 24, y + 22, 15, 3.4, AMBER);
  drawText("B", x + 19.4, y + 14, { size: 17, color: AMBER, weight: 1.9 });
  poly([[x + 34, y + 34], [x + 44, y + 44], [x + 52, y + 42]], 3.2, RED);
  poly([[x + 45, y + 50], [x + 53, y + 41], [x + 44, y + 40]], 3.2, RED);
  line(x + 6, y + 44, x + 18, y + 44, 2.2, SLATE);
  line(x + 8, y + 50, x + 20, y + 50, 2.2, SLATE);
};

const picClipper: Pic = (x, y) => { // spacecraft slingshot past Earth
  disc(x + 18, y + 36, 12, BLUE);
  fillPoly([[x + 11, y + 30], [x + 17, y + 27], [x + 20, y + 32], [x + 15, y + 36], [x + 10, y + 35]], TEAL);
  fillPoly([[x + 20, y + 40], [x + 26, y + 38], [x + 25, y + 44], [x + 19, y + 45]], TEAL);
  for (let s = 0; s <= 30; s++) {
    const t = Math.PI * (0.9 - s / 30 * 1.5);
    disc(x + 18 + Math.cos(t) * 21, y + 36 + Math.sin(t) * 21, 1.1, SLATE);
  }
  rect(x + 40, y + 8, 9, 6, INK);
  rect(x + 31, y + 9, 8, 4, AMBER);
  rect(x + 50, y + 9, 8, 4, AMBER);
  star(x + 52, y + 30, 3.4, GOLD);
};

const picEuWeather: Pic = (x, y) => { // sun, rain cloud, euro cost
  disc(x + 16, y + 14, 7.4, AMBER);
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2;
    line(x + 16 + Math.cos(t) * 9.6, y + 14 + Math.sin(t) * 9.6,
      x + 16 + Math.cos(t) * 13.6, y + 14 + Math.sin(t) * 13.6, 2.2, AMBER);
  }
  disc(x + 38, y + 26, 8, SLATE);
  disc(x + 47, y + 28, 6, SLATE);
  rect(x + 30, y + 26, 23, 7, SLATE);
  for (let i = 0; i < 3; i++)
    line(x + 35 + i * 7, y + 37, x + 33 + i * 7, y + 43, 2.2, BLUE);
  drawText("€", x + 8, y + 34, { size: 18, color: RED, weight: 1.8 });
};

const picNigeria: Pic = (x, y) => { // pay coin + deadline clock
  ring(x + 18, y + 20, 12, 3, GREEN);
  drawText("N", x + 13.4, y + 13, { size: 15, color: GREEN, weight: 1.9 });
  ring(x + 42, y + 38, 11, 3, INK);
  line(x + 42, y + 38, x + 42, y + 31, 2.6, INK);
  line(x + 42, y + 38, x + 47, y + 41, 2.6, RED);
  line(x + 6, y + 50, x + 30, y + 50, 2.2, SLATE);
};

const picSouthAfrica: Pic = (x, y) => { // storm cloud, lightning, rain
  disc(x + 20, y + 16, 9, SLATE);
  disc(x + 32, y + 13, 11, SLATE);
  disc(x + 43, y + 17, 8, SLATE);
  rect(x + 12, y + 16, 39, 9, SLATE);
  fillPoly([[x + 30, y + 26], [x + 22, y + 40], [x + 29, y + 40], [x + 24, y + 54], [x + 38, y + 37], [x + 30, y + 37]], AMBER);
  for (let i = 0; i < 3; i++)
    line(x + 12 + i * 6, y + 30, x + 9 + i * 6, y + 38, 2.2, BLUE);
  for (let i = 0; i < 2; i++)
    line(x + 44 + i * 6, y + 30, x + 41 + i * 6, y + 38, 2.2, BLUE);
  line(x + 6, y + 54, x + 20, y + 54, 2.2, BLUE);
  line(x + 40, y + 54, x + 54, y + 54, 2.2, BLUE);
};

const picNz: Pic = (x, y) => { // ballot box, recount
  rect(x + 12, y + 28, 34, 24, INK);
  rect(x + 20, y + 24, 18, 4, INK);
  rect(x + 22, y + 8, 14, 16, CREAM);
  poly([[x + 25, y + 16], [x + 28, y + 20], [x + 34, y + 11]], 2.6, TEAL);
  drawText("81", x + 22, y + 34, { size: 12, color: CREAM, weight: 1.8 });
};

const picSyria: Pic = (x, y) => { // half-mast flag, mourning
  line(x + 16, y + 6, x + 16, y + 54, 2.6, INK);
  rect(x + 16, y + 22, 30, 7, RED);
  rect(x + 16, y + 29, 30, 7, CREAM);
  rect(x + 16, y + 36, 30, 7, INK);
  star(x + 24, y + 32.5, 2.8, RED);
  star(x + 36, y + 32.5, 2.8, RED);
  line(x + 6, y + 54, x + 54, y + 54, 2.2, SLATE);
};

const picTiger: Pic = (x, y) => { // golf flag and ball
  line(x + 22, y + 8, x + 22, y + 48, 2.6, INK);
  fillPoly([[x + 22, y + 8], [x + 40, y + 13], [x + 22, y + 19]], RED);
  fillPoly([[x + 4, y + 48], [x + 54, y + 48], [x + 54, y + 54], [x + 4, y + 54]], GREEN);
  disc(x + 36, y + 44, 3.6, CREAM);
  ring(x + 36, y + 44, 3.6, 1.6, INK);
  disc(x + 22, y + 51, 2.4, INK);
};

const picCanada: Pic = (x, y) => { // jobs bars + maple dot
  line(x + 8, y + 8, x + 8, y + 50, 2.2, SLATE);
  line(x + 8, y + 50, x + 54, y + 50, 2.2, SLATE);
  rect(x + 14, y + 38, 8, 12, SLATE);
  rect(x + 26, y + 30, 8, 20, RED);
  rect(x + 38, y + 20, 8, 30, RED);
  star(x + 44, y + 10, 5.4, RED);
};

const picGambia: Pic = (x, y) => { // ballot under sun
  disc(x + 44, y + 12, 6.4, AMBER);
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2;
    line(x + 44 + Math.cos(t) * 8.6, y + 12 + Math.sin(t) * 8.6,
      x + 44 + Math.cos(t) * 12.4, y + 12 + Math.sin(t) * 12.4, 2, AMBER);
  }
  rect(x + 10, y + 32, 32, 20, INK);
  rect(x + 18, y + 28, 16, 4, INK);
  rect(x + 20, y + 12, 12, 15, CREAM);
  poly([[x + 23, y + 19], [x + 26, y + 23], [x + 31, y + 15]], 2.4, TEAL);
};

// ---------------------------------------------------------------- page
const M = 36;
const CW = W - M * 2;

interface Story {
  cont: string; color: RGBA; kick: string; head: string; body: string; pic: Pic;
}

const NA = NAVY2, SA = TEAL, EU = RED, AF = GOLD, AS = PURPLE, OC = GREEN, SP = INK;

const STORIES: Story[] = [
  { cont: "EU", color: EU, kick: "EUROPE · KYIV · FRI", head: "Kyiv mourns; toll rises to 14",
    body: "Flags half-mast Fri; prosecutors put 2-3 Dec toll at 14.", pic: picKyiv },
  { cont: "AS", color: AS, kick: "ASIA · HORMUZ · FRI", head: "Iran: 3 tankers hit Hormuz mines",
    body: "IRGC claim Fri, unverified; 2 more turned back. Brent ~$91.", pic: picHormuz },
  { cont: "AS", color: AS, kick: "ASIA · PAPUA · FRI", head: "Papua toll reaches 62 dead",
    body: "Police Fri: 39 in Wamena, 69 hurt, 11,111 displaced.", pic: picPapua },
  { cont: "SA", color: SA, kick: "S AMERICA · CARACAS · FRI UTC", head: "González home from exile",
    body: "Landed Thu 21:16 Caracas (Fri UTC); crowds chant elections.", pic: picVenezuela },
  { cont: "NA", color: NA, kick: "N AMERICA · WASHINGTON · FRI", head: "Trump backs Nvidia's Huang",
    body: "Fri: 'nothing criminal' after Senate grilling on China chips.", pic: picChip },
  { cont: "AS", color: AS, kick: "ASIA · SEOUL · FRI", head: "KOSPI plunges 5.01% to 5,241.55",
    body: "OpenAI miss; Samsung -6.1%, SK hynix -6.3%. Nikkei -2.7%.", pic: picKospi },
  { cont: "AS", color: AS, kick: "ASIA · MUMBAI · FRI", head: "India hikes rates to 6.00%",
    body: "RBI +50bp Fri, 5-1 vote; Oct inflation 6.09% over tolerance.", pic: picRbi },
  { cont: "AS", color: AS, kick: "ASIA · PYONGYANG · FRI", head: "Kim home after China visit",
    body: "Dawn train Fri from Tianjin; first state visit, Xi talks.", pic: picKim },
  { cont: "EU", color: EU, kick: "EUROPE · ROME · FRI", head: "24-hour strike stops Italy",
    body: "Flights and trains hit Fri; ~70,000 passengers affected.", pic: picItaly },
  { cont: "OC", color: OC, kick: "OCEANIA · SYDNEY · FRI", head: "Sydney bakes past 41°C",
    body: "Airport 41.7C Fri; warmest night 25.5C since 2017; fire bans.", pic: picSydney },
  { cont: "OC", color: OC, kick: "OCEANIA · SYDNEY · FRI", head: "Hackers hit 14m Woolworths records",
    body: "Disclosed Fri; names, DOBs accessed. Cards, passwords safe.", pic: picWoolworths },
  { cont: "SA", color: SA, kick: "S AMERICA · MONTEVIDEO · FRI", head: "Mercosur meets amid rift",
    body: "Montevideo Fri; Milei-Lula tensions over solo trade deals.", pic: picMercosur },
  { cont: "EU", color: EU, kick: "EUROPE · SAROV · FRI", head: "5 dead at Russian nuclear centre",
    body: "Officials confirm Fri: Thu gunpowder blast; radiation normal.", pic: picSarov },
  { cont: "AS", color: AS, kick: "ASIA · MANILA · FRI", head: "Duterte testifies; defence rests",
    body: "Manila Fri; verdict vote due 17 Dec. Father faces ICC trial.", pic: picDuterte },
  { cont: "NA", color: NA, kick: "N AMERICA · MARKETS · FRI", head: "Bitcoin breaks below $50k",
    body: "Fri low $49,369; first below $50k since 2024 on quantum fears.", pic: picBitcoin },
  { cont: "SP", color: SP, kick: "SPACE · EARTH FLYBY · FRI PKT", head: "Clipper slingshots past Earth",
    body: "3,228 km flyby Thu 20:14 UTC = Fri in Asia; Jupiter 2030.", pic: picClipper },
  { cont: "EU", color: EU, kick: "EUROPE · BRUSSELS · FRI", head: "Summer extremes cost EU €112bn",
    body: "Study reported Fri; France hardest hit; food prices rising.", pic: picEuWeather },
  { cont: "AF", color: AF, kick: "AFRICA · ABUJA · FRI", head: "Nigeria pay deadline expires",
    body: "Labour Fri deadline; N70k transport pay pledged in 7 days.", pic: picNigeria },
  { cont: "AF", color: AF, kick: "AFRICA · PRETORIA · FRI", head: "Storm warnings cover 8 provinces",
    body: "SAWS Fri: severe storms, hail, gales; flood risk in east.", pic: picSouthAfrica },
  { cont: "OC", color: OC, kick: "OCEANIA · WELLINGTON · FRI", head: "NZ recounts could flip majority",
    body: "Started Fri; margins 81 and 173 votes. Coalition 65 of 130.", pic: picNz },
  { cont: "AS", color: AS, kick: "ASIA · DAMASCUS · FRI", head: "Syria mourns 4 officers",
    body: "Fetes halted Fri; deaths in Saudi exercise, strike disputed.", pic: picSyria },
];

const BOTTOM: Story[] = [
  { cont: "NA", color: NA, kick: "N AMERICA · BAHAMAS · FRI", head: "Woods 77, last on return",
    body: "Fitzpatrick 65 leads; round 2 Fri.", pic: picTiger },
  { cont: "NA", color: NA, kick: "N AMERICA · OTTAWA · FRI", head: "Canada adds 23,900 jobs",
    body: "Jobless 6.4%; first gain since July.", pic: picCanada },
  { cont: "AF", color: AF, kick: "AFRICA · BANJUL · FRI", head: "Gambia votes Saturday",
    body: "Campaign ended Fri; presidential vote Sat.", pic: picGambia },
];

function masthead(): void {
  rect(M, 28, CW, 3, INK);
  rect(M, 35, CW, 1.4, INK);
  centerText("THE WORLD TODAY", W / 2, 42, { size: 54, color: INK, weight: 2.1, tracking: 2 });
  line(M, 108, 238, 108, 1.6, INK);
  line(W - 238, 108, W - M, 108, 1.6, INK);
  centerText("FRIDAY 4 DECEMBER 2026", W / 2, 97, { size: 25, color: RED, weight: 1.7, tracking: 1.5 });
  centerText("25 dated stories · 6 continents + space · all happened or first reported Fri 4 Dec 2026",
    W / 2, 126, { size: 14.5, color: SLATE, weight: 1.2 });
}

function ribbon(): void {
  const y = 148, h = 30;
  rect(M, y, CW, h, NAVY2);
  const items: [string, RGBA][] = [
    ["N AMERICA 5", BLUE], ["S AMERICA 2", TEAL], ["EUROPE 4", RED],
    ["AFRICA 3", AMBER], ["ASIA 7", PURPLE], ["OCEANIA 3", GREEN], ["SPACE 1", CREAM],
  ];
  const o: TextOpts = { size: 13.5, color: CREAM, weight: 1.5, tracking: 0.4 };
  let total = 0;
  for (const [t] of items) total += 14 + textWidth(t, o) + 18;
  total -= 18;
  let x = W / 2 - total / 2;
  for (const [t, c] of items) {
    disc(x + 4, y + h / 2, 4, c);
    drawText(t, x + 13, y + 8.6, o);
    x += 14 + textWidth(t, o) + 18;
  }
  drawText("DATE-CHECKED", W - M - textWidth("DATE-CHECKED", { size: 10.5, color: AMBER, weight: 1.6 }) - 6,
    y + 10, { size: 10.5, color: AMBER, weight: 1.6 });
}

function lead(): void {
  drawText("NORTH AMERICA · WASHINGTON · FRI 08:30 ET", M, 186, { size: 12.5, color: RED, weight: 1.6, tracking: 1 });
  drawText("JOBS ENGINE STALLS", M - 2, 200, { size: 46, color: INK, weight: 2.2 });
  para("US payrolls fell 6,000 in November, against forecasts of a 90,000 gain — yet joblessness dipped to 4.0%. Wage growth slowed to 3.0% a year, complicating the Fed's next move on rates.",
    M, 254, 498, { size: 18, color: INK, weight: 1.25 }, 20.5);
  // chart panel
  const cx = 562, cy = 192, cw = W - M - cx, ch = 142;
  rect(cx, cy, cw, ch, NAVY2);
  drawText("NOVEMBER PAYROLLS", cx + 18, cy + 12, { size: 17, color: AMBER, weight: 1.7, tracking: 1 });
  drawText("FORECAST", cx + 18, cy + 38, { size: 12.5, color: CREAM, weight: 1.3, tracking: 1 });
  rect(cx + 18, cy + 56, 268, 15, SLATE);
  drawText("+90K", cx + 294, cy + 52, { size: 19, color: CREAM, weight: 1.7 });
  drawText("ACTUAL", cx + 18, cy + 82, { size: 12.5, color: CREAM, weight: 1.3, tracking: 1 });
  rect(cx + 18, cy + 100, 6, 15, RED);
  drawText("−6K", cx + 30, cy + 96, { size: 19, color: RED, weight: 1.8 });
  drawText("JOBLESS 4.0% · WAGES +3.0% A YEAR", cx + 18, cy + 124, { size: 12.5, color: CREAM, weight: 1.3, tracking: 0.4 });
  drawText("BLS RELEASED FRI 4 DEC", cx + cw - textWidth("BLS RELEASED FRI 4 DEC", { size: 10.5, color: AMBER, weight: 1.5 }) - 14,
    cy + 126, { size: 10.5, color: AMBER, weight: 1.5 });
}

function storyCell(s: Story, x: number, y: number, w: number): void {
  s.pic(x + 1, y + 10);
  const tx = x + 67, tw = w - 67;
  disc(tx + 3, y + 6.5, 3.4, s.color);
  drawText(s.kick, tx + 11, y + 1, { size: 10.5, color: s.color, weight: 1.7, tracking: 0.5 });
  const hy = fitPara(s.head, tx, y + 14, tw, [19, 17.5, 16], INK, 1.95, 2, 1.03);
  fitPara(s.body, tx, hy + 1, tw, [12, 11.2, 10.6], SLATE, 1.3, 2, 1.12);
}

function grid(): void {
  const y0 = 360, rowH = 84, gap = 18;
  const colW = (CW - gap * 2) / 3;
  rect(M, y0 - 8, CW, 2.2, INK);
  for (let r = 0; r < 7; r++) {
    const y = y0 + r * rowH;
    if (r > 0) rect(M, y - 3, CW, 0.9, SAND);
    for (let c = 0; c < 3; c++) {
      const x = M + c * (colW + gap);
      if (c > 0) rect(x - gap / 2, y + 4, 0.9, rowH - 10, SAND);
      storyCell(STORIES[r * 3 + c], x, y, colW);
    }
  }
}

function bottomStrip(): void {
  const y = 956, gap = 18;
  const colW = (CW - gap * 2) / 3;
  rect(M, y - 6, CW, 2.2, INK);
  for (let c = 0; c < 3; c++) {
    const x = M + c * (colW + gap);
    const s = BOTTOM[c];
    if (c > 0) rect(x - gap / 2, y + 2, 0.9, 46, SAND);
    disc(x + 3, y + 5.5, 3.2, s.color);
    drawText(s.kick, x + 10, y, { size: 10, color: s.color, weight: 1.7, tracking: 0.4 });
    const hy = fitPara(s.head, x, y + 13, colW, [15.5, 14.5], INK, 1.9, 1);
    fitPara(s.body, x, hy + 1, colW, [11.5, 10.8], SLATE, 1.3, 2);
  }
  centerText("SOURCES: REUTERS · AP · AFP · BLS · NASA · STATSCAN · BOM · RBI — THU-NIGHT EVENTS SHOW THEIR TIMEZONE",
    W / 2, 1007, { size: 10.5, color: SLATE, weight: 1.3, tracking: 0.3 });
}

// ---------------------------------------------------------------- png out
function crc32(buf: Buffer): number {
  let table = crc32Table;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    crc32Table = table;
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
let crc32Table: Int32Array | null = null;

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePng(): Buffer {
  // downsample SS x SS box average
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * RW + x * SS + dx) * 4;
          r += px[i]; g += px[i + 1]; b += px[i + 2];
        }
      const n = SS * SS, o = y * (1 + W * 4) + 1 + x * 4;
      raw[o] = Math.round(r / n); raw[o + 1] = Math.round(g / n);
      raw[o + 2] = Math.round(b / n); raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function main(): void {
  fillAll(PAPER);
  masthead();
  ribbon();
  lead();
  grid();
  bottomStrip();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "entry.png"), encodePng());
}

main();
