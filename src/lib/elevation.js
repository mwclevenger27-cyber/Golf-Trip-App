// Reads ground heights from the free 2023 USGS lidar survey of Horry County
// (public domain, 1 metre grid, about 7 cm accurate). The survey is split into
// 1 km squares, each a GeoTIFF on USGS's public storage; we read just the small
// windows we need, straight from the phone.

import { fromUrl } from 'geotiff';
import { toUtm } from './utm.js';
import { encodeGrid } from './terrain.js';

const BASE = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/OPR/Projects/SC_2023Horry_Processing_D24/SC_2023HorryProcessing_1_D24/TIFF/USGS_OPR_SC_2023Horry_Processing_D24_17S';

// Which 1 km square file covers a UTM point (zone 17). Horry County sits in
// the OT and PT 100 km squares.
export function tileFor(e, n) {
  if (e < 600000 || e >= 800000 || n < 3700000 || n >= 3800000) return null;
  const ek = Math.floor(e / 1000);
  const nk = Math.floor(n / 1000);
  const pad = (k) => String(k % 100).padStart(2, '0');
  return { url: `${BASE}${e < 700000 ? 'O' : 'P'}T${pad(ek)}0${pad(nk)}0.tif`, e0: ek * 1000, n1: nk * 1000 + 1000 };
}

const tiffs = new Map();
async function openTile(url) {
  if (!tiffs.has(url)) tiffs.set(url, fromUrl(url).then((t) => t.getImage()).catch(() => null));
  return tiffs.get(url);
}

// Heights for a w×h grid of points s metres apart, starting at the
// north-west point (e, n). Missing ground (water, gaps) comes back as NaN.
export async function readGrid({ e, n, s, w, h }) {
  const out = new Float32Array(w * h).fill(NaN);
  // Group the grid's cells by which 1 km file they fall in.
  const groups = new Map();
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const pe = e + i * s;
      const pn = n - j * s;
      const t = tileFor(pe, pn);
      if (!t) continue;
      let g = groups.get(t.url);
      if (!g) groups.set(t.url, (g = { t, cells: [] }));
      g.cells.push({ idx: j * w + i, col: Math.floor(pe - t.e0), row: Math.floor(t.n1 - pn) });
    }
  }
  await Promise.all([...groups.values()].map(async ({ t, cells }) => {
    const img = await openTile(t.url);
    if (!img) return;
    const cols = cells.map((c) => c.col), rows = cells.map((c) => c.row);
    const x0 = Math.max(0, Math.min(...cols)), x1 = Math.min(img.getWidth(), Math.max(...cols) + 1);
    const y0 = Math.max(0, Math.min(...rows)), y1 = Math.min(img.getHeight(), Math.max(...rows) + 1);
    const [band] = await img.readRasters({ window: [x0, y0, x1, y1] });
    const ww = x1 - x0;
    for (const c of cells) {
      const v = band[(c.row - y0) * ww + (c.col - x0)];
      out[c.idx] = v > -1000 && v < 10000 ? v : NaN;
    }
  }));
  return out;
}

const GREEN_M = 44; // detailed green grid: 44 m square (more for a very big green), 1 m apart
const COARSE_STEP = 6; // whole-hole grid: every 6 m
const MARGIN = 45;

// The two grids a hole keeps: g (the green, detailed) and c (the hole, coarse).
export async function holeTerrain(hole) {
  if (!hole?.green) return null;
  const gc = toUtm(hole.green);
  // A very big green gets a bigger window so its edges aren't cut off.
  const reach = hole.green_shape?.length > 2 ? Math.max(...hole.green_shape.map((p) => { const u = toUtm(p); return Math.hypot(u.e - gc.e, u.n - gc.n); })) : 0;
  const size = Math.max(GREEN_M, Math.min(80, 2 * Math.ceil(reach + 3)));
  const half = size / 2;
  const gSpec = { e: Math.floor(gc.e - half) + 0.5, n: Math.floor(gc.n + half) + 0.5, s: 1, w: size, h: size };
  const pts = [gc, hole.tee && toUtm(hole.tee)].filter(Boolean);
  const pad = hole.tee ? MARGIN : 220;
  const eMin = Math.min(...pts.map((p) => p.e)) - pad, eMax = Math.max(...pts.map((p) => p.e)) + pad;
  const nMin = Math.min(...pts.map((p) => p.n)) - pad, nMax = Math.max(...pts.map((p) => p.n)) + pad;
  const cSpec = {
    e: Math.floor(eMin) + 0.5,
    n: Math.floor(nMax) + 0.5,
    s: COARSE_STEP,
    w: Math.min(140, Math.ceil((eMax - eMin) / COARSE_STEP) + 1),
    h: Math.min(140, Math.ceil((nMax - nMin) / COARSE_STEP) + 1),
  };
  const [gz, cz] = await Promise.all([readGrid(gSpec), readGrid(cSpec)]);
  const g = encodeGrid(gSpec, gz);
  const c = encodeGrid(cSpec, cz);
  return g || c ? { g, c } : null;
}
