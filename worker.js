/*
 * Sky Overhead's engine for the phone / browser-only version. It does in a background thread what SkyOverhead.java
 * does on a computer: downloads CelesTrak's satellite list (keeping CelesTrak's usage rules), keeps it on the device,
 * and works out what is overhead. The page talks to it with {id, op, args} messages.
 */
'use strict';
importScripts('orbit.js');
const {Sgp4, jd, Observer, sun, bodies, sunlit, gmst} = self.Orbit;

const FULL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv';
const BACKUP = 'https://celestrak.org/NORAD/elements/gp.php?FORMAT=csv&GROUP=', BACKUP_GROUPS = ['stations', 'visual'];
const FRESH = 2 * 3600e3;            // CelesTrak updates GP data every 2 hours
const KEEP_FULL = 3 * 864e5;         // an older full list is still worth showing for this long
const RETRY_GAP = 15 * 60e3;         // shortest wait before a manual "Try again"
const IDLE = 10 * 60e3;              // nobody has looked for this long: don't download

let sats = [], byId = new Map(), dataTime = 0, backup = false, held = false, problem = null, backupProblem = null;
let loading = false, refreshing = null, lastUse = Date.now();

/* ---------- storage: the lists and any pause are kept in the browser's Cache Storage ---------- */
const box = caches.open('sky-overhead-satellites');
const key = name => new URL('store/' + name, self.location).href;
async function read(name) { const r = await (await box).match(key(name)); return r ? {text: await r.text(), time: +r.headers.get('x-time')} : null }
async function stamp(name) { const r = await (await box).match(key(name)); return r ? +r.headers.get('x-time') : 0 }
async function write(name, text) { await (await box).put(key(name), new Response(text, {headers: {'content-type': 'text/plain', 'x-time': String(Date.now())}})) }
async function remove(name) { await (await box).delete(key(name)) }
/** A pause: {until: ms, or -1 to wait for the user; at: when it was set; fails: network failures in a row; msg} */
async function getHold(name) { const r = await read(name); try { return r ? JSON.parse(r.text) : null } catch { return null } }
const manual = h => !!h && h.until < 0;
const holdText = h => !h ? null : h.until < 0 || Date.now() < h.until ? h.msg || '' : null;

/**
 * Uses the stored copy while it is under two hours old. CelesTrak's usage policy asks software to stop on any answer
 * other than 200 and report it to a person, so a refusal stops all automatic downloads of that list until the user
 * presses "Try again". Server errors wait 30 minutes. If the full Active list can't be had and there is no copy under
 * three days old, CelesTrak's small lists of space stations and bright satellites are used instead, under the same rules.
 * Only one tab or window downloads at a time (Web Locks), and each one picks up what another has saved.
 */
const ready = (async () => {                                      // the stored list, before any download
  try {
    const fullT = await stamp('active.csv');
    if (fullT && Date.now() - fullT < KEEP_FULL) await load('active.csv', false);
    else if (await stamp('backup.csv')) await load('backup.csv', true);
  } catch {} finally { loading = false }
})();
function refresh() {
  if (!refreshing) refreshing = (async () => {
    try { await ready; await (navigator.locks ? navigator.locks.request('sky-overhead-download', refreshNow) : refreshNow()) }
    catch (e) { problem = 'Could not load satellite data: ' + e }
    finally { loading = false; refreshing = null }
  })();
  return refreshing;
}
async function refreshNow() {
  const now = Date.now(), fullT = await stamp('active.csv'), smallT = await stamp('backup.csv');
  if (fullT && now - fullT < KEEP_FULL && (backup || fullT > dataTime)) await load('active.csv', false);   // first start, or saved by another tab
  else if (!dataTime && smallT) await load('backup.csv', true);
  const smallHold = await getHold('hold-backup');
  held = manual(await getHold('hold-full')) || manual(smallHold);
  if (!backup && dataTime && now - dataTime < FRESH) return;
  if (now - lastUse > IDLE || !navigator.onLine) return;
  let fp = holdText(await getHold('hold-full'));
  if (fp == null) {
    fp = await download(FULL, 'active.csv', 'hold-full', 'the full satellite list', 403);
    if (fp == null) { await load('active.csv', false); problem = backupProblem = null; held = manual(await getHold('hold-backup')); return }
  }
  problem = fp;
  held = manual(await getHold('hold-full')) || manual(smallHold);
  const fT = await stamp('active.csv'), sT = await stamp('backup.csv');
  if (fT && now - fT < KEEP_FULL) { if (backup) await load('active.csv', false); return }   // keep showing the older full list
  if (sT && now - sT < FRESH) { if (!backup) await load('backup.csv', true); return }
  let bp = holdText(smallHold);
  if (bp == null) {
    let all = '';
    for (const g of BACKUP_GROUPS) {
      const r = await fetchList(BACKUP + g, 'hold-backup', `the backup list “${g}”`, 0);
      if (r.error) { bp = r.error; break }
      const lines = r.text.replace(/\r/g, '').split('\n').filter(l => l.trim());
      all += (all ? lines.slice(1) : lines).join('\n') + '\n';
    }
    if (bp == null) { await write('backup.csv', all); await remove('hold-backup'); await load('backup.csv', true) }
  }
  backupProblem = bp;
  held = manual(await getHold('hold-full')) || manual(await getHold('hold-backup'));
  if (bp != null && sT && !backup) await load('backup.csv', true);
}

/** One request. Returns null when the list is now stored; otherwise records why and returns the message. */
async function download(url, name, hold, what, limitCode) {
  const r = await fetchList(url, hold, what, limitCode);
  if (r.error) return r.error;
  await write(name, r.text); await remove(hold);
  return null;
}

async function fetchList(url, hold, what, limitCode) {
  loading = true;
  try {
    let res;
    try { res = await fetch(url, {cache: 'no-store', redirect: 'manual', credentials: 'omit'}) }
    catch {
      // The browser hides why a request failed. It is usually the connection, but a refusal without the header that
      // lets web pages read it looks the same, so after three failures in a row stop and leave it to the user.
      const prev = await getHold(hold), fails = (prev && prev.fails || 0) + 1;
      if (fails >= 3) return {error: await fail(hold, -1, `Could not reach CelesTrak for ${what} three times in a row. If other websites work, CelesTrak may be refusing this device for now.`, fails)};
      return {error: await fail(hold, 10, `Could not reach CelesTrak for ${what}. Check your internet connection.`, fails)};
    }
    const code = res.type == 'opaqueredirect' ? 302 : res.status;
    if (code != 200) {
      if (code >= 500) return {error: await fail(hold, 30, `CelesTrak is overloaded (error ${code}) and did not send ${what}.`)};
      const why = await reason(res);
      return {error: await fail(hold, -1, `CelesTrak refused ${what} (error ${code}${code == limitCode ? ', usually its download limit for this large list' : ''}).`
        + (why ? ` It said: “${why}”` : '') + ' The app will not ask for it again by itself.')};
    }
    const text = await res.text();
    if (!parse(text, true)) return {error: await fail(hold, 120, `CelesTrak sent something that is not a satellite list instead of ${what}.`)};
    return {text};
  } finally { loading = false }
}

/** Records a pause and returns its message. minutes < 0 waits for the user; otherwise tries again by itself after that long. */
async function fail(hold, minutes, why, fails = 0) {
  const at = Date.now(), until = minutes < 0 ? -1 : at + minutes * 60e3;
  const msg = minutes < 0 ? why + ' Press “Try the download again” later, at least 15 minutes from now.'
    : why + ` The app will try again after ${new Date(until).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}.`;
  await write(hold, JSON.stringify({until, at, fails, msg}));
  return msg;
}

/** The first few hundred characters of a refusal, as plain text, since CelesTrak explains blocks there. */
async function reason(res) {
  try {
    const t = (await res.text()).slice(0, 4000).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > 300 ? t.slice(0, 300) + '…' : t;
  } catch { return '' }
}

/** "Try again" from the page: allowed once the last attempt is at least 15 minutes old. */
async function retry() {
  let wait = Infinity, any = false;
  for (const name of ['hold-full', 'hold-backup']) {
    const h = await getHold(name);
    if (!manual(h)) continue;
    const w = h.at + RETRY_GAP - Date.now();
    if (w > 0) { wait = Math.min(wait, w); continue }
    await write(name, JSON.stringify({...h, until: 0}));   // lifted, but the failure count is kept
    any = true;
  }
  if (!any && wait != Infinity) return {ok: false, minutes: Math.floor(wait / 60e3) + 1};
  held = false; lastUse = Date.now();
  if (backup) dataTime = 0;                                 // let refresh look at both lists again
  refresh();
  return {ok: true};
}

/* ---------- the satellite list ---------- */
async function load(name, isBackup) {
  loading = true;
  const r = await read(name);
  if (!r) return;
  const m = new Map();
  for (const s of parse(r.text)) if (!m.has(s.id)) m.set(s.id, s);   // the backup lists overlap (the ISS is in both)
  byId = m; sats = [...m.values()]; dataTime = r.time; backup = isBackup; catalogue = null;
}

/** Satellites from CelesTrak's CSV (OMM) format. With check, only says whether it looks like a list. */
function parse(text, check) {
  const lines = text.replace(/^﻿/, '').split('\n'), out = [];
  const head = cells(lines[0] || ''), col = {};
  head.forEach((h, i) => col[h.trim()] = i);
  for (const k of ['OBJECT_NAME', 'NORAD_CAT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR'])
    if (!(k in col)) return check ? false : out;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, ''); if (!line.trim()) continue;
    try {
      const c = cells(line), n = k => { const v = parseFloat(c[col[k]]); if (!isFinite(v)) throw 0; return v };
      const e = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d(?:\.\d+)?)/.exec(c[col.EPOCH].trim()); if (!e) throw 0;
      const epoch = Date.UTC(+e[1], e[2] - 1, +e[3], +e[4], +e[5]) + Math.floor(parseFloat(e[6]) * 1000 + 1e-6);
      const mm = n('MEAN_MOTION'), ecc = n('ECCENTRICITY'), name = c[col.OBJECT_NAME].trim();
      if (check) return true;
      out.push({id: c[col.NORAD_CAT_ID].trim(), name, group: group(name, mm, ecc),
        orbit: new Sgp4(jd(epoch), mm, ecc, n('INCLINATION'), n('RA_OF_ASC_NODE'), n('ARG_OF_PERICENTER'), n('MEAN_ANOMALY'), n('BSTAR'))});
    } catch { /* skip a malformed row, keep the rest */ }
  }
  return check ? false : out;
}
function cells(line) {
  const out = []; let b = '', q = false;
  for (const ch of line) { if (ch == '"') q = !q; else if (ch == ',' && !q) { out.push(b); b = '' } else if (ch != '﻿') b += ch }
  out.push(b); return out;
}

/** 0 stations and visiting craft, 1 Starlink, 2 other internet constellations, 3 navigation, 4 geosynchronous, 5 the rest. */
function group(name, mm, ecc) {
  const n = name.toUpperCase();
  if (mm > 15 && /^(ISS|CSS)\b|^(SOYUZ-MS|PROGRESS-MS|SHENZHOU|TIANZHOU|CREW DRAGON|DRAGON CRS|CARGO DRAGON|CYGNUS|HTV-X|STARLINER)/.test(n)) return 0;
  if (n.startsWith('STARLINK')) return 1;
  if (/^(ONEWEB|KUIPER|QIANFAN|HULIANWANG)/.test(n)) return 2;
  if (/^(GPS|NAVSTAR|GALILEO|GSAT0|GLONASS)/.test(n) || (mm > 1.6 && mm < 2.2 && ecc < 0.05)) return 3;
  if (mm > 0.9 && mm < 1.1) return 4;
  return 5;
}

/* ---------- sky calculations (the same answers as SkyOverhead.java's /api/sky, /api/space, /api/catalog, /api/track) ---------- */
const P = new Float64Array(6), Q = new Float64Array(6);
const problems = () => problem == null ? backupProblem : backupProblem == null ? problem : problem + ' ' + backupProblem;

/** Everything above the horizon at t, with a second position `step` ms later so the page can animate smoothly. */
function sky(lat, lon, t, step) {
  const j0 = jd(t), j1 = jd(t + step), a = new Observer(lat, lon, 0, j0), b = new Observer(lat, lon, 0, j1), s = sun(j0), rows = [];
  for (const x of sats) {
    if (!x.orbit.propagate(j0, P)) continue;
    const p = a.look(P[0], P[1], P[2]); if (p[1] < -8) continue;
    if (!x.orbit.propagate(j1, Q)) continue;
    const q = b.look(Q[0], Q[1], Q[2]); if (p[1] < 0 && q[1] < 0) continue;
    const height = Math.hypot(P[0], P[1], P[2]) - 6371, speed = Math.hypot(P[3], P[4], P[5]);
    rows.push([x.id, x.name, x.group, p[0], p[1], q[0], q[1], Math.round(p[2]), Math.round(height), sunlit(P, s) ? 1 : 0, speed]);
  }
  const bods = bodies(j0).map(x => { const l = a.look(x.pos[0], x.pos[1], x.pos[2]); return [x.name, l[0], l[1], Math.round(l[2]), x.illum] });
  return {t, step, lst: gmst(j0) * 180 / Math.PI + lon, sats: rows, bodies: bods, total: sats.length, dataTime, loading, held, backup,
    local: false, net: [], problem: problems()};
}

/** Every satellite's Earth-fixed position (km) and velocity (km/s) in catalogue order, for the view from space. */
function space(t, step) {
  const list = sats, j0 = jd(t), j1 = jd(t + step), g0 = gmst(j0), g1 = gmst(j1), c0 = Math.cos(g0), s0 = Math.sin(g0), c1 = Math.cos(g1), s1 = Math.sin(g1);
  const p = new Float32Array(list.length * 6);
  for (let i = 0; i < list.length; i++) {
    const o = list[i].orbit;
    if (!o.propagate(j0, P) || !o.propagate(j1, Q)) continue;                  // decayed or bad elements: left as zeros, skipped by the page
    const x = c0 * P[0] + s0 * P[1], y = -s0 * P[0] + c0 * P[1], z = P[2];
    const x1 = c1 * Q[0] + s1 * Q[1], y1 = -s1 * Q[0] + c1 * Q[1], z1 = Q[2], k = i * 6;
    p[k] = x; p[k + 1] = y; p[k + 2] = z; p[k + 3] = (x1 - x) * 1000 / step; p[k + 4] = (y1 - y) * 1000 / step; p[k + 5] = (z1 - z) * 1000 / step;
  }
  const su = sun(j0), f = [Math.cos(g0) * su[0] + Math.sin(g0) * su[1], -Math.sin(g0) * su[0] + Math.cos(g0) * su[1], su[2]], n = Math.hypot(...f);
  return {t, v: dataTime, n: list.length, sun: f.map(x => x / n), p};
}

let catalogue = null;
function catalog() {
  return catalogue || (catalogue = {v: dataTime, ids: sats.map(s => s.id), names: sats.map(s => s.name), groups: sats.map(s => s.group)});
}

/** The path across the sky around time t: the current pass, or 12 hours either side for slow high orbits. */
function track(id, lat, lon, t) {
  const s = byId.get(String(id)); if (!s) throw new Error('not found');
  const period = 2 * Math.PI / s.orbit.no, step = period > 225 ? 300e3 : 10e3, span = period > 225 ? 12 * 3600e3 : 3600e3;
  const pts = []; let rise = null, set = null, max = [t, -90];
  for (let dir = -1; dir <= 1; dir += 2) {
    for (let d = dir < 0 ? 0 : step; d <= span; d += step) {
      const at = t + dir * d, j = jd(at);
      const q = s.orbit.propagate(j, P) ? new Observer(lat, lon, 0, j).look(P[0], P[1], P[2]) : null;
      if (!q || q[1] < 0) { if (d > 0) { if (dir < 0) rise = at; else set = at } break }
      const p = [at, q[0], q[1]];
      if (dir < 0) pts.unshift(p); else pts.push(p);
      if (p[2] > max[1]) max = [at, p[2]];
    }
  }
  return {points: pts, rise, set, maxTime: max[0], maxEl: max[1], period};
}

/* ---------- messages from the page ---------- */
const OPS = {sky, space, catalog, track, retry};
self.onmessage = async e => {
  const {id, op, args} = e.data;
  try {
    if (op != 'catalog' && op != 'retry') lastUse = Date.now();
    await ready;                                                           // first answer: wait for the stored list, not a download
    const value = await OPS[op](...(args || []));
    self.postMessage({id, ok: true, value}, value && value.p instanceof Float32Array ? [value.p.buffer] : []);
  } catch (err) { self.postMessage({id, ok: false, error: String(err && err.message || err)}) }
};
refresh();
setInterval(refresh, 60e3);
