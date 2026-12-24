// Painted tree textures, drawn into plain RGBA arrays at load so nothing has to be downloaded.
// Row 0 is the bottom of the picture, matching a DataTexture's uv (0, 0).
import * as THREE from 'three';

export const ALPHA_CUTOFF = 0.35;
export const random = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const raster = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

// An antialiased tapered stroke, kept inside `clip` ([x0, x1]) so one species never spills into the next.
export function stroke(img, x0, y0, x1, y1, w0, w1, [r, g, b], alpha = 1, clip = [0, img.width]) {
  const { data, width, height } = img, pad = Math.max(w0, w1) / 2 + 1, dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1;
  const left = Math.max(clip[0], Math.floor(Math.min(x0, x1) - pad)), right = Math.min(clip[1] - 1, Math.ceil(Math.max(x0, x1) + pad));
  const low = Math.max(0, Math.floor(Math.min(y0, y1) - pad)), high = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + pad));
  for (let y = low; y <= high; y++) for (let x = left; x <= right; x++) {
    const t = Math.min(1, Math.max(0, ((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / l2));
    const w = w0 + (w1 - w0) * t, d = Math.hypot(x + 0.5 - x0 - dx * t, y + 0.5 - y0 - dy * t);
    // Strokes thinner than a pixel fade instead of breaking up.
    const a = Math.min(1, Math.max(0, w / 2 + 0.5 - d)) * Math.min(1, w) * alpha;
    if (a <= 0) continue;
    const o = (y * width + x) * 4, under = data[o + 3] / 255, out = a + under * (1 - a);
    for (const [c, v] of [[0, r], [1, g], [2, b]]) data[o + c] = (v * a + data[o + c] * under * (1 - a)) / out;
    data[o + 3] = out * 255;
  }
}

function coverage({ data, width, height }, x0, x1, scale) {
  let n = 0;
  for (let y = 0; y < height; y++) for (let x = x0; x < x1; x++) if (data[(y * width + x) * 4 + 3] * scale > ALPHA_CUTOFF * 255) n++;
  return n / ((x1 - x0) * height);
}
// Ordinary mipmaps thin alpha-tested twigs until distant trees vanish, and blend in the black of empty pixels.
// Here each level keeps the share of solid pixels of the original (per column of the atlas), and empty pixels
// take the colour of their surroundings.
// `keep` below 1 lets fine twigs open up a little with distance, so crowns stay airy.
export function foliageMipmaps(base, columns = 1, keep = 1) {
  const levels = [base], share = Array.from({ length: columns }, (_, c) => coverage(base, c * base.width / columns, (c + 1) * base.width / columns, 1) * keep);
  while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
    const src = levels.at(-1), dst = raster(Math.max(1, src.width >> 1), Math.max(1, src.height >> 1));
    for (let y = 0; y < dst.height; y++) for (let x = 0; x < dst.width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < 4; k++) {
        const o = (Math.min(src.height - 1, y * 2 + (k >> 1)) * src.width + Math.min(src.width - 1, x * 2 + (k & 1))) * 4, w = src.data[o + 3];
        r += src.data[o] * w; g += src.data[o + 1] * w; b += src.data[o + 2] * w; a += w;
      }
      if (a) dst.data.set([r / a, g / a, b / a, Math.max(1, a / 4)], (y * dst.width + x) * 4);
    }
    levels.push(dst);
  }
  for (const level of levels.slice(1)) {
    if (level.width < columns * 2) continue;
    for (let c = 0; c < columns; c++) {
      const x0 = c * level.width / columns, x1 = (c + 1) * level.width / columns;
      let lo = 0.25, hi = 8;
      for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (coverage(level, x0, x1, mid) < share[c]) lo = mid; else hi = mid; }
      for (let y = 0; y < level.height; y++) for (let x = x0; x < x1; x++) level.data[(y * level.width + x) * 4 + 3] *= hi;
    }
  }
  for (let i = levels.length - 2; i >= 0; i--) {
    const level = levels[i], parent = levels[i + 1];
    for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
      const o = (y * level.width + x) * 4; if (level.data[o + 3]) continue;
      const p = (Math.min(parent.height - 1, y >> 1) * parent.width + Math.min(parent.width - 1, x >> 1)) * 4;
      for (let c = 0; c < 3; c++) level.data[o + c] = parent.data[p + c];
    }
  }
  return levels;
}
export function foliageTexture(base, columns, anisotropy = 1, keep = 1) {
  const t = new THREE.DataTexture(base.data, base.width, base.height);
  t.mipmaps = foliageMipmaps(base, columns, keep); t.generateMipmaps = false;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy; t.needsUpdate = true;
  return t;
}
// Leaves and twigs are lit by their own normals from either side: flipping them for back faces, as three.js does
// for solid double-sided surfaces, turned half of every tree black.
export const unflipNormals = shader => shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');

// Alpha here only sets which antialiasing samples a leaf covers. Written to the canvas it would let the dark page
// behind show through as black specks, so the canvas keeps its own alpha.
export const FOLIAGE = { alphaTest: ALPHA_CUTOFF, side: THREE.DoubleSide, alphaToCoverage: true, blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };

// ---------- Bare winter broadleaves ----------
// One column each: Erman's birch, Japanese white birch, larch, beech.
export function broadleafAtlas(tileWidth = 256) {
  const W = tileWidth, H = W * 2, img = raster(W * 4, H), rnd = random(7), u = W / 128;
  const SNOW = [240, 245, 250];
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  // Boughs grow from along their parent as well as from its end, and turn gently towards the light.
  // `crown` is the ellipse [cx, cy, rx, ry] the twigs stop at, which keeps each species' outline.
  let crown;
  const outside = (x, y, tile) => Math.abs(x - (tile + 0.5) * W) > W * 0.45 || ((x - crown[0]) / crown[2]) ** 2 + (Math.max(0, y - crown[1]) / crown[3]) ** 2 > 0.9 + rnd() * 0.3;
  function grow(tile, x, y, angle, length, width, depth, bark, twig, spread) {
    const clip = [tile * W + 3, (tile + 1) * W - 3], steps = 4, shoots = [];
    let a = angle;
    for (let i = 0; i < steps; i++) {
      a += (rnd() - 0.5) * 0.3 + (Math.PI / 2 - a) * 0.05;
      const nx = x + Math.cos(a) * length / steps, ny = y + Math.sin(a) * length / steps, w = width * (1 - i / steps * 0.45);
      const tone = 0.88 + rnd() * 0.2, color = mix(twig, bark, Math.min(1, w / (2.2 * u))).map(v => v * tone);
      stroke(img, x, y, nx, ny, w, w * 0.88, color, 1, clip);
      if (w > 1.1 * u && Math.abs(Math.cos(a)) > 0.35) stroke(img, x, y + w * 0.4, nx, ny + w * 0.4, w * 0.5, w * 0.45, SNOW, 0.9, clip);
      x = nx; y = ny;
      const edge = outside(x, y, tile);
      if (i > 0 || depth < 3 || edge) shoots.push([x, y, a]);
      if (edge) break;   // still ends in twigs, not a stump
    }
    if (depth <= 0) return;
    for (const [sx, sy, sa] of shoots) for (const side of rnd() < 0.3 ? [-1, 1] : [rnd() < 0.5 ? -1 : 1])
      grow(tile, sx, sy, sa + side * spread * (0.6 + rnd() * 0.7), length * (0.45 + rnd() * 0.28), Math.max(0.42 * u, width * 0.52), depth - 1, bark, twig, spread);
  }
  // Erman's birch (dake-kanba): a short crooked pale trunk forking low into a broad crown.
  const erman = [[214, 204, 192], [128, 108, 102]];
  crown = [W * 0.5, H * 0.52, W * 0.42, H * 0.4];
  for (const [a, l, w] of [[1.75, 118, 7.5], [1.15, 112, 6], [2.25, 88, 4.5], [0.75, 80, 4]]) grow(0, W * 0.5, a === 1.75 ? 0 : 38 * u, a, l * u, w * u, 4, ...erman, 0.75);
  stroke(img, W * 0.5, 0, W * 0.5, 42 * u, 8.5 * u, 7 * u, erman[0], 1, [0, W]);
  // Japanese white birch (shirakaba): straight white trunk with dark scars, narrow airy crown.
  const birch = [[236, 232, 226], [122, 100, 98]], bx = W * 1.5;
  crown = [bx, H * 0.55, W * 0.3, H * 0.4];
  for (let y = 78; y < 236; y += 7.5) for (const s of [-1, 1]) grow(1, bx, y * u, Math.PI / 2 - s * (0.55 + rnd() * 0.35), (16 + 26 * Math.sin((y - 50) / 200 * Math.PI) ** 0.8) * u * (0.8 + rnd() * 0.4), 1.9 * u, 2, ...birch, 0.6);
  stroke(img, bx, 0, bx + 2 * u, 244 * u, 6 * u, 1.2 * u, birch[0], 1, [W, W * 2]);
  for (let y = 4; y < 215; y += 5 + rnd() * 6) { const x = bx + (rnd() - 0.6) * 3 * u; stroke(img, x, y * u, x + (1.5 + rnd() * 2) * u, y * u, 1.1 * u, 0.7 * u, [52, 46, 44], 1, [W, W * 2]); }
  // Japanese larch (karamatsu): conical, level whorls of straw-brown twigs.
  const larch = [[106, 84, 68], [150, 118, 90]], lx = W * 2.5;
  crown = [lx, H * 0.6, W * 0.46, H * 0.4];
  for (let y = 26; y < 246; y += 6.5) for (const s of [-1, 1]) grow(2, lx, y * u, Math.PI / 2 - s * (1.42 + rnd() * 0.22), (250 - y) / 224 * 50 * u * (0.75 + rnd() * 0.35), 1.5 * u, 2, ...larch, 0.7);
  stroke(img, lx, 0, lx, 252 * u, 5 * u, 1 * u, larch[0], 1, [W * 2, W * 3]);
  // Beech (buna; red alder in BC): smooth grey trunk opening into a rounded fan of fine twigs.
  const beech = [[158, 156, 152], [116, 102, 100]], cx = W * 3.5;
  crown = [cx, H * 0.6, W * 0.45, H * 0.36];
  for (const [y, a, l, w] of [[78, 1.57, 120, 5.5], [70, 2.15, 96, 4.5], [74, 0.95, 98, 4.5], [98, 1.85, 92, 3.5], [96, 1.25, 92, 3.5]]) grow(3, cx, y * u, a, l * u, w * u, 4, ...beech, 0.6);
  stroke(img, cx, 0, cx, 90 * u, 8.5 * u, 6 * u, beech[0], 1, [W * 3, W * 4]);
  return img;
}

// ---------- Snow-laden conifers ----------
// Atlas: left half, the whole tree seen from two sides (distant trees); right half, one bough from above, tip to the
// right, with a strip of bark along its bottom edge.
const BARK_V = 0.012, BOUGH = { u0: 0.5, u1: 1, v0: 0.03, v1: 1 };
function paintBough(img, needles, rime = false) {
  const S = img.height, x0 = S, rnd = random(23), clip = [x0 + 1, x0 + S - 1], mid = S * (BOUGH.v0 + BOUGH.v1) / 2, half = S * (BOUGH.v1 - BOUGH.v0) / 2 - 3;
  const greens = needles.map(c => [c >> 16, c >> 8 & 255, c & 255]), k = S / 512;
  const shoots = [];
  for (let x = 4; x < S * 0.97; x += 9 * k) for (const side of [-1, 1]) {
    const t = x / S, reach = half * Math.min(1, 0.45 + t * 2.4) * Math.pow(1 - t, 0.62) * (0.72 + rnd() * 0.32) + 8 * k, a = 0.95 - t * 0.35 + (rnd() - 0.5) * 0.25;
    shoots.push([x0 + x, mid, x0 + Math.min(S - 4, x + Math.cos(a) * reach), mid + side * Math.sin(a) * reach, reach, t]);
  }
  for (const [ax, ay, bx, by, reach, t] of shoots) {
    const dx = (bx - ax) / reach, dy = (by - ay) / reach, shade = 0.62 + 0.5 * t;   // darker in towards the trunk
    for (let d = 0; d < reach; d += 3.2 * k) for (const s of [-1, 1]) {
      const px = ax + dx * d, py = ay + dy * d, n = (9 + rnd() * 5) * k, tone = (shade + d / reach * 0.35) * (0.95 + rnd() * 0.45), c = greens[rnd() * greens.length | 0].map(v => v * tone);
      stroke(img, px, py, px + (dx * 0.6 - dy * s * 0.8) * n, py + (dy * 0.6 + dx * s * 0.8) * n, 3 * k, 1.6 * k, c, 1, clip);
    }
  }
  // Snow lies along the shoots, thick over the spine and broken towards the edges.
  for (const [ax, ay, bx, by, reach] of shoots) {
    if (rnd() < 0.1) continue;
    const end = (rime ? 0.75 : 0.42) + rnd() * (rime ? 0.25 : 0.42), white = 226 + rnd() * 24;
    for (let i = 0; i < 5; i++) {
      const a = end * i / 5, b = end * (i + 1) / 5, w = (rime ? 24 - i * 2 : 15 - i * 1.7) * k * (0.7 + rnd() * 0.6);
      if (reach * a > 0 && rnd() < 0.08) continue;
      stroke(img, ax + (bx - ax) * a, ay + (by - ay) * a, ax + (bx - ax) * b, ay + (by - ay) * b, w, w * 0.85, [white - 8, white - 1, white + 5], 0.96, clip);
    }
  }
}
// A fir built from drooping boughs. Each bough is a folded, textured strip: snow along the ridge, needles hanging
// either side, so it reads as a branch from the side and from above. Returns non-indexed arrays.
function boughGeometry(sp) {
  const position = [], normal = [], uv = [], rnd = random(41), v = (x, y, z, n, u, w) => { position.push(x, y, z); normal.push(...n); uv.push(u, w); };
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
  const sides = 5, radius = 0.17 * sp.h / 8.8;
  for (let i = 0; i < sides; i++) {
    const p = [i, i + 1].map(k => [Math.cos(k / sides * 2 * Math.PI), Math.sin(k / sides * 2 * Math.PI)]), at = (k, y, r) => v(p[k][0] * r, y, p[k][1] * r, [p[k][0], 0, p[k][1]], 0.52 + k * 0.4, BARK_V);
    at(0, 0, radius); at(1, sp.h, 0.02); at(1, 0, radius); at(0, 0, radius); at(0, sp.h, 0.02); at(1, sp.h, 0.02);
  }
  const tiers = Math.round(sp.tiers * 1.7), base = sp.h * 0.14, top = sp.h * 0.985;
  for (let tier = 0; tier < tiers; tier++) {
    const t = 1 - Math.pow(1 - tier / (tiers - 1), 1.35), count = t > 0.6 ? 4 : 5;   // tiers close up towards the top
    for (let b = 0; b < count; b++) {
      const angle = b / count * Math.PI * 2 + tier * 2.399 + rnd() * 0.5, length = (sp.len * 1.12 * Math.pow(1 - t, sp.taper) + 0.36) * (0.78 + rnd() * 0.36);
      const y = base + (top - base) * t + (rnd() - 0.5) * 0.3, wide = 0.36 * length + 0.14, drop = -0.22 + sp.droop * 1.1 + t * 0.42 + rnd() * 0.12;
      const c = Math.cos(angle), s = Math.sin(angle);
      // [along, across, height] sections: root, middle, tip. The bough arches, then hangs under its snow.
      const point = (f, side) => { const r = f * length, sag = drop * r - f * f * length * 0.16 - Math.abs(side) * wide * 0.72;
        return [[c * r - s * side * wide, y + sag, s * r + c * side * wide], unit(c * 0.55 - s * side * 0.45, 0.8, s * 0.55 + c * side * 0.45),
          BOUGH.u0 + 0.004 + (BOUGH.u1 - BOUGH.u0 - 0.008) * f, (BOUGH.v0 + BOUGH.v1) / 2 + side * (BOUGH.v1 - BOUGH.v0) / 2 * 0.98]; };
      const put = ([p, n, u, w]) => v(...p, n, u, w);
      for (const [f0, f1] of [[0, 0.55], [0.55, 1]]) for (const side of [-1, 1]) {
        const a = point(f0, 0), d = point(f1, 0), e = point(f0, side), g = point(f1, side);   // wound so the snowy side is the front
        for (const q of side > 0 ? [a, e, d, d, e, g] : [a, d, e, d, g, e]) put(q);
      }
    }
  }
  return { position, normal, uv };
}
// Draws the near tree into the atlas from one side, so the distant version has exactly its shape and snow.
function paintImpostor(img, geometry, turn, column, width, height) {
  const S = img.height, W = S / 2, depth = new Float32Array(W * S).fill(-Infinity), { position: P, uv: T } = geometry, c = Math.cos(turn), s = Math.sin(turn);
  for (let i = 0; i < P.length / 3; i += 3) {
    const q = [0, 1, 2].map(k => { const o = (i + k) * 3, x = P[o], z = P[o + 2]; return [(x * c - z * s) / width * W + W / 2, P[o + 1] / height * S, x * s + z * c, T[(i + k) * 2] * img.width, T[(i + k) * 2 + 1] * S]; });
    const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
    if (Math.abs(area) < 1e-6) continue;
    const span = k => [Math.max(0, Math.floor(Math.min(q[0][k], q[1][k], q[2][k]))), Math.min((k ? S : W) - 1, Math.ceil(Math.max(q[0][k], q[1][k], q[2][k])))];
    const [xa, xb] = span(0), [ya, yb] = span(1);
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const px = x + 0.5, py = y + 0.5;
      const b = ((px - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (py - q[0][1])) / area, d = ((q[1][0] - q[0][0]) * (py - q[0][1]) - (px - q[0][0]) * (q[1][1] - q[0][1])) / area, a = 1 - b - d;
      if (a < 0 || b < 0 || d < 0) continue;
      const at = k => a * q[0][k] + b * q[1][k] + d * q[2][k], z = at(2), i0 = y * W + x;
      if (z <= depth[i0]) continue;
      const src = (Math.min(S - 1, at(4) | 0) * img.width + Math.min(img.width - 1, at(3) | 0)) * 4;
      if (img.data[src + 3] < 128) continue;
      depth[i0] = z;
      const shade = Math.min(1, 0.8 + 0.2 * z / (width * 0.3)) * (area > 0 ? 1 : UNDERSIDE), o = (y * img.width + column * W + x) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = img.data[src + k] * Math.max(0.45, shade);
      img.data[o + 3] = 255;
    }
  }
}
const UNDERSIDE = 0.42;
const toGeometry = ({ position, normal, uv }) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
};
export function createConifer(sp, size = 512) {
  const img = raster(size * 2, size), near = boughGeometry(sp);
  const bark = [sp.trunk >> 16, sp.trunk >> 8 & 255, sp.trunk & 255];
  stroke(img, size, 0, size * 2, 0, size * 0.04, size * 0.04, bark, 1, [size, size * 2]);
  paintBough(img, sp.needles, sp.rime);
  const width = 2.5 * (sp.len + 0.35), height = sp.h * 1.02;
  paintImpostor(img, near, 0, 0, width, height); paintImpostor(img, near, Math.PI / 2, 1, width, height);
  const far = { position: [], normal: [], uv: [] };
  for (const [k, dx, dz] of [[0, 1, 0], [1, 0, -1]]) for (const [side, y] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
    far.position.push(dx * side * width / 2, y * height, dz * side * width / 2);
    far.normal.push(dx * side * 0.55, 0.835, dz * side * 0.55);
    far.uv.push((k + (side + 1) / 2) * 0.25 - side * 0.002, y);
  }
  return { image: img, near: toGeometry(near), far: toGeometry(far) };
}
export function coniferMaterial(image, anisotropy) {
  const mat = new THREE.MeshLambertMaterial({ map: foliageTexture(image, 4, anisotropy), ...FOLIAGE });
  mat.onBeforeCompile = sh => {
    sh.fragmentShader = unflipNormals(sh).replace('#include <map_fragment>', `#include <map_fragment>
      if (!gl_FrontFacing && vMapUv.x > 0.5) diffuseColor.rgb *= ${UNDERSIDE};   // the shaded underside of a bough`);
  };
  mat.customProgramCacheKey = () => 'conifer';
  return mat;
}
