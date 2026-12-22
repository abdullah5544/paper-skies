/* ============================================================
   PAPER SKIES v4 — app shell
   ============================================================ */
import { Sky } from './sky.js';
import { guardCheck, crisisCheck } from './guard.js';
import { placeNear } from './places.js';

const API_URL = 'https://script.google.com/macros/s/AKfycbzQYtRcdXwyizl_LLcR6_GvEZvpPeedhbcmzo6vAOPgUJmQ10Wc4L7afh_oGVL-C9Ld6A/exec';
const WEEK = 7 * 864e5;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const IS_TOUCH = matchMedia('(pointer: coarse)').matches;
const $ = id => document.getElementById(id);

/* ---------------- tiny persistent store ---------------- */
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const readSet = new Set(store.get('ps_read', []));
const hiddenSet = new Set(store.get('ps_hidden', []));
const reacted = store.get('ps_rx', {});
let mine = store.get('ps_mine2', null);
if (!mine) { // migrate v3 list of ids
  mine = (store.get('ps_mine', []) || []).filter(x => typeof x === 'string').map(id => ({ id, ts: 0 }));
  store.set('ps_mine2', mine);
}
const saveRead = () => store.set('ps_read', [...readSet].slice(-800));
const saveHidden = () => store.set('ps_hidden', [...hiddenSet].slice(-400));

/* ---------------- API ---------------- */
async function api(body, timeout = 12000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctl.signal });
    return await res.json();
  } finally { clearTimeout(timer); }
}
function norm(m) {
  const h = Number(m.h) || 0;
  let r = m.r && typeof m.r === 'object' ? m.r : null;
  if (!r) r = { hug: h, metoo: 0, alone: 0, proud: 0 };
  return { id: String(m.id), t: String(m.t || ''), l: String(m.l || ''), m: String(m.m || ''), ts: Number(m.ts) || Date.now(), v: Number(m.v) || 0, r };
}
const felt = msg => Object.values(msg.r || {}).reduce((a, b) => a + (Number(b) || 0), 0);
const isLocal = id => String(id).startsWith('seed-') || String(id).startsWith('local-');

async function apiList() {
  try {
    const d = await api({ action: 'list' });
    if (!d || !Array.isArray(d.messages)) throw new Error('bad');
    const msgs = d.messages.map(norm);
    store.set('ps_cache', { at: Date.now(), total: d.total || 0, messages: msgs.slice(-160) });
    return { ok: true, total: Number(d.total) || msgs.length, messages: msgs };
  } catch (e) {
    console.warn('[sky] backend list failed:', e && e.message || e);
    const c = store.get('ps_cache');
    return { ok: false, total: c?.total || 0, messages: (c?.messages || []).map(norm) };
  }
}
async function apiReact(id, kind) {
  if (isLocal(id)) return;
  try {
    const r = await api({ action: 'react', id, kind });
    if (r && r.error) await api({ action: 'hug', id });     // older backend: count it as a hug
  } catch (e) {}
}
const apiView = id => { if (!isLocal(id)) api({ action: 'view', id }).catch(() => {}); };
const apiReport = id => { if (!isLocal(id)) api({ action: 'report', id }).catch(() => {}); };
/* Translation never depends on one service: our backend first, then Google's
   public endpoint, then MyMemory. The first one that answers wins. */
const LANG_CODE = { English: 'en', Spanish: 'es', Arabic: 'ar', French: 'fr', German: 'de', Portuguese: 'pt', Turkish: 'tr', Hindi: 'hi', Indonesian: 'id', Chinese: 'zh-CN', Japanese: 'ja', Korean: 'ko', Russian: 'ru' };
function guessLang(text, hint) {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  return (hint || 'en').slice(0, 2);
}
async function getJSON(url, timeout = 9000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(timer); }
}
async function apiTranslate(text, lang, hint) {
  const to = LANG_CODE[lang] || 'en';
  const q = encodeURIComponent(text);
  const tries = [
    async () => {
      const r = await api({ action: 'translate', text, lang }, 9000);
      if (r && r.translation) return r.translation;
      throw new Error(r && r.error || 'backend: no translation');
    },
    async () => {
      const d = await getJSON(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${to}&dt=t&q=${q}`);
      const out = (d && d[0] || []).map(s => s && s[0] || '').join('');
      if (!out) throw new Error('google: empty');
      return out;
    },
    async () => {
      const from = guessLang(text, hint);
      if (from.slice(0, 2) === to.slice(0, 2)) return text;
      const d = await getJSON(`https://api.mymemory.translated.net/get?q=${q}&langpair=${from}|${to}`);
      const out = d && d.responseStatus == 200 && d.responseData && d.responseData.translatedText;
      if (!out || /MYMEMORY WARNING|INVALID/i.test(out)) throw new Error('mymemory: ' + (d && d.responseDetails || 'empty'));
      return out;
    },
  ];
  let last;
  for (const t of tries) {
    try { return await t(); } catch (e) { last = e; console.warn('[translate]', e && e.message || e); }
  }
  throw last || new Error('translation failed');
}

/* ---------------- helpers ---------------- */
function toast(msg, ms = 3600) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}
function ago(ts) {
  const m = Math.max(1, Math.round((Date.now() - ts) / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
function goneIn(ts) {
  const left = ts + WEEK - Date.now();
  if (left <= 0) return 'fading away…';
  const d = Math.floor(left / 864e5), h = Math.floor(left % 864e5 / 36e5);
  return d ? `🔥 gone in ${d}d ${h}h` : `🔥 gone in ${h}h ${Math.floor(left % 36e5 / 6e4)}m`;
}
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };
const isRTL = s => /[֐-ࣿ]/.test(s);

const LANGS = { en: ['English', 'English'], es: ['Spanish', 'Español'], ar: ['Arabic', 'العربية'], fr: ['French', 'Français'], de: ['German', 'Deutsch'], pt: ['Portuguese', 'Português'], tr: ['Turkish', 'Türkçe'], hi: ['Hindi', 'हिन्दी'], id: ['Indonesian', 'Bahasa'], zh: ['Chinese', '中文'], ja: ['Japanese', '日本語'], ko: ['Korean', '한국어'], ru: ['Russian', 'Русский'] };
const userLang = (navigator.language || 'en').slice(0, 2).toLowerCase();
const userLangPair = LANGS[userLang] || LANGS.en;

/* ============================================================
   THE SKY
   ============================================================ */
function webglOK() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; }
}
if (!webglOK()) {
  document.body.insertAdjacentHTML('beforeend', '<div id="nogl">Paper Skies needs a browser with 3D graphics (WebGL). Try Safari, Chrome or Firefox on a recent device.</div>');
  throw new Error('no webgl');
}

const strong = !IS_TOUCH && (navigator.hardwareConcurrency || 4) >= 4 && innerWidth > 900;
let texturesReady = false;
const sky = new Sky($('scene'), { reduced: REDUCED, quality: strong ? 'high' : 'med', onReady: () => { texturesReady = true; } });

// open on the viewer's own side of the world (from timezone — no location permission needed)
const homeLon = Math.max(-170, Math.min(170, -new Date().getTimezoneOffset() / 4));
sky.frameTerminator(homeLon);            // half in sunlight, half at night — the line on the viewer's side
sky.lookAtLatLon(18, sky.anchorLon, true);
if (/[?&]debug/.test(location.search)) window.__sky = sky;
sky.cam.r = REDUCED ? 8.6 : 40; sky.cam.tr = REDUCED ? 8.6 : 40;
function tickClock() {
  const t = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  $('liveTime').textContent = `as of ${t}`;
}
tickClock();
setInterval(() => { sky.updateSun(); tickClock(); }, 60000);
setTimeout(() => { tickClock(); setInterval(tickClock, 60000); }, (60 - new Date().getSeconds()) * 1000);

/* ---------------- notes in the sky ---------------- */
const SEEDS = [
  ['I\'ve been saying "I\'m fine" at work for six months. I am not fine.', 'en', '😔'],
  ['Moved across the country for a fresh start. Eight months in, still zero real friends.', 'en', '😔'],
  ['I miss my dad every single day. I\'m scared I\'ll forget what his voice sounded like.', 'en', '😔'],
  ['Finally told my parents I dropped out. They hugged me. I cried in the driveway for an hour.', 'en', '🎉'],
  ['Still in love with my college ex. It\'s been five years. Nobody knows.', 'en', '❤️'],
  ['I make good money and I\'ve never felt emptier.', 'en', '😔'],
  ['Paid off my last student loan today. Screamed alone in my car. Best scream ever.', 'en', '🎉'],
  ['I forgave my brother today. Not for him — for me.', 'en', ''],
  ['Estoy orgulloso de mí: hoy pedí ayuda por primera vez.', 'es', '🎉'],
  ['أشتاق لصديقي القديم، وأتمنى لو أعرف كيف أعتذر له.', 'ar', '😔'],
  ['今日、勇気を出して好きな人に気持ちを伝えました。', 'ja', '❤️'],
  ['J\'ai peur de décevoir mes parents avec mes choix.', 'fr', '🤫'],
];
let total = 0, seeded = false;
const known = new Map(); // id -> msg

function myIds() { return new Set(mine.map(x => x.id)); }

function addMsg(msg, opts = {}) {
  if (known.has(msg.id) || hiddenSet.has(msg.id)) return;
  if (Date.now() - msg.ts > WEEK) return;
  known.set(msg.id, msg);
  sky.addPlane(msg, { mine: myIds().has(msg.id), unread: !readSet.has(msg.id), arrive: opts.arrive });
}
function updateCounts() {
  $('cOrbit').textContent = sky.planes.length.toLocaleString();
  $('cAll').textContent = Math.max(total, sky.planes.length).toLocaleString();
}

async function loadSky(first) {
  const prevVisit = store.get('ps_visit', 0);
  const d = await apiList();
  total = d.total;
  const fresh = d.messages.filter(m => !known.has(m.id) && !hiddenSet.has(m.id) && Date.now() - m.ts <= WEEK);
  fresh.forEach(m => addMsg(m, { arrive: !first }));
  // refresh counters on notes already up there
  d.messages.forEach(m => { const k = known.get(m.id); if (k) { k.r = m.r; k.v = m.v; } });

  if (first && known.size < 6 && !seeded) {
    seeded = true;
    SEEDS.forEach(([t, l, m], i) => addMsg({ id: 'seed-' + i, t, l, m, ts: Date.now() - (6 + i * 9) * 36e5, v: 0, r: { hug: 0, metoo: 0, alone: 0, proud: 0 }, seed: true }));
  }
  updateCounts();
  refreshMine();
  if (!first && fresh.length) arrivalToast(fresh.length);
  if (first) {
    store.set('ps_visit', Date.now());
    return { newSince: prevVisit ? fresh.filter(m => m.ts > prevVisit).length : 0, ok: d.ok };
  }
}
let lastArrivalToast = 0;
function arrivalToast(n) {
  if (Date.now() - lastArrivalToast < 120000) return;
  lastArrivalToast = Date.now();
  toast(n === 1 ? '✨ A new plane just took off somewhere in the world' : `✨ ${n} new planes just took off around the world`);
}

/* ---------------- your planes ---------------- */
function refreshMine(announce = false) {
  const active = mine.map(x => known.get(x.id)).filter(Boolean);
  const btn = $('mine');
  if (!active.length) { btn.hidden = true; return; }
  const sum = active.reduce((a, m) => a + felt(m), 0);
  const views = active.reduce((a, m) => a + (m.v || 0), 0);
  btn.hidden = false;
  btn.innerHTML = `🛩️ your plane${active.length > 1 ? 's' : ''} · <b>🫂 ${sum}</b> felt it · 👀 ${views}`;
  const seen = store.get('ps_feltSeen', 0);
  if (announce && sum > seen) toast(`🫂 ${sum - seen} ${sum - seen === 1 ? 'person' : 'people'} felt your note since you were last here`, 5200);
  store.set('ps_feltSeen', sum);
  btn.onclick = () => {
    const newest = active.sort((a, b) => b.ts - a.ts)[0];
    const p = sky.findPlane(newest.id);
    if (p) openNote(p, true);
  };
}

/* ============================================================
   INTERACTION — drag, inertia, zoom, tap to read
   ============================================================ */
const canvas = $('scene');
let pdown = null, lastX = 0, lastY = 0, moved = 0, pinch = 0;
const ptrs = new Map();
canvas.addEventListener('pointerdown', e => {
  ptrs.set(e.pointerId, e);
  pdown = { x: e.clientX, y: e.clientY, t: performance.now() };
  lastX = e.clientX; lastY = e.clientY; moved = 0;
  sky.dragging = true; sky.autoSpin = false; sky.cam.vel = 0;
  canvas.classList.add('grabbing');
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, e);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (pinch) sky.cam.tr = Math.min(22, Math.max(4.2, sky.cam.tr + (pinch - d) * 0.02));
    pinch = d; moved += 99; return;
  }
  if (!sky.dragging) { hover(e.clientX, e.clientY); return; }
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  moved += Math.abs(dx) + Math.abs(dy);
  if (sky.ride) {                                   // riding: look around from behind the plane
    sky.ride.yaw = Math.max(-2.6, Math.min(2.6, sky.ride.yaw - dx * 0.006));
    sky.ride.pitch = Math.max(-0.25, Math.min(0.9, sky.ride.pitch + dy * 0.005));
    lastX = e.clientX; lastY = e.clientY; return;
  }
  const k = 0.0045 * (sky.cam.r / 8.6);
  sky.cam.ttheta += dx * k;
  sky.cam.vel = dx * k * 0.9;
  sky.cam.tphi = Math.min(2.55, Math.max(0.55, sky.cam.tphi - dy * k));
  lastX = e.clientX; lastY = e.clientY;
});
const endPtr = e => {
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch = 0;
  if (ptrs.size) return;
  sky.dragging = false;
  canvas.classList.remove('grabbing');
  if (moved < 9 && pdown) tapAt(e.clientX, e.clientY);
  pdown = null;
  clearTimeout(endPtr._t);
  endPtr._t = setTimeout(() => { if (!sky.dragging && !sky.ride) sky.autoSpin = true; }, 7000);
};
canvas.addEventListener('pointerup', endPtr);
canvas.addEventListener('pointercancel', endPtr);
canvas.addEventListener('wheel', e => { sky.cam.tr = Math.min(22, Math.max(4.2, sky.cam.tr + e.deltaY * 0.006)); }, { passive: true });

function tapAt(x, y) {
  if (sky.ride || opening) return;
  const p = sky.pickAt(x, y, IS_TOUCH ? 40 : 28);
  if (p) openNote(p);
}
let hoverRaf = 0;
function hover(x, y) {
  if (IS_TOUCH || hoverRaf || sky.ride) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    const p = sky.pickAt(x, y, 24);
    sky.hoverIndex = p ? sky.planes.indexOf(p) : -1;
    canvas.classList.toggle('pointing', !!p);
    const peek = $('peek');
    if (p) {
      const m = p.msg;
      peek.textContent = `${m.m || '💭'} ${ago(m.ts)}${readSet.has(m.id) ? ' · read' : ''}${p.mine ? ' · yours' : ''}`;
      peek.style.left = x + 'px'; peek.style.top = y + 'px';
      peek.classList.add('show');
    } else peek.classList.remove('show');
  });
}

/* ============================================================
   READING
   ============================================================ */
let current = null, opening = false;
const readOv = $('readOv'), readCard = $('readCard');

/* a picture of the pad exactly as it sits on screen, for the 3D sheet to wear */
function pageOf(card, textEl, text) {
  const r = card.getBoundingClientRect(), tr = textEl.getBoundingClientRect(), k = Math.min(2, 1400 / r.width);
  const c = document.createElement('canvas');
  c.width = Math.round(r.width * k); c.height = Math.round(r.height * k);
  const x = c.getContext('2d'); x.scale(k, k);
  const g = x.createLinearGradient(0, 14, 0, r.height * 0.45);
  g.addColorStop(0, '#fef9c9'); g.addColorStop(1, '#fdf6b8');
  x.fillStyle = g; x.fillRect(0, 0, r.width, r.height);
  x.fillStyle = '#c2b15c'; x.fillRect(0, 0, r.width, 14);
  const top = tr.top - r.top, left = tr.left - r.left;
  x.fillStyle = '#a9c4e6';
  for (let y = top + 30; y < r.height - 6; y += 31) x.fillRect(left, y, r.width - left - 20, 1);
  x.fillStyle = '#e58b8b'; x.fillRect(44, 14, 1, r.height); x.fillRect(47, 14, 1, r.height);
  const cs = getComputedStyle(textEl), size = parseFloat(cs.fontSize), rtl = isRTL(text);
  const lines = wrap(x, text, tr.width, `500 ${size}px Caveat, cursive`);
  x.fillStyle = '#1d2742'; x.direction = rtl ? 'rtl' : 'ltr'; x.textAlign = rtl ? 'right' : 'left';
  lines.forEach((ln, i) => { const y = top + 23 + i * 31; if (y < r.height - 8) x.fillText(ln, rtl ? left + tr.width : left, y); });
  return { canvas: c, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
}

function openNote(p, isMineTap = false) {
  const msg = p.msg;
  if (sky.ride) endRide();
  current = p;
  sky.highlightId = msg.id;
  sky.focusPlane(p);

  $('text').textContent = msg.t;
  $('text').dir = isRTL(msg.t) ? 'rtl' : 'auto';
  $('trans').hidden = true; $('trans').textContent = '';
  $('tStatus').textContent = '';
  $('tLang').value = '';
  $('rMood').textContent = msg.m || '';
  $('rWhen').textContent = ago(msg.ts);
  $('rViews').textContent = msg.v ? ` · 👀 ${msg.v}` : '';
  $('rStarter').innerHTML = msg.seed ? '<span class="starter">starter note</span>' : (p.mine ? '<span class="starter">your plane</span>' : '');
  $('rGone').textContent = goneIn(msg.ts);
  $('careLine').hidden = !crisisCheck(msg.t);

  const same = msg.l === userLang && !(isRTL(msg.t) && userLang !== 'ar');
  $('tQuick').hidden = same;
  $('tQuick').textContent = `🌐 ${userLangPair[1]}`;
  $('reportBtn').hidden = p.mine;
  renderReacts();

  opening = true;
  sky.dropActs(p);
  whoosh(0.35);
  sky.openPaper(p, pageOf(readCard, $('text'), msg.t), () => {
    if (current !== p) return;
    opening = false;
    readOv.classList.add('show');
    // the real page has faded in on top; the 3D one can rest
    setTimeout(() => { const a = sky.acts.find(a => a.p === p && a.kind === 'open'); if (a && current === p) { a.hidden = true; a.sheet.mesh.visible = false; } }, 320);
  });

  if (!readSet.has(msg.id)) {
    readSet.add(msg.id); saveRead();
    sky.setRead(msg.id);
    if (!p.mine) { msg.v = (msg.v || 0) + 1; apiView(msg.id); milestone(); }
  }
}
function renderReacts() {
  const msg = current.msg, mineNote = current.mine;
  const given = reacted[msg.id];
  document.querySelectorAll('.react').forEach(b => {
    const k = b.dataset.k;
    const n = Number(msg.r?.[k]) || 0;
    b.querySelector('span').textContent = n ? ` ${n}` : '';
    b.classList.toggle('on', given === k);
    b.classList.toggle('dim', !!given && given !== k);
    b.disabled = mineNote;
  });
}
document.getElementById('reacts').addEventListener('click', e => {
  const b = e.target.closest('.react'); if (!b || !current) return;
  const msg = current.msg;
  if (current.mine) return;
  if (reacted[msg.id]) { toast('You already sent them something 💛'); return; }
  const k = b.dataset.k;
  reacted[msg.id] = k; store.set('ps_rx', reacted);
  msg.r = msg.r || {}; msg.r[k] = (Number(msg.r[k]) || 0) + 1;
  renderReacts(); chime(); buzz(14);
  apiReact(msg.id, k);
  const lines = { hug: 'Hug sent 🤍 they\'ll see it', metoo: '🫂 They\'ll know they\'re not the only one', alone: '🌙 Sent. Somebody out there needed that', proud: '✨ Sent. That might make their whole day' };
  toast(lines[k]);
});

function closeRead() {
  const p = current;
  readOv.classList.remove('show');
  sky.highlightId = null;
  current = null; opening = false;
  if (p) { const a = sky.acts.find(a => a.p === p); if (a) a.hidden = false; sky.closePaper(p); }
}

/* ---------------- ride along with a plane ---------------- */
let rideTimer = 0;
function startRide(p) {
  readOv.classList.remove('show');
  sky.highlightId = null; current = null; opening = false;
  $('peek').classList.remove('show');
  document.body.classList.add('riding');
  sky.startRide(p);
  whoosh(0.8);
  const label = () => {
    const g = sky.groundOf(p);
    $('ridePlace').textContent = 'near ' + placeNear(g.lat, g.lon);
    $('rideLight').textContent = g.sun > 0.12 ? 'daylight below' : g.sun < -0.12 ? 'night below' : 'on the edge of day and night';
  };
  label(); clearInterval(rideTimer); rideTimer = setInterval(label, 900);
  $('rideWhose').textContent = p.mine ? 'Riding with your note' : "Riding with a stranger's note";
}
function endRide() {
  if (!sky.ride) return;
  clearInterval(rideTimer);
  document.body.classList.remove('riding');
  sky.stopRide();
  clearTimeout(endPtr._t);
  endPtr._t = setTimeout(() => { if (!sky.dragging && !sky.ride) sky.autoSpin = true; }, 4000);
}
$('rideBtn').onclick = () => { if (current) startRide(current); };
$('rideEnd').onclick = endRide;
$('closeRead').onclick = closeRead;
readOv.addEventListener('click', e => { if (e.target === readOv) closeRead(); });

function pickNext(excludeId) {
  const pool = sky.planes.filter(p => !p.mine && p.msg.id !== excludeId);
  const unread = pool.filter(p => !readSet.has(p.msg.id));
  const from = unread.length ? unread : pool;
  if (!from.length) return null;
  const visible = from.filter(p => p.visible);
  const list = visible.length ? visible : from;
  return list[Math.floor(Math.random() * list.length)];
}
function catchOne(silent) {
  const p = pickNext(current?.msg.id);
  if (!p) { toast('The sky is quiet right now. Be the first to write ✍️'); return; }
  if (current) closeRead();
  sky.focusPlane(p);
  setTimeout(() => openNote(p), REDUCED ? 50 : 260);
}
$('nextBtn').onclick = () => {
  const unreadLeft = sky.planes.filter(p => !p.mine && !readSet.has(p.msg.id)).length;
  if (!unreadLeft) toast("You've read every plane up there right now 🌍 new ones land all day");
  catchOne();
};
$('catchBtn').onclick = () => catchOne();

/* translation */
async function translateTo(lang) {
  if (!current) return;
  const msg = current.msg;
  $('tStatus').textContent = 'Translating… ✨';
  $('trans').hidden = true;
  try {
    const out = await apiTranslate(msg.t, lang, msg.l);
    if (current?.msg !== msg) return;
    $('trans').textContent = out; $('trans').dir = isRTL(out) ? 'rtl' : 'auto';
    $('trans').hidden = false; $('tStatus').textContent = '';
  } catch (e) {
    $('tStatus').textContent = navigator.onLine ? "Couldn't translate right now — tap again in a moment." : "You're offline — translation needs a connection.";
  }
}
$('tQuick').onclick = () => translateTo(userLangPair[0]);
$('tLang').onchange = () => { const v = $('tLang').value; if (v) translateTo(v); };

/* report = also blocks it for you forever */
$('reportBtn').onclick = () => {
  if (!current) return;
  if (!confirm('Report this note and hide it for you?')) return;
  const id = current.msg.id;
  hiddenSet.add(id); saveHidden();
  apiReport(id);
  sky.removePlane(id); known.delete(id);
  closeRead(); updateCounts();
  toast('Reported 🚩 and hidden for you. Thanks for keeping the sky kind.');
};

/* share a note as an image card — the growth loop */
$('shareNote').onclick = async () => {
  if (!current) return;
  const msg = current.msg;
  const btn = $('shareNote'); btn.disabled = true;
  try {
    const blob = await noteCard(msg);
    const url = `${location.origin}${location.pathname}#n=${encodeURIComponent(msg.id)}`;
    const file = new File([blob], 'paper-skies-note.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text: `Someone sent this into the sky 🛩️ ${url}` });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'paper-skies-note.png'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Saved as an image 🖼️');
    }
  } catch (e) { /* share sheet dismissed */ }
  btn.disabled = false;
};

async function noteCard(msg) {
  try { await document.fonts.load('500 52px Caveat'); } catch (e) {}
  const W = 1080, H = 1350, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const bg = x.createRadialGradient(W / 2, H * 1.15, 50, W / 2, H * 0.6, H);
  bg.addColorStop(0, '#16244f'); bg.addColorStop(0.55, '#070b1a'); bg.addColorStop(1, '#03050b');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    x.fillStyle = `rgba(255,255,255,${Math.random() * 0.7})`;
    const s = Math.random() < 0.9 ? 1.5 : 3;
    x.fillRect(Math.random() * W, Math.random() * H, s, s);
  }
  // glowing horizon of a planet
  const hz = x.createRadialGradient(W / 2, H + 520, 600, W / 2, H + 520, 820);
  hz.addColorStop(0, 'rgba(80,140,255,0)'); hz.addColorStop(0.82, 'rgba(90,150,255,.0)'); hz.addColorStop(0.9, 'rgba(110,170,255,.45)'); hz.addColorStop(1, 'rgba(110,170,255,0)');
  x.fillStyle = hz; x.fillRect(0, 0, W, H);

  // the legal pad
  const px = 110, pw = W - 220;
  const lines = wrap(x, msg.t, pw - 150, '500 58px Caveat');
  const ph = Math.max(430, 150 + lines.length * 72);
  const py = Math.max(90, (H - 250 - ph) / 2);
  x.save();
  x.translate(W / 2, py + ph / 2); x.rotate(-0.012); x.translate(-W / 2, -(py + ph / 2));
  x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 60; x.shadowOffsetY = 24;
  x.fillStyle = '#fdf6b8'; roundRect(x, px, py, pw, ph, 14); x.fill();
  x.shadowColor = 'transparent';
  x.fillStyle = '#c2b15c'; roundRect(x, px, py, pw, 30, 14); x.fill(); x.fillRect(px, py + 16, pw, 14);
  x.strokeStyle = '#a9c4e6'; x.lineWidth = 2;
  for (let ly = py + 110; ly < py + ph - 20; ly += 72) { x.beginPath(); x.moveTo(px, ly); x.lineTo(px + pw, ly); x.stroke(); }
  x.strokeStyle = '#e58b8b';
  [px + 92, px + 98].forEach(mx => { x.beginPath(); x.moveTo(mx, py + 30); x.lineTo(mx, py + ph); x.stroke(); });
  x.fillStyle = '#1d2742'; x.font = '500 58px Caveat, cursive';
  const rtl = isRTL(msg.t);
  x.direction = rtl ? 'rtl' : 'ltr'; x.textAlign = rtl ? 'right' : 'left';
  lines.forEach((ln, i) => x.fillText(ln, rtl ? px + pw - 40 : px + 124, py + 100 + i * 72));
  x.restore();

  x.direction = 'ltr'; x.textAlign = 'center';
  x.fillStyle = '#ffd166'; x.font = '700 34px "Space Grotesk", sans-serif';
  x.fillText('P A P E R   S K I E S', W / 2, H - 196);
  x.fillStyle = '#aab3d6'; x.font = '400 26px "Space Grotesk", sans-serif';
  x.fillText(`${msg.m || '🛩️'}  a stranger sent this into the sky · ${ago(msg.ts)}`, W / 2, H - 150);
  // the link, in a pill, so anyone who sees the story can find the sky
  x.font = '700 34px "Space Grotesk", sans-serif';
  const url = 'paperskies.app', uw = x.measureText(url).width + 72, uh = 62, uy = H - 112;
  x.fillStyle = 'rgba(255,209,102,.14)'; roundRect(x, W / 2 - uw / 2, uy, uw, uh, uh / 2); x.fill();
  x.strokeStyle = 'rgba(255,209,102,.6)'; x.lineWidth = 2; x.stroke();
  x.fillStyle = '#ffd166'; x.textBaseline = 'middle';
  x.fillText(url, W / 2, uy + uh / 2 + 1);
  x.textBaseline = 'alphabetic';
  return new Promise(res => c.toBlob(res, 'image/png'));
}
function roundRect(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function wrap(x, text, maxW, font) {
  x.font = font;
  const out = [];
  for (const para of text.split('\n')) {
    const spaced = /\s/.test(para.trim());
    const units = spaced ? para.split(/(\s+)/) : [...para];
    let line = '';
    for (const u of units) {
      const test = line + u;
      if (x.measureText(test).width > maxW && line.trim()) { out.push(line.trim()); line = u.trimStart(); }
      else line = test;
    }
    out.push(line.trim());
  }
  return out.slice(0, 14);
}

/* ============================================================
   WRITING
   ============================================================ */
const composeOv = $('composeOv'), composeCard = $('composeCard'), msgEl = $('msg'), sendBtn = $('sendBtn');
let mood = '', careAck = false;

$('moods').addEventListener('click', e => {
  const b = e.target.closest('.mood'); if (!b) return;
  document.querySelectorAll('.mood').forEach(x => x.classList.toggle('sel', x === b));
  mood = b.dataset.m;
});
$('writeBtn').onclick = () => {
  closeRead(); endRide();
  $('warn').hidden = true; $('care').hidden = true; careAck = false;
  $('rules').hidden = !!store.get('ps_rules');
  sendBtn.disabled = false;
  composeOv.classList.add('show');
  sky.cam.tr = 5.6;
  if (!IS_TOUCH || store.get('ps_rules')) setTimeout(() => msgEl.focus(), 260);
};
$('rulesOk').onclick = () => { store.set('ps_rules', 1); $('rules').hidden = true; msgEl.focus(); };
function closeCompose() { composeOv.classList.remove('show'); sky.cam.tr = 8.6; }
$('cancelBtn').onclick = closeCompose;
composeOv.addEventListener('click', e => { if (e.target === composeOv) closeCompose(); });
msgEl.addEventListener('input', () => {
  $('count').textContent = `${msgEl.value.length} / 500`;
  $('warn').hidden = true;
});
msgEl.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send(); });
sendBtn.onclick = () => send();
$('careSend').onclick = () => { careAck = true; send(); };

async function send() {
  const text = msgEl.value.trim();
  if (text.length < 3) { toast('Write something first — anything on your mind 🤍'); return; }
  const bad = guardCheck(text);
  if (bad) { $('warn').textContent = '🚫 ' + bad; $('warn').hidden = false; buzz(30); return; }
  if (crisisCheck(text) && !careAck) { $('care').hidden = false; return; }
  const last = store.get('ps_last', 0);
  if (Date.now() - last < 30000) { toast('Easy there ✋ one plane every 30 seconds'); return; }

  store.set('ps_rules', 1); $('rules').hidden = true;
  sendBtn.disabled = true; sendBtn.textContent = 'Folding…';
  const msg = { id: '', t: text, l: userLang, m: mood, ts: Date.now(), v: 0, r: { hug: 0, metoo: 0, alone: 0, proud: 0 } };
  let res;
  try { res = await api({ action: 'add', text, lang: userLang, mood }); }
  catch (e) { res = { error: 'network' }; }
  sendBtn.textContent = 'Fold it & let it fly 🛩️';
  if (!res || res.error) {
    sendBtn.disabled = false;
    $('warn').textContent = res && res.error === 'pii'
      ? '🚫 Contact info or promotion detected. This sky is for feelings only.'
      : "📡 Couldn't reach the sky — check your connection and try again. Your words are still here.";
    $('warn').hidden = false;
    return;
  }
  msg.id = String(res.id); msg.ts = Number(res.ts) || msg.ts;
  mine.push({ id: msg.id, ts: msg.ts }); mine = mine.slice(-20); store.set('ps_mine2', mine);
  store.set('ps_last', Date.now());
  store.set('ps_sent', store.get('ps_sent', 0) + 1);
  total++;

  msgEl.blur(); msgEl.scrollTop = 0;
  const page = pageOf(composeCard, msgEl, text);
  composeOv.classList.remove('show');
  buzz([10, 40, 20]); crease(0.15); crease(0.7); crease(1.35);
  setTimeout(() => whoosh(), REDUCED ? 0 : 1850);
  msgEl.value = ''; $('count').textContent = '0 / 500';
  sendBtn.disabled = false;
  known.set(msg.id, msg);
  const p = sky.addPlane(msg, { mine: true, unread: false, phase: 0 });
  readSet.add(msg.id); saveRead();
  updateCounts(); refreshMine();
  sky.launch(p, page);
  setTimeout(() => toast("It's up there now 🛩️ Come back later to see who felt it", 4600), REDUCED ? 60 : 5000);
}

/* ============================================================
   ABOUT, SHARE, INSTALL, SOUND
   ============================================================ */
$('aboutBtn').onclick = () => {
  $('sRead').textContent = readSet.size;
  $('sSent').textContent = store.get('ps_sent', 0);
  $('sFelt').textContent = mine.map(x => known.get(x.id)).filter(Boolean).reduce((a, m) => a + felt(m), 0);
  $('aboutOv').classList.add('show');
};
$('aboutClose').onclick = () => $('aboutOv').classList.remove('show');
$('aboutOv').addEventListener('click', e => { if (e.target.id === 'aboutOv') $('aboutOv').classList.remove('show'); });

$('shareBtn').onclick = async () => {
  const url = location.origin + location.pathname;
  const data = { title: 'Paper Skies 🛩️', text: "Say the thing you can't tell anyone. It circles the Earth for 7 days, then it's gone.", url };
  if (navigator.share) { try { await navigator.share(data); } catch (e) {} }
  else { try { await navigator.clipboard.writeText(url); toast('Link copied 🔗 send someone the sky'); } catch (e) { toast(url); } }
};

if ('serviceWorker' in navigator && !window.Capacitor) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
let deferredInstall = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; if (!standalone) $('installBtn').hidden = false; });
const ua = navigator.userAgent;
const iosMajor = +((ua.match(/OS (\d+)_/) || [])[1] || 0);
const isIPad = /ipad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inApp = isIOS && (/FBAN|FBAV|Instagram|Snapchat|TikTok|musical_ly|Twitter|Line\/|LinkedInApp|GSA\//i.test(ua) || !/Safari\//.test(ua));
function showInstallGuide() {
  const steps = $('installSteps'), arrow = $('installArrow');
  const share = '<span class="k">⬆︎</span>';
  let list;
  if (inApp) list = null;
  else if (iosMajor >= 26 && !isIPad) list = [`Tap <span class="k">•••</span> at the bottom right`, `Tap <b>Share</b> ${share}`, `Tap <b>More</b> if needed, then <b>Add to Home Screen</b>`, `Tap <b>Add</b> — done 🛩️`];
  else list = [`Tap Share ${share} ${isIPad ? 'at the top' : 'at the bottom'}`, `Scroll down, tap <b>Add to Home Screen</b>`, `Tap <b>Add</b> — done 🛩️`];
  steps.innerHTML = list ? list.map((t, i) => `<li><i>${i + 1}</i><span>${t}</span></li>`).join('') : '';
  steps.hidden = !list;
  $('inAppNote').hidden = !!list;
  arrow.hidden = !list || isIPad;
  arrow.style.left = iosMajor >= 26 ? '' : '50%';
  arrow.style.right = iosMajor >= 26 ? '18px' : '';
  arrow.style.transform = iosMajor >= 26 ? '' : 'translateX(-50%)';
  $('installOv').classList.add('show');
}
$('installClose').onclick = () => $('installOv').classList.remove('show');
$('installOv').addEventListener('click', e => { if (e.target.id === 'installOv') $('installOv').classList.remove('show'); });
$('copyLinkBtn').onclick = async () => { try { await navigator.clipboard.writeText('https://paperskies.app'); $('copyLinkBtn').textContent = 'Copied ✓ paste it in Safari'; } catch (e) {} };
$('installBtn').onclick = async () => {
  if (deferredInstall) {
    deferredInstall.prompt();
    const { outcome } = await deferredInstall.userChoice;
    if (outcome === 'accepted') { $('installBtn').hidden = true; toast('Installed 🛩️ find Paper Skies on your home screen'); }
    deferredInstall = null;
  } else if (isIOS) showInstallGuide();
};
if (isIOS && !standalone) {
  $('installBtn').hidden = false;
  if (store.get('ps_visits', 0) >= 2 && !store.get('ps_ioshint2')) {
    store.set('ps_ioshint2', 1);
    setTimeout(() => { if (!document.querySelector('.overlay.show')) showInstallGuide(); }, 25000);
  }
}

let ac = null, soundOn = false, ambient = null;
$('soundBtn').onclick = () => {
  soundOn = !soundOn;
  $('soundBtn').textContent = soundOn ? '🔊' : '🔇';
  $('soundBtn').classList.toggle('on', soundOn);
  $('soundBtn').setAttribute('aria-label', soundOn ? 'Sound on' : 'Sound off');
  if (soundOn) {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    ac.resume(); startAmbient(); whoosh(0.35);
  } else stopAmbient();
};
function startAmbient() {
  if (ambient) return;
  const g = ac.createGain(); g.gain.value = 0; g.connect(ac.destination);
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.connect(g);
  const oscs = [110, 164.81, 220.5, 329.63].map((fr, i) => {
    const o = ac.createOscillator(); o.type = i % 2 ? 'sine' : 'triangle'; o.frequency.value = fr;
    const og = ac.createGain(); og.gain.value = i === 0 ? 0.5 : 0.22; o.connect(og).connect(f); o.start(); return o;
  });
  const lfo = ac.createOscillator(); lfo.frequency.value = 0.07;
  const lg = ac.createGain(); lg.gain.value = 240; lfo.connect(lg).connect(f.frequency); lfo.start();
  g.gain.linearRampToValueAtTime(0.035, ac.currentTime + 3);
  ambient = { g, oscs, lfo };
}
function stopAmbient() {
  if (!ambient) return;
  const a = ambient; ambient = null;
  a.g.gain.linearRampToValueAtTime(0, ac.currentTime + 0.8);
  setTimeout(() => { a.oscs.forEach(o => o.stop()); a.lfo.stop(); }, 900);
}
function whoosh(vol = 1) {
  if (!soundOn || !ac) return;
  const t = ac.currentTime, buf = ac.createBuffer(1, ac.sampleRate * 1.3, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
  const s = ac.createBufferSource(); s.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1;
  f.frequency.setValueAtTime(260, t); f.frequency.exponentialRampToValueAtTime(2600, t + 1);
  const g = ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.45 * vol, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
  s.connect(f).connect(g).connect(ac.destination); s.start(t);
}
/* the dry little snap of a fold being pressed flat */
function crease(at = 0) {
  if (!soundOn || !ac) return;
  const t = ac.currentTime + at, n = Math.floor(ac.sampleRate * 0.22), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3) * (Math.random() < 0.3 ? 1 : 0.25);
  const s = ac.createBufferSource(); s.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1900;
  const g = ac.createGain(); g.gain.value = 0.22;
  s.connect(f).connect(g).connect(ac.destination); s.start(t);
}
function chime() {
  if (!soundOn || !ac) return;
  const t = ac.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((fr, i) => {
    const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = fr;
    const g = ac.createGain(); const s = t + i * 0.07;
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.08, s + 0.02); g.gain.exponentialRampToValueAtTime(0.001, s + 1.1);
    o.connect(g).connect(ac.destination); o.start(s); o.stop(s + 1.2);
  });
}

/* ---------------- small hooks ---------------- */
function milestone() {
  const n = readSet.size - mine.length;
  const lines = { 5: "5 strangers' notes caught. Different cities, same feelings.", 10: "10 notes caught 🌍 the world feels a little smaller.", 25: '25 notes. You\'ve heard more honesty than most people do in a year.', 50: '50 notes 🌙 you\'re a regular in this sky now.', 100: '100 notes. Thank you for listening to the world 🤍' };
  if (lines[n]) setTimeout(() => toast(lines[n], 4800), 900);
}

addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (sky.ride) endRide();
  else if ($('aboutOv').classList.contains('show')) $('aboutOv').classList.remove('show');
  else if (readOv.classList.contains('show')) closeRead();
  else if (composeOv.classList.contains('show')) closeCompose();
});

/* intro tagline in many languages */
const TAGS = ["say the thing you can't tell anyone", 'قل الشيء الذي لا تستطيع قوله لأحد', 'di lo que no puedes decirle a nadie', 'dis ce que tu ne peux dire à personne', 'söyleyemediğin şeyi burada söyle', 'скажи то, что не можешь сказать никому', '誰にも言えないことを、ここで', '말할 수 없던 그 한마디를 여기에', 'sag, was du niemandem sagen kannst'];
let tagI = 0;
const tagTimer = setInterval(() => {
  const el = $('tag');
  el.style.opacity = 0;
  setTimeout(() => { tagI = (tagI + 1) % TAGS.length; el.textContent = TAGS[tagI]; el.dir = isRTL(TAGS[tagI]) ? 'rtl' : 'ltr'; el.style.opacity = 1; }, 400);
}, 2400);

/* ============================================================
   BOOT
   ============================================================ */
(async function boot() {
  const visits = store.get('ps_visits', 0) + 1; store.set('ps_visits', visits);
  const returning = visits > 1;
  const t0 = performance.now();

  const first = await loadSky(true);
  $('introStat').textContent = `${sky.planes.length} notes in the sky right now`;

  // wait for the Earth's textures (max ~4s), keep the intro short for regulars
  const minIntro = REDUCED ? 200 : returning ? 900 : 2300;
  while ((!texturesReady && performance.now() - t0 < 4500) || performance.now() - t0 < minIntro) await new Promise(r => setTimeout(r, 120));

  $('intro').classList.add('hide');
  clearInterval(tagTimer);
  sky.cam.tr = 8.6;
  sky.autoSpin = true;
  setTimeout(() => { $('hint').style.opacity = 0.55; }, 9000);

  // deep link: #n=<id>
  const m = location.hash.match(/n=([^&]+)/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    history.replaceState(null, '', location.pathname);
    setTimeout(() => {
      const p = sky.findPlane(id);
      if (p) openNote(p); else toast(`That plane already flew away — but ${sky.planes.length} others are up there right now`, 5000);
    }, REDUCED ? 100 : 2600);
  } else if (!returning) {
    setTimeout(() => { toast('Someone, somewhere, left this in the sky for you to find…', 4200); catchOne(true); }, REDUCED ? 100 : 2800);
  } else {
    setTimeout(() => {
      refreshMine(true);
      if (first.newSince > 0 && !$('toast').classList.contains('show')) toast(`🛩️ ${first.newSince} new plane${first.newSince > 1 ? 's' : ''} landed in the sky since your last visit`, 4800);
    }, REDUCED ? 100 : 2400);
  }
  if (!first.ok && !navigator.onLine) toast("You're offline — showing the last sky you saw", 4200);

  setInterval(() => loadSky(false), 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - (boot._lastSync || 0) > 45000) { boot._lastSync = Date.now(); loadSky(false); refreshMine(true); }
  });
})();
