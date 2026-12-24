import assert from 'node:assert/strict';
import { ALPHA_CUTOFF, broadleafAtlas, createConifer, foliageMipmaps } from '../src/tree-textures.js';

const solid = (img, c, n) => {
  let count = 0; const w = img.width / n;
  for (let y = 0; y < img.height; y++) for (let x = c * w; x < (c + 1) * w; x++) if (img.data[(y * img.width + x) * 4 + 3] > ALPHA_CUTOFF * 255) count++;
  return count / (w * img.height);
};
const atlas = broadleafAtlas(128), levels = foliageMipmaps(atlas, 4);
assert.equal(levels.at(-1).width, 1); assert.equal(levels.at(-1).height, 1);
for (let c = 0; c < 4; c++) {
  const share = solid(atlas, c, 4);
  assert(share > 0.05 && share < 0.7, `species ${c} covers ${share}`);
  // Distant trees must neither vanish nor swell into solid blobs.
  for (const level of levels.slice(1, 4)) assert(Math.abs(solid(level, c, 4) - share) < 0.06, `species ${c} changes coverage at ${level.width}px`);
  // Species stay inside their own column, or neighbours would show at the card's edge.
  for (let y = 0; y < atlas.height; y++) for (const x of [c * 128, c * 128 + 127]) assert.equal(atlas.data[(y * atlas.width + x) * 4 + 3], 0);
}
const sp = { h: 8.8, len: 2.05, taper: 0.8, droop: -0.12, tiers: 9, trunk: 0x514943, needles: [0x303d38, 0x394540, 0x424c46] };
const fir = createConifer(sp, 128);
const triangles = g => g.attributes.position.count / 3;
assert(triangles(fir.near) < 900); assert(triangles(fir.far) <= 4);
fir.near.computeBoundingBox(); fir.far.computeBoundingBox();
// The distant picture must stand as tall as the tree it replaces, and be wide enough to hold it.
assert(Math.abs(fir.near.boundingBox.max.y - fir.far.boundingBox.max.y) < 0.6);
assert(fir.near.boundingBox.max.x <= fir.far.boundingBox.max.x + 0.15);
for (const c of [0, 1]) assert(solid(fir.image, c, 4) > 0.12, 'distant fir picture is empty');
console.log('Tree textures keep their coverage, columns and size.');
