// Pure terrain and run analysis shared by tools/build_facts.mjs (baked numbers for the planner) and the 3D mountain view.
// Everything here is derived from the elevation grid and OpenStreetMap lines: estimates, not surveyed or operational data.

// The part of each data box that belongs to the resort, as [w, s, e, n]. Boxes can take in neighbours: Gala's holds
// Yuzawa Kogen, Ishiuchi Maruyama, Maiko and Iwappara; Niseko's holds Moiwa. Runs and lifts outside are "nearby", not counted.
export const SCOPE = {
  niseko: [140.636, 42.820, 140.715, 42.900],
  gala: [138.764, 36.939, 138.797, 36.962],
  chaserrugg: [9.270, 47.135, 9.355, 47.197],
};

export const LEVEL_OF = { novice: 'easy', easy: 'easy', intermediate: 'mid', advanced: 'hard', expert: 'hard', extreme: 'hard' };
export const FLAT_GRADE = 0.05;     // under 5% (about 3°) a snowboard loses speed on normal snow
export const FLAT_MIN = 100;        // metres: shorter flats are carried on speed
const STEP = 10;                    // metres between profile samples
const DRAG = /t-bar|j-bar|platter|drag_lift/;
const CARPET = /magic_carpet|rope_tow/;
const SKIP = /zip_line|goods/;

export function decodeDem(meta) {
  const bytes = Uint8Array.from(atob(meta.data), c => c.charCodeAt(0));
  const raw = new Uint16Array(bytes.buffer), { gx, gy } = meta;
  const H = new Float32Array(gx * gy);
  for (let i = 0; i < H.length; i++) H[i] = raw[i] * meta.scale;
  const lat0 = (meta.n + meta.s) / 2 * Math.PI / 180;
  const mLat = 111132.92 - 559.82 * Math.cos(2 * lat0), mLon = 111412.84 * Math.cos(lat0);
  const width = (meta.e - meta.w) * mLon, depth = (meta.n - meta.s) * mLat;
  // World +x is east and +z is south, as in the simulator.
  const toWorld = (lon, lat) => ({ x: (lon - meta.w) * mLon - width / 2, z: (meta.n - lat) * mLat - depth / 2 });
  const toGeo = (x, z) => ({ lon: meta.w + (x + width / 2) / mLon, lat: meta.n - (z + depth / 2) / mLat });
  function height(x, z) {
    const fi = Math.min(gx - 1.001, Math.max(0, (x + width / 2) / width * (gx - 1)));
    const fj = Math.min(gy - 1.001, Math.max(0, (z + depth / 2) / depth * (gy - 1)));
    const i = fi | 0, j = fj | 0, u = fi - i, v = fj - j, k = j * gx + i;
    return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + gx] * (1 - u) + H[k + gx + 1] * u) * v;
  }
  return { gx, gy, H, width, depth, toWorld, toGeo, height };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const closed = p => dist(p[0], p.at(-1)) < 1;

function joinSections(sections) {
  const left = [...sections], out = [];
  while (left.length) {
    const run = left.shift();
    if (run.name) for (let again = true; again;) {
      again = false;
      const next = left.findIndex(p => p.name === run.name && dist(run.pts.at(-1), p.pts[0]) < 8);
      if (next >= 0) { run.pts = run.pts.concat(left.splice(next, 1)[0].pts.slice(1)); again = true; }
      const prev = left.findIndex(p => p.name === run.name && dist(p.pts.at(-1), run.pts[0]) < 8);
      if (prev >= 0) { const up = left.splice(prev, 1)[0]; run.pts = up.pts.concat(run.pts.slice(1)); run.diff = up.diff; again = true; }
    }
    out.push(run);
  }
  return out;
}

// Elevation every 10 m along a line, averaged over about 50 m so grid noise doesn't read as bumps.
export function profile(pts, height) {
  const samples = [{ ...pts[0], d: 0 }];
  let d = 0, next = STEP;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = dist(a, b);
    for (; next <= d + len && len > 0; next += STEP) {
      const t = (next - d) / len;
      samples.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, d: next });
    }
    d += len;
  }
  if (d - samples.at(-1).d > 1) samples.push({ ...pts.at(-1), d });
  const raw = samples.map(s => height(s.x, s.z));
  samples.forEach((s, i) => {
    const r = Math.min(2, i, samples.length - 1 - i);
    let sum = 0; for (let k = i - r; k <= i + r; k++) sum += raw[k];
    s.y = sum / (2 * r + 1);
  });
  return samples;
}

export function analyseRun(pts, height) {
  let line = pts;
  if (height(line[0].x, line[0].z) < height(line.at(-1).x, line.at(-1).z)) line = [...line].reverse();
  const s = profile(line, height), length = s.at(-1).d;
  const drop = s[0].y - s.at(-1).y;
  // Downhill grade over the 60 m around each sample.
  const grade = s.map((_, i) => {
    const a = s[Math.max(0, i - 3)], b = s[Math.min(s.length - 1, i + 3)];
    return b.d > a.d ? (a.y - b.y) / (b.d - a.d) : 0;
  });
  const flats = [];
  for (let i = 0; i < s.length; i++) {
    if (grade[i] >= FLAT_GRADE) continue;
    let j = i; while (j + 1 < s.length && grade[j + 1] < FLAT_GRADE) j++;
    if (s[j].d - s[i].d >= FLAT_MIN) flats.push([s[i].d, s[j].d]);
    i = j;
  }
  return {
    pts: line, samples: s, grade, flats, length, drop,
    flat: flats.reduce((n, [a, b]) => n + b - a, 0),
    longestFlat: flats.reduce((n, [a, b]) => Math.max(n, b - a), 0),
    avgDeg: length ? Math.atan(drop / length) * 180 / Math.PI : 0,
    maxDeg: Math.atan(Math.max(0, ...grade)) * 180 / Math.PI,
  };
}

export function analyseMountain(dem, osm, id) {
  const box = SCOPE[id];
  const inScope = p => {
    if (!box) return true;
    const { lon, lat } = dem.toGeo(p.x, p.z);
    return lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3];
  };
  const world = c => { const out = []; for (let i = 0; i < c.length; i += 2) out.push(dem.toWorld(c[i], c[i + 1])); return out; };
  const areas = [], sections = [];
  for (const p of osm.pistes || []) {
    const pts = world(p.c); if (pts.length < 2) continue;
    // Some outlines are mapped as closed lines without an area tag; they have no single way down to measure.
    if (p.a || closed(pts)) { areas.push({ name: p.n || '', diff: p.d || '', pts, home: inScope(pts[0]) }); continue; }
    if (dem.height(pts[0].x, pts[0].z) < dem.height(pts.at(-1).x, pts.at(-1).z)) pts.reverse();
    sections.push({ name: p.n || '', diff: p.d || '', pts });
  }
  const runs = joinSections(sections).map(r => ({ name: r.name, diff: r.diff, level: LEVEL_OF[r.diff] || '', ...analyseRun(r.pts, dem.height) }))
    .filter(r => r.length > 40).map((r, i) => ({ ...r, id: i, home: inScope(r.samples[r.samples.length >> 1]) }));
  const lifts = [];
  for (const l of osm.lifts || []) {
    if (SKIP.test(l.t)) continue;
    let pts = world(l.c); if (pts.length < 2) continue;
    if (dem.height(pts[0].x, pts[0].z) > dem.height(pts.at(-1).x, pts.at(-1).z)) pts.reverse();
    // The same lift is sometimes mapped twice.
    if (lifts.some(o => dist(o.pts[0], pts[0]) < 8 && dist(o.pts.at(-1), pts.at(-1)) < 8)) continue;
    const a = pts[0], b = pts.at(-1), mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const bottom = dem.height(a.x, a.z), top = dem.height(b.x, b.z);
    lifts.push({
      id: lifts.length, name: l.n || '', type: l.t || '', pts, bottom, top, seats: +l.o || 0, minutes: +l.du || 0,
      kind: CARPET.test(l.t) ? 'carpet' : DRAG.test(l.t) ? 'drag' : /gondola|cable_car/.test(l.t) ? 'cabin' : 'chair',
      length: pts.reduce((n, p, i) => n + (i ? dist(p, pts[i - 1]) : 0), 0), home: inScope(mid),
    });
  }
  return { runs, lifts, areas };
}

// The planner's headline numbers. Run length counts mapped lines only, so it is a floor, not the resort's published figure.
export function summarise({ runs, lifts }) {
  const mine = runs.filter(r => r.home && r.level), main = lifts.filter(l => l.home && l.kind !== 'carpet');
  const km = { easy: 0, mid: 0, hard: 0 }; let total = 0, flat = 0;
  for (const r of mine) { km[r.level] += r.length / 1000; total += r.length / 1000; flat += r.flat / 1000; }
  const pick = f => mine.reduce((a, r) => (!a || f(r) > f(a) ? r : a), null);
  const longest = pick(r => r.length), flattest = pick(r => r.longestFlat), steepest = pick(r => r.maxDeg);
  const round = (n, p = 10) => Math.round(n * p) / p;
  const base = Math.min(...main.map(l => l.bottom)), highest = main.reduce((a, l) => (l.top > a.top ? l : a)), top = highest.top;
  return {
    at: highest.pts.at(-1),     // top of the highest lift, in world metres
    base: Math.round(base), top: Math.round(top),
    km: { easy: round(km.easy), mid: round(km.mid), hard: round(km.hard), total: round(total) },
    flatShare: round(total ? flat / total : 0, 1000),
    longestFlat: flattest?.longestFlat ? { name: flattest.name, m: Math.round(flattest.longestFlat), level: flattest.level } : null,
    longest: longest && { name: longest.name, m: Math.round(longest.length), drop: Math.round(longest.drop) },
    steepest: steepest && { name: steepest.name, deg: Math.round(steepest.maxDeg) },
    lifts: { total: main.length, cabin: main.filter(l => l.kind === 'cabin').length, chair: main.filter(l => l.kind === 'chair').length, drag: main.filter(l => l.kind === 'drag').length },
  };
}
