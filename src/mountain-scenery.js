// What makes the planner's 3D mountain look like a winter mountain: surfaces, baked light, trees, buildings, lifts, horizon.
// Woods, water, roads and buildings are where OpenStreetMap maps them; individual trees and surface grain are illustrative.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Repeatable random numbers, so a mountain looks the same on every visit.
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export function decodeLand(land, toWorld) {
  const out = { areas: {}, lines: {}, buildings: [] };
  if (!land) return out;
  const [ow, on] = land.origin, Q = land.q;
  const dec = a => { const p = []; let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; p.push(toWorld(ow + x / Q, on - y / Q)); } return p; };
  for (const [k, v] of Object.entries(land.areas || {})) out.areas[k] = v.map(rings => rings.map(dec));
  for (const [k, v] of Object.entries(land.lines || {})) out.lines[k] = v.map(dec);
  out.buildings = (land.buildings || []).map(b => ({ h: +b.h || 0, pts: dec(b.c) }));
  return out;
}

// Two canvases: colour for what lies on the snow (roads, roofs), and a mask telling the shader what grows or flows where:
// red = woods, green = water, blue = cut run.
export function paintGround({ width, depth }, land, { runs, areas }, size, sun) {
  const make = () => { const c = document.createElement('canvas'); c.width = size; c.height = Math.round(size * depth / width); const g = c.getContext('2d', { willReadFrequently: true }); g.lineCap = g.lineJoin = 'round'; return [c, g]; };
  const px = size / width, [color, g] = make(), [mask, m] = make();
  const path = (c, pts, close) => { c.beginPath(); trace(c, pts, close); }, trace = (c, pts, close) => { pts.forEach((q, i) => c[i ? 'lineTo' : 'moveTo']((q.x + width / 2) * px, (q.z + depth / 2) * px)); if (close) c.closePath(); };
  const fill = (c, kind, style) => { c.fillStyle = style; for (const rings of land.areas[kind] || []) { c.beginPath(); for (const r of rings) trace(c, r, true); c.fill('evenodd'); } };
  const stroke = (c, kind, style, w) => { c.strokeStyle = style; c.lineWidth = Math.max(1, w * px); for (const l of land.lines[kind] || []) { path(c, l); c.stroke(); } };
  g.fillStyle = '#fff'; g.fillRect(0, 0, color.width, color.height); m.fillStyle = '#000'; m.fillRect(0, 0, mask.width, mask.height);
  fill(g, 'farm', '#f1f1ee'); fill(g, 'town', '#ecebe8'); fill(g, 'paved', '#cfd1d3');
  stroke(g, 'track', '#dcdedf', 4); stroke(g, 'road3', '#b9bcc0', 5); stroke(g, 'road2', '#94989e', 8); stroke(g, 'road1', '#7d8289', 11); stroke(g, 'rail', '#6b6764', 6);
  { const l = Math.hypot(sun.x, sun.z); g.fillStyle = 'rgba(96,116,146,.20)'; for (const b of land.buildings) for (const d of [0, 5, 10, 15]) { path(g, b.pts.map(q => ({ x: q.x - sun.x / l * d, z: q.z - sun.z / l * d })), true); g.fill(); } }
  fill(m, 'scrub', '#600000'); fill(m, 'forest', '#ff0000'); fill(m, 'water', '#00ff00'); stroke(m, 'river', '#00ff00', 9); stroke(m, 'stream', '#003000', 3);
  for (const k of ['road1', 'road2', 'road3']) stroke(m, k, '#000', 13);
  m.fillStyle = m.strokeStyle = '#00f';
  for (const a of areas) { path(m, a.pts, true); m.fill(); }
  m.lineWidth = 36 * px; for (const r of runs) { path(m, r.pts); m.stroke(); }
  return { color, mask, maskAt: (() => { const d = m.getImageData(0, 0, mask.width, mask.height).data; return (x, z, ch) => { const i = Math.floor((x + width / 2) * px), j = Math.floor((z + depth / 2) * px); return i < 0 || j < 0 || i >= mask.width || j >= mask.height ? 0 : d[(j * mask.width + i) * 4 + ch]; }; })() };
}

// Full-resolution normals, cast shadows and hollows from the elevation grid: detail the drawn triangles are too coarse for.
export function bakeLight({ gx, gy, H, width, depth }, relief, sun) {
  const sx = width / (gx - 1), sz = depth / (gy - 1), out = new Uint8Array(gx * gy * 4), flat = Math.hypot(sun.x, sun.z), dx = sun.x / flat / sx, dz = sun.z / flat / sz, rise = sun.y / flat / relief;
  const sums = new Float64Array((gx + 1) * (gy + 1));
  for (let j = 0; j < gy; j++) for (let i = 0, row = 0; i < gx; i++) { row += H[j * gx + i]; sums[(j + 1) * (gx + 1) + i + 1] = sums[j * (gx + 1) + i + 1] + row; }
  const mean = (i, j, r) => { const a = Math.max(0, i - r), b = Math.min(gx, i + r + 1), c = Math.max(0, j - r), d = Math.min(gy, j + r + 1), w = gx + 1; return (sums[d * w + b] - sums[c * w + b] - sums[d * w + a] + sums[c * w + a]) / ((b - a) * (d - c)); };
  const steps = []; for (let d = 1.5 * sx; d < 2200; d *= 1.24) steps.push(d);
  const byte = v => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let j = 0, k = 0; j < gy; j++) for (let i = 0; i < gx; i++, k += 4) {
    const h = H[j * gx + i], i0 = Math.max(0, i - 1), i1 = Math.min(gx - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(gy - 1, j + 1);
    const nx = -(H[j * gx + i1] - H[j * gx + i0]) / ((i1 - i0) * sx) * relief, nz = -(H[j1 * gx + i] - H[j0 * gx + i]) / ((j1 - j0) * sz) * relief, n = Math.hypot(nx, nz, 1);
    let lit = 1;
    for (const d of steps) {
      const a = Math.round(i + dx * d), b = Math.round(j + dz * d); if (a < 0 || b < 0 || a >= gx || b >= gy) break;
      lit = Math.min(lit, 0.5 + (h + rise * d - H[b * gx + a]) / (d * 0.10 + 4)); if (lit <= 0) break;
    }
    const hollow = (mean(i, j, 4) - h) / 14 + (mean(i, j, 20) - h) / 70;
    out[k] = byte(nx / n / 2 + 0.5); out[k + 1] = byte(nz / n / 2 + 0.5); out[k + 2] = byte(lit); out[k + 3] = byte((1 - hollow * 0.55) / 1.4);
  }
  const t = new THREE.DataTexture(out, gx, gy); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  t.litAt = (x, z) => out[(Math.max(0, Math.min(gy - 1, Math.round((z + depth / 2) / sz))) * gx + Math.max(0, Math.min(gx - 1, Math.round((x + width / 2) / sx)))) * 4 + 2] / 255;
  return t;
}

export function groundMaterial({ map, mask, bake, low, high, relief, gx, gy }) {
  const u = { uMask: { value: mask }, uBake: { value: bake }, uLow: { value: low }, uSpan: { value: high - low }, uGrid: { value: new THREE.Vector2(gx, gy) }, uReal: { value: 1 }, uContour: { value: 0 } };
  const m = new THREE.MeshLambertMaterial({ map });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vAt; uniform sampler2D uMask, uBake; uniform float uLow, uSpan, uReal, uContour; uniform vec2 uGrid;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      // Noise at a real-world size in metres that settles to grey before it can shimmer in the distance.
      float at(float size) { vec2 p = vAt.xz / size; float w = max(length(dFdx(p)), length(dFdy(p))); return mix(grain(p), 0.5, smoothstep(0.35, 1.0, w)); }
      vec4 gBake; vec3 gNormal; float gRough;
      float contour(float gap, float px) { float e = (uLow + (vAt.y - uLow) / ${relief.toFixed(2)}) / gap, w = max(fwidth(e), 1e-5);
        return (1.0 - smoothstep(px - 0.5, px + 0.5, abs(fract(e - 0.5) - 0.5) / w)) * (1.0 - smoothstep(0.12, 0.35, w)); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      vec2 cell = vec2(vMapUv.x, 1.0 - vMapUv.y) * (uGrid - 1.0) / uGrid + 0.5 / uGrid;
      gBake = texture2D(uBake, cell);
      vec2 tilt = gBake.xy * 2.0 - 1.0; gNormal = normalize(vec3(tilt.x, sqrt(max(0.02, 1.0 - dot(tilt, tilt))), tilt.y));
      gRough = 0.0;
      if (uReal > 0.5) {
        vec3 kind = texture2D(uMask, vMapUv).rgb;
        float high = clamp((vAt.y - uLow) / (uSpan * ${relief.toFixed(2)}), 0.0, 1.0);
        float broad = at(420.0), mid = at(70.0), fine = at(17.0), tiny = at(5.0) * 0.6 + at(1.4) * 0.4;
        // Wind-packed and drifted snow, bluer in the hollows.
        vec3 snow = mix(vec3(0.78, 0.85, 0.94), vec3(0.96, 0.965, 0.97), smoothstep(0.15, 0.75, broad * 0.45 + mid * 0.35 + fine * 0.2)) * mix(0.95, 1.03, tiny);
        vec3 ground = snow * diffuseColor.rgb;
        // Rock shows where the real slope is too steep to hold snow.
        float steep = length(gNormal.xz) / gNormal.y / ${relief.toFixed(2)};
        float rock = smoothstep(0.80, 1.15, steep + (mid - 0.5) * 0.5 + (fine - 0.5) * 0.5) * (1.0 - kind.b);
        float strata = grain(vec2(vAt.y / 9.0 + mid * 3.0, broad * 9.0));
        ground = mix(ground, mix(vec3(0.13, 0.125, 0.125), vec3(0.32, 0.30, 0.285), strata * 0.6 + tiny * 0.4), rock * 0.86);
        // Conifers from above: dark crowns with snow between and on them, whiter near the top of the mountain.
        float woods = smoothstep(0.30, 0.62, kind.r + (fine - 0.5) * 0.45 + (mid - 0.5) * 0.25) * (1.0 - smoothstep(0.1, 0.5, kind.b)) * step(0.05, kind.r);
        float crown = at(8.0) * 0.45 + fine * 0.25 + at(2.2) * 0.3;
        vec3 trees = mix(vec3(0.030, 0.062, 0.044), vec3(0.115, 0.180, 0.132), crown);
        trees = mix(trees, vec3(0.70, 0.76, 0.82), clamp(0.10 + 0.34 * high * high + (mid - 0.5) * 0.30 + (tiny - 0.5) * 0.35, 0.0, 0.65));
        vec3 floorSnow = snow * mix(vec3(0.50, 0.56, 0.62), vec3(0.88, 0.91, 0.95), smoothstep(0.25, 0.7, fine * 0.5 + tiny * 0.5));
        trees = mix(floorSnow, trees, smoothstep(220.0, 800.0, length(vViewPosition)));
        ground = mix(ground, trees, woods * 0.92);
        // Groomed snow: smooth and clean.
        ground = mix(ground, vec3(0.93, 0.95, 0.98) * mix(0.96, 1.02, fine) * mix(vec3(1.0), diffuseColor.rgb, 0.7), kind.b * 0.9);
        ground = mix(ground, vec3(0.055, 0.115, 0.165) * mix(0.85, 1.2, mid), smoothstep(0.3, 0.7, kind.g) * (1.0 - kind.b));
        gRough = mix(0.35, 1.0, woods) * (1.0 - kind.b * 0.9) * (1.0 - smoothstep(0.3, 0.7, kind.g));
        diffuseColor.rgb = ground;
      }
      diffuseColor.rgb *= 1.0 - uContour * max(0.30 * contour(50.0, 0.7), 0.55 * contour(250.0, 1.1));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec2 bump = vec2(at(13.0) - 0.5, 0.0); bump.y = grain(vAt.zx / 13.0 + 71.0) - 0.5;
        float near = 1.0 - smoothstep(0.35, 1.0, max(length(dFdx(vAt.xz)), length(dFdy(vAt.xz))) / 13.0);
        normal = normalize((viewMatrix * vec4(normalize(gNormal + vec3(bump.x, 0.0, bump.y) * gRough * near * 0.9), 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.directDiffuse *= smoothstep(0.0, 1.0, gBake.z);
      reflectedLight.indirectDiffuse *= clamp(gBake.w * 1.4, 0.35, 1.25);`);
  };
  m.userData.uniforms = u;
  return m;
}

// ---------- Trees ----------
// One fir bough drawn from above: a spine, side twigs with needles, and snow lying along the middle.
function boughTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d'), rnd = random(11); g.lineCap = 'round';
  const needles = (x0, y0, x1, y1, len) => {
    const n = Math.hypot(x1 - x0, y1 - y0) / 1.7, a = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, b = a + side * (0.65 + rnd() * 0.45), l = len * (1 - t * 0.45) * (0.7 + rnd() * 0.5), v = 0.55 + rnd() * 0.6;
      g.strokeStyle = `rgb(${50 * v | 0},${84 * v | 0},${60 * v | 0})`; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l); g.stroke();
    }
  };
  const twigs = [];
  for (let i = 0; i < 11; i++) for (const side of [-1, 1]) { const t = 0.06 + i / 12, y = 250 - t * 238, w = Math.sin(Math.min(1, t * 1.9 + 0.12) * Math.PI * 0.5) * (1 - t) * 62 + 8; twigs.push([64, y, 64 + side * w * (0.85 + rnd() * 0.25), y - w * 0.62]); }
  for (const t of twigs) needles(...t, 13); needles(64, 252, 64, 12, 13);
  for (const [x0, y0, x1, y1] of twigs) for (let k = 0; k < 5; k++) { const t = rnd() * 0.75, v = 218 + rnd() * 36 | 0; g.fillStyle = `rgba(${v - 8},${v},${v + 3},.92)`; g.beginPath(); g.ellipse(x0 + (x1 - x0) * t + rnd() * 5 - 2.5, y0 + (y1 - y0) * t + rnd() * 5 - 2.5, 2 + rnd() * 4.5 * (1 - t), 2 + rnd() * 3, rnd() * 3, 0, 7); g.fill(); }
  for (let k = 0; k < 44; k++) { const t = rnd(), v = 222 + rnd() * 32 | 0; g.fillStyle = `rgba(${v - 6},${v},${v + 3},.92)`; g.beginPath(); g.ellipse(64 + (rnd() - 0.5) * 15 * (1 - t), 248 - t * 225, 3 + rnd() * 4 * (1 - t), 4 + rnd() * 4, 0, 0, 7); g.fill(); }
  g.fillStyle = '#15271d'; g.fillRect(0, 248, 8, 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// Folded, drooping boughs spiralling up a dark core, so no storeys show. No two shapes in the set are alike.
function firTree(seed) {
  const rnd = random(seed), p = [], n = [], uv = [], c = [], boughs = 84, bend = (rnd() - 0.5) * 0.05, full = 0.85 + rnd() * 0.3;
  const vert = (v, u, w, shade, up) => { p.push(...v); const l = Math.hypot(v[0], v[2]) || 1, m = Math.hypot(1, up); n.push(v[0] / l / m, up / m, v[2] / l / m); uv.push(u, w); c.push(shade, shade, shade); };
  const lean = y => bend * y * y;
  for (let i = 0; i < boughs; i++) {
    // Closer together towards the top, where they are shorter.
    const t = Math.pow((i + rnd() * 0.9) / boughs, 0.86), y = 0.07 + t * 0.90, a = i * 2.39996 + (rnd() - 0.5) * 0.9, r = (0.225 * Math.pow(1 - t, 0.78) + 0.018) * full * (0.62 + rnd() * 0.55);
    const wide = r * 0.40 + 0.010, fall = r * (0.62 - t * 1.0 + rnd() * 0.35), ca = Math.cos(a), sa = Math.sin(a), age = 0.75 + rnd() * 0.35, o = lean(y);
    const at = (d, s, h) => [ca * d - sa * s + o, y + h, sa * d + ca * s], A = at(0, 0, 0.012), T = at(r, 0, -fall);
    for (const s of [-1, 1]) {
      const B = at(r * 0.12, s * wide * 0.75, -0.01 - fall * 0.1), F = at(r * 0.92, s * wide, -fall - wide * 0.45), u = 0.5 + s * 0.5;
      for (const v of [[A, 0.5, 0, 0.34 * age, 0.8], [B, u, 0.05, 0.36 * age, 0.4], [T, 0.5, 1, 1.05 * age, 1], [T, 0.5, 1, 1.05 * age, 1], [B, u, 0.05, 0.36 * age, 0.4], [F, u, 0.95, 0.82 * age, 0.6]]) vert(...v);
    }
  }
  // The core stops daylight showing through; its texture spot is plain dark needles.
  for (let i = 0; i < 7; i++) { const a = i / 7 * 6.2832, b = (i + 1) / 7 * 6.2832, R = 0.105 * full; for (const v of [[Math.cos(b) * R, 0.06, Math.sin(b) * R], [Math.cos(a) * R, 0.06, Math.sin(a) * R], [lean(0.93), 0.93, 0]]) vert(v, 0.02, 0.005, 0.5, 0.2); }
  for (let i = 0; i < 4; i++) { const a = i * 1.5708, b = a + 1.5708, R = 0.014; vert([Math.cos(a) * R, -0.03, Math.sin(a) * R], 0.02, 0.005, 0.6, 0); vert([0, 0.2, 0], 0.02, 0.005, 0.6, 0); vert([Math.cos(b) * R, -0.03, Math.sin(b) * R], 0.02, 0.005, 0.6, 0); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
// Seen from further away: a ragged spire, dark with broken snow.
function farTree(seed) {
  const rnd = random(seed), p = [], c = [], sides = 6;
  for (const [y0, y1, r] of [[0.05, 0.44, 0.205], [0.22, 0.62, 0.17], [0.42, 0.80, 0.125], [0.62, 1, 0.075]]) {
    const ring = Array.from({ length: sides }, (_, i) => { const a = (i + rnd() * 0.6) / sides * Math.PI * 2, q = r * (0.72 + rnd() * 0.5); return [Math.cos(a) * q, y0 + (rnd() - 0.5) * 0.05, Math.sin(a) * q]; });
    for (let i = 0; i < sides; i++) { p.push(...ring[(i + 1) % sides], ...ring[i], 0, y1, 0); const s = rnd() * 0.26; c.push(0.03 + s * 0.8, 0.062 + s * 0.85, 0.045 + s * 0.9, 0.03, 0.062, 0.045, 0.26 + s, 0.32 + s, 0.33 + s); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals(); return g;
}
// Conifers standing in the mapped woods around the runs, up to a budget the device can draw. The nearest few hundred are
// drawn bough by bough; `look(camera)` moves that circle, and the simple ones inside it step aside in the shader.
export function plantTrees({ box, maskAt, ground, litAt, budget, detail, sun }) {
  const rnd = random(7), spots = [], wide = box.max.x - box.min.x, long = box.max.z - box.min.z;
  // Measure how much of the area is wooded, then space the trees to use the whole budget.
  let hits = 0; const wooded = (x, z) => maskAt(x, z, 0) > 90 && maskAt(x, z, 2) < 40;
  for (let i = 0; i < 4000; i++) if (wooded(box.min.x + rnd() * wide, box.min.z + rnd() * long)) hits++;
  const gap = Math.max(9, Math.sqrt(wide * long * hits / 4000 / budget));
  for (let z = box.min.z; z < box.max.z; z += gap) for (let x = box.min.x; x < box.max.x; x += gap) {
    const px = x + (rnd() - 0.5) * gap * 1.5, pz = z + (rnd() - 0.5) * gap * 1.5; if (spots.length >= budget || !wooded(px, pz)) continue;
    const h = 15 + Math.pow(rnd(), 1.4) * 19; spots.push({ x: px, y: ground(px, pz) - 0.8, z: pz, h, w: h * (0.85 + rnd() * 0.45), turn: rnd() * 6.28, tone: (0.5 + 0.5 * litAt(px, pz)) * (0.78 + rnd() * 0.4) });
  }
  const reach = { value: 0 }, eye = { value: new THREE.Vector3() }, M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3(), tone = new THREE.Color();
  // Trees on the wrong side of the circle shrink to nothing.
  const split = (m, near) => { m.onBeforeCompile = s => { s.uniforms.uReach = reach; s.uniforms.uEye = eye; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uReach; uniform vec3 uEye;').replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed *= step(0.0, ${near ? '' : '-'}(uReach - distance(instanceMatrix[3].xyz, uEye)));`); }; m.customProgramCacheKey = () => `tree${near}`; return m; };
  const group = new THREE.Group(), put = (mesh, i, s) => { mesh.setMatrixAt(i, M.compose(at.set(s.x, s.y, s.z), q.setFromAxisAngle(up, s.turn), size.set(s.w, s.h, s.w))); mesh.setColorAt(i, tone.setScalar(s.tone)); };
  const farMaterial = split(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), false);
  for (let k = 0; k < 3; k++) { const mine = spots.filter((_, i) => i % 3 === k), mesh = new THREE.InstancedMesh(farTree(20 + k), farMaterial, mine.length); mine.forEach((s, i) => put(mesh, i, s)); mesh.frustumCulled = false; group.add(mesh); }
  const nearMaterial = split(new THREE.MeshLambertMaterial({ map: boughTexture(), vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.32, alphaToCoverage: true }), true);
  // Light the underside of a bough like its top: snow glow fills it in real life.
  const near = [31, 32, 33, 34].map(seed => { const m = new THREE.InstancedMesh(firTree(seed), nearMaterial, detail); m.count = 0; m.frustumCulled = false; group.add(m); return m; });
  // Each near tree throws a soft shadow laid along the slope, away from the sun.
  const blot = document.createElement('canvas'); blot.width = 64; blot.height = 128; { const g = blot.getContext('2d'); g.fillStyle = 'rgba(255,255,255,.13)'; for (let i = 0; i < 12; i++) { const e = i * 1.1; g.beginPath(); g.moveTo(32, 6 + e * 1.6); g.lineTo(56 - e, 112 - e * 0.6); g.quadraticCurveTo(32, 127 - e, 8 + e, 112 - e * 0.6); g.fill(); } }
  const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.42), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(blot), color: 0x1c2f4d, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), detail);
  shade.count = 0; shade.frustumCulled = false; shade.renderOrder = 1; group.add(shade);
  const flat = Math.hypot(sun.x, sun.z), sx = sun.x / flat, sz = sun.z / flat, X = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3();
  const cast = s => { const l = s.h * 1.05, w = s.w * 0.52, y = ground(s.x, s.z); Z.set(sx * l, y - ground(s.x - sx * l, s.z - sz * l), sz * l); X.set(sz * w, ground(s.x + sz * w, s.z - sx * w) - y, -sx * w); shade.setMatrixAt(shade.count++, M.makeBasis(X, Y, Z).setPosition(s.x, y + 0.5, s.z)); };
  const CELL = 200, cells = new Map(), last = new THREE.Vector3(1e9, 0, 0); spots.forEach((s, i) => { s.kind = i % near.length; const k = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(s); });
  // The budget spreads trees thinly over a whole resort, so the woods next to the camera are filled in as it arrives.
  const filled = new Set(), fill = k => {
    if (filled.has(k)) return; filled.add(k); const [ci, cj] = k.split(',').map(Number), more = random(ci * 7919 + cj * 104729), list = cells.get(k) ?? [];
    for (let n = 0; n < 170; n++) { const x = (ci + more()) * CELL, z = (cj + more()) * CELL; if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z || !wooded(x, z)) continue; const h = 9 + Math.pow(more(), 1.3) * 22; list.push({ x, y: ground(x, z) - 0.8, z, h, w: h * (0.85 + more() * 0.45), turn: more() * 6.28, tone: (0.5 + 0.5 * litAt(x, z)) * (0.75 + more() * 0.4), kind: n % near.length, extra: true }); }
    cells.set(k, list);
  };
  group.userData.look = camera => {
    if (camera.position.distanceTo(last) < 25) return; last.copy(camera.position); eye.value.copy(last);
    const R = 750, found = [], ci = Math.floor(last.x / CELL), cj = Math.floor(last.z / CELL), n = Math.ceil(R / CELL);
    for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) { const k = `${i},${j}`; if (Math.abs(i - ci) < 3 && Math.abs(j - cj) < 3) fill(k); for (const s of cells.get(k) ?? []) { const d = Math.hypot(s.x - last.x, s.y - last.y, s.z - last.z); if (d < (s.extra ? 420 : R + 25)) found.push([d, s]); } }
    found.sort((a, b) => a[0] - b[0]); reach.value = found.length > detail ? found[detail - 1][0] - 25 : R; found.length = Math.min(found.length, detail);
    for (const m of near) m.count = 0; shade.count = 0; for (const [, s] of found) { const m = near[s.kind]; put(m, m.count++, s); if (litAt(s.x, s.z) > 0.5) cast(s); } shade.instanceMatrix.needsUpdate = true;
    for (const m of near) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  };
  return group;
}

// ---------- Buildings ----------
// Sixteen window bays, four floors by four, so no wall repeats obviously: blinds, curtains, a few lit rooms, balconies.
function facade() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'), rnd = random(9); g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const x = i * 128, y = j * 128, box = (col, a, b, w, h) => { g.fillStyle = col; g.fillRect(x + a, y + b, w, h); };
    box(`rgba(0,0,0,${rnd() * 0.05})`, 0, 0, 128, 128); box('#cfcfcf', 0, 122, 128, 6); box('#f7f7f7', 25, 25, 78, 72);
    const lit = rnd() < 0.16, pane = g.createLinearGradient(0, y + 30, 0, y + 92); pane.addColorStop(0, lit ? '#ffdf9e' : '#7f93a6'); pane.addColorStop(1, lit ? '#e0a552' : '#222d38'); g.fillStyle = pane; g.fillRect(x + 30, y + 30, 68, 62);
    if (rnd() < 0.4) box('#d8d6d0', 30, 30, 68, 10 + rnd() * 30); if (rnd() < 0.35) { box('#c9c4ba', 30, 30, 13, 62); box('#c9c4ba', 85, 30, 13, 62); }
    box('#f7f7f7', 62, 30, 4, 62); box('#8e8e8e', 22, 97, 84, 5);
    if (j % 2) { box('#6f7478', 14, 84, 100, 4); for (let k = 0; k < 13; k++) box('#7d8286', 15 + k * 8, 84, 2, 32); box('#a9adb0', 10, 114, 108, 7); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const STRETCH = 1.25;     // buildings are drawn a little taller than life, less than the terrain, so they keep their proportions
// Mapped footprints: gabled chalets where the plan is a simple small rectangle, flat snow-filled roofs otherwise.
// Heights come from the map where it has them, otherwise from the size of the footprint; colours are illustrative.
export function raiseBuildings({ buildings, box, ground, limit, clear }) {
  const near = buildings.filter(b => b.pts.length > 3 && b.pts[0].x > box.min.x && b.pts[0].x < box.max.x && b.pts[0].z > box.min.z && b.pts[0].z < box.max.z)
    .map(b => { let ring = b.pts.map(q => new THREE.Vector2(q.x, q.z)); if (ring[0].distanceTo(ring.at(-1)) < 0.5) ring.pop(); ring = ring.filter((q, i) => q.distanceTo(ring[(i + 1) % ring.length]) > 0.4); if (THREE.ShapeUtils.isClockWise(ring)) ring.reverse(); return { h: b.h, ring, area: Math.abs(THREE.ShapeUtils.area(ring)), mid: ring.reduce((a, q) => a.add(q), new THREE.Vector2()).divideScalar(ring.length || 1) }; })
    // The lift models bring their own station.
    .filter(b => b.ring.length > 2 && b.area > 14 && !clear.some(s => Math.hypot(b.mid.x - s.x, b.mid.y - s.z) < 14 + Math.sqrt(b.area) * 0.5)).sort((a, b) => b.area - a.area).slice(0, limit);
  const W = { p: [], c: [], t: [] }, R = { p: [], c: [] }, snow = [0.90, 0.925, 0.955], eave = [0.13, 0.11, 0.10];
  const quad = (o, a, b, d, e, k, q) => { o.p.push(...a, ...b, ...d, ...d, ...b, ...e); for (let i = 0; i < 6; i++) o.c.push(...k); if (q) o.t.push(q[0], q[1], q[0], q[3], q[2], q[1], q[2], q[1], q[0], q[3], q[2], q[3]); };
  const chalet = [[0.27, 0.17, 0.10], [0.36, 0.24, 0.15], [0.17, 0.12, 0.09], [0.62, 0.56, 0.46], [0.42, 0.40, 0.38], [0.45, 0.16, 0.10], [0.20, 0.26, 0.30]], hotel = [[0.70, 0.64, 0.54], [0.55, 0.52, 0.48], [0.74, 0.71, 0.66], [0.36, 0.27, 0.21], [0.46, 0.35, 0.27], [0.30, 0.32, 0.35]];
  near.forEach((b, n) => {
    const rnd = random(n * 31 + Math.round(b.area)), tint = 0.88 + rnd() * 0.24, pick = l => l[Math.floor(rnd() * l.length)].map(v => v * tint);
    // The tightest rectangle that follows one of the walls.
    let fit = null;
    b.ring.forEach((a, i) => {
      const e = b.ring[(i + 1) % b.ring.length].clone().sub(a).normalize(); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (const q of b.ring) { const u = q.x * e.x + q.y * e.y, v = -q.x * e.y + q.y * e.x; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const area = (u1 - u0) * (v1 - v0); if (!fit || area < fit.area) fit = { e, u0, u1, v0, v1, area };
    });
    const gabled = b.area < 650 && b.area / fit.area > 0.72 && fit.v1 - fit.v0 < 24 && fit.u1 - fit.u0 < 44;
    const floors = b.h ? Math.max(1, Math.round(b.h / 3.2)) : b.area < 60 ? 1 : b.area < 420 ? 2 : b.area < 900 ? 3 : b.area < 2200 ? 4 : 5, tall = floors * 3.1 * STRETCH;
    let ring = b.ring; const xy = (u, v) => new THREE.Vector2(fit.e.x * u - fit.e.y * v, fit.e.y * u + fit.e.x * v);
    if (gabled) { if (fit.u1 - fit.u0 < fit.v1 - fit.v0) { const o = fit; fit = { e: new THREE.Vector2(-o.e.y, o.e.x), u0: o.v0, u1: o.v1, v0: -o.u1, v1: -o.u0 }; } ring = [xy(fit.u0, fit.v0), xy(fit.u1, fit.v0), xy(fit.u1, fit.v1), xy(fit.u0, fit.v1)]; }
    const hs = ring.map(q => ground(q.x, q.y)), y0 = Math.min(...hs) - 2, foot = hs.reduce((a, h) => a + h, 0) / hs.length, y1 = foot + tall, k = pick(gabled ? chalet : hotel), u = Math.floor(rnd() * 4) / 4, v = Math.floor(rnd() * 4) / 4;
    ring.forEach((a, i) => {
      const d = ring[(i + 1) % ring.length], bays = Math.max(1, Math.round(a.distanceTo(d) / 4.2)) / 4, base = foot + 0.4;
      quad(R, [a.x, y0, a.y], [a.x, base, a.y], [d.x, y0, d.y], [d.x, base, d.y], [0.33, 0.33, 0.34]);     // plain plinth into the slope
      if (a.distanceTo(d) < 2.2) quad(R, [a.x, base, a.y], [a.x, y1, a.y], [d.x, base, d.y], [d.x, y1, d.y], k); else quad(W, [a.x, base, a.y], [a.x, y1, a.y], [d.x, base, d.y], [d.x, y1, d.y], k, [u, v, u + bays, v + floors / 4]);
      if (!gabled) quad(R, [a.x, y1, a.y], [a.x, y1 + 1.1, a.y], [d.x, y1, d.y], [d.x, y1 + 1.1, d.y], k.map(q => q * 0.7));
    });
    if (gabled) {
      const mid = (fit.v0 + fit.v1) / 2, half = (fit.v1 - fit.v0) / 2, rise = half * (0.62 + rnd() * 0.3), o = 1.1, drop = rise / half * o, P = (uu, vv, y) => { const q = xy(uu, vv); return [q.x, y, q.y]; };
      for (const uu of [fit.u0, fit.u1]) { R.p.push(...P(uu, fit.v0, y1), ...P(uu, fit.v1, y1), ...P(uu, mid, y1 + rise)); for (let i = 0; i < 3; i++) R.c.push(...k.map(q => q * 0.92)); }
      for (const s of [-1, 1]) {
        const e = mid + s * (half + o), A = fit.u0 - o, B = fit.u1 + o, lo = y1 - drop, hi = y1 + rise;
        for (const [up, col] of [[0, eave], [0.95, snow]]) quad(R, P(A, e, lo + up), P(A, mid, hi + up), P(B, e, lo + up), P(B, mid, hi + up), col);
        quad(R, P(A, e, lo), P(A, e, lo + 0.95), P(B, e, lo), P(B, e, lo + 0.95), snow);
        for (const uu of [A, B]) quad(R, P(uu, e, lo), P(uu, e, lo + 0.95), P(uu, mid, hi), P(uu, mid, hi + 0.95), snow);
      }
      if (rnd() < 0.5) { const at = P(fit.u0 + (fit.u1 - fit.u0) * 0.3, mid + half * 0.35, 0); crate(at[0], y1 + rise * 0.4, at[2], 1.1, rise * 0.6 + 2.6, [0.30, 0.25, 0.23]); }
    } else {
      for (const [i, j, l] of THREE.ShapeUtils.triangulateShape(ring, [])) { R.p.push(ring[i].x, y1 + 0.7, ring[i].y, ring[l].x, y1 + 0.7, ring[l].y, ring[j].x, y1 + 0.7, ring[j].y); for (let q = 0; q < 3; q++) R.c.push(...snow); }
      // Stair heads and plant on the big roofs, kept to spots that are over the building.
      if (b.area > 700) for (let i = Math.floor(rnd() * 3); i > 0; i--) { const q = b.mid.clone().lerp(ring[Math.floor(rnd() * ring.length)], 0.15 + rnd() * 0.35); if (inside(q, ring)) crate(q.x, y1 + 0.5, q.y, 3 + rnd() * 3, 3 + rnd() * 1.5, k.map(w => w * 0.8)); }
    }
  });
  function crate(x, y, z, w, h, k) {
    const s = w / 2, q = [[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]];
    q.forEach((a, i) => { const d = q[(i + 1) % 4]; quad(R, [a[0], y, a[1]], [a[0], y + h, a[1]], [d[0], y, d[1]], [d[0], y + h, d[1]], k); }); quad(R, [q[0][0], y + h, q[0][1]], [q[3][0], y + h, q[3][1]], [q[1][0], y + h, q[1][1]], [q[2][0], y + h, q[2][1]], snow);
  }
  const mesh = (o, map) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3)); if (map) g.setAttribute('uv', new THREE.Float32BufferAttribute(o.t, 2)); g.computeVertexNormals(); return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide })); };
  const group = new THREE.Group(); group.add(mesh(W, facade()), mesh(R, null)); return group;
}
function inside(q, ring) { let hit = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a.y > q.y) !== (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) hit = !hit; } return hit; }

export const CABLE = 24, SIDE = 5;     // metres: cable height (stretched like the terrain) and how far each cable is from the line
// ---------- Lift models: metres, +z along the line ----------
const paint = (g, color) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const k = new THREE.Color(color), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) k.toArray(a, i); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
const block = (w, h, d, x, y, z, color) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const rod = (r, a, b, color, r2 = r) => { const p = new THREE.Vector3(...a), v = new THREE.Vector3(...b).sub(p), l = v.length(); return paint(new THREE.CylinderGeometry(r2, r, l, 8).translate(0, l / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize())).translate(p.x, p.y, p.z), color); };
// A box with rounded corners, tapered towards its top and bottom like a moulded cabin shell.
function shell(w, h, d, r, taper, color) {
  const g = new THREE.BoxGeometry(w, h, d, 6, 8, 6), p = g.attributes.position, v = new THREE.Vector3(), c = new THREE.Vector3(), half = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); c.copy(v).clamp(half.clone().negate(), half); v.sub(c).normalize().multiplyScalar(v.lengthSq() ? r : 0).add(c); const k = 1 - taper * Math.pow(Math.abs(v.y) / (h / 2), 2); p.setXYZ(i, v.x * k, v.y, v.z * k); }
  g.computeVertexNormals(); return paint(g, color);
}
// The cable grip is at the origin; everything hangs below it.
function cabinModel(color) {
  const glass = '#16222c', trim = '#23292f', parts = [], y = -6.4;
  parts.push(shell(3.5, 3.9, 3.9, 0.75, 0.13, color).translate(0, y, 0), shell(3.56, 1.75, 3.2, 0.3, 0.02, glass).translate(0, y + 0.45, 0), shell(2.8, 1.75, 3.96, 0.3, 0.02, glass).translate(0, y + 0.45, 0));
  for (const x of [-1, 1]) for (const z of [-1.62, 1.62]) parts.push(rod(0.13, [x * 1.62, y - 0.7, z], [x * 1.56, y + 1.45, z], color));
  parts.push(block(0.1, 3.0, 0.1, 1.79, y - 0.1, 0, trim), block(3.0, 0.22, 3.3, 0, y - 1.95, 0, trim), block(1.5, 0.3, 1.9, 0, y + 2.0, 0, trim));   // door seam, skid, roof mount
  for (const z of [-0.9, -0.45, 0.45, 0.9]) parts.push(block(0.22, 1.1, 0.16, 1.86, y - 0.95, z, '#aeb6bd'));   // ski racks on the door
  parts.push(rod(0.14, [0, y + 2.1, 0], [0.75, y + 3.4, 0], '#9aa3ab'), rod(0.14, [0.75, y + 3.4, 0], [0.75, -0.9, 0], '#9aa3ab'), rod(0.14, [0.75, -0.9, 0], [0, 0, 0], '#9aa3ab'), block(0.5, 0.55, 1.5, 0, 0, 0, '#4a525a'));
  return mergeGeometries(parts);
}
function chairModel(seats, color) {
  const w = Math.max(1.5, seats * 0.85), steel = '#8d969e', parts = [], y = -6.6;
  parts.push(block(0.4, 0.45, 1.1, 0, 0, 0, '#4a525a'), rod(0.12, [0, 0, 0], [0.5, -1, -0.5], steel), rod(0.12, [0.5, -1, -0.5], [0.4, y + 2.6, -0.7], steel), rod(0.1, [-w / 2, y + 2.6, -0.7], [w / 2, y + 2.6, -0.7], steel));
  for (const x of [-1, 1]) { parts.push(rod(0.09, [x * w / 2, y + 2.6, -0.7], [x * w / 2, y, -0.55], steel), rod(0.08, [x * w / 2, y, -0.55], [x * w / 2, y + 0.05, 0.75], steel), rod(0.07, [x * w / 2, y + 1.0, -0.6], [x * w / 2, y + 0.95, 0.85], steel)); }
  for (let i = 0; i < seats; i++) { const x = (i + 0.5) / seats * w - w / 2, s = w / seats * 0.88; parts.push(shell(s, 0.24, 1.25, 0.1, 0, color).translate(x, y + 0.05, 0.1), shell(s, 1.25, 0.22, 0.1, 0, color).rotateX(-0.14).translate(x, y + 0.85, -0.66)); }
  parts.push(rod(0.07, [-w / 2, y + 0.95, 0.85], [w / 2, y + 0.95, 0.85], '#d8b02c'), rod(0.06, [-w / 2, y - 1.0, 0.95], [w / 2, y - 1.0, 0.95], steel), rod(0.05, [0, y + 0.95, 0.85], [0, y - 1.0, 0.95], steel));
  return mergeGeometries(parts);
}
function towerModel(big) {
  const steel = big ? '#c9d0d5' : '#8f999f', parts = [rod(big ? 1.0 : 0.62, [0, -4, 0], [0, CABLE - 0.6, 0], steel, big ? 0.62 : 0.4), block(SIDE * 2 + 2.2, 0.75, 0.8, 0, CABLE - 1.1, 0, steel), rod(0.13, [0, CABLE - 1, 0], [0, CABLE + 2, 0], steel), block(SIDE * 2 + 1, 0.25, 0.3, 0, CABLE + 2, 0, steel), block(0.5, CABLE - 4, 0.14, 0, CABLE / 2, big ? -0.98 : -0.66, '#6d767d')];
  for (const x of [-SIDE, SIDE]) {
    parts.push(block(0.3, 0.4, 5.2, x, CABLE - 0.75, 0, '#454d54'), block(0.9, 0.12, 5.2, x + Math.sign(x) * 0.95, CABLE - 1.4, 0, '#7c858c'));
    for (let i = 0; i < 6; i++) parts.push(paint(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10).rotateZ(Math.PI / 2).translate(x, CABLE - 0.38, -2.25 + i * 0.9), '#20262b'));
  }
  return mergeGeometries(parts);
}
// A drive station: moulded canopy over the bullwheel, on two legs; gondolas get a glazed hall around it. +z is outward.
function stationModel(big) {
  const w = big ? 17 : 13, l = big ? 25 : 17, y = big ? 11 : 10, parts = [shell(w, 3.8, l, 1.7, 0.10, '#dfe5ea').translate(0, y + 1.9, 0), shell(w + 0.12, 0.7, l * 0.86, 0.3, 0, '#26303a').translate(0, y + 1.5, 0), paint(new THREE.CylinderGeometry(SIDE, SIDE, 0.6, 28).translate(0, y - 0.6, l * 0.12), '#3b444c')];
  for (const z of [-l * 0.26, l * 0.26]) parts.push(block(1.5, y + 5, 1.8, 0, (y - 5) / 2, z, '#98a2aa'));
  parts.push(shell(w * 0.9, 0.7, l * 0.92, 0.35, 0, '#f6f9fb').translate(0, y + 3.95, 0));      // snow on the roof
  if (big) {
    parts.push(block(w - 2, y + 4, l * 0.62, 0, (y - 4) / 2 - 0.2, l * 0.17, '#5b4a3c'), block(w - 1.7, y * 0.42, l * 0.56, 0, y * 0.6, l * 0.17, '#1c2833'));
    for (let i = -2; i <= 2; i++) parts.push(block(w - 1.5, y * 0.44, 0.3, 0, y * 0.6, l * 0.17 + i * l * 0.125, '#d2d8dc'));
  } else parts.push(block(4.2, 8, 4.2, w * 0.62 + 2, 1, l * 0.1, '#6b5745'), block(4.3, 1.7, 3.2, w * 0.62 + 2, 3.1, l * 0.1, '#1c2833'), block(5.2, 0.7, 5.2, w * 0.62 + 2, 5.3, l * 0.1, '#f6f9fb'));   // operator's hut
  return mergeGeometries(parts);
}
const LIVERY = ['#c5cdd3', '#b3301f', '#e3e7ea', '#1d5a8c', '#d99a1c'];
// Towers, stations and carriers for each lift. Tower and carrier positions are illustrative.
export function buildLifts(lifts, ground) {
  const group = new THREE.Group(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const metal = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 55, specular: 0x55606a, side: THREE.DoubleSide });
  const place = (geo, list, y) => { if (!list.length) return; const m = new THREE.InstancedMesh(geo, metal, list.length); list.forEach((s, i) => m.setMatrixAt(i, M.compose(at.set(s.x, ground(s.x, s.z) + y, s.z), q.setFromAxisAngle(up, s.turn), one))); m.frustumCulled = false; group.add(m); };
  for (const big of [true, false]) {
    const mine = lifts.filter(l => l.kind !== 'carpet' && (l.kind === 'cabin') === big);
    place(towerModel(big), mine.flatMap(l => { const n = Math.max(1, Math.round(l.length / (big ? 170 : 120))); return Array.from({ length: n - 1 }, (_, i) => point(l, l.length * (i + 1) / n)); }), 0);
    place(stationModel(big), mine.flatMap(l => [0, l.length].map(d => { const s = point(l, d); return d ? s : { ...s, turn: s.turn + Math.PI }; })), 0);
  }
  const shapes = {}, shape = (key, make) => (shapes[key] ??= make()); let cabins = 0;
  for (const l of lifts) {
    if (l.kind === 'carpet' || l.kind === 'drag') continue;
    const big = l.kind === 'cabin', seats = Math.min(8, l.seats || 2), color = LIVERY[cabins % LIVERY.length]; if (big) cabins++;
    const gap = big ? 95 : 42, n = Math.max(2, Math.floor(l.length * 2 / gap)), mesh = new THREE.InstancedMesh(big ? shape(color, () => cabinModel(color)) : shape(seats, () => chairModel(seats, '#27323c')), metal, n);
    // One loop: up on the right, down on the left, dropping to platform height through the stations.
    l.move = shift => {
      for (let i = 0; i < n; i++) {
        const d = (i / n * 2 * l.length + shift) % (2 * l.length), down = d > l.length, along = down ? 2 * l.length - d : d, s = point(l, along), side = down ? -SIDE : SIDE;
        mesh.setMatrixAt(i, M.compose(at.set(s.x + Math.cos(s.turn) * side, ground(s.x, s.z) + cableHeight(l, along), s.z - Math.sin(s.turn) * side), q.setFromAxisAngle(up, s.turn + (down ? Math.PI : 0)), one));
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    l.move(0); mesh.frustumCulled = false; group.add(mesh);
  }
  return group;
}
// Cables come down from the towers to the stations over the last 60 metres.
export function cableHeight(l, d) { return 9.6 + (CABLE - 9.6) * THREE.MathUtils.smoothstep(Math.min(d, l.length - d), 4, 60); }
// A point part-way along a lift, with the heading that turns +z to face along it.
export function point(l, d) {
  const t = l.track; let i = 1; while (i < t.length - 1 && t[i].d < d) i++;
  const a = t[i - 1], b = t[i], u = (d - a.d) / (b.d - a.d || 1);
  return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, turn: Math.atan2(b.x - a.x, b.z - a.z) };
}

// The surrounding country out to tens of kilometres, from the same far-terrain file the simulator uses.
export function buildHorizon(far, meta, { toWorld }, low, relief) {
  const raw = new Uint16Array(Uint8Array.from(atob(far.data), c => c.charCodeAt(0)).buffer), { gx, gy } = far, p = new Float32Array(gx * gy * 3), c = new Float32Array(gx * gy * 3), idx = [], rnd = random(5), edge = 0.0025, inside = new Uint8Array(gx * gy);
  for (let j = 0, k = 0; j < gy; j++) for (let i = 0; i < gx; i++, k++) {
    const lon = far.w + i / (gx - 1) * (far.e - far.w), lat = far.n - j / (gy - 1) * (far.n - far.s), { x, z } = toWorld(lon, lat), h = raw[k] * far.scale;
    inside[k] = lon > meta.w + edge && lon < meta.e - edge && lat > meta.s + edge && lat < meta.n - edge;
    p.set([x, low + (h - low) * relief - (inside[k] ? 160 : 6), z], k * 3);
    const wood = h > 60 && h < low + 1300 ? 0.35 + 0.4 * Math.sin(i * 0.31 + Math.sin(j * 0.23) * 2) * Math.sin(j * 0.37) + rnd() * 0.25 : 0, w = Math.max(0, Math.min(0.8, wood));
    c.set(raw[k] <= 2 ? [0.055, 0.115, 0.165] : [0.86 - w * 0.78, 0.9 - w * 0.76, 0.94 - w * 0.82], k * 3);
  }
  for (let j = 0; j < gy - 1; j++) for (let i = 0; i < gx - 1; i++) { const a = j * gx + i, b = a + 1, d = a + gx, e = d + 1; if (!(inside[a] && inside[b] && inside[d] && inside[e])) idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setIndex(idx); g.computeVertexNormals();
  // Slopes seen edge-on would otherwise be sampled outside the triangle at their edges and lose their haze: dark specks.
  const m = new THREE.MeshLambertMaterial({ vertexColors: true }), inTriangle = c => c.replace('varying float vFogDepth', 'centroid varying float vFogDepth');
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <fog_pars_vertex>', inTriangle(THREE.ShaderChunk.fog_pars_vertex));
    s.fragmentShader = s.fragmentShader.replace('#include <fog_pars_fragment>', inTriangle(THREE.ShaderChunk.fog_pars_fragment)).replace('#include <fog_fragment>', '#include <fog_fragment>\nif (!(gl_FragColor.r >= 0.0 && gl_FragColor.r < 10.0)) gl_FragColor.rgb = fogColor;');
  };
  const mesh = new THREE.Mesh(g, m), x0 = p[0], z0 = p[2], dx = (p[(gx - 1) * 3] - x0) / (gx - 1), dz = (p[(gy - 1) * gx * 3 + 2] - z0) / (gy - 1);
  mesh.userData.height = (x, z) => { const i = Math.round((x - x0) / dx), j = Math.round((z - z0) / dz); return i < 0 || j < 0 || i >= gx || j >= gy ? low : p[(j * gx + i) * 3 + 1]; };
  return mesh;
}

export const HAZE = 0xd3e1ec;
// A dome whose lowest part is exactly the haze colour, so the land fades into the sky wherever the camera looks.
export function buildSky() {
  const g = new THREE.SphereGeometry(60000, 24, 24), y = g.attributes.position, c = new Float32Array(y.count * 3), haze = new THREE.Color(HAZE), blue = new THREE.Color(0x3f7fc0), mix = new THREE.Color();
  for (let i = 0; i < y.count; i++) mix.copy(haze).lerp(blue, THREE.MathUtils.smoothstep(y.getY(i) / 60000, -0.02, 0.55)).toArray(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })); o.renderOrder = -1; o.frustumCulled = false; return o;
}
