// Trip planner: choose a resort for your dates and group, compare a few, and open one to explore it in 3D.
// Routes live in the hash: #/ · #/compare · #/r/<id>. Choices stay in this browser.
import { RESORTS, COUNTRIES } from './resorts.js';
import { pref } from './riders.js';
import { LEVELS, TIERS, fit, reasons, typicalSnow, tripForecast, parseDay, isoDay, seasonWeek } from './plan-logic.js';

const page = document.getElementById('page'), badge = document.getElementById('badge');
const OFFICIAL = {
  niseko: 'https://www.niseko.ne.jp/', dynaland: 'https://www.dynaland.co.jp/', appi: 'https://www.appi.co.jp/', gala: 'https://gala.co.jp/winter/',
  rusutsu: 'https://rusutsu.com/', teine: 'https://sapporo-teine.com/snow/', zao: 'https://zaomountainresort.com/', cypress: 'https://www.cypressmountain.com/', chaserrugg: 'https://www.chaeserrugg.ch/',
};
const MAX_COMPARE = 3, DAY = 864e5;
// Map names come from OpenStreetMap, so they are always escaped.
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
const shortDay = t => { const d = new Date(t); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const metres = m => (m >= 1000 ? `${(m / 1000).toFixed(1)} 公里` : `${Math.round(m)} 公尺`);

const saved = (() => { try { return JSON.parse(pref.get('plan')) || {}; } catch { return {}; } })();
const plan = {
  level: LEVELS[saved.level] ? saved.level : 'intermediate',
  start: parseDay(saved.start) ? saved.start : '', end: parseDay(saved.end) ? saved.end : '',
  compare: Array.isArray(saved.compare) ? saved.compare.filter(id => RESORTS[id]).slice(0, MAX_COMPARE) : [],
};
const save = () => pref.set('plan', JSON.stringify(plan));

let FACTS, HISTORY, forecast = null, forecastState = 'loading';
const trip = () => {
  const a = parseDay(plan.start), b = parseDay(plan.end);
  return a && b && b >= a ? { start: a, end: b } : null;
};
const ids = Object.keys(RESORTS);

async function loadForecast() {
  // One request covers every resort. Kept for an hour so moving around the planner doesn't refetch.
  try {
    const hit = JSON.parse(sessionStorage.getItem('forecast') || 'null');
    if (hit && Date.now() - hit.at < 36e5) { forecast = hit.data; forecastState = 'ready'; return; }
  } catch {}
  const list = f => ids.map(f).join(',');
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${list(i => FACTS[i].at[1])}&longitude=${list(i => FACTS[i].at[0])}` +
    `&elevation=${list(i => HISTORY.resorts[i].elevation)}&daily=snowfall_sum,rain_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max&forecast_days=16&timezone=auto`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error(r.status);
    const data = Object.fromEntries((await r.json()).map((d, i) => [ids[i], d.daily]));
    forecast = data; forecastState = 'ready';
    try { sessionStorage.setItem('forecast', JSON.stringify({ at: Date.now(), data })); } catch {}
  } catch (e) { console.warn('Forecast unavailable', e); forecastState = 'failed'; }
}

const typical = id => { const t = trip(); return t && typicalSnow(HISTORY.resorts[id].weeks, t.start, t.end); };
const ahead = id => { const t = trip() ?? { start: today(), end: today() + 6 * DAY }; return tripForecast(forecast?.[id], t.start, t.end); };

function snowLine(id) {
  const t = trip(), f = ahead(id), s = typical(id), parts = [];
  if (f) parts.push(t ? `<b>預報 ${f.cm} 公分</b>${f.partial ? `（至 ${shortDay(f.days.at(-1).t)}）` : ''}` : `<b>未來 7 天預報 ${f.cm} 公分</b>`);
  else if (!t || t.start < today() + 16 * DAY) parts.push(forecastState === 'loading' ? '載入預報中…' : forecastState === 'failed' ? '暫時無法取得預報' : '');
  if (t) parts.push(s ? `往年同期為雪季高峰的 ${Math.round(s.ofPeak * 100)}%` : '這段日期不在 11 月至 4 月雪季');
  return parts.filter(Boolean).join(' · ');
}
function gradeBar(f) {
  const { easy, mid, hard, total } = f.km, p = n => Math.round(n / (total || 1) * 100);
  return `<div class="grades"><div class="gbar" aria-hidden="true"><i class="easy" style="flex:${easy}"></i><i class="mid" style="flex:${mid}"></i><i class="hard" style="flex:${hard}"></i></div>` +
    `<span>初級 ${p(easy)}%</span><span>中級 ${p(mid)}%</span><span>高級 ${p(hard)}%</span></div>`;
}
const why = (f, snow, n = 9) => `<ul class="why">${reasons(f, plan.level, snow).slice(0, n).map(x => `<li class="${x.good ? 'good' : 'watch'}">${esc(x.text)}</li>`).join('')}</ul>`;
const title = r => `${esc(r.name)}${r.en !== r.name ? ` <small lang="en">${esc(r.en)}</small>` : ''}`;
const CREDITS = `<footer class="foot"><p>雪道長度、坡度與平路由海拔資料及 OpenStreetMap 推算，並非雪場公布數字，也不代表目前開放狀態。降雪為氣象模型估算，通常低於雪場實測。出發前請查閱雪場官網。</p>
  <p>地圖 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap 貢獻者</a>（ODbL）。天氣 <a href="https://open-meteo.com/">Open-Meteo</a>（CC BY 4.0）。海拔：國土地理院、AWS Terrain Tiles。</p></footer>`;
const ICON = {
  back: '<path d="M17 5 8 14l9 9"/>', layers: '<path d="m14 5 10 5.500-10 5.500L4 10.500zM4.500 15.500 14 20.700l9.500-5.200"/>', top: '<circle cx="14" cy="14" r="9"/><path d="m14 8 3 8-3-1.500L11 16z"/>',
  reset: '<path d="M22.500 14a8.500 8.500 0 1 1-2.600-6.100M20.500 3.500V8.300h-4.800"/>', plus: '<path d="M14 6v16M6 14h16"/>', minus: '<path d="M6 14h16"/>', check: '<path d="m6 14.500 5.500 5.500L22 8.500"/>', close: '<path d="m8 8 12 12M20 8 8 20"/>',
};
const icon = n => `<svg viewBox="0 0 28 28" aria-hidden="true">${ICON[n]}</svg>`;
const compareButton = id => { const on = plan.compare.includes(id); return `<button type="button" class="pick" data-compare="${id}" aria-pressed="${on}" aria-label="${on ? '移出比較' : '加入比較'}：${esc(RESORTS[id].name)}">${icon(on ? 'check' : 'plus')}<span>比較</span></button>`; };
const flatText = f => (f.longestFlat ? `${f.longestFlat.m} 公尺` : '少於 100 公尺');
const liftText = f => [['cabin', '纜車／吊艙'], ['chair', '吊椅'], ['drag', '拖牽']].filter(([k]) => f.lifts[k]).map(([k, n]) => `${n} ${f.lifts[k]}`).join('、');

// ---------- Choose ----------
function controls() {
  return `<form class="group ask" id="ask">
    <label class="row"><span>出發</span><input type="date" name="start" value="${plan.start}"></label>
    <label class="row"><span>回程</span><input type="date" name="end" value="${plan.end}" min="${plan.start}"></label>
    <button type="button" class="row link" id="clearDates" ${plan.start || plan.end ? '' : 'hidden'}>清除日期</button>
    <fieldset class="seg"><legend class="sr">同行程度</legend>${Object.entries(LEVELS).map(([k, l]) =>
    `<label><input type="radio" name="level" value="${k}" ${k === plan.level ? 'checked' : ''}><span>${l.name}</span></label>`).join('')}</fieldset>
  </form>`;
}
function resortCards() {
  const ranked = ids.map(id => ({ id, f: FACTS[id], snow: typical(id) })).map(r => ({ ...r, ...fit(r.f, plan.level, r.snow) })).sort((a, b) => b.score - a.score);
  return ranked.map(({ id, f, snow, tier }) => {
    const r = RESORTS[id];
    return `<li class="card"><div class="shot" style="background-image:url(${r.thumb})"><span class="tier t${tier}">${TIERS[tier]}</span></div>
      <div class="body"><h2><a href="#/r/${id}">${title(r)}</a></h2><p class="where">${COUNTRIES[r.country][0]} · ${esc(r.area)}</p>
        ${gradeBar(f)}${why(f, snow)}<p class="snow">${snowLine(id)}</p></div>${compareButton(id)}</li>`;
  }).join('');
}
function showHome() {
  document.title = '單板行程';
  page.innerHTML = `<section class="screen"><h1>去哪座山？</h1>${controls()}
    <p class="note" id="dateNote" role="status"></p><ol class="cards" id="cards">${resortCards()}</ol>
    <details class="group how"><summary class="row">適合度怎麼算</summary><p>先看適合你們程度的雪道佔比與長度，再扣除平路與拖牽纜車。填了日期，會再參考過去十季同期的降雪與下雨天數，每座雪場只和自己的高峰期比較。票價、交通與住宿未列入。</p></details>${CREDITS}</section>`;
  const form = document.getElementById('ask');
  const refresh = () => {
    save();
    const bad = plan.start && plan.end && !trip();
    document.getElementById('dateNote').textContent = bad ? '回程日期早於出發日期，請重新選擇。' : (plan.start && !plan.end) || (!plan.start && plan.end) ? '再選一個日期，就能看到同期雪況。' : '';
    document.getElementById('clearDates').hidden = !plan.start && !plan.end;
    form.end.min = plan.start;
    document.getElementById('cards').innerHTML = resortCards();
  };
  form.addEventListener('submit', e => e.preventDefault());
  form.addEventListener('change', () => { plan.start = form.start.value; plan.end = form.end.value; plan.level = form.level.value; refresh(); });
  document.getElementById('clearDates').addEventListener('click', () => { form.start.value = form.end.value = plan.start = plan.end = ''; refresh(); form.start.focus(); });
  refresh();
}

// ---------- Compare ----------
let toastTimer;
function say(text) {
  let el = document.getElementById('say');
  if (!el) { el = document.createElement('p'); el.id = 'say'; el.className = 'say'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = text; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
}
function toggleCompare(id) {
  const on = !plan.compare.includes(id);
  if (on && plan.compare.length >= MAX_COMPARE) { say(`最多比較 ${MAX_COMPARE} 座，請先移除一座`); return; }
  plan.compare = on ? [...plan.compare, id] : plan.compare.filter(x => x !== id);
  save(); showBadge();
}
function showBadge() {
  badge.hidden = !plan.compare.length; badge.textContent = plan.compare.length;
  badge.setAttribute('aria-label', `已選 ${plan.compare.length} 座`);
}
page.addEventListener('click', e => {
  const b = e.target.closest('[data-compare]'); if (!b) return;
  const id = b.dataset.compare; toggleCompare(id);
  for (const old of page.querySelectorAll(`[data-compare="${id}"]`)) { const had = old === document.activeElement; old.outerHTML = compareButton(id); if (had) page.querySelector(`[data-compare="${id}"]`)?.focus(); }
});
function showCompare() {
  document.title = '比較 · 單板行程';
  const list = plan.compare;
  if (list.length < 2) {
    page.innerHTML = `<section class="screen empty"><h1>比較</h1><p>${list.length ? `已選${esc(RESORTS[list[0]].name)}，再選一座就能並排比較。` : '在雪場卡片上點「＋」，選兩到三座並排比較。'}</p><a class="btn" href="#/">選擇雪場</a></section>`; return;
  }
  // The caption sits above its values, so three resorts fit on a phone without sideways scrolling.
  const row = (name, cell) => `<tbody><tr class="cap"><th colspan="${list.length}" scope="rowgroup">${name}</th></tr><tr>${list.map(id => `<td>${cell(FACTS[id], id)}</td>`).join('')}</tr></tbody>`;
  const mini = f => `<div class="gbar" role="img" aria-label="初級 ${f.km.easy}、中級 ${f.km.mid}、高級 ${f.km.hard} 公里"><i class="easy" style="flex:${f.km.easy}"></i><i class="mid" style="flex:${f.km.mid}"></i><i class="hard" style="flex:${f.km.hard}"></i></div>`;
  const small = t => (t ? `<small>${esc(t)}</small>` : '');
  page.innerHTML = `<section class="screen"><h1>比較</h1><p class="where">${LEVELS[plan.level].name} · ${trip() ? `${shortDay(trip().start)}–${shortDay(trip().end)}` : '未定日期'}</p>
    <table class="versus"><thead><tr>${list.map(id => `<th scope="col"><a href="#/r/${id}"><span class="thumb" style="background-image:url(${RESORTS[id].thumb})"></span>${esc(RESORTS[id].name)}</a><button type="button" class="drop" data-drop="${id}" aria-label="移除${esc(RESORTS[id].name)}">${icon('close')}</button></th>`).join('')}</tr></thead>
    ${row('適合度', (f, id) => TIERS[fit(f, plan.level, typical(id)).tier])}${row('初級／中級／高級', mini)}
    ${row('雪道長度（推算）', f => `${f.km.total} 公里`)}${row('纜車落差', f => `${f.top - f.base} 公尺` + small(`${f.base}–${f.top} m`))}
    ${row('最長平路', f => flatText(f) + small(f.longestFlat?.name))}${row('纜車', liftText)}
    ${row('最長雪道', f => metres(f.longest.m) + small(f.longest.name))}${row('最陡路段', f => `約 ${f.steepest.deg}°` + small(f.steepest.name))}
    ${row('降雪', (f, id) => snowLine(id))}${trip() ? row('往年同期雨天', (f, id) => { const s = typical(id); return s ? `每週約 ${s.wet} 天` : '—'; }) : ''}
    ${row('最近機場', (f, id) => RESORTS[id].code)}${row('票價與開放狀態', (f, id) => `<a class="tint" href="${OFFICIAL[id]}" target="_blank" rel="noopener">官網</a>`)}</table>${CREDITS}</section>`;
  for (const b of page.querySelectorAll('[data-drop]')) b.addEventListener('click', () => { toggleCompare(b.dataset.drop); showCompare(); page.focus(); });
}

// ---------- Resort ----------
let view = null, opening = null;
function closeView() { opening?.abort(); opening = null; view?.dispose(); view = null; }

function snowCharts(id) {
  const t = trip(), daily = forecast?.[id], weeks = HISTORY.resorts[id].weeks;
  const bars = (list, unit) => { const max = Math.max(1, ...list.map(b => b.v)); return `<ol class="bars">${list.map(b => `<li class="${b.on ? 'on' : ''}" title="${b.title}"><span class="n">${b.show ? b.v : ''}</span><i style="height:${Math.round(b.v / max * 72) + 1}px"></i><span class="d">${b.label}</span><span class="sr">${b.title}${unit}</span></li>`).join('')}</ol>`; };
  const soon = daily ? bars(daily.time.map((d, i) => { const at = parseDay(d), v = Math.round(daily.snowfall_sum[i] ?? 0); return { v, show: v > 0, label: i % 3 ? '' : shortDay(at), on: t && at >= t.start && at <= t.end, title: `${shortDay(at)}：降雪 ${v} 公分，${Math.round(daily.temperature_2m_min[i])} 至 ${Math.round(daily.temperature_2m_max[i])}°C，雨 ${Math.round(daily.rain_sum[i] ?? 0)} 公釐` }; }), '')
    : `<p class="note">${forecastState === 'loading' ? '載入預報中…' : '暫時無法取得預報，請稍後重新整理。'}</p>`;
  const on = new Set(); if (t) for (let d = t.start; d <= t.end && on.size < 26; d += DAY) on.add(seasonWeek(d));
  const past = bars(weeks.map(([snow, wet], i) => { const at = Date.UTC(2025, 10, 1) + i * 7 * DAY, m = new Date(at); return { v: snow, show: on.has(i), on: on.has(i), label: m.getUTCDate() <= 7 ? `${m.getUTCMonth() + 1}月` : '', title: `${shortDay(at)} 起一週：平均降雪 ${snow} 公分，${wet} 天有雨` }; }), '');
  return `<div class="charts"><section><h3>未來 16 天降雪（公分）</h3>${soon}</section><section><h3>過去十季每週平均降雪（公分）</h3>${past}</section></div>
    <p class="note">海拔 ${HISTORY.resorts[id].elevation} 公尺的模型估算${t ? '，橘色為你的日期' : ''}。</p>`;
}

function profileSvg(run) {
  const W = 320, T = 74, s = run.samples, lo = Math.min(...s.map(p => p.y)), hi = Math.max(...s.map(p => p.y)), X = d => d / run.length * W, Y = y => 6 + (hi - y) / Math.max(1, hi - lo) * (T - 12);
  const line = a => a.map((p, i) => `${i ? 'L' : 'M'}${X(p.d).toFixed(1)} ${Y(p.y).toFixed(1)}`).join('');
  return `<svg class="prof" viewBox="0 0 ${W} ${T}" preserveAspectRatio="none" role="img" aria-label="海拔剖面，由 ${Math.round(s[0].y)} 公尺降至 ${Math.round(s.at(-1).y)} 公尺"><path class="area" d="${line(s)}L${W} ${T}L0 ${T}Z"/><path class="line" d="${line(s)}"/>${run.flats.map(([a, b]) => `<path class="flat" d="${line(s.filter(p => p.d >= a && p.d <= b))}"/>`).join('')}</svg>`;
}
const LIFT_KIND = { cabin: '纜車／吊艙', chair: '吊椅', drag: '拖牽', carpet: '魔毯' };

const GRADE = { easy: '初級', mid: '中級', hard: '高級', '': '未分級' };

// Bottom sheet with three resting heights, like Maps: drag its header, flick it, or tap the handle.
// On wide screens it is a fixed side panel instead.
function createSheet(sheet, onMove) {
  const wide = matchMedia('(min-width: 800px)'), head = sheet.querySelector('.sheet-head'), grab = sheet.querySelector('.grab');
  let at = 'half', drag = null;
  const tall = () => sheet.parentElement.clientHeight;
  const heights = () => ({ peek: Math.min(tall() * 0.45, sheet.querySelector('.pane:not([hidden]) .lead').offsetHeight + 26), half: tall() * 0.5, full: tall() - 64 });
  // The map never gives up more than the half height, so opening the sheet fully doesn't throw the camera.
  const pad = () => (wide.matches ? { bottom: 0, left: sheet.offsetWidth + 16 } : { bottom: Math.min(heights()[at], heights().half), left: 0 });
  function set(to, quiet) {
    at = to; sheet.style.height = wide.matches ? '' : `${Math.round(heights()[to])}px`; sheet.dataset.at = to;
    grab.setAttribute('aria-label', to === 'full' ? '收合面板' : '展開面板'); grab.setAttribute('aria-expanded', to !== 'peek');
    if (!quiet) onMove(pad());
  }
  head.addEventListener('pointerdown', e => { if (wide.matches || !e.isPrimary) return; drag = { y: e.clientY, h: sheet.offsetHeight, last: e.clientY, time: e.timeStamp, v: 0, moved: false }; });
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('resize', resized);
  function move(e) {
    if (!drag || !e.isPrimary) return;
    if (!drag.moved && Math.abs(e.clientY - drag.y) < 6) return;
    drag.moved = true; sheet.classList.add('dragging');
    drag.v = (drag.last - e.clientY) / Math.max(1, e.timeStamp - drag.time); drag.last = e.clientY; drag.time = e.timeStamp;
    sheet.style.height = `${Math.max(90, Math.min(heights().full, drag.h + drag.y - e.clientY))}px`;
  }
  function up() {
    if (!drag) return; const { moved, v } = drag; drag = null; if (!moved) return;
    sheet.classList.remove('dragging');
    const h = heights(), now = sheet.offsetHeight + v * 180;
    set(Object.keys(h).reduce((a, b) => (Math.abs(h[b] - now) < Math.abs(h[a] - now) ? b : a)));
    // A drag that ends on a button must not press it.
    const stop = e => { e.stopPropagation(); e.preventDefault(); }; addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => removeEventListener('click', stop, { capture: true }), 60);
  }
  function resized() { set(at); }
  grab.addEventListener('click', () => set(at === 'peek' ? 'half' : at === 'half' ? 'full' : 'peek'));
  set('half', true);
  return { set, pad, get at() { return at; }, dispose() { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('resize', resized); } };
}

async function showResort(id) {
  const r = RESORTS[id], f = FACTS[id], snow = typical(id), tier = fit(f, plan.level, snow).tier;
  document.title = `${r.name} · 單板行程`;
  const fact = (n, val) => `<div class="row"><dt>${n}</dt><dd>${val}</dd></div>`, layer = (attr, k, n, on = true) => `<button type="button" class="row" aria-pressed="${on}" ${attr}>${k ? `<i class="k ${k}"></i>` : ''}<span>${n}</span>${icon('check')}</button>`;
  page.innerHTML = `<section class="resort" id="stage"><div class="mv" id="mv" style="--shot:url(${new URL(r.thumb, document.baseURI)})"><p class="load" id="load" role="status">載入 3D 山形…</p></div>
    <a class="round back" href="#/" aria-label="返回所有雪場">${icon('back')}</a><a class="osm" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>
    <div class="stack" id="cam" role="group" aria-label="地圖控制" hidden><button type="button" data-cam="layers" aria-label="圖層" aria-expanded="false" aria-controls="layers">${icon('layers')}</button><button type="button" data-cam="top" aria-label="俯視">${icon('top')}</button><button type="button" data-cam="front" aria-label="重設視角">${icon('reset')}</button><button type="button" class="fine" data-cam="in" aria-label="放大">${icon('plus')}</button><button type="button" class="fine" data-cam="out" aria-label="縮小">${icon('minus')}</button></div>
    <div class="menu" id="layers" hidden>${layer('data-grade="easy"', 'easy', '初級')}${layer('data-grade="mid"', 'mid', '中級')}${layer('data-grade="hard"', 'hard', '高級')}${layer('data-grade=""', 'none', '未分級')}${layer('data-flats', 'flat', '平路')}${layer('data-lifts', 'lift', '纜車')}${layer('data-contours', '', '等高線', false)}${layer('data-slope', '', '坡度圖', false)}<div class="legend" id="legend" hidden></div><p class="menu-note">等高線每 50 公尺。為看清地形，高度放大 1.7 倍；所有數字均為實際值。樹木、建築外觀、纜車塔與車廂為示意。</p></div>
    <aside class="sheet" id="sheet" aria-label="雪場資料"><div class="sheet-head"><button type="button" class="grab" aria-label="展開面板"></button></div>
      <div class="pane" id="about"><div class="lead"><h1>${title(r)}</h1><p class="where">${esc(r.region)}</p>
        <div class="acts"><a class="btn" href="ride.html?resort=${id}">模擬試滑</a>${compareButton(id)}<a class="btn quiet" href="${OFFICIAL[id]}" target="_blank" rel="noopener">官網</a></div></div>
        <h2>對${LEVELS[plan.level].name}單板客：${TIERS[tier]}</h2><div class="group inner">${gradeBar(f)}${why(f, snow)}</div>
        <dl class="group">${fact('纜車落差', `${f.top - f.base} 公尺`)}${fact('雪道長度（推算）', `${f.km.total} 公里`)}${fact('最長雪道', metres(f.longest.m))}${fact('最陡路段', `約 ${f.steepest.deg}°`)}${fact('纜車', liftText(f))}${fact('最近機場', r.code)}</dl>
        <h2>雪況</h2><div class="group inner" id="snowBox">${snowCharts(id)}</div>
        <h2>雪道</h2><div class="find"><input type="search" id="runFind" placeholder="搜尋雪道" aria-label="搜尋雪道" autocomplete="off" enterkeyhint="search"><select id="runSort" aria-label="排序"><option value="length">最長</option><option value="maxDeg">最陡</option><option value="flat">平路最多</option></select></div><ul class="group runs" id="runs"><li class="note">載入中…</li></ul>${CREDITS}</div>
      <div class="pane" id="info" aria-live="polite" hidden></div></aside></section>`;
  const $ = i => document.getElementById(i), abort = opening = new AbortController();
  let made;
  const sheet = createSheet($('sheet'), pad => made?.inset(pad));
  abort.signal.addEventListener('abort', () => sheet.dispose());
  try {
    const m = await import('./mountain-view.js');
    if (abort.signal.aborted) return;
    made = await m.createMountainView($('mv'), r, { signal: abort.signal, onSelect: info, card, pad: sheet.pad() });
    if (abort.signal.aborted) { made?.dispose(); return; }
    view = made; $('load').remove(); $('mv').classList.add('ready'); $('cam').hidden = false;
    $('legend').innerHTML = m.SLOPES.map(([, c, n]) => `<span><i style="background:${c}"></i>${n}</span>`).join('');
  } catch (e) {
    if (abort.signal.aborted) return;
    console.error(e); $('load').textContent = '無法顯示 3D 山形。請確認網路連線，以及瀏覽器已開啟 WebGL，再重新整理。'; $('runs').innerHTML = ''; return;
  }
  const stat = (n, val) => `<div><dt>${n}</dt><dd>${val}</dd></div>`, close = `<button type="button" class="round x" aria-label="關閉">${icon('close')}</button>`;
  const dropLink = item => {
    const a = item.samples[0], b = item.samples[Math.min(6, item.samples.length - 1)], at = made.dem.toGeo(a.x, a.z), bearing = Math.round((Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI + 360) % 360);
    return `ride.html?resort=${id}&amp;drop=${at.lon.toFixed(6)},${at.lat.toFixed(6)},${bearing}`;
  };
  // Mapped ride time where OpenStreetMap has one, otherwise from the usual line speed of that kind of lift.
  const rideTime = l => (l.minutes ? stat('車程', `約 ${Math.max(1, Math.round(l.minutes))} 分鐘`) : stat('車程（推算）', `約 ${Math.max(1, Math.round(l.length / { cabin: 5, chair: l.seats >= 4 ? 5 : 2, drag: 2.8, carpet: 0.7 }[l.kind] / 60))} 分鐘`));
  // The overview box that opens on the map where a run or lift was tapped.
  function card(item) {
    const el = document.createElement('div'), run = !!item.samples, near = made.related(item).filter((x, i, all) => x.name && all.findIndex(y => y.name === x.name) === i).slice(0, 4);
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', item.name || (run ? '未命名雪道' : '未命名纜車'));
    el.innerHTML = `${close}<h2>${esc(item.name || (run ? '未命名雪道' : '未命名纜車'))}</h2><p class="where"><i class="k ${run ? item.level || 'none' : 'lift'}"></i>${run ? GRADE[item.level] : `${LIFT_KIND[item.kind]}${item.seats ? ` · 每車 ${item.seats} 人` : ''}`}</p>
      ${run ? profileSvg(item) : ''}<dl class="stats">${stat('長度', metres(item.length))}${run ? stat('落差', `${Math.round(item.drop)} 公尺`) + stat('最陡', `${Math.round(item.maxDeg)}°`) : stat('爬升', `${Math.round(item.top - item.bottom)} 公尺`) + rideTime(item)}</dl>
      ${run && item.flats.length ? `<p class="flatnote"><i class="k flat"></i>最長平路 ${Math.round(item.longestFlat)} 公尺，記得先帶速度</p>` : ''}${item.kind === 'drag' ? '<p class="flatnote">拖牽纜車，單板需側身站立搭乘</p>' : ''}
      ${near.length ? `<div class="near"><span>${run ? '終點附近纜車' : '山頂站可滑'}</span>${near.map((x, i) => `<button type="button" data-near="${i}"><i class="k ${run ? 'lift' : x.level || 'none'}"></i>${esc(x.name)}</button>`).join('')}</div>` : ''}
      <div class="acts">${run ? `<a class="btn" href="${dropLink(item)}">試滑</a>` : ''}<button type="button" class="btn quiet" data-fly>${run ? '沿雪道飛行' : '沿纜車飛行'}</button></div>`;
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.matches('.x')) made.select(null); else if ('fly' in b.dataset) made.follow(item);
      else { const to = near[b.dataset.near], p = to.samples ?? to.path; made.select(to, { at: p[p.length >> 1] }); }
    });
    return el;
  }
  function info(item, { following, onMap }) {
    const box = $('info'); if (!box) return;
    if (onMap) { box.hidden = true; box.innerHTML = ''; $('about').hidden = false; sheet.set('peek'); return; }
    const was = !box.hidden;
    box.hidden = !item; $('about').hidden = !!item;
    if (!item) { box.innerHTML = ''; if (was) sheet.set('half'); return; }
    if (item.samples) {
      box.innerHTML = `<div class="lead">${close}<h1>${esc(item.name || '未命名雪道')}</h1><p class="where"><i class="k ${item.level || 'none'}"></i>${GRADE[item.level]}</p>
        <div class="acts"><a class="btn" href="${dropLink(item)}">從這裡試滑</a><button type="button" class="btn quiet" id="fly">${following ? '停止飛行' : '沿雪道飛行'}</button></div></div>
        <div class="group inner">${profileSvg(item)}<dl class="stats">${stat('長度', metres(item.length))}${stat('落差', `${Math.round(item.drop)} 公尺`)}${stat('平均', `${Math.round(item.avgDeg)}°`)}${stat('最陡', `${Math.round(item.maxDeg)}°`)}</dl>
        <p class="flatnote">${item.flats.length ? `<i class="k flat"></i>${item.flats.length} 段平路，最長 ${Math.round(item.longestFlat)} 公尺，記得先帶速度。` : '沒有超過 100 公尺的平路。'}</p></div>`;
    } else box.innerHTML = `<div class="lead">${close}<h1>${esc(item.name || '未命名纜車')}</h1><p class="where"><i class="k lift"></i>${LIFT_KIND[item.kind]}${item.seats ? ` · 每車 ${item.seats} 人` : ''}</p><div class="acts"><button type="button" class="btn quiet" id="fly">${following ? '停止飛行' : '沿纜車飛行'}</button></div></div><div class="group inner"><dl class="stats">${stat('長度', metres(item.length))}${stat('爬升', `${Math.round(item.top - item.bottom)} 公尺`)}${rideTime(item)}</dl>${item.kind === 'drag' ? '<p class="flatnote">拖牽纜車，單板需側身站立搭乘。</p>' : ''}</div>`;
    $('fly').addEventListener('click', () => made.follow(following ? null : item));
    box.querySelector('.x').addEventListener('click', () => made.select(null));
    $('sheet').scrollTop = 0; box.scrollTop = 0;
    sheet.set(following ? 'peek' : 'half');
  }
  const layers = open => { $('layers').hidden = !open; $('cam').querySelector('[data-cam=layers]').setAttribute('aria-expanded', open); };
  $('layers').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const val = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', val);
    if ('grade' in b.dataset) made.grade(b.dataset.grade, val);
    else if ('flats' in b.dataset) made.flats(val); else if ('lifts' in b.dataset) made.lift(val); else if ('contours' in b.dataset) made.contours(val);
    else { made.layer(val ? 'slope' : 'map'); $('legend').hidden = !val; }
  });
  $('cam').addEventListener('click', e => {
    const c = e.target.closest('button')?.dataset.cam;
    if (c === 'layers') layers($('layers').hidden); else if (c === 'in') made.zoom(0.7); else if (c === 'out') made.zoom(1.4); else if (c) made.view(c);
  });
  $('mv').addEventListener('pointerdown', () => layers(false));
  $('stage').addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('layers').hidden) layers(false); else made.select(null); } });
  const listRuns = () => {
    const q = $('runFind').value.trim().toLowerCase(), key = $('runSort').value;
    const rows = made.runs.filter(x => x.name && x.name.toLowerCase().includes(q)).sort((a, b) => b[key] - a[key]);
    $('runs').innerHTML = rows.map(x => `<li><button type="button" class="row" data-run="${x.id}"><i class="k ${x.level || 'none'}"></i><span><b>${esc(x.name)}</b><small>${metres(x.length)} · 最陡 ${Math.round(x.maxDeg)}°${x.flat ? ` · 平路 ${Math.round(x.flat)} 公尺` : ''}</small></span></button></li>`).join('') || '<li class="note">找不到符合的雪道</li>';
  };
  $('runFind').addEventListener('input', listRuns); $('runSort').addEventListener('change', listRuns);
  $('runFind').addEventListener('focus', () => { sheet.set('full'); });
  $('runs').addEventListener('click', e => { const b = e.target.closest('[data-run]'); if (b) made.select(made.runs.find(x => x.id === +b.dataset.run)); });
  listRuns();
}

// ---------- Routing ----------
let routed = false;
function route() {
  closeView();
  const [, where, id] = location.hash.split('/');
  if (where === 'r' && Object.hasOwn(RESORTS, id ?? '')) showResort(id); else if (where === 'compare') showCompare(); else showHome();
  showBadge();
  const tab = where === 'compare' ? 'compare' : 'home';
  for (const a of document.querySelectorAll('[data-tab]')) { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  document.body.classList.toggle('on-map', where === 'r' && !!document.getElementById('stage'));
  if (routed) { scrollTo(0, 0); page.focus({ preventScroll: true }); } routed = true;
}
try {
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
  [FACTS, HISTORY] = await Promise.all([get('data/facts.json'), get('data/snow-history.json')]);
  addEventListener('hashchange', route); route();
  loadForecast().then(() => {
    // Fill in the snow without disturbing a 3D view or a form that is in use.
    const box = document.getElementById('snowBox'), cards = document.getElementById('cards'), id = location.hash.split('/')[2];
    if (box) box.innerHTML = snowCharts(id); else if (cards) cards.innerHTML = resortCards(); else showCompare();
  });
} catch (e) { console.error(e); page.innerHTML = '<section class="screen"><h1>無法載入雪場資料</h1><p class="lead">請檢查網路連線，再重新整理。</p></section>'; }

if (import.meta.env?.DEV) window.__planner = { get view() { return view; } };
