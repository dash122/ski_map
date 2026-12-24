// Bakes typical snowfall and rain by week of the season from ten winters of Open-Meteo's historical archive
// (modelled reanalysis at mid-mountain height, not resort snow reports). Run: node tools/build_snow_history.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { RESORTS } from '../src/resorts.js';
const facts = JSON.parse(readFileSync(new URL('../public/data/facts.json', import.meta.url)));
const FIRST = 2016, SEASONS = 10, out = { source: 'Open-Meteo historical weather (CC BY 4.0)', seasons: [FIRST, FIRST + SEASONS], resorts: {} };
async function build(r) {
  const [lon, lat] = facts[r.id].at;
  const elevation = Math.round((facts[r.id].base + facts[r.id].top) / 2);
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&elevation=${elevation}` +
    `&start_date=${FIRST}-11-01&end_date=${FIRST + SEASONS}-05-07&daily=snowfall_sum,rain_sum&timezone=auto`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${r.id}: ${res.status} ${await res.text()}`);
  const { daily } = await res.json(), weeks = Array.from({ length: 26 }, () => ({ snow: 0, wet: 0, days: 0 }));
  daily.time.forEach((day, i) => {
    const y = +day.slice(0, 4), start = Date.UTC(+day.slice(5, 7) >= 11 ? y : y - 1, 10, 1);
    const w = Math.floor((Date.parse(day) - start) / 864e5 / 7);
    if (w >= 26 || daily.snowfall_sum[i] == null) return;
    weeks[w].snow += daily.snowfall_sum[i]; weeks[w].wet += daily.rain_sum[i] >= 2 ? 1 : 0; weeks[w].days++;
  });
  // Per week: average snowfall in cm, and days with at least 2 mm of rain.
  out.resorts[r.id] = { elevation, weeks: weeks.map(w => [Math.round(w.snow / w.days * 7), Math.round(w.wet / w.days * 70) / 10]) };
  console.log(r.id, elevation, JSON.stringify(out.resorts[r.id].weeks));
}
// Three at a time: quick, and gentle on a free service.
const queue = Object.values(RESORTS);
await Promise.all([0, 1, 2].map(async () => { while (queue.length) await build(queue.shift()); }));
writeFileSync(new URL('../public/data/snow-history.json', import.meta.url), JSON.stringify(out) + '\n');
