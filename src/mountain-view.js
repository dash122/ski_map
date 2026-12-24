// Interactive 3D mountain for the planner: the whole resort as a relief you can turn, tilt and zoom, with every
// mapped run and lift on it. Much lighter than the simulator: one terrain mesh, lines, and it only draws when something changes.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { decodeDem, analyseMountain } from './mountain-facts.js';
import { decodeLand, paintGround, bakeLight, groundMaterial, plantTrees, raiseBuildings, buildLifts, buildHorizon, buildSky, HAZE, point, cableHeight, CABLE, SIDE } from './mountain-scenery.js';

export const GRADES = {
  easy: { name: '初級', color: '#1f9148' }, mid: { name: '中級', color: '#d23c3c' }, hard: { name: '高級', color: '#15171a' }, '': { name: '未分級', color: '#5b6b7c' },
};
// Heights are drawn taller than life so relief reads on a small screen. Every figure shown stays real.
export const RELIEF = 1.7;
export const FLAT_COLOR = '#8b2fd6';
// Slope shading bands, upper limit in degrees.
export const SLOPES = [[3, '#b9a2dc', '< 3°'], [12, '#e8f1e4', '3–12°'], [20, '#bfe0a8', '12–20°'], [28, '#f6d55c', '20–28°'], [35, '#ee8a3c', '28–35°'], [90, '#c4303c', '> 35°']];

const get = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };

export async function createMountainView(host, resort, { onSelect = () => {}, card = () => null, signal, pad = { bottom: 0, left: 0 } } = {}) {
  const [meta, osm, land] = await Promise.all([get(resort.data + 'dem.json'), get(resort.data + 'osm.json'), get(resort.data + 'land.json').catch(() => null)]);
  if (signal?.aborted) return null;
  const dem = decodeDem(meta), mountain = analyseMountain(dem, osm, resort.id);
  for (const x of [...mountain.runs, ...mountain.lifts]) x.name = x.name.replace(/\s*;\s*/g, ' / ');   // OpenStreetMap joins alternative names with ;
  const { width, depth, gx, gy, H } = dem;
  const phone = matchMedia('(pointer: coarse)').matches;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${resort.name} 立體山形圖。下方清單可用鍵盤選擇雪道。`);
  host.append(canvas);
  const labels = document.createElement('div'); labels.className = 'mv-labels'; labels.setAttribute('aria-hidden', 'true'); host.append(labels);

  const scene = new THREE.Scene(); scene.background = new THREE.Color(HAZE); scene.fog = new THREE.Fog(HAZE, 7000, 27000);
  const sky = buildSky(); scene.add(sky);
  const camera = new THREE.PerspectiveCamera(42, 1, 20, 90000);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x8396b3, 1.25));
  const sun = new THREE.DirectionalLight(0xffe9cc, 3.0); scene.add(sun);

  // ---------- Terrain ----------
  const step = gx > 700 ? (phone ? 3 : 2) : phone ? 2 : 1;
  const nx = Math.floor((gx - 1) / step) + 1, nz = Math.floor((gy - 1) / step) + 1;
  const spanX = (nx - 1) * step / (gx - 1) * width, spanZ = (nz - 1) * step / (gy - 1) * depth;
  const cx = spanX / (nx - 1), cz = spanZ / (nz - 1);
  const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), index = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let low = Infinity, high = -Infinity;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const y = H[j * step * gx + i * step]; low = Math.min(low, y); high = Math.max(high, y); }
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
    const y = low + (H[j * step * gx + i * step] - low) * RELIEF;
    pos.set([i * cx - width / 2, y, j * cz - depth / 2], k * 3);
    uv.set([i * cx / width, 1 - j * cz / depth], k * 2);
  }
  for (let j = 0, k = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++, k += 6) {
    const a = j * nx + i; index.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], k);
  }
  // Height of the drawn triangles, so lines sit on what you see rather than on the finer grid.
  function ground(x, z) {
    const fi = Math.min(nx - 1.001, Math.max(0, (x + width / 2) / cx)), fj = Math.min(nz - 1.001, Math.max(0, (z + depth / 2) / cz));
    const i = fi | 0, j = fj | 0, u = fi - i, v = fj - j, k = j * nx + i;
    const a = pos[k * 3 + 1], b = pos[k * 3 + 4], c = pos[(k + nx) * 3 + 1], d = pos[(k + nx) * 3 + 4];
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1)); geo.computeVertexNormals();
  const texture = canvasEl => {
    const t = new THREE.CanvasTexture(canvasEl); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  };
  const home = mountain.runs.filter(r => r.home), away = mountain.runs.filter(r => !r.home), homeLifts = mountain.lifts.filter(l => l.home);
  // The opening view looks up the mountain from the side its lifts start on. Low light crosses that view, so one flank of
  // every ridge is lit and the other falls into shade.
  const facing = new THREE.Vector3();
  for (const l of homeLifts) { const a = l.pts[0], b = l.pts.at(-1); facing.x += a.x - b.x; facing.z += a.z - b.z; }
  if (facing.lengthSq() < 1) facing.set(0, 0, 1);
  facing.normalize();
  sun.position.copy(facing).applyAxisAngle(new THREE.Vector3(0, 1, 0), -1.5).setY(0.62);
  const places = decodeLand(land, dem.toWorld), painted = paintGround(dem, places, mountain, phone ? 2048 : 4096, sun.position), bake = bakeLight(dem, RELIEF, sun.position);
  const mask = texture(painted.mask); mask.colorSpace = THREE.NoColorSpace;
  const maps = { map: texture(painted.color), slope: null };
  const terrain = groundMaterial({ map: maps.map, mask, bake, low, high, relief: RELIEF, gx, gy });
  scene.add(new THREE.Mesh(geo, terrain));
  // Cut sides until the surrounding country has loaded, or for good if it can't.
  let sides;
  {
    const floor = low - 220, p = [], idx = [];
    const wall = (count, at) => {
      const start = p.length / 3;
      for (let i = 0; i < count; i++) { const k = at(i) * 3; p.push(pos[k], pos[k + 1], pos[k + 2], pos[k], floor, pos[k + 2]); }
      for (let i = 0; i < count - 1; i++) { const a = start + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    };
    wall(nx, i => i); wall(nx, i => (nz - 1) * nx + i); wall(nz, j => j * nx); wall(nz, j => j * nx + nx - 1);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx);
    sides = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x7f91a3, side: THREE.DoubleSide })); scene.add(sides);
  }

  // ---------- Runs and lifts ----------
  const lineMaterials = [];
  const lines = (list, color, px, { lift = 8, opacity = 1, order = 1, depthTest = true } = {}) => {
    const p = [];
    for (const pts of list) for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]; p.push(a.x, ground(a.x, a.z) + (a.h ?? lift), a.z, b.x, ground(b.x, b.z) + (b.h ?? lift), b.z);
    }
    const m = new LineMaterial({ color, linewidth: px, transparent: opacity < 1, opacity, depthTest, depthWrite: false }); lineMaterials.push(m);
    const g = new LineSegmentsGeometry(); if (p.length) g.setPositions(p);
    const o = new LineSegments2(g, m); o.renderOrder = order; o.frustumCulled = false; o.visible = o.userData.any = p.length > 0; scene.add(o);
    return o;
  };
  const drop = o => { scene.remove(o); o.geometry.dispose(); o.material.dispose(); lineMaterials.splice(lineMaterials.indexOf(o.material), 1); };
  const between = (r, [a, b]) => r.samples.filter(s => s.d >= a && s.d <= b);
  const runLines = {};
  for (const g of Object.keys(GRADES)) runLines[g] = lines(home.filter(r => r.level === g).map(r => r.samples), GRADES[g].color, 3.2, { order: 2 });
  lines(away.map(r => r.samples), '#9aa9b8', 1.6, { opacity: 0.7 });
  const flatLines = {};
  for (const g of Object.keys(GRADES)) flatLines[g] = lines(home.filter(r => r.level === g).flatMap(r => r.flats.map(f => between(r, f))), FLAT_COLOR, 6, { lift: 9, order: 3 });
  // Lift cables follow the ground at tower height.
  for (const l of mountain.lifts) {
    l.path = [];
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 40));
      for (let k = i > 1 ? 1 : 0; k <= n; k++) l.path.push({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n });
    }
  }
  for (const l of mountain.lifts) { let d = 0; l.track = l.path.map((p, i) => ({ ...p, d: (d += i ? Math.hypot(p.x - l.path[i - 1].x, p.z - l.path[i - 1].z) : 0) })); l.length = d;
    // Extra points near the stations, where the cable comes down.
    if (l.kind !== 'carpet') l.track = [...new Set([0, 15, 30, 45, 60].flatMap(e => [e, d - e]).concat(l.track.map(t => t.d)))].filter(e => e >= 0 && e <= d).sort((a, b) => a - b).map(e => { const { x, z } = point(l, e); return { x, z, d: e }; });
  }
  // Up and down cables, eight metres either side of the mapped line.
  const beside = (l, side) => l.track.map(t => { const s = point(l, t.d); return { x: s.x + Math.cos(s.turn) * side, z: s.z - Math.sin(s.turn) * side, h: cableHeight(l, t.d) }; });
  const liftGroup = buildLifts(homeLifts, ground); scene.add(liftGroup);
  liftGroup.add(lines(homeLifts.flatMap(l => (l.kind === 'carpet' ? [l.path] : [beside(l, SIDE), beside(l, -SIDE)])), '#1f4a80', 1.6, { lift: CABLE, order: 4 }));
  lines(mountain.lifts.filter(l => !l.home).map(l => l.path), '#7c8b9a', 1.2, { lift: CABLE, opacity: 0.6 });

  // ---------- Trees and buildings around the runs ----------
  const spread = new THREE.Box3().setFromPoints([...home.flatMap(r => r.samples), ...homeLifts.flatMap(l => l.path)].map(p => new THREE.Vector3(p.x, 0, p.z))).expandByVector(new THREE.Vector3(650, 0, 650));
  spread.min.clamp(new THREE.Vector3(-width / 2, 0, -depth / 2), new THREE.Vector3(width / 2, 0, depth / 2)); spread.max.clamp(new THREE.Vector3(-width / 2, 0, -depth / 2), new THREE.Vector3(width / 2, 0, depth / 2));
  const trees = plantTrees({ box: spread, maskAt: painted.maskAt, ground, litAt: bake.litAt, budget: phone ? 18000 : 50000, detail: phone ? 900 : 2600, sun: sun.position }); scene.add(trees);
  scene.add(raiseBuildings({ buildings: places.buildings, box: spread, ground, limit: phone ? 1500 : 4000, clear: homeLifts.filter(l => l.kind !== 'carpet').flatMap(l => [l.path[0], l.path.at(-1)]) }));
  let horizon = null;
  get(resort.data + 'far.json').then(far => { if (dead) return; horizon = buildHorizon(far, meta, dem, low, RELIEF); scene.add(horizon); scene.remove(sides); invalidate(); }).catch(() => {});

  // ---------- Labels ----------
  const ICONS = { cabin: '<path d="M3 5.500 21 3M12 4.300V8M6.500 8h11a2 2 0 0 1 2 2v7a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-7a2 2 0 0 1 2-2zM4.500 14h15M12 8v6"/>', chair: '<path d="M3 5.500 21 3M13 4.200V14M6 10v4.500a2 2 0 0 0 2 2h8.500M16.500 16.500V20M6 14h11"/>' };
  ICONS.drag = ICONS.carpet = ICONS.chair;
  const tags = [];
  // Later tags win when two would overlap. `within` is how close the camera must be; `item` makes the tag a button.
  const tag = (name, cls, p, lift = 40, { item, within = Infinity, icon, color, brief } = {}) => {
    const el = document.createElement(item ? 'button' : 'span'); el.className = cls;
    if (icon) el.innerHTML = `<svg viewBox="0 0 24 24">${icon}</svg>`;
    if (color) { const i = document.createElement('i'); i.style.background = color; el.append(i); }
    const text = document.createElement('span'); text.textContent = name; el.append(text); labels.append(el);
    const t = { el, item, within, brief, chars: name.length, extra: icon ? 26 : color ? 14 : 0, at: new THREE.Vector3(p.x, ground(p.x, p.z) + lift, p.z) };
    if (item) { el.type = 'button'; el.setAttribute('aria-label', name); el.tabIndex = -1; el.addEventListener('click', () => select(item, { fly: false, at: p })); }
    tags.push(t); return t;
  };
  const size0 = Math.max(1600, spread.getSize(new THREE.Vector3()).length()) * (host.clientWidth < 800 ? 1.6 : 1);   // a narrow screen is viewed from further back
  for (const r of home.filter(r => r.name).sort((a, b) => a.length - b.length)) tag(r.name, 'mv-tag run', r.samples[Math.floor(r.samples.length * 0.45)], 30, { item: r, within: size0 * (host.clientWidth < 800 ? 0.95 : 0.62), color: GRADES[r.level].color });
  for (const kind of ['carpet', 'drag', 'chair', 'cabin']) for (const l of homeLifts.filter(l => l.kind === kind).sort((a, b) => a.length - b.length))
    tag(l.name || '纜車', `mv-tag lift ${kind}`, point(l, l.length / 2), CABLE + 14, { item: l, within: kind === 'cabin' ? Infinity : size0 * 0.85, brief: size0 * (kind === 'cabin' ? 0.8 : 0.5), icon: ICONS[kind] });
  for (const b of resort.bases) tag(b.name, 'mv-tag', dem.toWorld(b.lon, b.lat));
  const topLift = homeLifts.reduce((a, l) => (!a || l.top > a.top ? l : a), null);
  const summit = resort.peak ? dem.toWorld(resort.peak.lon, resort.peak.lat) : topLift.pts.at(-1);
  tag(`${resort.summit} ${resort.peak ? '' : '· 纜車頂站 '}${Math.round(dem.height(summit.x, summit.z))} m`, 'mv-tag peak', summit);

  // ---------- Camera ----------
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.12; controls.maxPolarAngle = 1.45;
  controls.minDistance = 140; controls.maxDistance = 20000; controls.zoomToCursor = true;
  const pts = home.length ? home.flatMap(r => [r.samples[0], r.samples.at(-1)]) : homeLifts.flatMap(l => l.pts);
  const box = new THREE.Box3().setFromPoints(pts.map(p => new THREE.Vector3(p.x, ground(p.x, p.z), p.z)));
  const middle = box.getCenter(new THREE.Vector3()), extent = Math.max(1600, box.getSize(new THREE.Vector3()).length());
  const pose = (target, dir, distance, tilt) => ({ target: target.clone(), position: target.clone().addScaledVector(dir, Math.sin(tilt) * distance).add(new THREE.Vector3(0, Math.cos(tilt) * distance, 0)) });
  const fitDistance = size => size * 0.42 / Math.tan(camera.fov * Math.PI / 360) /
    Math.min(1 - pad.bottom / host.clientHeight, camera.aspect * 0.66 * (1 - pad.left / host.clientWidth));
  const views = {
    front: () => pose(middle, facing, fitDistance(extent), 1.2),
    top: () => pose(middle, new THREE.Vector3(0, 0, 1), fitDistance(extent) * 1.05, 0.02),
  };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let flight = null, follow = null, queued = false, dead = false, frames = 0;
  const invalidate = () => { if (!queued && !dead) { queued = true; requestAnimationFrame(draw); } };
  const goTo = p => {
    follow = null;
    if (still.matches || !frames) { camera.position.copy(p.position); controls.target.copy(p.target); flight = null; }
    else flight = { from: { position: camera.position.clone(), target: controls.target.clone() }, to: p, start: performance.now() };
    invalidate();
  };
  controls.addEventListener('change', invalidate);
  controls.addEventListener('start', () => { flight = null; if (follow) { follow = null; onSelect(chosen, { following: false }); } });

  // ---------- Selection ----------
  let chosen = null, marks = [], ends = [], flatsOn = true, box3 = null, hover = null, hoverMark = null;
  const tip = document.createElement('span'); tip.className = 'mv-tip'; tip.hidden = true; labels.append(tip);
  const shown = { easy: true, mid: true, hard: true, '': true };
  // From the map: an overview box at the spot that was tapped. From a list: fly there and let the page show the details.
  function select(item, { fly = true, at = null } = {}) {
    marks.forEach(drop); marks = []; ends.forEach(t => { t.el.remove(); tags.splice(tags.indexOf(t), 1); }); ends = [];
    closeCard(); point2(null);
    chosen = item; follow = null;
    onSelect(item, { following: false, onMap: !!at });     // first: the page may move its sheet, which changes the framing
    if (item) {
      const path = item.samples ?? item.path, lift = item.samples ? 11 : CABLE;
      marks.push(lines([path], '#ffffff', 10, { lift, order: 6 }), lines([path], item.samples ? GRADES[item.level].color : '#1f5fae', 5, { lift: lift + 1, order: 7 }));
      if (item.flats?.length) marks.push(lines(item.flats.map(f => between(item, f)), FLAT_COLOR, 6, { lift: lift + 2, order: 8 }));
      ends = item.samples ? [tag('起點', 'mv-tag end', path[0], 20), tag('終點', 'mv-tag end', path.at(-1), 20)] : [];
      if (at) {
        const el = card(item);
        if (el) { el.classList.add('mv-card'); host.append(el); box3 = { el, at: new THREE.Vector3(at.x, ground(at.x, at.z) + lift, at.z) }; }
      }
      if (fly) {
        const a = path[0], b = path.at(-1), b3 = new THREE.Box3().setFromPoints(path.map(p => new THREE.Vector3(p.x, ground(p.x, p.z), p.z)));
        const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).multiplyScalar(item.samples ? 1 : -1);
        if (dir.lengthSq() < 1) dir.copy(facing);
        goTo(pose(b3.getCenter(new THREE.Vector3()), dir.normalize(), fitDistance(Math.max(600, b3.getSize(new THREE.Vector3()).length())) * 1.5, 1.08));
      }
    }
    size();
  }
  function closeCard() { box3?.el.remove(); box3 = null; invalidate(); }
  // Mouse only: light up what a click would pick.
  function point2(found) {
    const item = found?.item ?? null;
    if (item !== hover) {
      if (hoverMark) drop(hoverMark); hoverMark = null; hover = item; canvas.style.cursor = item ? 'pointer' : '';
      if (item && item !== chosen) { hoverMark = lines([item.samples ?? item.path], '#ffffff', 7, { lift: item.samples ? 8 : CABLE, order: 1.5, opacity: 0.9 }); hoverMark.material.resolution.set(host.clientWidth, host.clientHeight); }
      tip.textContent = item ? item.name || (item.samples ? '未命名雪道' : '未命名纜車') : ''; invalidate();
    }
    tip.hidden = !item || !!box3; if (item) tip.style.transform = `translate(${found.px + 14}px, ${found.py + 16}px)`;
  }
  // Is the ground between the camera and this point?
  const hidden = p => {
    const n = 48, o = camera.position;
    for (let i = 1; i < n; i++) {
      const t = i / n * 0.985, x = o.x + (p.x - o.x) * t, z = o.z + (p.z - o.z) * t;
      if (Math.abs(x) < width / 2 && Math.abs(z) < depth / 2 && ground(x, z) > o.y + (p.y - o.y) * t) return true;
    }
    return false;
  };
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const project = (x, y, z, out) => { out.set(x, y, z).project(camera); out.x = (out.x + 1) / 2 * host.clientWidth; out.y = (1 - out.y) / 2 * host.clientHeight; return out; };
  function pick(px, py) {
    const near = [];
    for (const item of [...(liftGroup.visible ? homeLifts : []), ...home.filter(r => shown[r.level])]) {
      const path = item.samples ?? item.path, lift = item.samples ? 8 : CABLE, every = item.samples ? 3 : 1;
      let best = null;
      for (let i = 0; i < path.length - 1; i += every) {
        const a = path[i], b = path[Math.min(path.length - 1, i + every)];
        project(a.x, ground(a.x, a.z) + lift, a.z, v); project(b.x, ground(b.x, b.z) + lift, b.z, w);
        if (v.z > 1 || w.z > 1) continue;
        const dx = w.x - v.x, dy = w.y - v.y, t = Math.max(0, Math.min(1, ((px - v.x) * dx + (py - v.y) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(v.x + dx * t - px, v.y + dy * t - py);
        if (!best || d < best.d) best = { d, item, at: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, lift };
      }
      if (best && best.d < (phone ? 24 : 14)) near.push(best);
    }
    near.sort((a, b) => a.d - b.d);
    return near.find(n => !hidden({ x: n.at.x, y: ground(n.at.x, n.at.z) + n.lift + 4, z: n.at.z }))?? null;
  }
  let down = null;
  canvas.addEventListener('pointerdown', e => { down = e.isPrimary ? [e.clientX, e.clientY] : null; });
  canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = canvas.getBoundingClientRect(), found = pick(e.clientX - r.left, e.clientY - r.top);
    if (found) select(found.item, { fly: false, at: found.at }); else if (chosen) select(null);
  });
  let moved = null;
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    if (!moved) requestAnimationFrame(() => { const m = moved; moved = null; if (dead || !m) return; const r = canvas.getBoundingClientRect(), px = m.clientX - r.left, py = m.clientY - r.top, found = pick(px, py); point2(found && { ...found, px, py }); });
    moved = e;
  });
  canvas.addEventListener('pointerleave', () => { moved = null; point2(null); });
  canvas.addEventListener('keydown', e => {
    const turn = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key], zoom = { '+': 0.85, '=': 0.85, '-': 1.18 }[e.key];
    if (!turn && !zoom) return;
    e.preventDefault(); flight = null;
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    if (turn) { s.theta += turn[0]; s.phi = Math.max(0.02, Math.min(controls.maxPolarAngle, s.phi + turn[1])); }
    if (zoom) s.radius = Math.max(controls.minDistance, Math.min(controls.maxDistance, s.radius * zoom));
    camera.position.setFromSpherical(s).add(controls.target); invalidate();
  });

  // ---------- Drawing ----------
  const along = (item, d) => {
    const s = item.samples ?? item.track; let i = 1; while (i < s.length - 1 && s[i].d < d) i++;
    const a = s[i - 1], b = s[i], t = Math.min(1, (d - a.d) / (b.d - a.d || 1));   // below 0 runs back past the start, where the fly-along begins
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
  };
  let clock = 0, lastDraw = 0;
  function draw(now) {
    queued = false; if (dead) return;
    if (flight) {
      const t = Math.min(1, (now - flight.start) / 900), e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      camera.position.lerpVectors(flight.from.position, flight.to.position, e); controls.target.lerpVectors(flight.from.target, flight.to.target, e);
      if (t >= 1) flight = null; else invalidate();
    }
    if (follow) {
      const dt = Math.min(0.05, (now - follow.last) / 1000); follow.last = now; follow.d += dt * follow.speed;
      const back = along(follow.run, follow.d - 200), at = along(follow.run, follow.d + 220);
      const eye = v.set(back.x, Math.max(...[0, 0.2, 0.4, 0.6, 0.8, 1].map(k => ground(back.x + (at.x - back.x) * k, back.z + (at.z - back.z) * k) - k * 40)) + 100, back.z), look = w.set(at.x, ground(at.x, at.z) + 5, at.z);
      const k = follow.fresh ? 1 : 1 - Math.exp(-dt * 2.2); follow.fresh = false;
      camera.position.lerp(eye, k); controls.target.lerp(look, k);
      if (follow.d >= follow.run.length) { follow = null; onSelect(chosen, { following: false }); } else invalidate();
    }
    // The chosen lift runs while it is chosen; everything else stands still, so an idle map costs no battery.
    if (chosen?.move && liftGroup.visible && !still.matches) { clock += Math.min(0.1, (now - lastDraw) / 1000); chosen.move(clock * 24); invalidate(); }
    lastDraw = now;
    controls.update();
    const floor = Math.abs(camera.position.x) < width / 2 && Math.abs(camera.position.z) < depth / 2 ? ground(camera.position.x, camera.position.z) + 25 : horizon ? horizon.userData.height(camera.position.x, camera.position.z) + 150 : low;
    if (camera.position.y < floor) { camera.position.y = floor; camera.lookAt(controls.target); }
    camera.updateMatrixWorld();
    const placed = [];
    for (const t of [...tags].reverse()) {
      project(t.at.x, t.at.y, t.at.z, v);
      const x = v.x, y = v.y, far = camera.position.distanceTo(t.at), small = far > (t.brief ?? Infinity), half = small ? 17 : (t.chars * 8 + t.extra) / 2 + 10;
      const off = (t.item?.samples && !shown[t.item.level]) || (t.item && !t.item.samples && !liftGroup.visible) || t.item === chosen && chosen || far > t.within;
      const ok = !off && v.z < 1 && x > 0 && y > 0 && x < host.clientWidth && y < host.clientHeight && !placed.some(o => Math.abs(o.x - x) < half + o.half && Math.abs(o.y - y) < 30) && !hidden(t.at);
      t.el.hidden = !ok;
      if (ok) { placed.push({ x, y, half }); t.el.classList.toggle('mini', small); t.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`; }
    }
    if (box3) {
      // Above the tapped spot when there is room, otherwise below; always inside the part of the map that shows.
      project(box3.at.x, box3.at.y, box3.at.z, v);
      const w2 = box3.el.offsetWidth, h2 = box3.el.offsetHeight, left = pad.left + 10, right = host.clientWidth - 10, bottom = host.clientHeight - pad.bottom - 10, seen = v.z < 1 && v.x > pad.left && v.x < host.clientWidth && v.y > 0 && v.y < bottom + 10;
      const above = v.y - h2 - 16 > 64, y = above ? v.y - h2 - 16 : Math.min(bottom - h2, v.y + 16);
      // Clear of the map buttons in the top right corner.
      const x = Math.max(left, Math.min(right - (y < 250 ? 56 : 0) - w2, v.x - w2 / 2));
      box3.el.style.visibility = seen ? '' : 'hidden'; box3.el.classList.toggle('below', !above); box3.el.style.setProperty('--tip', `${Math.max(18, Math.min(w2 - 18, v.x - x))}px`); box3.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    sky.position.copy(camera.position); if (trees.visible) trees.userData.look(camera);
    // Haze starts behind the resort however far back the camera is, and is complete before the land runs out.
    { const d = camera.position.distanceTo(controls.target); scene.fog.near = d + 3000; scene.fog.far = d + 23000; }
    renderer.render(scene, camera); frames++;
  }
  function size() {
    const wide = host.clientWidth, tall = host.clientHeight; if (!wide || !tall) return;
    renderer.setSize(wide, tall, false); camera.aspect = wide / tall;
    // The sheet covers part of the map, so the middle of the scene sits in the middle of what is left.
    camera.setViewOffset(wide, tall, -pad.left / 2, pad.bottom / 2, wide, tall);
    camera.updateProjectionMatrix();
    for (const m of lineMaterials) m.resolution.set(wide, tall);
    invalidate();
  }
  const watch = new ResizeObserver(size); watch.observe(host); size();
  goTo(views.front());

  return {
    runs: home, lifts: homeLifts, dem, select, inset: p => { pad = p; size(); },
    view: name => goTo(views[name]()),
    turn: d => { const o = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), d); goTo({ target: controls.target.clone(), position: controls.target.clone().add(o) }); },
    zoom: f => { const o = camera.position.clone().sub(controls.target); o.setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, o.length() * f))); goTo({ target: controls.target.clone(), position: controls.target.clone().add(o) }); },
    grade: (g, on) => { shown[g] = on; runLines[g].visible = on && runLines[g].userData.any; flatLines[g].visible = on && flatsOn && flatLines[g].userData.any; invalidate(); },
    flats: on => { flatsOn = on; for (const g of Object.keys(flatLines)) flatLines[g].visible = on && shown[g] && flatLines[g].userData.any; invalidate(); },
    lift: on => { liftGroup.visible = on; invalidate(); },
    contours: on => { terrain.userData.uniforms.uContour.value = on ? 1 : 0; invalidate(); },
    scene, camera, controls,
    closeCard,
    // Runs you can start from a lift's top station, and lifts that leave from near the end of a run.
    related: item => (item.samples
      ? homeLifts.filter(l => l.kind !== 'carpet' && Math.hypot(l.path[0].x - item.samples.at(-1).x, l.path[0].z - item.samples.at(-1).z) < 260)
      : home.filter(r => r.name && r.samples.some(q => Math.hypot(q.x - item.path.at(-1).x, q.z - item.path.at(-1).z) < 90 && r.length - q.d > 250))),
    layer: name => { maps[name] ??= texture(paintSlope(dem)); terrain.map = maps[name]; terrain.userData.uniforms.uReal.value = name === 'map' ? 1 : 0; trees.visible = name === 'map'; invalidate(); },
    follow: run => {
      if (!run) { follow = null; onSelect(chosen, { following: false }); return; }
      closeCard(); flight = null; follow = { run, d: 0, speed: Math.max(run.samples ? 70 : 45, run.length / 30), last: performance.now(), fresh: true };
      onSelect(run, { following: true }); invalidate();
    },
    stats: () => ({ frames, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
    dispose() {
      dead = true; watch.disconnect(); controls.dispose();
      scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); });
      [...Object.values(maps), mask, bake].forEach(t => t?.dispose()); box3?.el.remove(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); labels.remove();
    },
  };
}



function paintSlope({ gx, gy, H, width, depth }) {
  const c = document.createElement('canvas'); c.width = gx; c.height = gy;
  const g = c.getContext('2d'), img = g.createImageData(gx, gy), sx = width / (gx - 1), sz = depth / (gy - 1);
  const rgb = SLOPES.map(([, hex]) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(gx - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(gy - 1, j + 1);
    const deg = Math.atan(Math.hypot((H[j * gx + i1] - H[j * gx + i0]) / ((i1 - i0) * sx), (H[j1 * gx + i] - H[j0 * gx + i]) / ((j1 - j0) * sz))) * 180 / Math.PI;
    img.data.set([...rgb[SLOPES.findIndex(s => deg <= s[0])], 255], (j * gx + i) * 4);
  }
  g.putImageData(img, 0, 0); return c;
}
