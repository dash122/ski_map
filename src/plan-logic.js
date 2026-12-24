// Planner rules, kept free of the page so tools/test-planner.mjs can check them.
export const LEVELS = {
  beginner: { name: '初學', easy: 1, mid: 0.25, hard: 0 },
  intermediate: { name: '中級', easy: 0.5, mid: 1, hard: 0.35 },
  advanced: { name: '進階', easy: 0.15, mid: 0.6, hard: 1 },
  mixed: { name: '程度不一', easy: 1, mid: 1, hard: 1 },
};
const DAY = 864e5;
export const parseDay = s => { const t = /^\d{4}-\d\d-\d\d$/.test(s || '') ? Date.parse(s + 'T00:00:00Z') : NaN; return Number.isNaN(t) ? null : t; };
export const isoDay = t => new Date(t).toISOString().slice(0, 10);

// Which week of the Nov–Apr season table a day falls in, or -1 outside it.
export function seasonWeek(t) {
  const d = new Date(t), y = d.getUTCMonth() >= 10 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  const w = Math.floor((t - Date.UTC(y, 10, 1)) / DAY / 7);
  return w >= 0 && w < 26 ? w : -1;
}

// What the same dates looked like over past winters. `ofPeak` compares a resort with its own best stretch:
// the model reads low, and by a different amount at each mountain, so centimetres don't compare well across resorts.
export function typicalSnow(weeks, start, end) {
  const days = [];
  for (let t = start; t <= end && days.length < 60; t += DAY) days.push(seasonWeek(t));
  const used = days.filter(w => w >= 0);
  if (!used.length || used.length < days.length / 2) return null;
  const mean = i => used.reduce((n, w) => n + weeks[w][i], 0) / used.length;
  // Best four weeks in a row, so one freak storm week doesn't set the bar.
  let peak = 0;
  for (let i = 0; i + 4 <= weeks.length; i++) peak = Math.max(peak, (weeks[i][0] + weeks[i + 1][0] + weeks[i + 2][0] + weeks[i + 3][0]) / 4);
  return { cm: Math.round(mean(0)), wet: Math.round(mean(1) * 10) / 10, ofPeak: peak ? Math.min(1, mean(0) / peak) : 0 };
}

// Forecast days inside the trip; null when none are in range yet.
export function tripForecast(daily, start, end) {
  if (!daily) return null;
  const days = daily.time.map((day, i) => ({ day, t: parseDay(day), snow: daily.snowfall_sum[i] ?? 0, rain: daily.rain_sum[i] ?? 0, min: daily.temperature_2m_min[i], max: daily.temperature_2m_max[i], wind: daily.wind_speed_10m_max[i] }))
    .filter(d => d.t >= start && d.t <= end);
  return days.length ? { days, cm: Math.round(days.reduce((n, d) => n + d.snow, 0)), partial: days.at(-1).t < end } : null;
}

export function fit(f, level, snow) {
  const w = LEVELS[level], { easy, mid, hard, total } = f.km;
  const share = k => (total ? f.km[k] / total : 0);
  const km = w.easy * easy + w.mid * mid + w.hard * hard;
  // A mixed group needs something for everyone, so its weakest grade sets the match.
  const match = level === 'mixed' ? Math.min(1, 4 * Math.min(share('easy'), share('mid'), share('hard'))) : total ? km / total : 0;
  const drag = f.lifts.total ? f.lifts.drag / f.lifts.total : 0;
  let score = 0.55 * match + 0.45 * Math.min(1, km / 30) - 1.5 * f.flatShare - 0.3 * drag;
  if (snow) score += 0.2 * (snow.ofPeak - 0.6) - 0.03 * Math.max(0, snow.wet - 1);
  return { score, tier: score >= 0.7 ? 2 : score >= 0.5 ? 1 : 0 };
}
export const TIERS = ['可以考慮', '適合', '很適合'];

const pct = n => `${Math.round(n * 100)}%`;
export function reasons(f, level, snow) {
  const out = [], total = f.km.total || 1;
  const main = { beginner: ['easy', '初級'], intermediate: ['mid', '中級'], advanced: ['hard', '高級'] }[level];
  if (main) out.push({ good: f.km[main[0]] / total >= 0.35, text: `${main[1]}雪道佔 ${pct(f.km[main[0]] / total)}，約 ${f.km[main[0]]} 公里` });
  else {
    const low = [['easy', '初級'], ['mid', '中級'], ['hard', '高級']].reduce((a, b) => (f.km[b[0]] < f.km[a[0]] ? b : a)), s = f.km[low[0]] / total;
    out.push(s >= 0.2 ? { good: true, text: '各級雪道分布平均' } : { good: false, text: `${low[1]}雪道較少，只佔 ${pct(s)}` });
  }
  if (f.lifts.drag) out.push({ good: false, text: `${f.lifts.total} 條纜車中有 ${f.lifts.drag} 條拖牽，單板較吃力` });
  else out.push({ good: true, text: '沒有拖牽纜車' });
  if (f.longestFlat && f.longestFlat.m >= 180) out.push({ good: false, text: `最長平路約 ${f.longestFlat.m} 公尺${f.longestFlat.name ? `（${f.longestFlat.name}）` : ''}` });
  else out.push({ good: true, text: '雪道上少有長平路' });
  if (snow?.wet >= 2) out.push({ good: false, text: `往年同期每週約 ${snow.wet} 天有雨` });
  return out;
}
