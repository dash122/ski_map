import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RESORTS } from '../src/resorts.js';
import { decodeDem, analyseRun, analyseMountain, summarise } from '../src/mountain-facts.js';
import { fit, reasons, typicalSnow, tripForecast, parseDay, seasonWeek, LEVELS } from '../src/plan-logic.js';
const read = p => JSON.parse(readFileSync(new URL('../public/' + p, import.meta.url)));
const facts = read('data/facts.json'), history = read('data/snow-history.json');

// A 1 km run at 20%, level for 200 m in the middle, given bottom-first: it is turned downhill and the flat is found.
const y = x => (x < 400 ? 200 - x * 0.2 : x < 600 ? 120 : 120 - (x - 600) * 0.2);
const run = analyseRun([{ x: 1000, z: 0 }, { x: 0, z: 0 }], x => y(x));
assert.equal(run.pts[0].x, 0, 'runs start at the top');
assert.equal(run.flats.length, 1);
assert(run.longestFlat > 140 && run.longestFlat < 260, `flat length ${run.longestFlat}`);
assert(Math.abs(run.drop - 160) < 3 && Math.abs(run.maxDeg - 11.3) < 0.5);
assert.equal(analyseRun([{ x: 0, z: 0 }, { x: 500, z: 0 }], x => -x * 0.2).flat, 0, 'steady slope has no flats');

assert.equal(seasonWeek(parseDay('2026-11-01')), 0);
assert.equal(seasonWeek(parseDay('2027-01-01')), 8, 'January belongs to the winter that began in November');
assert.equal(seasonWeek(parseDay('2027-07-01')), -1);
assert.equal(parseDay('nope'), null);
const weeks = Array.from({ length: 26 }, (_, i) => (i >= 8 && i < 12 ? [40, 0] : [10, 3]));
assert.equal(typicalSnow(weeks, parseDay('2027-01-02'), parseDay('2027-01-06')).ofPeak, 1);
assert.equal(typicalSnow(weeks, parseDay('2027-07-02'), parseDay('2027-07-06')), null);
const daily = { time: ['2027-01-01', '2027-01-02', '2027-01-03'], snowfall_sum: [5, 7, null], rain_sum: [0, 0, 0], temperature_2m_min: [0, 0, 0], temperature_2m_max: [0, 0, 0], wind_speed_10m_max: [0, 0, 0] };
const f = tripForecast(daily, parseDay('2027-01-02'), parseDay('2027-01-05'));
assert.equal(f.cm, 7); assert.equal(f.partial, true);
assert.equal(tripForecast(daily, parseDay('2027-02-02'), parseDay('2027-02-05')), null);

// Baked numbers must match the checked-in map data, cover every resort, and leave Gala's neighbours out.
for (const r of Object.values(RESORTS)) {
  const { mapped, at, ...baked } = facts[r.id];
  const { at: _, ...fresh } = summarise(analyseMountain(decodeDem(read(r.data + 'dem.json')), read(r.data + 'osm.json'), r.id));
  assert.deepEqual(baked, JSON.parse(JSON.stringify(fresh)), `${r.id}: run node tools/build_facts.mjs`);
  assert.equal(history.resorts[r.id].weeks.length, 26);
  for (const level of Object.keys(LEVELS)) { assert(Number.isFinite(fit(baked, level, null).score)); assert(reasons(baked, level, null).length >= 3); }
}
assert(facts.gala.lifts.total < 15, 'Gala excludes neighbouring resorts');
const snows = Object.values(history.resorts).map(r => JSON.stringify(r.weeks));
assert.equal(new Set(snows).size, snows.length, 'each resort has its own snow history');
assert(Math.abs(facts.cypress.at[0] + 123.2) < 0.1, 'Cypress weather is read in Canada');
console.log('Planner checks passed');
