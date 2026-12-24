// Bakes the planner's per-resort numbers from the checked-in elevation and OpenStreetMap data.
// Run after either changes: node tools/build_facts.mjs   (the OSM workflows do)
import { readFileSync, writeFileSync } from 'node:fs';
import { RESORTS } from '../src/resorts.js';
import { decodeDem, analyseMountain, summarise } from '../src/mountain-facts.js';
const read = p => JSON.parse(readFileSync(new URL('../public/' + p, import.meta.url)));
const facts = {};
for (const r of Object.values(RESORTS)) {
  const osm = read(r.data + 'osm.json');
  const dem = decodeDem(read(r.data + 'dem.json')), sum = summarise(analyseMountain(dem, osm, r.id)), top = dem.toGeo(sum.at.x, sum.at.z);
  facts[r.id] = { mapped: osm.fetched, ...sum, at: [+top.lon.toFixed(4), +top.lat.toFixed(4)] };
}
writeFileSync(new URL('../public/data/facts.json', import.meta.url), JSON.stringify(facts, null, 1) + '\n');
for (const [id, f] of Object.entries(facts)) console.log(id, JSON.stringify(f));
