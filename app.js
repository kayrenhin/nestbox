/* Screens, saving and sending. Season logic is in logic.js; the VBS form is in vbs.js. */
{
const FEEDBACK_UNTIL = '2027-12-31'; /* the thumbs up or down screen stops by itself after this date */
const FEEDBACK_MUST = '2027-06-30'; /* through this date it can't be skipped */
const REGION = 'Arlington Bluebirds'; /* the name on the all-trails dashboard */
const APP = 'ARMN Nest Box Monitoring'; /* also in index.html and manifest.webmanifest */
const KEY = 'nestbox.v1', $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const clock = () => new Date().toTimeString().slice(0, 5);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hosted = !!window.claude, hasExample = typeof EXAMPLE !== 'undefined';

/* ---- saved state ---- */
let S = { trails: {}, drafts: {}, cur: null, me: '', who: '', email: '', mail: '', dev: '' }, storeOk = true;
try { S = Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { storeOk = false; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); storeOk = true; } catch (e) { storeOk = false; } };
let offline = null, openVisit = null, view = 'home', tries = false, openBox = null, openYear = null, year = null, busy = false, msg = '';
const T = () => S.trails[S.cur];
/* Monitors joined by link. The sheet's script decides this from the passcode, not the phone. */
const isLead = (t = T()) => { return !t || !t.conn || !['monitor', 'viewer'].includes(t.role); };
/* A lead of another trail: sees everything here, changes nothing */
const isViewer = (t = T()) => !!(t && t.conn && t.role === 'viewer');
/* Tidy data saved by earlier versions: old practice trails, and one draft per trail instead of one per phone */
for (const id of ['example-july', 'example-full']) delete S.trails[id];
if (S.draft && S.trails[S.draft.trail]) S.drafts[S.draft.trail] = S.draft; delete S.draft;
if (S.trails.example && (!hasExample || S.trails.example.rev !== EXAMPLE.rev)) { delete S.trails.example; delete S.drafts.example; if (S.owe && S.owe.trail === 'example') delete S.owe; }  // an older practice trail has no map or box IDs
if (!S.trails[S.cur]) S.cur = null;
if (!S.dev) S.dev = uid();
save();
/* A trail removed for everyone stays here, hidden, only while this phone still holds something unsent or unfinished, or if a monitor may get it back */
const hidden = id => { const t = S.trails[id]; return !!(t && t.gone && !S.drafts[id] && !t.visits.some(v => v.dirty)); };
const live = t => t.visits.filter(v => !v.deleted).sort(byDate);
/* Seasons are calendar years. A closed season keeps its own copy of the boxes, so later changes never rewrite it. */
const yearOf = s => +String(s).slice(0, 4);
const seasonOf = t => Math.max(t.season || 0, ...live(t).map(v => yearOf(v.date))) || yearOf(today());
const boxesIn = (t, y) => ((t.seasons || {})[y] || t).boxes;
const inSeason = t => live(t).filter(v => yearOf(v.date) === seasonOf(t));
const nextId = t => 1 + Math.max(0, ...[t.boxes, ...Object.values(t.seasons || {}).map(s => s.boxes)].flat().map(b => +b.id.slice(1) || 0));
/* A location is active, waiting for a box (wait) or inactive (off). A box is in use at one location, or not in use. */
const idle = b => b.off || b.wait;
/* Boxes that were used on this trail and are not at any location now, newest first */
function spare(t) {
  const out = []; for (const b of [t.boxes, ...Object.values(t.seasons || {}).sort((x, y) => y.year - x.year).map(x => x.boxes)].flat()) for (const p of b.past || []) if (!t.boxes.some(x => same(x.boxId, p.box))) { const o = out.find(x => same(x.box, p.box)), n = { ...p, at: b.name }; if (!o) out.push(n); else if (p.to > o.to) Object.assign(o, n); }
  return out.sort((x, y) => y.to.localeCompare(x.to));
}
/* The boxes a check covers: that year's list, without inactive ones unless they were in use then */
const boxesFor = (t, d) => boxesIn(t, yearOf(d.date)).filter(b => !idle(b) || d.date < idle(b).date || d.checks[b.id]);
const newTrail = (name, n) => ({ name, info: {}, boxes: Array.from({ length: n }, (_, i) => ({ id: 'b' + (i + 1), name: String(i + 1) })), visits: [], conn: null, cfgAt: 0 });
const idFor = n => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trail';
const toast = t => { $('#toast').textContent = t; clearTimeout(toast.t); toast.t = setTimeout(() => $('#toast').textContent = '', 4500); };
const ask = (title, text, yes) => new Promise(ok => { const d = $('#dlg'); d.innerHTML = `<div class="stack"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button class="go" value="y">${esc(yes)}</button><button value="n">Cancel</button></div></div>`; d.onclick = e => { const b = e.target.closest('button'); if (b) { d.close(); ok(b.value === 'y'); } }; d.oncancel = () => ok(false); d.showModal(); });
/* The Example Trail is for training. It never connects to a sheet. It opens on July 25 so there is a check to practice. */
const isEx = () => S.cur === 'example';
function loadExample(full) {
  const t = JSON.parse(JSON.stringify(EXAMPLE)); if (!full) t.visits = t.visits.filter(v => v.date <= '2026-07-25');
  t.full = !!full; S.trails.example = t; delete S.drafts.example;
}

/* ---- sending to the shared Google Sheet ---- */
/* Sent with every request for the access log. Explained to users on the App info page: keep the two in step. */
const kind = () => { const u = navigator.userAgent, os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Macintosh/.test(u) ? 'Mac' : /CrOS/.test(u) ? 'Chromebook' : 'Other'; return os + ', ' + (/Edg/.test(u) ? 'Edge' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'other browser'); };
const mailOk = s => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(s || '');
const needName = () => (!S.who || !mailOk(S.email)) && Object.values(S.trails).some(t => t.conn);
async function call(conn, body) {
  const r = await fetch(conn.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: conn.key, who: S.who, dev: S.dev, kind: kind(), ...body }), redirect: 'follow' });
  const j = await r.json(); if (!j.ok) throw new Error(j.error || 'The sheet refused the request.'); return j;
}
/* What a passcode opens on each trail. A lead passcode never takes away a monitor link this phone already has. */
function learn(list, conn) {
  for (const x of list || []) {
    const o = S.trails[x.id]; if (!o) { S.trails[x.id] = { ...newTrail(x.name, 0), conn: { url: conn.url, key: conn.key }, role: x.role }; continue; }
    if (!o.conn || o.conn.url !== conn.url || !x.role) continue;
    if (o.conn.key === conn.key) o.role = x.role; else if (x.role === 'lead' && o.role !== 'lead') { o.conn = { url: conn.url, key: conn.key }; o.role = 'lead'; }
  }
}
async function syncOne(id) {
  const t = S.trails[id], sent = t.visits.filter(v => v.dirty).slice(0, 40).map(v => ({ ...v, dirty: undefined, ...(t.api >= 5 ? {} : { email: undefined }) })), probs = (t.problems || []).slice(0, 5), notes = (t.feedback || []).slice(0, 5), mails = (t.copies || []).slice(0, 3), fresh = !!t.newLink, assign = !!t.assign, cfg = t.cfgDirty && isLead(t) ? { name: t.name, code: t.code, season: t.season, info: t.info, boxes: t.boxes, reported: t.reported, skipVbs: t.skipVbs, cfgAt: t.cfgAt } : null;
  const j = await call(t.conn, { action: 'sync', trail: id, visits: sent, config: cfg, problems: probs, feedback: notes, copies: mails, newLink: fresh || undefined, assign: assign || undefined, seasons: isLead(t) ? Object.values(t.seasons || {}).filter(s => s.dirty).map(s => ({ ...s, dirty: undefined })) : undefined });
  if (j.removed) S.removed = j.removed; if (j.all) S.admin = { url: t.conn.url, key: t.conn.key };
  if (j.trails && (j.role !== 'monitor')) for (const [k, o] of Object.entries(S.trails)) if (o !== t && o.conn && o.conn.key === t.conn.key && o.conn.url === t.conn.url && !o.boxes.length && !o.visits.length && !j.trails.some(x => x.id === k)) delete S.trails[k];  // listed but never opened here, and now removed
  if (j.gone) {
    for (const v of sent) { const m = t.visits.find(x => x.id === v.id); if (m && m.updated === v.updated) delete m.dirty; }
    t.problems = (t.problems || []).filter(p => !(j.problems || []).some(x => x.id === p.id)); t.feedback = (t.feedback || []).filter(f => !(j.feedback || []).includes(f.id)); t.copies = [];
    if (!t.gone) toast(`${t.name} was removed from the app. Its records are safe in the shared sheet.`); t.gone = true;
    if (t.visits.some(v => v.dirty)) { save(); return sent.length ? syncOne(id) : undefined; }
    if (j.role !== 'monitor' && !S.drafts[id]) delete S.trails[id];  // a lead gets it again from the list if it comes back
    learn(j.trails, t.conn); return;
  }
  delete t.gone;
  if (j.seasons) { t.seasons = t.seasons || {}; for (const s of j.seasons) if (!t.seasons[s.year] || (s.at || 0) >= (t.seasons[s.year].at || 0)) t.seasons[s.year] = s; }
  t.codeError = assign ? j.codeError || '' : ''; delete t.assign;
  if (j.feedback) t.feedback = (t.feedback || []).filter(f => !j.feedback.includes(f.id));
  if (j.copies) { t.copies = (t.copies || []).filter(x => !mails.includes(x)); if (j.copies.some(x => !x.mailed)) toast("The check is saved in the sheet, but the email copy couldn't be sent."); }
  if (fresh && j.monitorKey) delete t.newLink; t.clashes = j.clashes || [];
  t.api = j.v || 4;  // script versions before 5 would show emails to every monitor, so none are sent to them
  if (j.leads) t.leads = j.leads;
  if (j.problems) { t.problems = (t.problems || []).filter(p => !j.problems.some(x => x.id === p.id)); if (j.problems.length) toast(j.problems.every(x => x.mailed) ? 'Problem report emailed to the leads.' : "Problem report saved in the sheet, but it couldn't be emailed. Please tell your trail lead."); }
  for (const v of sent) { const m = t.visits.find(x => x.id === v.id); if (m && m.updated === v.updated) delete m.dirty; }
  if (cfg && t.cfgAt === cfg.cfgAt) delete t.cfgDirty;
  for (const v of j.visits) { const i = t.visits.findIndex(x => x.id === v.id); if (i < 0) t.visits.push(v); else if (!t.visits[i].dirty) t.visits[i] = v.email || !t.visits[i].email ? v : { ...v, email: t.visits[i].email }; }
  if (j.role) t.role = j.role; t.all = j.all !== false; if (t.role === 'viewer') { t.visits = j.visits; delete S.drafts[id]; } if (j.monitorKey) t.conn.mkey = j.monitorKey;
  if (!isLead(t)) delete t.cfgDirty;
  if (j.config && !t.cfgDirty && (!isLead(t) || (j.config.cfgAt || 0) >= (t.cfgAt || 0))) Object.assign(t, j.config);
  t.synced = Date.now();
  /* Trails added to the same sheet appear on the home page by themselves */
  for (const x of j.trails || []) if (!S.trails[x.id]) S.trails[x.id] = { ...newTrail(x.name, 0), conn: { ...t.conn }, role: x.role || t.role }; else if (!S.trails[x.id].boxes.length) S.trails[x.id].name = x.name;
  learn(j.trails, t.conn);
  if (sent.length === 40 && t.visits.some(v => v.dirty)) { save(); return syncOne(id); }  // a long import goes in parts
}
let again = false;
async function sync(loud) {
  if (busy) { again = true; return; }
  const ids = Object.keys(S.trails).filter(id => { const t = S.trails[id]; return t.conn && (t.boxes.length || t.gone || id === S.cur || t.visits.some(v => v.dirty) || (t.problems || []).length || (t.feedback || []).length); });
  if (!ids.length || busy || needName()) return;
  if (!navigator.onLine) { if (loud) toast('No signal. Checks are saved on this phone and will send later.'); return; }
  busy = true; msg = '';
  for (const id of ids) try { await syncOne(id); } catch (e) { msg = e.message === 'Failed to fetch' || e.name === 'SyntaxError' || e.name === 'TypeError' ? "Couldn't reach the shared sheet. Checks are safe on this phone." : e.message === 'Wrong passcode.' ? (isLead(S.trails[id]) ? 'The passcode for this trail has changed. Update it in Trail setup.' : 'This trail has a new link. Ask your trail lead for it.') : e.message; }
  if (!msg && ids.some(id => (S.trails[id].problems || []).length && S.trails[id].api < 5)) msg = 'Problem reports are waiting. The trail lead needs to update the Google script.';
  if (loud) toast(msg || 'Up to date with the shared sheet.');
  if (S.cur && (!T() || hidden(S.cur))) { S.cur = null; if (view !== 'county' && view !== 'info') view = 'home'; }
  busy = false; save(); if (view === 'setup' && !isLead()) view = 'trail'; if (['home', 'trail', 'visits', 'visit', 'report'].includes(view)) render();
  if (again) { again = false; sync(); }
}

/* ---- drawing helpers ---- */
const chips = (path, val, opts, multi, cls = 'chips') => `<div class="${cls}" role="group">${opts.map(([v, l]) => `<button type="button" id="${esc(path + '-' + v)}" data-set="${path}" data-val='${esc(JSON.stringify(v))}' ${multi ? 'data-multi' : ''} aria-pressed="${multi ? (val || []).includes(v) : val === v}">${esc(l)}</button>`).join('')}</div>`;
const field = (l, html, hint) => `<div><span class="lab">${l}${hint ? ` <span class="hint">${hint}</span>` : ''}</span>${html}</div>`;
const nums = (path, val, from, to, u) => chips(path, val, [...Array(to - from + 1).keys()].map(i => [i + from, String(i + from)]).concat(u ? [['u', u]] : []));
const input = (path, val, attrs = '') => `<input id="${path}" data-in="${path}" value="${esc(val)}" ${attrs}>`;
function boxArt(n) {
  const c = n && n.checks[n.checks.length - 1], st = c ? c.status : 'empty', k = c && (st === 'young' ? c.live : st === 'eggs' ? c.eggs : 0), cnt = isNum(k) ? Math.min(k, 7) : 0;
  const x = i => 48 - (cnt - 1) * 4.5 + i * 9;
  return `<svg width="96" height="134" viewBox="0 0 96 134" aria-hidden="true"><path d="M45 84h6v50h-6z" fill="#c9d1d6"/><path d="M49 84h2v50h-2z" fill="#8f9aa1"/><path d="M39 100h18v34H39z" fill="#e8ecee"/><path d="M50 100h7v34h-7z" fill="#aeb8be"/><path d="M22 22h52v66H22z" fill="var(--wood)"/><path d="M62 22h12v66H62z" fill="var(--wood2)"/><path d="M14 14 78 9l4 13H14z" fill="var(--roof)"/><path d="M14 22h68v4H14z" fill="#4d2f17"/><path d="M36 34h24v24H36z" fill="#a97643"/><circle cx="48" cy="46" r="9" fill="#20150e"/>${st === 'nest' ? '<path d="M30 80l34-6M31 74l33 7M34 84l28-11M30 77h35" stroke="#f0d79a" stroke-width="2.4" stroke-linecap="round"/>' : ''}${st === 'closed' ? '<path d="M40 47q8-9 16 0" fill="none" stroke="#6bb0f0" stroke-width="4" stroke-linecap="round"/>' : ''}${[...Array(cnt)].map((_, i) => st === 'eggs' ? `<ellipse cx="${x(i)}" cy="75" rx="4" ry="5.4" fill="#bfe0f7"/>` : `<path d="M${x(i) - 4} 80v-5l4-7 4 7v5z" fill="#ffc05c"/>`).join('')}</svg>`;
}
const boxLine = n => { if (!n) return 'No nest'; const c = n.checks[n.checks.length - 1]; if (c.hs === 'wait') return 'Invasive species, awaiting removal'; const w = lab(SPECIES, nestSpecies(n).species).replace('Not sure yet', 'Unknown'); return { nest: 'Nest started', eggs: c.eggs === 'u' ? 'Eggs' : c.eggs + (c.eggs === 1 ? ' egg' : ' eggs'), young: c.live === 'u' ? 'Young' : c.live + ' young', closed: 'Left closed' }[c.status] + `<br>${esc(w)}`; };
/* One box from one check, in plain words */
function said(c) {
  if (c.hs) return c.hs === 'gone' ? 'House Sparrow nest removed' : `Invasive species - awaiting removal (House Sparrow${c.status === 'young' ? ', young' : c.status === 'eggs' ? ', eggs' : ''})`;
  const n = (v, one, many) => v === 'u' ? `${many}, not counted` : `${v} ${v === 1 ? one : many}`, sp = c.species ? spName(c) : '';
  const main = { empty: 'Empty', skip: 'Not checked', nest: 'Nest, no eggs yet', closed: 'Active, left closed' + (isNum(c.live) && c.live ? `, ${c.live} young seen or heard` : ''), old: 'Old nest' + (c.gone == null ? ', not in use' : c.gone ? ', removed' : ', left in the box'), eggs: n(c.eggs, 'egg', 'eggs'),
    young: [n(c.live, 'live young', 'live young'), c.age && c.age !== 'u' ? lab(AGES, c.age).toLowerCase() : '', c.dead ? `${c.dead} dead` : '', c.eggs ? n(c.eggs, 'unhatched egg', 'unhatched eggs') : ''].filter(Boolean).join(', ') }[c.status] || 'No answer';
  return (sp ? sp + ': ' + main.charAt(0).toLowerCase() + main.slice(1) : main);
}
const ends = c => [c.prior, c.today].filter(r => r && r.outcome !== 'removed');
const ended = r => r.species === 'HS' ? 'House Sparrow nesting activity ended.' : `${spName(r)} nesting activity ended: ${lab(OUTCOMES, r.outcome).toLowerCase()}${r.outcome === 'noeggs' ? '' : `, ${r.eggs === 'u' ? 'unknown' : r.eggs} eggs, ${r.hatched === 'u' ? 'unknown' : r.hatched} hatched, ${r.fledged === 'u' ? 'unknown' : r.fledged} fledged`}.${r.disr.filter(d => d !== 'none').length ? ' Disrupted by: ' + r.disr.filter(d => d !== 'none').map(d => lab(DISRUPTORS, d).toLowerCase()).join(', ') + '.' : ''}${r.eff.length ? ' Losses: ' + r.eff.map(d => lab(EFFECTS, d).toLowerCase()).join(', ') + '.' : ''}${r.details ? ' ' + r.details : ''}`;
const boxRows = v => `<div class="list">${boxesIn(T(), yearOf(v.date)).filter(b => !idle(b) || v.checks[b.id]).map(b => { const c = v.checks[b.id]; return `<div style="display:block"><b>Box ${esc(b.name)}</b><br>${c ? esc(said(c)) : 'No answer'}${c ? ends(c).map(r => `<br>${esc(ended(r))}`).join('') : ''}${c && c.note ? `<br><b>Note:</b> ${esc(c.note)}` : ''}</div>`; }).join('')}</div>`;
const UP = { trail: [], visits: [], visit: ['visits'], report: [], map: [], prior: ['setup'], labels: ['setup'], thanks: [], setup: [], box: [], lead: [], check: [] };
const crumbs = () => `<nav class="crumbs" aria-label="Where you are"><div class="wrap"><button data-act="home"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M6 10v10h12V10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>Home</button>${!['trail', 'county', 'scan'].includes(view) && T() ? `<button data-act="trail">${esc(T().name)}</button>` : ''}${(UP[view] || []).map(v => `<button data-act="${v}">${v === 'setup' ? 'Trail setup' : 'Past checks'}</button>`).join('')}</div></nav>`;
const head = (title, more = '') => `${crumbs()}<div class="top"><div class="wrap"><h1 tabindex="-1">${esc(title)}</h1>${more}</div></div>`;

/* ---- home ---- */
const joinPanel = `<div class="panel"><h2>Join a trail</h2>${field('Link from your trail lead', '<input id="jl" autocomplete="off" placeholder="Paste the link here">')}<button class="go" data-act="join">Join</button></div>`;
const newPanel = `<div class="panel"><h2>Set up a new trail</h2>${field('Trail name', '<input id="nt" autocomplete="off">')}${field('Number of boxes', '<input id="nn" type="number" inputmode="numeric" min="1" max="30" value="5">')}<button class="go" data-act="create">Create trail</button></div>`;
/* "Synced" is only said when it is true: a connected trail, nothing waiting and no error */
function serviceLine() {
  const ts = Object.values(S.trails).filter(t => t.conn), later = 'collect data without cell service, and it will sync when you reconnect.';
  if (!ts.length) return 'This app also works without cell service.';
  if (!navigator.onLine) return "You're not connected right now. You can still " + later;
  return (!msg && ts.some(t => t.synced) && !ts.some(t => t.visits.some(v => v.dirty)) ? "You're synced. " : '') + 'You can ' + later;
}
const heroArt = [null, { checks: [{ status: 'nest' }] }, { checks: [{ status: 'eggs', eggs: 5 }] }, { checks: [{ status: 'young', live: 4 }] }];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function home() {
  const ids = Object.keys(S.trails).filter(id => id !== 'example' && !hidden(id)).sort((a, b) => S.trails[a].name.localeCompare(S.trails[b].name)), lead = ids.some(id => S.trails[id].conn && isLead(S.trails[id]) && S.trails[id].all !== false), fresh = !ids.length;
  const wait = ids.reduce((n, id) => n + (S.trails[id].conn ? S.trails[id].visits.filter(v => v.dirty).length : 0), 0), reps = ids.reduce((n, id) => n + (S.trails[id].problems || []).length, 0);
  const card = id => { const t = S.trails[id], vs = live(t), last = vs[vs.length - 1], on = t.boxes.filter(b => !idle(b)), k = on.filter(b => activeNest(inSeason(t), b.id, '9999')).length;
    return `<button class="card" data-act="use" data-id="${esc(id)}"><span><b>${esc(t.name)}</b><br>${t.boxes.length ? `${plural(on.length, 'box').replace('boxs', 'boxes')}, ${last ? `last checked ${short(last.date)}` : 'no checks yet'}${k ? `, ${plural(k, 'active nest')}` : ''}` : 'Tap to load this trail'}${S.drafts[id] ? '<br><span class="bad">Unfinished check</span>' : ''}</span><span class="open">Open</span></button>`; };
  const gone = Object.keys(S.trails).filter(hidden).map(id => S.trails[id].name), missing = gone.length ? `<p class="hint">${gone.map(esc).join(' and ')} ${gone.length > 1 ? 'are' : 'is'} no longer in the app. Your checks are safe in the shared records. Ask your trail lead if you have questions.</p>` : '', back = S.admin && (S.removed || []).length ? `<details class="more"><summary>Removed trails (${S.removed.length})</summary><div class="list">${S.removed.map(x => `<div><span>${esc(x.name)}<br><span class="hint">Removed ${dated(x.date)}</span></span><button data-act="bringback" data-id="${esc(x.id)}">Bring back</button></div>`).join('')}</div></details>` : '';
  const extra = (open, title, html) => open ? html : `<details class="more"><summary>${title}</summary>${html}</details>`;
  return `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">${APP}</h1><p style="margin-top:6px">${fresh ? 'Weekly nest box checks for bluebird trails.' : 'Choose a trail to see its last check or start a new one.'}</p><div class="trail">${heroArt.map(n => `<span style="flex:0 0 84px">${boxArt(n)}</span>`).join('')}</div></div><div class="grass"></div></div>
<main class="wrap stack">${!storeOk ? '<div class="err">This browser is blocking saved data. Checks will be lost when the page closes. Turn off private browsing.</div>' : ''}${fresh ? '' : `<h2>Trails</h2>${ids.map(card).join('')}${missing}${ids.some(id => S.trails[id].conn) ? `<button class="card" data-act="allTrails"><span><b>All trails dashboard</b><br>${esc(REGION)} season totals and charts</span><span class="open">Open</span></button>` : ''}`}
${wait || reps || msg ? `<div class="row" style="justify-content:space-between"><span class="bad">${esc(msg || [wait && plural(wait, 'check'), reps && plural(reps, 'problem report')].filter(Boolean).join(' and ') + ' waiting to send.')}</span><button data-act="sync">Send and refresh</button></div>` : ''}
${fresh && !hosted ? '' : extra(false, 'Find a box by its ID', `<div class="panel">${field('ID on the box', '<input id="fid" autocomplete="off" autocapitalize="characters" maxlength="30" placeholder="ABC-001">')}<button class="go" data-act="findbox">Find</button></div>`)}${hosted ? '' : extra(fresh, 'Join a trail with a link', joinPanel)}${lead || hosted || !ids.some(id => S.trails[id].conn) ? extra(hosted && fresh, lead || hosted ? 'Set up a new trail' : 'Trail leads: set up a new trail', newPanel) : ''}${back}${fresh ? missing : ''}${S.who && !fresh ? `<p class="hint">Monitoring as ${esc(S.who)}. <button class="plain" style="min-height:0;padding:4px" data-act="rename">Change name or email</button></p>` : ''}${hasExample ? `<section class="stack" style="gap:10px;margin-top:14px"><h2>Practice</h2><button class="card practice" data-act="example"><span><b>Example Trail</b><br>For training and demos. Nothing entered here reaches a real trail.${S.drafts.example ? '<br><span class="bad">Unfinished practice check</span>' : ''}</span><span class="open">Open</span></button><button class="card practice" data-act="countydemo"><span><b>Example dashboard</b><br>All trails together, with made-up numbers.</span><span class="open">Open</span></button></section>` : ''}
${offline ? `<div style="margin-top:14px" aria-live="polite"><p id="off" class="${offline.ok === false ? 'bad' : 'hint'}" style="font-size:15px">${esc(offline.text || serviceLine())}</p>${offline.ok === false ? `${offline.code ? `<p class="hint">Details: ${esc(offline.code)}</p>` : ''}<button data-act="offline" style="margin-top:8px">Try again</button>` : ''}</div>` : ''}
<footer class="row" style="border-top:1.5px solid var(--line);padding-top:8px;gap:4px 14px"><span class="hint">App version 21</span><button class="plain" data-act="info">App info and privacy</button></footer></main>`;
}
function trailView() {
  const t = T();
  if (!t.boxes.length) return head(t.name) + `<main class="wrap stack"><p>${esc(msg || (navigator.onLine ? 'Loading this trail.' : 'Connect to the internet once to load this trail.'))}</p><button data-act="sync">Try again</button></main>`;
  const vs = live(t), ex = isEx(), at = ex ? '9999' : today(), last = vs[vs.length - 1], nr = (t.problems || []).length, n = t.visits.filter(v => v.dirty).length + nr;
  const unsent = t.conn ? (n ? [n - nr && plural(n - nr, 'check'), nr && plural(nr, 'problem report')].filter(Boolean).join(' and ') + ' waiting to send.' : t.synced ? 'Everything is in the shared sheet.' : 'Not sent yet.') : ex ? '' : 'Saved on this phone only.';
  return `${crumbs()}<div class="top"><div class="wrap"><h1 tabindex="-1">${esc(t.name)}</h1><p style="margin-top:6px">${last ? `Last checked ${short(last.date)}` : 'No checks yet'}</p><div class="trail">${t.boxes.filter(b => !idle(b)).map(b => { const a = activeNest(inSeason(t), b.id, at); return `<button data-act="box" data-id="${b.id}" id="box-${b.id}">${boxArt(a)}<span>Box ${esc(b.name)}<br><small>${boxLine(a)}</small></span></button>`; }).join('')}</div></div><div class="grass"></div></div>
<main class="wrap stack">${mapSlot()}${!ex && t.conn && isLead() && yearOf(today()) > seasonOf(t) ? `<div class="panel" style="gap:10px"><p>It's ${today().slice(0, 4)}, and this trail is still on its ${seasonOf(t)} season.</p><button data-act="newseason">Create ${nextSeason(t)} season trail log</button></div>` : ''}${ex ? `<section class="panel" style="gap:10px"><b>Example Trail: practice only</b><p>${t.full ? 'This is the finished 2026 season. Open the VBS annual report to see the result.' : last && last.date > '2026-07-25' ? 'Your practice check is saved. Look at it under Past checks, or start over.' : 'Practice the August 1 check. What the real monitors found: Box 1 empty with the young fledged, Boxes 2 to 4 empty, and Box 5 left closed with adults still feeding young.'} Built from real 2026 records with names removed. Some dates and outcomes are estimates, and the box IDs and map positions are made up.</p><div class="row"><button data-act="${t.full ? 'example0' : 'example1'}">${t.full ? 'Go back to the August 1 practice check' : 'Skip to the finished season'}</button><button data-act="example0r">Start over</button></div></section>` : ''}${!storeOk ? '<div class="err">This browser is blocking saved data. Checks will be lost when the page closes. Turn off private browsing.</div>' : ''}
${isViewer() ? '<p class="panel">You can view this trail. Only its own lead or a regional lead can change it. If you also monitor here, open this trail\'s monitor link.</p>' : `<button class="go" data-act="start" style="min-height:60px;font-size:20px">${D() ? `Continue the ${short(D().date)} check` : ex ? 'Start a practice check' : "Start today's check"}</button>${D() ? '<button class="plain bad" style="justify-self:start" data-act="discard">Discard the unfinished check</button>' : ''}`}
${unsent || msg ? `<div class="row" style="justify-content:space-between"><span class="${n || msg ? 'bad' : 'hint'}">${esc(msg || unsent)}</span>${t.conn ? '<button data-act="sync">Send and refresh</button>' : ''}</div>` : ''}
${last ? `<section class="stack" style="gap:10px"><div><h2>Last check: ${short(last.date)}</h2><p class="hint">Entered by ${esc(last.observer)}</p></div>${last.comment ? `<p><b>Trail notes:</b> ${esc(last.comment)}</p>` : ''}${boxRows(last)}</section>` : ''}
<div class="list"><button data-act="visits">Past checks <span class="hint">${vs.length}</span></button>${isLead() || isViewer() ? '<button data-act="report">VBS annual report</button>' + (isViewer() ? '' : '<button data-act="setup">Trail setup</button>') : ''}</div>${isLead() || isViewer() ? '' : '<button class="plain" style="justify-self:start" data-act="lead">Trail lead sign-in</button>'}</main>`;
}
function boxView() {
  const t = T(), b = t.boxes.find(x => x.id === openBox) || Object.values(t.seasons || {}).flatMap(s => s.boxes).find(x => x.id === openBox), ns = nestsIn(live(t), b.id).reverse();
  return head('Box ' + b.name, idLine(b)) + `<main class="wrap stack"><dl class="facts"><dt>Trail</dt><dd>${esc(t.name)}</dd><dt>Location ID</dt><dd>${esc(b.name)}</dd>${hasGeo(b) ? `<dt>Coordinates</dt><dd>${b.lat}, ${b.lng}<br><a href="https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}" target="_blank" rel="noopener">Directions</a></dd>` : ''}${(t.leads || []).length ? `<dt>Trail lead</dt><dd>${t.leads.map(esc).join(', ')}</dd>` : ''}</dl>${mapSlot(b.id)}${boxStory(b)}${ns.length ? ns.map(n => { const r = n.result; return `<section class="panel" style="gap:8px"><h2>${esc(spName(r || nestSpecies(n)))}</h2><p>${r && r.species === 'HS' ? (r.outcome === 'removed' ? 'Removed' : 'Nesting activity ended') : r ? esc(lab(OUTCOMES, r.outcome)) + (r.outcome === 'noeggs' ? '' : `. ${r.eggs === 'u' ? 'Unknown' : r.eggs} eggs, ${r.hatched === 'u' ? 'unknown' : r.hatched} hatched, ${r.fledged === 'u' ? 'unknown' : r.fledged} fledged.`) : 'Still active'}</p>${r && r.est ? '<p class="hint">Estimated from past records.</p>' : ''}<p class="hint">${n.checks.map(c => `${short(c.date)}: ${c.hs ? (c.hs === 'gone' ? 'removed' : 'awaiting removal') : c.status === 'eggs' ? (c.eggs === 'u' ? 'eggs' : c.eggs + ' eggs') : c.status === 'young' ? (c.live === 'u' ? 'young' : c.live + ' young') : c.status === 'closed' ? 'left closed' : 'nest'}`).join(', ')}${r ? `, ended by ${short(n.ended)}` : ''}</p>${r && r.details ? `<p>${esc(r.details)}</p>` : ''}</section>`; }).join('') : '<p>No nests recorded in this box.</p>'}${probBtn(b)}</main>`;
}

/* ---- QR codes ---- */
/* A code holds the app's address and the box ID, nothing else. What it shows depends on the trails this phone has joined. */
let scan = '', scanning = false;
const HOME_URL = hosted ? 'https://kayrenhin.github.io/nestbox/' : location.origin + location.pathname.replace(/index\.html$/, '');
const boxAt = id => { for (const [k, t] of Object.entries(S.trails).filter(([k]) => !hidden(k)).sort((a, b) => (a[0] === 'example') - (b[0] === 'example'))) { const b = t.boxes.find(x => same(x.boxId, id)); if (b) return { k, b }; } };
async function findBox(id, way = 'push') {
  scan = String(id).trim().toUpperCase().slice(0, 30); if (!scan) return toast('Type the ID on the box, such as ABC-001.');
  const show = () => { const h = boxAt(scan); if (h) { S.cur = h.k; openBox = h.b.id; save(); go('box', way); } return !!h; };
  if (show()) return sync();
  const conns = []; Object.values(S.trails).forEach(t => { if (t.conn && ['lead', 'viewer'].includes(t.role) && !conns.some(c => c.key === t.conn.key && c.url === t.conn.url)) conns.push(t.conn); });
  scanning = !!conns.length && navigator.onLine && !needName(); go('scan', way); if (!scanning) return;
  const want = scan; let hit = false;
  for (const c of conns) try { const j = await call(c, { action: 'find', box: want }); if (j.found) { learn([j.found], c); if (S.trails[j.found.id].conn) await syncOne(j.found.id); hit = true; break; } } catch (e) {}
  scanning = false; if (view !== 'scan' || scan !== want) return;
  way = 'replace'; if (!hit || !show()) render();
}
function scanView() {
  const joined = Object.entries(S.trails).some(([id, t]) => id !== 'example' && t.conn); let old = null; for (const [k, t] of Object.entries(S.trails)) { if (hidden(k)) continue; const o = spare(t).find(x => same(x.box, scan)); if (o) old = { ...o, t }; }
  return head('Box ' + scan) + `<main class="wrap stack">${scanning ? '<p>Looking for this box.</p>' : old ? `<p>This box isn't on a trail right now. It was last at ${esc(old.t.name)}, location ${esc(old.at)}${old.to ? `, until ${dated(old.to)}` : ''}${old.why ? ` (${esc(old.why)})` : ''}.</p>` : `<p>This nest box is part of a trail run by ${esc(REGION)}. Trained volunteers check it each week in nesting season and record the birds that use it.</p><p><b>Please don't open the box.</b> Opening it at the wrong time can harm the birds.</p><h2>Are you a monitor?</h2>${joined ? `<p>${navigator.onLine ? "This box isn't on a trail this phone can open." : 'You have no signal, and this box isn\'t on a trail saved on this phone.'}</p>` : `<p>If you use the app from an icon on your phone, open that icon, tap "Find a box by its ID" and type <b>${esc(scan)}</b>.</p><p>If you haven't joined a trail yet, ask your trail lead for its link.</p>`}`}</main>`;
}
function labelsView() {
  const t = T(), list = [...t.boxes.map(b => b.boxId), ...spare(t).map(x => x.box)].filter((x, i, a) => x && a.indexOf(x) === i).sort(), ready = typeof qrcode !== 'undefined';
  const code = id => { const q = qrcode(0, 'Q'); q.addData(`${HOME_URL}#box=${encodeURIComponent(id)}`); q.make(); return q.createSvgTag({ cellSize: 4, margin: 16, scalable: true }); };
  return head('QR codes for boxes') + `<main class="wrap stack"><div class="noprint stack"><p>Scanning a code opens that box's page. The code holds only the box ID, so it works wherever the box moves, and it gives nothing away to people who haven't joined the trail.</p><p class="hint">These codes open ${esc(HOME_URL)}. If the app's address changes, old codes stop working unless the old address forwards to the new one. Settle the address before making weatherproof labels.</p>${!ready ? '<p class="bad">The file qr.js is missing from the app, so codes can\'t be made.</p>' : list.length ? `<button class="go" data-act="print">Print these ${plural(list.length, 'code')}</button><p class="hint">${hosted ? 'Printing works in the real app, not in this preview.' : 'Easiest from a computer. Print at 100% size.'}</p>` : '<p>No box on this trail has a box ID yet. Add them in Trail setup first.</p>'}</div>${ready ? `<div class="labels">${list.map(id => `<div class="label">${code(id)}<b>${esc(id)}</b>${isEx() ? 'EXAMPLE ONLY' : esc(REGION)}<br>Nest box in use. Please don't open.</div>`).join('')}</div>` : ''}</main>`;
}
/* ---- weekly check ---- */
const D = () => S.drafts[S.cur];
const prior = b => activeNest(live(T()).filter(v => yearOf(v.date) === yearOf(D().date)), b, D().date, D().id);
function start(v) {
  if (v) S.drafts[S.cur] = { ...JSON.parse(JSON.stringify(v)), trail: S.cur, i: boxesFor(T(), v).length, editing: true };
  else if (!D()) S.drafts[S.cur] = { id: uid(), trail: S.cur, date: isEx() ? fromDay(day(live(T()).pop().date) + 7) : today(), time: clock(), observer: S.me || S.who, email: S.mail || S.email || (isEx() ? 'practice@example.org' : ''), weather: '', comment: '', checks: {}, i: -1 };
  tries = false; save(); go('check');
}
function resultForm(k, r, title, note, lock) {
  if (D().editing && isLead()) lock = {};  // a lead correcting a saved check can still fix the dates
  const p = k + '.', how = [['seen', 'Seen'], ['est', 'Estimated'], ['unk', 'Unknown']];
  const dt = (f, l) => lock[f] && validDate(r[f]) && r[f + 'How'] !== 'unk' ? field(l, `<p>${dated(r[f])}${r[f + 'How'] === 'est' ? ' (estimated)' : ''}</p><p class="hint">Already recorded from earlier checks. Nothing to fill in.</p>`) : field(l, `<div class="stack" style="gap:8px">${chips(p + f + 'How', r[f + 'How'], how)}${r[f + 'How'] === 'unk' ? '' : input(p + f, r[f], `type="date" max="${D().date}" aria-label="${l}"`)}</div>`);
  const eggs = r.outcome && r.outcome !== 'noeggs';
  if (r.species === 'HS') return `<section class="panel"><div><h2>${title}</h2><p class="hint">VBS doesn't monitor House Sparrows, so there is nothing more to enter about this nest. If any of the nest or eggs are still there, bag them and put them in a trash can, not on the ground near the box.</p></div>${field('Species', chips(p + 'species', r.species, SPECIES))}</section>`;
  return `<section class="panel"><div><h2>${title}</h2><p class="hint">${note}</p></div>${field('How did it end?', chips(p + 'outcome', r.outcome, OUTCOMES))}${field('Species', chips(p + 'species', r.species, SPECIES))}${r.species === 'ON' ? field('Which bird?', input(p + 'sname', r.sname)) : ''}
${eggs ? field('Eggs laid', nums(p + 'eggs', r.eggs, 0, 9, 'Unknown')) + field('Eggs that hatched', nums(p + 'hatched', r.hatched, 0, 9, 'Unknown')) + field('Young that fledged', nums(p + 'fledged', r.fledged, 0, 9, 'Unknown')) + dt('firstEgg', 'First egg') + (r.hatched !== 0 && r.hatched != null ? dt('hatch', 'First hatch') : '') + (r.fledged !== 0 && r.fledged != null ? dt('fledge', 'Fledged') : '') : ''}
${field('What disrupted it?', chips(p + 'disr', r.disr, [['none', 'Nothing seen'], ...DISRUPTORS], 1), 'all that apply')}${r.outcome ? field('What was lost?', chips(p + 'eff', r.eff, EFFECTS, 1), 'all that apply') : ''}
${field('Details for VBS', `<textarea id="${p}details" data-in="${p}details">${esc(r.details)}</textarea>`, 'required for takeovers and other causes')}</section>`;
}
function checkView() {
  const d = D(), t = { boxes: boxesFor(T(), D()) }, last = t.boxes.length;
  const pager = `<nav class="pager" aria-label="Boxes">${t.boxes.map((b, i) => { return `<button data-act="goto" data-i="${i}" id="pg${i}" aria-label="Box ${esc(b.name)}" ${i === d.i ? 'aria-current="step"' : ''} class="${good(i) ? 'ok' : ''}">${esc(b.name)}</button>`; }).join('')}</nav>`;
  if (d.i < 0) return head(d.editing ? 'Edit check' : 'New check') + `<main class="wrap stack"><div class="two">${field('Date', input('@date', d.date, `type="date" max="${isEx() ? '' : today()}"`))}${field('Time', input('@time', d.time, 'type="time"'))}</div>${field('Your name', input('@observer', d.observer, 'autocomplete="name"'))}${field('Your email', input('@email', d.email, 'type="email" inputmode="email" autocomplete="email" autocapitalize="off"'), 'only trail leads see it, in case they have a question')}${field('Weather and trail notes', `<textarea id="@comment" data-in="@comment">${esc(d.comment)}</textarea>`, 'optional')}${tries ? errs(headErrs()) : ''}</main><div class="bar"><div class="wrap"><button class="go" data-act="next">Choose a box</button></div></div>`;
  if (d.i >= last) {
    const left = t.boxes.filter((b, i) => !good(i)).length, blank = t.boxes.some(b => !(d.checks[b.id] || {}).status), skipped = t.boxes.filter(b => (d.checks[b.id] || {}).status === 'skip').length, nx = nextBox(-1);
    return head(left ? 'Choose a box' : 'Check complete', pager) + `<main class="wrap stack"><p>${esc(d.observer)}, ${short(d.date)}${left ? '. Enter the boxes in any order.' : ''}</p><div class="list">${t.boxes.map((b, i) => { const c = d.checks[b.id], st = c && c.status, ok = good(i); return `<button data-act="goto" data-i="${i}"><span><b>Box ${esc(b.name)}</b><br><span class="${st && !ok ? 'bad' : 'hint'}">${ok ? esc(said(c)) + (ends(c).length ? '. Nesting activity ended' : '') : st ? 'Not finished' : 'Not entered yet'}</span></span><span class="hint">${st ? 'Edit' : 'Enter'}</span></button>`; }).join('')}</div>${skipped ? `<p class="bad">${plural(skipped, 'box').replace('boxs', 'boxes')} not checked.</p>` : ''}${blank ? '<button class="plain" style="justify-self:start" data-act="rest">Mark the rest as not checked</button>' : ''}</main><div class="bar"><div class="wrap"><button data-act="prev">Back</button>${left ? `<button class="go" data-act="next">Next: Box ${esc(t.boxes[nx].name)}</button>` : '<button class="go" data-act="finish">Save check</button>'}</div></div>`;
  }
  const b = t.boxes[d.i], c = d.checks[b.id] || {}, pr = prior(b.id), act = ACTIVE.includes(c.status), pl = pr && pr.checks[pr.checks.length - 1], x = tries ? checkBox(c, pr, d.date) : null;
  const pname = pr && nestSpecies(pr).species !== 'US' ? spName(nestSpecies(pr)) : 'earlier';
  const lv = live(T()).filter(v => v.id !== d.id && (v.date + (v.time || '')) < (d.date + (d.time || '')) && v.checks[b.id] && v.checks[b.id].status && v.checks[b.id].status !== 'skip').pop();
  const old = pl && ['7', '10', '13'].includes(pl.age) && pl.status === 'young' && c.status !== 'closed' && (+pl.age + gap(pl.date, d.date)) >= 11;
  const lock = c.same === false ? {} : carried(pr, d.date), rec = [['firstEgg', 'First egg'], ['hatch', 'First hatch']].filter(([k]) => lock[k]).map(([k, l]) => `<p><b>${l}:</b> ${dated(lock[k])} (estimated from earlier checks)</p>`).join('');
  let h = head('Box ' + b.name, idLine(b) + pager) + `<main class="wrap stack">${mapSlot(b.id, true)}${lv || rec ? `<div class="panel" style="gap:4px">${lv ? `<b>Last time, ${short(lv.date)}, ${esc(lv.observer)}</b><p>${esc(said(lv.checks[b.id]))}</p>${ends(lv.checks[b.id]).map(r => `<p>${esc(ended(r))}</p>`).join('')}${lv.checks[b.id].note ? `<p><b>Note:</b> ${esc(lv.checks[b.id].note)}</p>` : ''}` : ''}${rec}</div>` : ''}${old ? '<p class="warn">Young may be 11 days or older. Opening the box can make them jump too early. Watch from a distance and choose "Active, left closed".</p>' : ''}
${field("What's in the box now?", chips('status', c.status, STATUS, 0, 'pick'))}`;
  if (pr && mustAsk(c, pr)) h += field('Is this the same nest as last time?', chips('same', c.same, [[true, 'Same nest'], [false, 'New nest']]));
  if (act) {
    h += field('Species', chips('species', c.species, SPECIES)); if (c.species === 'ON') h += field('Which bird?', input('sname', c.sname));
    const hs = c.species === 'HS'; if (hs) h += sparrow(c);
    if (!hs && c.status === 'closed') h += field('Young seen or heard', nums('live', c.live, 0, 9, "Couldn't tell"), 'from outside, without opening the box');
    if (!hs && c.status === 'eggs') h += field('Eggs', nums('eggs', c.eggs, 1, 9, "Couldn't count"));
    if (!hs && c.status === 'young') h += field('Live young', nums('live', c.live, 0, 9, "Couldn't count")) + field('Dead young', nums('dead', c.dead, 0, 9)) + field('Eggs not hatched', nums('eggs', c.eggs, 0, 9, "Couldn't tell")) + field('Age of young', chips('age', c.age, AGES));
    if (c.status === 'young' && ['10', '13'].includes(c.age)) h += '<p class="warn">Leave this box closed at the next visit so the young don\'t jump early.</p>';
    if (hs) ; else if (c.today) h += resultForm('today', c.today, 'Nesting activity ended today', 'For a nest that failed, was taken over or was removed on this visit.', lock) + '<button class="plain" data-act="untoday">This nest is still active</button>';
    else h += `<div class="row">${pr && c.same !== false && !mustAsk(c, pr) ? '<button data-act="newnest">This is a new nest</button>' : ''}<button data-act="ended">Nesting activity ended today</button></div>`;
  }
  if (c.status === 'old') {
    h += field('Which species built it?', chips('species', c.species, SPECIES)); if (c.species === 'ON') h += field('Which bird?', input('sname', c.sname));
    h += field('Did you remove the old nest?', chips('gone', c.gone, [[true, 'Yes, removed'], [false, 'No, left in the box']])) + '<p class="hint">Put old nests in a trash can, not on the ground near the box.</p>';
  }
  if (c.prior) h += resultForm('prior', c.prior, `Nesting activity ended: ${esc(pname)} nest`, 'Filled in from past checks. Correct anything that is wrong.', carried(pr, d.date));
  if (c.status && c.status !== 'skip') h += field('Notes for next week', `<textarea id="note" data-in="note">${esc(c.note)}</textarea>`, 'optional');
  if (x) h += errs(x.err) + x.warn.map((w, i) => `<label class="warn"><input type="checkbox" id="w${i}" data-ok="${esc(w)}" ${(c.ok || []).includes(w) ? 'checked' : ''}><span><b>Please check</b>${esc(w)} Tick if your answers are right.</span></label>`).join('');
  const nx = nextBox(d.i);
  return h + probBtn(b) + `</main><div class="bar"><div class="wrap"><button data-act="prev">All boxes</button><button class="go" data-act="next">${nx < last ? 'Next: Box ' + esc(t.boxes[nx].name) : 'Review'}</button></div></div>`;
}
const errs = l => l.length ? `<div class="err" id="errs" tabindex="-1"><b>Before you go on</b><ul>${l.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
const headErrs = () => { const d = D(), e = []; if (!validDate(d.date)) e.push('Enter the date.'); else if (d.date > today() && S.cur !== 'example') e.push('The date is in the future.'); if (!d.observer.trim()) e.push('Enter your name.'); if (!mailOk((d.email || '').trim())) e.push('Enter your email address, such as name@example.com.'); if (live(T()).some(v => v.date === d.date && v.id !== d.id && (v.time || '') === (d.time || ''))) e.push('There is already a check for this date and time. Edit it from Past checks.'); return e; };
/* Keep follow-up answers in step with the main ones */
function settle(b, c) {
  const pr = prior(b), act = ACTIVE.includes(c.status);
  if (!pr || c.status === 'skip' || !c.status) delete c.prior;
  else if (!act || c.same === false) c.prior = c.prior || suggest(pr, D().date);
  else delete c.prior;
  if (c.status !== 'old') delete c.gone;
  if (!act) { delete c.today; ['eggs', 'live', 'dead', 'age', 'same', 'hs', ...(c.status === 'old' ? [] : ['species', 'sname'])].forEach(k => delete c[k]); if (c.status === 'old' && pr && !c.species) { const s = nestSpecies(pr); c.species = s.species; c.sname = s.sname; } }
  else {
    if (c.status !== 'young' && c.status !== 'closed') delete c.live;
    if (c.status !== 'young') ['dead', 'age'].forEach(k => delete c[k]);
    if (c.status === 'nest') c.eggs = 0; else if (c.status === 'closed') delete c.eggs;
    if (pr && !c.species && c.same !== false) { const s = nestSpecies(pr); c.species = s.species; c.sname = s.sname; }
    if (c.species === 'HS') {
      ['eggs', 'live', 'dead', 'age'].forEach(k => delete c[k]); if (['young', 'closed'].includes(c.status)) c.hs = 'wait';
      if (c.hs === 'gone') c.today = { species: 'HS', sname: '', outcome: 'removed', eggs: 0, hatched: 0, fledged: 0, disr: [], eff: [], details: '' }; else delete c.today;
    } else { delete c.hs; if (c.today && c.today.outcome === 'removed') delete c.today; }
    if (pr && c.same != null && c.same !== false && !mustAsk(c, pr)) delete c.same;
  }
}
function set(path, val, multi) {
  const d = D(); if (path[0] === '@') { d[path.slice(1)] = val; if (path === '@observer') S.me = val; if (path === '@email' && !isEx()) S.mail = val.trim(); return; }
  const b = bx()[d.i].id, c = d.checks[b] = d.checks[b] || {}, ks = path.split('.'), k = ks.pop(), o = ks.length ? c[ks[0]] : c; c.done = false;
  if (multi) { let a = o[k] || []; a = a.includes(val) ? a.filter(x => x !== val) : val === 'none' ? ['none'] : [...a.filter(x => x !== 'none'), val]; o[k] = a; }
  else {
    if (k === 'status' && c.status !== val) { ['same', 'eggs', 'live', 'hs'].forEach(q => delete c[q]); }
    if (!ks.length && k === 'same' && val === false) { const pr = prior(b); if (!pr || c.species === nestSpecies(pr).species) delete c.species; }  // a different bird already chosen for the new nest stays
    o[k] = val;
    if (k === 'outcome') { if (val === 'failed') o.fledged = 0; if (val === 'noeggs') { o.eggs = o.hatched = o.fledged = 0; } else if (o.eggs === 0) { o.eggs = o.hatched = null; if (val !== 'failed') o.fledged = null; } if (val !== 'failed' && val !== 'noeggs' && o.fledged === 0) o.fledged = null; }
  }
  if (ks[0] === 'today' && k === 'species' && val === 'HS') { c.species = 'HS'; ks.length = 0; }  // same removal steps wherever House Sparrow is picked
  if (!ks.length) settle(b, c);
}
/* Boxes can be entered in any order. A box is finished when its answers pass every check. */
const bx = () => boxesFor(T(), D());
const good = i => { const d = D(), b = bx()[i], c = d.checks[b.id]; if (!c || !c.status) return false; const x = checkBox(c, prior(b.id), d.date); return !x.err.length && !x.warn.some(w => !(c.ok || []).includes(w)); };
/* The next unfinished box after this one, going round to the start. The list screen when none are left. */
const nextBox = i => { const n = bx().length; for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (j !== i && !good(j)) return j; } return n; };
function open(i) {
  const d = D(), b = bx()[i]; if (d.i < 0) { tries = true; if (headErrs().length) return render('#errs'); }
  d.i = i; save(); go('check');
  if (b && (d.checks[b.id] || {}).status && !good(i)) { tries = true; render(); }  // a half-entered box shows what is missing
}
function next() {
  const d = D(), n = bx().length; if (d.i < 0) return open(bx().length); if (d.i >= n) return open(nextBox(-1));
  tries = true; const c = d.checks[bx()[d.i].id], x = checkBox(c, prior(bx()[d.i].id), d.date); if (x.err.length) return render('#errs');
  if (!good(d.i)) return render('.warn input:not(:checked)');
  open(nextBox(d.i));
}
const dated = s => `${short(s)}/${s.slice(0, 4)}`;
/* House Sparrows: VBS doesn't monitor them. Nests and eggs come out; a box with young is flagged for the trail lead. */
function sparrow(c) {
  const sure = '<p><b>Be sure it is a House Sparrow.</b> Look for the male with a black bib at the box, a messy nest of coarse grass and trash that fills the box, and white, beige or greenish eggs with brown spots. Native nests are protected by law. If you have any doubt, leave the nest and choose "Not sure yet".</p>';
  if (['young', 'closed'].includes(c.status)) return `<section id="hsp" tabindex="-1" class="err stack" style="gap:10px"><h2>Invasive species - awaiting removal</h2><p>VBS doesn't monitor House Sparrows, so there is nothing to count. ${c.status === 'young' ? "Don't remove the chicks yourself. " : ''}This box will be marked "Invasive species - awaiting removal" for your trail lead.</p>${sure}</section>`;
  return `<section id="hsp" tabindex="-1" class="err stack" style="gap:10px"><h2>Remove this nest</h2><p>VBS doesn't monitor House Sparrows. Please remove the nest${c.status === 'eggs' ? ' and eggs' : ''}.</p>${sure}<ol style="margin:0;padding-left:22px"><li>Put the nest and any eggs in a bag.</li><li>Put the bag in a trash can. Don't leave anything on the ground near the box, because it attracts predators.</li><li>Close the box. Sparrows often rebuild, so check again next week.</li></ol></section>${field(c.status === 'eggs' ? 'Did you remove the nest and eggs?' : 'Did you remove the nest?', chips('hs', c.hs, [['gone', 'Yes, removed'], ['wait', 'No, not yet']]))}${c.hs === 'wait' ? '<p class="hint">This box will be marked "Invasive species - awaiting removal".</p>' : ''}`;
}
/* ---- locations, boxes and the map ---- */
const idLine = b => b.boxId ? `<p style="margin-top:6px">Box ID ${esc(b.boxId)}</p>` : '';
function boxStory(b, edit) {
  const past = b.past || [], fixes = [...(b.fixes || [])].sort((x, y) => y.date.localeCompare(x.date)), d = s => validDate(s) ? dated(s) : 'unknown date';
  const list = past.length || fixes.length ? `<details class="more"><summary>Box history</summary><div class="list">${b.boxId ? `<div style="display:block"><b>${esc(b.boxId)}</b>, here since ${d(b.boxFrom)}</div>` : ''}${past.map(p => `<div style="display:block"><b>${esc(p.box)}</b>, ${d(p.from)} to ${d(p.to)}${p.why ? `<br>${esc(p.why)}` : ''}</div>`).join('')}${fixes.map(x => `<div style="display:block">${d(x.date)}: ${esc(x.text)}${x.box ? ` <span class="hint">Box ID ${esc(x.box)}</span>` : ''}</div>`).join('')}</div></details>` : '';
  return list + (edit ? `<div class="row"><button data-act="fix" data-id="${b.id}">Record a repair</button>${b.boxId ? `<button data-act="boxgone" data-id="${b.id}">Take this box out of use</button>` : ''}${b.off ? '' : `<button data-act="locoff" data-id="${b.id}">Make this location inactive</button>`}</div>` : '');
}
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
/* Close the current box's time at a location, keeping what kind of box it was */
function endBox(b, why, to = today()) { if (b.boxId) (b.past = b.past || []).unshift({ box: b.boxId, from: b.boxFrom || '', to, why, build: b.build, hole: b.hole, mount: b.mount }); b.boxId = ''; b.boxFrom = ''; }
const choose = (title, text, opts, extra = '') => new Promise(ok => { const d = $('#dlg'); d.innerHTML = `<div class="stack"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${extra}<div class="row">${opts.map(([v, l], i) => `<button class="${i ? '' : 'go'}" value="${v}">${esc(l)}</button>`).join('')}<button value="">Cancel</button></div></div>`; d.onclick = e => { const b = e.target.closest('button'); if (b) { const vals = {}; d.querySelectorAll('input,textarea').forEach(x => vals[x.id] = x.value.trim()); d.close(); ok(b.value ? { pick: b.value, ...vals } : null); } }; d.oncancel = () => ok(null); d.showModal(); });
async function setBox(e) {
  const t = T(), b = t.boxes.find(x => x.id === e.dataset.id), id = $('#bb-' + b.id).value.trim(); openBox = b.id;
  if (id === (b.boxId || '')) return toast('Nothing changed.');
  if (!id) return acts.boxgone(e); if (b.off) return toast('Make this location active again first.');
  let from = null; for (const [k, o] of Object.entries(S.trails)) if (o === t || (k !== 'example' && !isEx() && !o.gone)) { const x = o.boxes.find(y => y !== b && same(y.boxId, id)); if (x) from = { o, x }; }
  if (from && from.o !== t) return toast(`Box ID ${id} is in use at ${from.o.name}, location ${from.x.name}. Mark it as taken away there first.`);
  if (from && !await ask('Move this box?', `Box ID ${id} is now at location ${from.x.name}. A box can be in only one place, so this ends its time there and starts it here today.`, 'Move it here')) return;
  const old = !from && spare(t).find(x => same(x.box, id));
  if (old && !await ask('Put this box back in use?', `Box ID ${old.box} was last at location ${old.at}, until ${dated(old.to)}${old.why ? ` (${old.why})` : ''}. It keeps its ID and history.`, 'Use it here')) return;
  if (b.boxId) {
    const r = await choose('Did the box change?', `This location had box ID ${b.boxId}.`, [['new', 'Yes, a different box'], ...(from || old ? [] : [['typo', 'No, fixing a typo']])]); if (!r) return;
    if (r.pick === 'typo') { (b.fixes || []).forEach(x => { if (x.box === b.boxId) x.box = id; }); b.boxId = id; touchCfg(); render(); return toast('Box ID corrected.'); }
    endBox(b, 'Replaced by ' + id); b.boxFrom = today();
  }
  if (from) { ['build', 'hole'].forEach(k => b[k] = from.x[k]); endBox(from.x, `Moved to location ${b.name}`); from.x.wait = { date: today(), why: `Box moved to location ${b.name}` }; b.boxFrom = today(); }
  if (old) { ['build', 'hole'].forEach(k => { if (old[k]) b[k] = old[k]; }); b.boxFrom = today(); }
  if (b.wait) { b.boxFrom = today(); delete b.wait; }
  b.boxId = id; touchCfg(); render(); toast('Box ID saved.');
}
const whyWhen = ph => field('Why?', `<input id="bw" maxlength="120" placeholder="For example: ${ph}">`) + field('When?', `<input id="bd" type="date" max="${today()}" value="${today()}">`);
const nestNote = b => activeNest(inSeason(T()), b.id, '9999') ? 'There is still an active nest here. Record how it ended in a check first, or it will not be counted. ' : '';
async function boxGone(e) {
  const b = T().boxes.find(x => x.id === e.dataset.id); openBox = b.id;
  const r = await choose(`Take box ${b.boxId} out of use?`, `${nestNote(b)}The box keeps its ID and history, and can go to any location later. Location ${b.name} stays on the trail, waiting for a box.`, [['y', 'Take out of use']], whyWhen('broken, needs repair, replaced'));
  if (!r) return render(); const date = validDate(r.bd) ? r.bd : today(); endBox(b, r.bw, date); b.wait = { date, why: r.bw }; delete S.drafts[S.cur]; touchCfg(); render(); toast('Saved. This location is waiting for a box.');
}
async function locOff(e) {
  const b = T().boxes.find(x => x.id === e.dataset.id), id = b.boxId; openBox = b.id;
  const r = await choose(`Make location ${b.name} inactive?`, `${nestNote(b)}It stays in the ${seasonOf(T())} records but won't be checked or copied to the next season.${id ? ` Box ${id} will be free to use at another location.` : ''}`, [['y', 'Make inactive']], whyWhen('too shady, House Sparrows, construction'));
  if (!r) return render(); const date = validDate(r.bd) ? r.bd : today(); endBox(b, `Location ${b.name} inactive${r.bw ? ': ' + r.bw : ''}`, date); delete b.wait; b.off = { date, why: r.bw }; delete S.drafts[S.cur]; touchCfg(); render(); toast(`Location ${b.name} is inactive.${id ? ` Box ${id} is free to use.` : ''}`);
}
/* ---- seasons ---- */
const nextSeason = t => Math.max(seasonOf(t) + 1, yearOf(today()));
/* A year known only from an old VBS form. Weekly checks always win when there are any. */
const formOnly = (t, y) => !!(t.reported || {})[y] && !live(t).some(v => yearOf(v.date) === y);
const priorYears = t => [...new Set([...Object.keys(t.seasons || {}).map(Number), ...Object.keys(t.reported || {}).map(Number), ...live(t).map(v => yearOf(v.date))])].filter(y => y !== seasonOf(t)).sort((a, b) => b - a);
async function newSeason() {
  const t = T(), now = seasonOf(t), to = nextSeason(t), on = t.boxes.filter(b => !b.off), off = t.boxes.filter(b => b.off), waits = on.filter(b => b.wait).length, open = on.filter(b => activeNest(inSeason(t), b.id, '9999'));
  if (S.drafts[S.cur]) return toast('Finish or discard the unfinished check first.'); if (!on.length) return toast('Every location is inactive. Add one first.');
  if (!await ask(`Create the ${to} season?`, `${plural(on.length, 'active location')} will be copied to ${to}, with box IDs and details${waits ? `, including ${waits} waiting for a box` : ''}. ${off.length ? `${plural(off.length, 'inactive location')} will stay in ${now} only. ` : ''}${open.length ? `Not finished in ${now}: Box ${open.map(b => b.name).join(', ')}. Those nests won't count until someone records how they ended. ` : ''}The ${now} season is kept and can still be viewed.`, `Create ${to}`)) return;
  t.seasons = t.seasons || {}; for (const y of new Set([now, ...priorYears(t).filter(y => !formOnly(t, y))])) if (!t.seasons[y]) t.seasons[y] = { year: y, boxes: JSON.parse(JSON.stringify(t.boxes)), at: Date.now(), by: S.who, dirty: true };
  t.boxes = JSON.parse(JSON.stringify(on)); t.season = to; openBox = null; touchCfg(); go('setup'); toast(`The ${to} season is ready.`); sync();
}
function priorView() {
  const t = T(), y = openYear, list = boxesIn(t, y), vs = live(t).filter(v => yearOf(v.date) === y), s = season({ ...t, boxes: list }, y), kind = b => [lab(TRAITS[0][3], b.build), lab(TRAITS[1][3], b.hole)].filter(Boolean).join(', ');
  return head(`${y} season`) + `<main class="wrap stack"><p>${plural(vs.length, 'check')}, ${plural(s.nests.filter(n => n.result && n.result.outcome !== 'noeggs' && n.result.species !== 'HS').length, 'finished nest')} with eggs.${vs.some(v => v.imported) ? ' Some results are estimated from past records.' : ''}</p><button data-act="yearreport">${y} VBS annual report</button><div class="list">${list.map((b, i) => { const a = Object.values(s.rows[i].act).reduce((p, q) => p.map((x, k) => x + q[k]), [0, 0, 0, 0]), id = b.boxId || (idle(b) && b.past && b.past[0] ? b.past[0].box : ''); return `<div style="display:block"><b>Box ${esc(b.name)}</b>${id ? ` <span class="hint">Box ID ${esc(id)}</span>` : ''}${b.off ? ' <span class="bad">Inactive</span>' : b.wait ? ` <span class="bad">${y === seasonOf(t) ? 'Waiting for a box' : 'No box at season end'}</span>` : ''}<br>${a[0] ? `${plural(a[0], 'nest')}, ${a[1]} eggs, ${a[2]} hatched, ${a[3]} fledged` : 'No nests with eggs'}<br><span class="hint">${[kind(b), hasGeo(b) ? `${b.lat}, ${b.lng}` : '', b.off ? `Inactive since ${dated(b.off.date)}${b.off.why ? ': ' + b.off.why : ''}` : ''].filter(Boolean).map(esc).join('<br>')}</span></div>`; }).join('')}</div></main>`;
}
async function fix(e) {
  const b = T().boxes.find(x => x.id === e.dataset.id); openBox = b.id;
  const r = await choose('Record a repair', b.boxId ? `For box ID ${b.boxId}.` : 'This location has no box ID yet, so the repair is kept with the location.', [['y', 'Save']], field('What was done?', '<input id="bw" maxlength="200" placeholder="For example: new roof, added baffle">') + field('When?', `<input id="bd" type="date" max="${today()}" value="${today()}">`));
  if (!r) return; if (!r.bw) return toast('Nothing saved. Describe the repair.');
  (b.fixes = b.fixes || []).push({ box: b.boxId || '', date: validDate(r.bd) ? r.bd : today(), text: r.bw }); touchCfg(); render(); toast('Repair saved.');
}
async function pasteGeo() {
  const t = T(), { out, bad } = readList($('#glist').value); if (!out.length) return toast('No coordinates found. Use one line per location, such as 1-1: 38.12345, -77.12345.');
  const hit = out.filter(x => t.boxes.some(b => same(b.name, x.name))), add = out.filter(x => !hit.includes(x)), blank = !hit.length && !t.visits.length && !Object.keys(t.seasons || {}).length && !t.boxes.some(b => hasGeo(b) || b.boxId || TRAITS.some(([k]) => b[k]));  // untouched starter boxes are replaced
  if ((blank ? 0 : t.boxes.length) + add.length > 30) return toast('That makes more than 30 boxes, the most the VBS form can hold.');
  if (!await ask('Add these locations?', `${hit.length ? `Coordinates for ${plural(hit.length, 'location')} will be set. ` : ''}${add.length ? `${plural(add.length, 'location')} will be added${blank ? ', replacing the empty starter boxes' : ''}: ${add.map(x => x.name).join(', ')}. ` : ''}${bad.length ? `${plural(bad.length, 'line')} could not be read: ${bad.slice(0, 3).join(' | ')}` : ''}`, 'Add')) return;
  hit.forEach(x => Object.assign(t.boxes.find(b => same(b.name, x.name)), { lat: x.lat, lng: x.lng }));
  let n = nextId(t) - 1; if (blank) t.boxes = []; add.forEach(x => t.boxes.push({ id: 'b' + ++n, name: x.name, lat: x.lat, lng: x.lng }));
  $('#glist').value = ''; delete S.drafts[S.cur]; touchCfg(); render(); toast(`${plural(out.length, 'location')} saved.`);
}
/* The map is kept between redraws so it doesn't flicker. The background needs signal; the boxes don't. */
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
let mp = null;
function mapSlot(at, folded) {
  const t = T(), b = at && t.boxes.find(x => x.id === at); if (!t.boxes.length || (at && (!b || idle(b)))) return '';
  if (at ? !hasGeo(b) : !t.boxes.some(x => !idle(x) && hasGeo(x))) return folded ? '' : `<p class="hint">No map yet, because ${at ? 'this box has' : 'the boxes have'} no coordinates. ${isLead() ? 'Add them in Trail setup.' : 'Your trail lead can add them.'}</p>`;
  if (typeof L === 'undefined') return folded ? '' : '<p class="hint">The map could not load. The files leaflet.js and leaflet.css may be missing.</p>';
  const slot = `<div data-map="${at || ''}" class="map" role="region" aria-label="Map of the boxes on this trail"></div><div class="row" style="justify-content:space-between"><span class="key"><span><i style="background:#1c5a9c"></i>No nest</span><span><i style="background:#2b6b34"></i>Active nest</span><span><i style="background:#b0431b"></i>Awaiting removal</span></span><button class="plain" style="min-height:36px;padding:4px 0" data-act="map">Larger map</button></div>`;
  return folded ? `<details class="more" data-mapfold><summary>Show on map</summary>${slot}</details>` : `<section class="stack" style="gap:6px">${slot}</section>`;
}
const mapView = () => head('Map of ' + T().name) + `<main class="wrap stack" style="padding-bottom:20px"><div data-map="" data-tall class="map tall" role="region" aria-label="Map of the boxes on this trail"></div><p class="hint">Tap a box for its ID and coordinates. If the background is blank, there is no signal.</p></main>`;
function drawMap() {
  const slot = app.querySelector('[data-map]'); if (!slot) { if (mp) { mp.map.remove(); mp = null; } return; }
  const fold = slot.closest('details'); if (fold && !fold.open) return;
  const t = T(), at = slot.dataset.map, tall = 'tall' in slot.dataset, vs = inSeason(t), when = isEx() ? '9999' : today(), pts = t.boxes.filter(b => !idle(b) && hasGeo(b));
  const sig = JSON.stringify([S.cur, at, tall, pts.map(b => { const n = activeNest(vs, b.id, when); return [b.name, b.lat, b.lng, b.boxId, n ? boxLine(n) : '']; })]);
  if (mp && mp.sig === sig) return slot.replaceWith(mp.el);
  if (mp) mp.map.remove();
  const touch = matchMedia('(pointer:coarse)').matches, map = L.map(slot, { scrollWheelZoom: tall, dragging: tall || !touch, zoomSnap: .5 });  // small maps don't trap a finger that is scrolling the page
  map.attributionControl.setPrefix(''); if (hosted && isEx()) { map.setMinZoom(15); map.setMaxZoom(18); }
  /* The preview page can't load live map tiles, so the Example Trail gets a saved picture of the same map there */
  (hosted && isEx() ? L.imageOverlay.bind(L, 'preview-map.png', [[38.895308254920174, -77.047119140625], [38.8824811975508, -77.025146484375]]) : L.tileLayer.bind(L, TILES))({ maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(map);
  for (const b of pts) {
    const n = activeNest(vs, b.id, when), c = n && n.checks[n.checks.length - 1], cls = c && c.hs === 'wait' ? 'bad' : n ? 'nest' : '';
    L.marker([b.lat, b.lng], { title: 'Box ' + b.name, alt: 'Box ' + b.name, zIndexOffset: b.id === at ? 1000 : 0, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<span class="pin ${cls} ${b.id === at ? 'here' : ''}">${esc(b.name)}</span>` }) }).addTo(map)
      .bindPopup(`<b>Box ${esc(b.name)}</b><br>Box ID: ${esc(b.boxId || 'not set')}<br>${b.lat}, ${b.lng}<br>${boxLine(n).replace('<br>', ', ')}<br><a href="https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}" target="_blank" rel="noopener">Directions</a>${b.id === at || view === 'check' ? '' : `<br><button data-act="box" data-id="${b.id}">Open this box</button>`}`, { autoPanPaddingTopLeft: [50, 10] });
  }
  const me = pts.find(b => b.id === at); if (me) map.setView([me.lat, me.lng], 17); else map.fitBounds(L.latLngBounds(pts.map(b => [b.lat, b.lng])), { paddingTopLeft: [58, 28], paddingBottomRight: [30, 40], maxZoom: 17 });
  mp = { map, el: slot, sig };
}
app.addEventListener('toggle', e => { if (e.target.open && 'mapfold' in e.target.dataset) drawMap(); }, true);
const probBtn = b => `<button data-act="problem" data-id="${b.id}" style="margin-top:10px">Report a problem with this box</button>`;
function problem(e) {
  const t = T(), b = t.boxes.find(x => x.id === e.dataset.id), ex = isEx(), d = view === 'check' ? D() : null;
  if (!ex && !t.conn) return toast("This trail isn't connected to a shared sheet yet, so a report can't be emailed.");
  const g = $('#dlg'); g.oncancel = null;
  g.innerHTML = `<div class="stack"><h2>Problem with Box ${esc(b.name)}</h2><p>${ex ? 'Practice only. Nothing will be emailed.' : 'This is emailed to the leads for this trail and its boxes, with your name and email.'}</p>${field('What is wrong?', '<textarea id="pt" maxlength="1500" placeholder="For example: the door won\'t close, the pole is leaning"></textarea>')}<p id="pe" class="bad" role="alert"></p><div class="row"><button class="go" value="y">Send report</button><button value="n">Cancel</button></div></div>`;
  g.onclick = ev => {
    const k = ev.target.closest('button'); if (!k) return; if (k.value === 'n') return g.close();
    const text = $('#pt').value.trim(); if (text.length < 3) { $('#pe').textContent = 'Describe the problem first.'; return; }
    g.close(); if (ex) return toast('Practice report done. Nothing was emailed.');
    (t.problems = t.problems || []).push({ id: uid(), box: b.id, text, at: `${today()} ${clock()}`, who: (d && d.observer.trim()) || S.who, email: d && mailOk((d.email || '').trim()) ? d.email.trim() : S.email }); save();
    toast(navigator.onLine ? 'Sending the report.' : 'No signal. The report will send when you reconnect.'); sync();
  };
  g.showModal();
}
function finish() {
  const d = D(), t = T(); if (!d.editing && headErrs().length) { d.i = -1; tries = true; return render('#errs'); }
  const miss = bx().findIndex(b => { const c = d.checks[b.id], x = checkBox(c, prior(b.id), d.date); return x.err.length || x.warn.some(w => !((c && c.ok) || []).includes(w)); });
  if (miss >= 0) { d.i = miss; tries = true; return render('#errs, .warn'); }
  const v = { id: d.id, date: d.date, time: d.time, observer: d.observer.trim(), email: (d.email || '').trim() || undefined, comment: d.comment, checks: d.checks, updated: Date.now(), dirty: true, ...(d.imported ? { imported: true, edited: true, source: d.source } : {}) };
  bx().forEach(b => v.checks[b.id].done = true);
  const i = t.visits.findIndex(x => x.id === v.id); if (i < 0) t.visits.push(v); else t.visits[i] = v;
  if (i < 0 && t.conn) (t.copies = t.copies || []).push(v.id);
  delete S.drafts[S.cur]; rating = null; openVisit = v.id; if (i < 0) S.owe = { trail: S.cur, visit: v.id }; save(); go(i < 0 && storeOk ? 'thanks' : 'trail', 'replace'); toast(storeOk ? 'Check saved.' : 'Not saved: this browser is blocking storage.'); sync();
}

/* ---- dashboard for all trails ---- */
/* One measure per chart, so one color. Every bar carries its number, and the table below holds the rest. */
const bars = (rows, unit) => { const top = Math.max(1, ...rows.map(r => r[1])); return `<div class="bars">${rows.map(([l, n]) => `<span>${esc(l)}</span><div title="${esc(`${l}: ${n} ${unit}`)}"><i style="width:calc((100% - 52px) * ${n / top})"></i><b>${n}</b></div>`).join('')}</div>`; };
const tiles = list => `<div class="tiles">${list.map(([l, n]) => `<div class="tile"><b>${n}</b><span>${l}</span></div>`).join('')}</div>`;
const KIND = [['BB', 'Eastern Bluebird'], ['C', 'Chickadee'], ['TS', 'Tree Swallow'], ['HW', 'House Wren'], ['O', 'Other birds']], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let demo = false, cYear = null, cBusy = false, cErr = '';
function countyView() {
  const src = demo ? { years: EXAMPLE_COUNTY, at: 0 } : S.county, all = src && src.years, ys = Object.keys(all || {}).sort().reverse();
  const top = `${crumbs()}<div class="top"><div class="wrap"><h1 tabindex="-1">${demo ? 'Example dashboard' : esc(REGION)}</h1><p style="margin-top:6px">${demo ? 'Made-up numbers, for practice only' : 'All trails together'}</p></div></div>`;
  if (!ys.length) return top + `<main class="wrap stack"><p>${esc(cBusy ? 'Loading the dashboard.' : cErr || (navigator.onLine ? 'No checks yet.' : 'Connect to the internet once to load the dashboard.'))}</p><button data-act="countyload">Try again</button></main>`;
  if (!ys.includes(cYear)) cYear = ys.find(y => all[y].some(t => t.checks)) || ys[0];
  const here = all[cYear], T = here.filter(t => !t.skip), out = here.filter(t => t.skip), sum = f => T.reduce((a, t) => a + f(t), 0), sp = (t, i, g) => (g ? [g] : KIND.map(k => k[0])).reduce((a, k) => a + ((t.sp[k] || [])[i] || 0), 0), tot = i => sum(t => sp(t, i)), now = [0, 1, 2].map(i => sum(t => t.now[i])), wait = sum(t => t.wait);
  const months = {}; T.forEach(t => Object.entries(t.months).forEach(([m, n]) => months[m] = (months[m] || 0) + n)); const mk = Object.keys(months).sort(), span = mk.length ? [...Array(+mk[mk.length - 1] - +mk[0] + 1).keys()].map(i => i + +mk[0]) : [];
  const d = [0, 1, 2].map(i => T.map(t => t.dates[i]).filter(Boolean).sort()[0]).concat(T.map(t => t.dates[3]).filter(Boolean).sort().pop()), named = T.filter(t => t.name), full = !here.some(t => !t.name), other = {}; T.forEach(t => Object.entries(t.other).forEach(([k, n]) => other[k] = (other[k] || 0) + n));
  const fl = y => all[y].filter(t => !t.skip).reduce((a, t) => a + sp(t, 3), 0), row = t => `<tr><td>${esc(t.name || plural(t.trails, 'other trail'))}${t.skip ? '<br><span class="hint">Not in the totals</span>' : ''}</td><td>${t.form ? 'N/A' : t.boxes}</td>${[0, 1, 2, 3].map(i => `<td>${sp(t, i)}</td>`).join('')}</tr>`;
  return top + `<main class="wrap stack">${ys.length > 1 ? field('Season', `<select id="cy" data-cyear>${ys.map(y => `<option ${y === cYear ? 'selected' : ''}>${y}</option>`).join('')}</select>`) : `<h2>${cYear} season</h2>`}
${tiles([['Trails', sum(t => t.trails)], ['Boxes', T.every(t => t.form) ? 'N/A' : sum(t => t.boxes)], ['Checks', T.every(t => t.form) ? 'N/A' : sum(t => t.checks)], ['Eggs', tot(1)], ['Hatched', tot(2)], ['Fledged', tot(3)]])}
<p>${plural(tot(0), 'finished nest')} with eggs. ${now[0] ? `Still active: ${plural(now[0], 'nest')}, with ${plural(now[1], 'egg')} and ${now[2]} young at the last checks.` : cYear === ys[0] ? 'No nests are active now.' : ''}${T.some(t => t.form) ? ' Some or all of these are trail totals from old VBS forms, which have no box or date details and may count nests without eggs.' : ''}${wait ? ` ${plural(wait, 'box').replace('boxs', 'boxes')} awaiting House Sparrow removal.` : ''}</p>
${out.length ? `<p class="hint">${out.map(t => esc(t.name)).join(' and ')} ${out.length > 1 ? "aren't" : "isn't"} counted in the VBS totals or charts on this page. The numbers are in the table at the bottom.</p>` : ''}
<section><h2>Young fledged by species</h2>${bars(KIND.map(([g, l]) => [l, sum(t => sp(t, 3, g))]), 'fledged')}${Object.keys(other).length ? `<p class="hint" style="margin-top:8px">Other birds nesting: ${Object.keys(other).sort().map(k => esc(k)).join(', ')}.</p>` : ''}</section>
${span.length ? `<section><h2>Young fledged by month</h2>${bars(span.map(m => [MON[m - 1], months[String(m).padStart(2, '0')] || 0]), 'fledged')}</section>` : ''}
${full && named.length > 1 ? `<section><h2>Young fledged by trail</h2>${bars(named.map(t => [t.name, sp(t, 3)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), 'fledged')}</section>` : ''}
${ys.length > 1 ? `<section><h2>Young fledged by year</h2>${bars([...ys].reverse().map(y => [y, fl(y)]), 'fledged')}</section>` : ''}
<section><h2>Bluebird season dates</h2><div class="scroll"><table><thead><tr><th>First egg</th><th>First hatch</th><th>First fledge</th><th>Last fledge</th></tr></thead><tbody><tr>${d.map((x, i) => `<td ${i ? '' : 'style="text-align:left"'}>${x ? short(x) : 'N/A'}</td>`).join('')}</tr></tbody></table></div></section>
<section><h2>Trail totals</h2><div class="scroll"><table><thead><tr><th>Trail</th><th>Boxes</th><th>Nests</th><th>Eggs</th><th>Hatched</th><th>Fledged</th></tr></thead><tbody>${[...T, ...out].sort((a, b) => !!a.skip - !!b.skip || !a.name - !b.name || a.name.localeCompare(b.name)).map(row).join('')}</tbody></table></div></section>
<p class="hint">Nests count once they are finished and had at least one egg, as on the VBS form. House Sparrows are left out, and unknown numbers count as 0.${src.at ? ` Updated ${new Date(src.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>${cErr ? `<p class="bad">${esc(cErr)}</p>` : ''}${demo ? '' : '<button data-act="countyload">Refresh</button>'}</main>`;
}
async function loadCounty() {
  /* A lead passcode shows every trail, so prefer one when this phone has both */
  const own = Object.entries(S.trails).filter(([id, t]) => id !== 'example' && t.conn), pick = own.find(([, t]) => ['lead', 'viewer'].includes(t.role)) || own[0]; if (!pick || cBusy) return;
  if (!navigator.onLine) { cErr = S.county ? 'No signal. These are the last numbers loaded.' : ''; return render(); }
  cBusy = true; cErr = ''; render();
  try { const j = await call(pick[1].conn, { action: 'county', trail: pick[0] }); S.county = { years: j.years, at: Date.now() }; save(); } catch (e) { cErr = e.message === 'Unknown request.' ? 'The Google script needs updating before the dashboard can load.' : "Couldn't load new numbers. Try again later."; }
  cBusy = false; if (view === 'county') render();
}
/* ---- after a check ---- */
let rating = null;
/* The check is already saved by now. Until FEEDBACK_MUST the screen comes back, even after closing the app, until it is answered. */
const asks = t => today() <= FEEDBACK_UNTIL && (isEx() || !!t.conn);
function owed() {
  const o = S.owe, t = o && S.trails[o.trail]; if (!o) return false;
  if (today() > FEEDBACK_MUST || !t || (o.trail !== 'example' && !t.conn) || !t.visits.some(v => v.id === o.visit && !v.deleted)) { delete S.owe; save(); return false; }
  return true;
}
function thanksView() {
  const t = T(), v = t.visits.find(x => x.id === openVisit), ask = asks(t), must = ask && owed(), low = rating === false;
  return (must ? `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">Check complete</h1></div></div>` : head('Check complete')) + `<main class="wrap stack"><p><b>Thank you${v && v.observer ? ', ' + esc(v.observer.split(' ')[0]) : ''}!</b> ${isEx() ? 'This was practice, so nothing is sent.' : t.conn ? `Your check is saved. A copy will be emailed to you${v && v.email ? ` at ${esc(v.email)}` : ''} and your trail lead${navigator.onLine ? '' : ' when you have signal'}.` : 'Your check is saved on this phone.'}</p>
${ask ? `<section class="panel"><h2>How was the app today?</h2><div class="pick" role="group" aria-label="How was the app today?"><button data-act="thumb" data-v="1" id="up" aria-pressed="${rating === true}"><span aria-hidden="true">👍</span> Good</button><button data-act="thumb" data-v="0" id="down" aria-pressed="${rating === false}"><span aria-hidden="true">👎</span> Not good</button></div>${field(low ? 'What went wrong, or what is your question?' : 'Comments or questions', `<textarea id="fb" maxlength="1500"${low ? ' required aria-required="true"' : ''}></textarea>`, low ? 'required' : 'optional')}<p class="hint">Goes to the person who manages the app, with your name and email so they can reply.</p><button class="go" data-act="sendfb">${must ? 'Send and finish' : 'Send feedback'}</button></section>` : ''}${must ? '' : `<button data-act="trail">${ask ? 'Skip and finish' : 'Finish'}</button>`}</main>`;
}
function sendFeedback() {
  const t = T(), text = $('#fb').value.trim(), v = t.visits.find(x => x.id === openVisit); if (rating === null) return toast('Choose thumbs up or thumbs down.');
  if (!rating && !text) { $('#fb').focus(); return toast('Please write a comment or question first.'); }
  delete S.owe; save();
  if (isEx() || !t.conn) { go('trail', 'replace'); return toast(isEx() ? 'Practice feedback done. Nothing was sent.' : "This trail isn't connected, so the feedback wasn't sent."); }
  (t.feedback = t.feedback || []).push({ id: uid(), up: rating, text, at: `${today()} ${clock()}`, who: v ? v.observer : S.who, email: (v && v.email) || S.email }); save(); go('trail', 'replace'); toast(navigator.onLine ? 'Thank you for the feedback.' : 'Thank you. It will send when you have signal.'); sync();
}
/* ---- past checks, report, setup ---- */
const visitsView = () => head('Past checks') + `<main class="wrap stack">${live(T()).length ? `<div class="list">${live(T()).reverse().map(v => `<button data-act="visit" data-id="${v.id}"><span>${short(v.date)}/${v.date.slice(0, 4)}<br><span class="hint">${esc(v.observer)}${v.dirty && T().conn ? ', waiting to send' : ''}</span></span><span class="hint">View</span></button>`).join('')}</div>` : '<p>No checks yet.</p>'}</main>`;
function visitView() {
  const all = live(T()), i = all.findIndex(v => v.id === openVisit), v = all[i]; if (!v) return visitsView();
  const nav = (x, l) => x ? `<button data-act="visit" data-id="${x.id}">${l}: ${short(x.date)}</button>` : '';
  return head(`Check on ${short(v.date)}/${v.date.slice(0, 4)}`) + `<main class="wrap stack"><p>Entered by ${esc(v.observer)}${v.time ? ` at ${esc(v.time)}` : ''}${(isLead() || isViewer()) && mailOk(v.email) ? `<br><a style="color:var(--act)" href="mailto:${esc(v.email)}">${esc(v.email)}</a>` : ''}</p>${v.imported ? `<p class="hint">Past record added from: ${esc(v.source)}. How nests ended is estimated.</p>` : ''}${v.comment ? `<p><b>Trail notes:</b> ${esc(v.comment)}</p>` : ''}${boxRows(v)}<div class="row">${nav(all[i - 1], 'Earlier')}${nav(all[i + 1], 'Later')}</div><div class="row">${isViewer() ? '' : `<button class="plain" data-act="edit" data-id="${v.id}">Correct a mistake in this check</button>`}${isLead() ? `<button class="plain bad" data-act="del" data-id="${v.id}">Delete</button>` : ''}</div></main>`;
}
function formView(t, ys) {
  const R = t.reported[year], n = (g, i) => (R[g] || [])[i], all = i => KIND.reduce((a, [g]) => a + (n(g, i) || 0), 0), gap = KIND.some(([g]) => R[g] && R[g].includes(null));
  return head('VBS annual report') + `<main class="wrap stack">${field('Season', `<select id="yr" data-year>${ys.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>`)}<p><b>Trail totals from the ${year} VBS form.</b> There are no weekly checks for this year, so results by box aren't known.</p>${tiles([['Nest attempts', all(0)], ['Eggs', all(1)], ['Hatched', all(2)], ['Fledged', all(3)]])}
<section><h2>Young fledged by species</h2>${KIND.some(([g]) => n(g, 3) != null) ? bars(KIND.filter(([g]) => n(g, 3) != null).map(([g, l]) => [l, n(g, 3)]), 'fledged') : '<p>Not known.</p>'}</section>
<section><h2>Nest attempts</h2><div class="scroll"><table><thead><tr><th>Species</th><th>Attempts</th><th>Eggs</th><th>Hatched</th><th>Fledged</th></tr></thead><tbody>${KIND.map(([g, l]) => `<tr><td>${l}</td>${[0, 1, 2, 3].map(i => `<td>${n(g, i) == null ? 'Unknown' : n(g, i)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${gap || KIND.some(([g]) => !R[g]) ? '<p class="hint">Unknown numbers count as 0 in the totals.</p>' : ''}</section></main>`;
}
/* ---- past records ---- */
/* Checks a past-records file before anything is saved. Throws a plain message for the lead when something is wrong. */
function readPast(text, t) {
  let list; try { list = [].concat(JSON.parse(text)); } catch (e) { throw new Error("That file isn't a past-records file."); }
  const no = m => { throw new Error(m); }, num = v => v == null || v === 'u' || Number.isInteger(v) && v >= 0 && v < 100, date = v => !v || validDate(v), str = v => v == null || typeof v === 'string' && v.length < 5000, has = (o, k) => k == null || k === '' || o.some(x => x[0] === k), all = (o, a) => a == null || Array.isArray(a) && a.every(k => k === 'none' || has(o, k));
  if (!list.length || list.some(p => !p || p.format !== 'nestbox-import-1')) no("That file isn't a past-records file.");
  const now = seasonOf(t), seen = {};
  for (const p of list) {
    const y = p.year; if (!Number.isInteger(y) || y < 2000 || y > 2099 || seen[y]) no('The file has a missing or repeated year.'); seen[y] = 1;
    if (!same(p.trail, S.cur) && !same(p.config && p.config.name, t.name)) no(`This file is for ${(p.config && p.config.name) || p.trail || 'another trail'}, not ${t.name}.`);
    if (y > now) no(`This file is for ${y}, but this trail's current season is ${now}.`);
    p.visits = p.visits || []; const boxes = (p.config && p.config.boxes) || []; if (!Array.isArray(p.visits) || !Array.isArray(boxes)) no(`The ${y} records can't be read.`);
    const ids = boxes.map(b => b && b.id); if (boxes.some(b => !b || !/^b\d+$/.test(b.id) || !str(b.name) || !String(b.name || '').trim() || [b.lat, b.lng].some(x => x != null && !isNum(x)) || !TRAITS.every(([k, , , o]) => [].concat(b[k] || []).every(v => has(o, v)))) || new Set(ids).size < ids.length || new Set(boxes.map(b => b.name.trim().toLowerCase())).size < ids.length) no(`A box in the ${y} records can't be read.`);
    for (const v of p.visits) {
      const bad = !v || !/^[\w.:-]{1,60}$/.test(v.id) || !validDate(v.date) || yearOf(v.date) !== y || !/^(\d\d:\d\d)?$/.test(v.time || '') || ![v.observer, v.comment, v.source].every(str) || !v.checks || typeof v.checks !== 'object' || Object.entries(v.checks).some(([b, c]) => !ids.includes(b) || !c || !STATUS.some(x => x[0] === c.status) || !has(SPECIES, c.species) || !has(AGES, c.age) || ![c.eggs, c.live, c.dead].every(num) || ![c.note, c.sname].every(str) || [c.prior, c.today].some(r => r && (!has(SPECIES, r.species) || !has(OUTCOMES, r.outcome) || ![r.eggs, r.hatched, r.fledged].every(num) || ![r.firstEgg, r.hatch, r.fledge].every(date) || ![r.firstEggHow, r.hatchHow, r.fledgeHow].every(h => !h || ['seen', 'est', 'unk'].includes(h)) || !all(DISRUPTORS, r.disr) || !all(EFFECTS, r.eff) || ![r.details, r.sname].every(str))));
      if (bad) no(`The check dated ${v && validDate(v.date) ? v.date : `in ${y}`} can't be read, so nothing was added.`);
    }
    const R = p.vbsReported; if (R != null && (typeof R !== 'object' || Object.entries(R).some(([g, a]) => !KIND.some(k => k[0] === g) || !Array.isArray(a) || a.length !== 4 || !a.every(n => n === null || Number.isInteger(n) && n >= 0 && n < 5000)))) no(`The ${y} VBS totals can't be read.`);
    if (!p.visits.length && !R) no(`There is nothing to add for ${y}.`);
  }
  return list.sort((a, b) => a.year - b.year);
}
/* Safe to repeat: the same check is replaced, and one that was corrected or deleted in the app is left alone. */
function planPast(list, t) {
  return list.map(p => {
    const o = { p, y: p.year, add: [], same: 0, kept: 0, clash: [] };
    for (const v of p.visits) { const x = t.visits.find(z => z.id === v.id); if (x && (x.deleted || x.edited || !x.imported)) o.kept++; else if (x) { o.same++; o.add.push(v); } else if (live(t).some(z => z.date === v.date && !z.imported)) o.clash.push(v.date); else o.add.push(v); }
    o.form = !!p.vbsReported && !p.visits.length && !live(t).some(v => yearOf(v.date) === p.year); return o;
  });
}
async function importPast(file) {
  const t = T(); if (!isLead(t) || isEx()) return; if (S.drafts[S.cur]) return toast('Finish or discard the unfinished check first.');
  let plan; const now = seasonOf(t); try { plan = planPast(readPast(await file.text(), t), t); } catch (e) { return ask("Couldn't use this file", e.message, 'OK'); }
  const work = plan.filter(o => o.add.length || o.form); if (!work.length) return ask('Nothing to add', 'Everything in this file is already here, or was corrected in the app.', 'OK');
  /* A trail that was only just created takes its boxes from the newest year in the file */
  const fresh = !t.visits.length && !Object.keys(t.seasons || {}).length && !t.reported && t.boxes.every((b, i) => b.name === String(i + 1) && !hasGeo(b) && !b.boxId && !TRAITS.some(([k]) => b[k])), newest = fresh ? work.filter(o => o.add.length).pop() : null;
  const line = o => `<li><b>${o.y}:</b> ${o.form ? 'yearly totals from the VBS form' : [o.add.length - o.same && plural(o.add.length - o.same, 'new check'), o.same && `${plural(o.same, 'check')} already added, to be refreshed`].filter(Boolean).join(', ')}${o.kept ? `. ${plural(o.kept, 'check')} corrected or deleted in the app will stay as is` : ''}${o.clash.length ? `. Left out because the app already has a check that day: ${o.clash.map(short).join(', ')}` : ''}${o.y === now && !newest ? '. This is the current season, so its boxes and settings stay the same' : ''}</li>`;
  const r = await choose(`Add past records to ${t.name}?`, `The ${now} season stays the current one. Nobody is emailed. Results are labelled as estimates.`, [['y', 'Add these records']], `<ul style="margin:0;padding-left:20px">${work.map(line).join('')}</ul>${newest ? `<p>The ${plural(newest.p.config.boxes.length, 'box').replace('boxs', 'boxes')} from ${newest.y} will become this trail's current boxes. You can change them afterward.</p>` : ''}`); if (!r) return;
  const before = JSON.stringify(t); t.season = now; t.seasons = t.seasons || {};
  for (const o of work) {
    if (o.form) { (t.reported = t.reported || {})[o.y] = o.p.vbsReported; continue; }
    /* Match locations by their number, so a box's history lines up from year to year */
    const own = o.y === now ? (newest ? [] : t.boxes) : ((t.seasons[o.y] || {}).boxes || []), known = [own, t.boxes, ...Object.values(t.seasons).map(s => s.boxes)].flat(), map = {}, used = own.map(b => b.id), list = own.slice(); let n = nextId(t);
    for (const b of o.p.config.boxes) {
      const hit = known.find(k => same(k.name, b.name)); map[b.id] = hit ? hit.id : 'b' + n++; if (used.includes(map[b.id])) continue;
      const x = { id: map[b.id], name: b.name.trim() }; for (const k of ['lat', 'lng', 'note', 'height', 'faces', ...TRAITS.map(z => z[0])]) if (b[k] != null) x[k] = b[k]; if (o.y === now && !newest) x.off = { date: `${o.y}-12-31`, why: 'Only in past records' }; list.push(x); used.push(x.id);
    }
    if (o.y === now) t.boxes = list; else if (!t.seasons[o.y] || list.length > own.length) t.seasons[o.y] = { ...(t.seasons[o.y] || {}), year: o.y, boxes: list, at: Date.now(), by: S.who, dirty: true };
    for (const v of o.add) {
      const i = t.visits.findIndex(x => x.id === v.id), old = t.visits[i], checks = {}; for (const [b, c] of Object.entries(v.checks)) { checks[map[b]] = JSON.parse(JSON.stringify(c)); for (const k of ['prior', 'today']) if (checks[map[b]][k]) Object.assign(checks[map[b]][k], { est: true, disr: c[k].disr || [], eff: c[k].eff || [], details: c[k].details || '' }); }
      const x = { id: v.id, date: v.date, time: v.time || '', observer: v.observer || 'Not recorded', comment: v.comment || '', checks, source: v.source || 'Past records', imported: true, updated: Math.max(+v.updated || 1, old ? (old.updated || 0) + 1 : 1), dirty: true };
      if (i < 0) t.visits.push(x); else t.visits[i] = x;
    }
  }
  if (newest && newest.y !== now) t.boxes = JSON.parse(JSON.stringify(t.seasons[newest.y].boxes));
  touchCfg(); if (!storeOk) { S.trails[S.cur] = JSON.parse(before); save(); render(); return toast('There is not enough space in this browser. Nothing was added.'); }
  render(); toast(t.conn ? 'Past records added. Sending them to the sheet.' : 'Past records added.'); sync();
}
function reportView() {
  const t = T(), ys = [...new Set([...live(t).map(v => +v.date.slice(0, 4)), ...Object.keys(t.reported || {}).map(Number), +today().slice(0, 4), seasonOf(t)])].sort().reverse(); if (!ys.includes(year)) year = ys.find(y => live(t).some(v => yearOf(v.date) === y)) || ys[0];
  if (formOnly(t, year)) return formView(t, ys);
  const s = season(yr(), year), all4 = i => Object.values(s.totals).reduce((a, x) => a + x[i], 0), G = [['BB', 'Bluebird'], ['C', 'Chickadee'], ['TS', 'Tree Swallow'], ['HW', 'House Wren'], ['O', 'Other native']], cols = ['First egg', 'First hatch', 'First fledge', 'Last fledge'], dis = [...DISRUPTORS, ...EFFECTS].map(([, l], i) => [l, s.rows.reduce((a, r) => a + [...r.disr, ...r.eff][i], 0)]).filter(x => x[1]);
  return head('VBS annual report') + `<main class="wrap stack">${field('Season', `<select id="yr" data-year>${ys.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>`)}
${tiles([['Boxes', s.rows.length], ['Nests', all4(0)], ['Eggs', all4(1)], ['Hatched', all4(2)], ['Fledged', all4(3)], ['Checks', s.visits.length]])}
${s.visits.some(v => v.imported) ? '<p class="hint">Some results this season are estimated from past records.</p>' : ''}
<section><h2>Young fledged by species</h2>${bars(KIND.map(([g, l]) => [l, s.totals[g][3]]), 'fledged')}</section>
<section><h2>Young fledged by box</h2>${bars(s.rows.map(r => ['Box ' + r.box.name, Object.values(r.act).reduce((a, x) => a + x[3], 0)]), 'fledged')}</section>
<section><h2>Nests with at least one egg</h2><div class="scroll"><table><thead><tr><th>Species</th><th>Nests</th><th>Eggs</th><th>Hatched</th><th>Fledged</th></tr></thead><tbody>${G.map(([g, l]) => `<tr><td>${l}</td>${s.totals[g].map(n => `<td>${n}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
<section><h2>Season dates</h2><div class="scroll"><table><thead><tr><th>Species</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${[['Bluebird', s.bb], [s.next === 'N/A' ? 'Next most common' : esc(s.next), s.nextDates]].map(([l, a]) => `<tr><td>${l}</td>${a.map(x => `<td>${validDate(x) ? short(x) : 'N/A'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
<section><h2>Disruptions and losses</h2><p>${dis.length ? dis.map(([l, n]) => `${l}: ${n}`).join('. ') + '.' : 'None recorded.'}</p></section>
${s.flags.length ? `<section class="err"><h3>Check before sending (${s.flags.length})</h3><ul>${s.flags.map(f => `<li>${esc(f)}</li>`).join('')}</ul></section>` : `<p style="color:var(--good)">${s.nests.length ? 'Nothing left to check.' : 'No nests recorded this season.'}</p>`}
<button class="go" data-act="vbs">Download the filled-in VBS trail form</button>${t.skipVbs ? '<p class="hint">This trail is kept out of the VBS county totals. The trail lead can change that in Trail setup.</p>' : '<button data-act="county">Copy the totals row for the county form</button>'}<button data-act="csv">Download all checks (CSV)</button></main>`;
}
function setupView() {
  const t = T(), I = t.info, f = (k, l, a = '') => field(l, `<input id="inf-${k}" data-info="${k}" value="${esc(I[k])}" ${a}>`), yn = (k, l) => field(l, `<select id="inf-${k}" data-info="${k}"><option></option>${['Yes', 'No'].map(o => `<option ${I[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`);
  return head('Trail setup') + `<main class="wrap stack"><section class="stack"><h2>Trail details for VBS</h2>${field('Trail name', `<input id="tname" data-tname value="${esc(t.name)}">`)}<div class="two">${f('county', 'County or city')}${f('address', 'Trail address')}${f('lead', 'Trail lead')}${f('email', 'Lead email', 'type="email"')}${f('phone', 'Lead phone', 'type="tel"')}${yn('vbs', 'VBS member?')}${yn('nabs', 'NABS member?')}</div>${field('Count this trail in the VBS county totals?', `<select id="skipvbs" data-skipvbs><option value="">Yes</option><option value="1" ${t.skipVbs ? 'selected' : ''}>No, keep it separate</option></select>`)}${field('Trail-wide notes', `<textarea id="inf-notes" data-info="notes">${esc(I.notes)}</textarea>`)}</section>
<section class="stack"><div class="row" style="justify-content:space-between"><h2>Boxes: ${seasonOf(t)} season</h2></div><div class="row">${[...priorYears(t).reverse(), seasonOf(t)].map(y => `<button data-act="prioryear" data-id="${y}"${y === seasonOf(t) ? ' aria-current="true" style="background:var(--act);border-color:var(--act);color:var(--on)"' : ''}>${y}</button>`).join('')}</div><div class="row"><button data-act="newseason">Create ${nextSeason(t)} season trail log</button></div><p class="hint">Tap a year to see its boxes and results. The highlighted year is the current season, and its boxes are listed below. A new season copies every active location and its box, and keeps this season as it is.</p><p class="hint">The location is a fixed spot on the trail, and its ID is the number monitors see. The box ID belongs to the box itself and moves with it.</p>${(t.clashes || []).length ? `<div class="err"><b>Box ID used twice</b><ul>${t.clashes.map(x => `<li>Box ID ${esc(x.box)} at location ${esc(x.here)} is also in use at ${esc(x.trail)}, location ${esc(x.there)}. A box can be in only one place.</li>`).join('')}</ul></div>` : ''}${field('Letters for box IDs', `<input id="tcode" data-code maxlength="3" autocapitalize="characters" autocomplete="off" style="max-width:110px;text-transform:uppercase" value="${esc(t.code)}" placeholder="ABC">`, 'three letters used only by this trail, such as ABC for ABC-001')}${t.boxes.some(b => !b.boxId && !idle(b)) && t.conn ? '<button data-act="assign">Give a box ID to every box without one</button>' : ''}${t.boxes.some(b => b.boxId) ? '<button data-act="labels">QR codes for boxes</button>' : ''}<details class="more"><summary>Paste a list of coordinates</summary><div class="panel">${field('One location per line', '<textarea id="glist" rows="6" placeholder="1-1: 38.12345, -77.12345"></textarea>')}<button class="go" data-act="pastegeo">Add these locations</button></div></details>${t.boxes.map((b, i) => `<details class="panel" ${openBox === b.id ? 'open' : ''} data-b="${b.id}"><summary><b>Box ${esc(b.name)}</b>${b.off ? ' <span class="bad">Location inactive</span>' : b.wait ? ' <span class="bad">Waiting for a box</span>' : b.boxId ? ` <span class="hint">Box ID ${esc(b.boxId)}</span>` : ''}</summary>${b.wait && !b.off ? `<p style="margin-top:16px">Its box was taken out of use on ${dated(b.wait.date)}${b.wait.why ? `: ${esc(b.wait.why)}` : ''}. Monitors won't be asked to check it until you save a box ID here.</p>` : ''}${b.off ? `<div class="stack" style="margin-top:16px"><p>Inactive since ${dated(b.off.date)}${b.off.why ? `: ${esc(b.off.why)}` : ''}. It stays in the ${seasonOf(t)} records and won't be copied to the next season.</p><button data-act="reactivate" data-id="${b.id}">Make this location active again</button></div>` : ''}<div class="stack" style="margin-top:16px">${field('Location ID', `<input id="bn-${b.id}" data-bname="${b.id}" value="${esc(b.name)}">`, 'the number monitors see')}${field('Coordinates', `<input id="bg-${b.id}" data-bgeo="${b.id}" autocomplete="off" placeholder="38.12345, -77.12345" value="${hasGeo(b) ? `${b.lat}, ${b.lng}` : ''}">`, 'latitude, longitude')}${field('Box ID', `<div class="row" style="flex-wrap:nowrap"><input id="bb-${b.id}" value="${esc(b.boxId)}" maxlength="30" autocomplete="off"><button style="flex:none" data-act="setbox" data-id="${b.id}">Save</button></div>`, 'the number on the box itself')}${b.boxId ? field('In place since', `<input id="bf-${b.id}" data-bfrom="${b.id}" type="date" value="${esc(b.boxFrom)}">`, 'leave blank if unknown') : ''}${boxStory(b, true)}${TRAITS.map(([k, l, m, o]) => field(l, `<div class="chips">${o.map(([v, x]) => `<button id="tr-${b.id}-${k}-${v}" data-trait="${k}" data-v="${v}" data-b="${b.id}" aria-pressed="${[].concat(b[k] || []).includes(v)}">${esc(x)}</button>`).join('')}</div>`)).join('')}<div class="two">${field('Height above ground (feet)', `<input id="bh-${b.id}" data-bheight="${b.id}" type="number" inputmode="decimal" min="0" max="60" step="0.5" value="${esc(b.height)}">`, 'NestWatch only')}${field('Entrance faces', `<select id="be-${b.id}" data-bfaces="${b.id}"><option></option>${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map(o => `<option ${b.faces === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`, 'NestWatch only')}</div>${field('Comments for VBS', `<textarea id="bx-${b.id}" data-bnote="${b.id}">${esc(b.note)}</textarea>`, 'needed for any "Other"; include repairs')}<div class="row">${t.boxes.length > 1 ? `<button data-act="copybox" data-id="${b.id}">Copy these answers to every box</button>` : ''}<button class="plain bad" data-act="rmbox" data-id="${b.id}">Remove location</button></div></div></details>`).join('')}${t.boxes.length < 30 ? '<button data-act="addbox">Add a location</button>' : ''}${spare(t).length ? `<div><h3>Boxes not in use</h3><p class="hint">To use one again, enter its ID at a location.</p><div class="list">${spare(t).map(p => `<div style="display:block"><b>${esc(p.box)}</b><br><span class="hint">Last at location ${esc(p.at)}, until ${dated(p.to)}${p.why ? `. ${esc(p.why)}` : ''}</span></div>`).join('')}</div></div>` : ''}</section>
${isEx() ? '<p class="hint">Practice only. "Start over" on the trail page undoes any changes.</p>' : `<section class="stack"><h2>Shared Google Sheet</h2>${hosted ? '<p class="hint">This preview can\'t reach a Google Sheet. Host the app on your site to connect it.</p>' : `<p class="hint">Connect a sheet so every monitor sees the same record.</p>${field('Web app address', `<input id="cu" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(t.conn && t.conn.url)}">`)}${field('Lead passcode', `<input id="ck" type="password" autocomplete="off" placeholder="${t.conn ? 'Saved. Enter it again only to change it' : ''}">`)}${S.who ? '' : field('Your full name', '<input id="cn" autocomplete="name" maxlength="60">', 'recorded in the access log')}${mailOk(S.email) ? '' : field('Your email', '<input id="cm" type="email" autocomplete="email">')}<button class="go" data-act="connect">${t.conn ? 'Reconnect' : 'Connect'}</button>${t.conn ? '<button data-act="invite">Copy the link for monitors</button><p class="hint">Monitors can add and correct checks with this link. It opens only this trail. They can\'t delete checks or change the trail setup.</p><button class="plain bad" style="justify-self:start" data-act="newlink">Turn off the old link and make a new one</button><p class="hint">Problem reports and copies of checks are emailed using the Contacts tab of the sheet.</p>' : ''}`}</section>
<section class="stack"><h2>Past years</h2><p class="hint">Add checks or yearly VBS totals from before this app, from a file prepared for this trail. You'll see a summary before anything is saved.</p><button style="justify-self:start" data-act="past">Add past records</button><input id="pastfile" type="file" accept=".json,application/json" hidden></section>
<section class="stack"><h2>Backup</h2><div class="row"><button data-act="backup">Download backup</button><button data-act="restore">Restore a backup</button><input id="file" type="file" accept=".json,application/json" hidden></div>${t.conn ? '' : '<button class="plain bad" style="justify-self:start" data-act="rmtrail">Remove this trail from this phone</button>'}</section>${t.conn ? `<section class="stack"><h2>Remove this trail</h2>${t.all ? '<p class="hint">Takes it out of the app for everyone. Its records stay in the Google Sheet, and you can bring it back from the home page.</p><button class="bad" style="justify-self:start" data-act="rmall">Remove this trail from the app</button>' : '<p class="hint">Only the app manager or the regional lead can remove a trail from the app.</p>'}</section>` : ''}`}</main>`;
}
let typed = null, typedMail = null;
const DESIGNER = 'Kayla Hinrichs';
const FIELDS = [
  ['Date, time, monitor and email', 'Puts checks in order and gives trail leads a way to ask about an entry.'],
  ["What's in the box", 'One required answer per box, so a blank never has to be interpreted later. It also decides which questions appear next.'],
  ['Species', 'VBS totals nests separately for bluebirds, chickadees, Tree Swallows, House Wrens and other birds. House Sparrows are not monitored, so the app gives removal steps instead.'],
  ['Eggs, live young and dead young', 'VBS asks for eggs, hatched and fledged. Weekly counts are the evidence for those totals.'],
  ['Age of young', 'Helps estimate hatch and fledge dates, and warns monitors to leave the box closed when young could jump too early.'],
  ['How nesting activity ended', 'The final egg, hatched and fledged numbers are asked for while the monitor still remembers, instead of being worked out at the end of the year.'],
  ['First egg, hatch and fledge dates', 'VBS asks for season dates. Each one is marked seen, estimated or unknown, so a guess is never mistaken for an observation.'],
  ['Disruptions and losses', "Uses VBS's own categories, such as snakes, ants, House Sparrows and missing eggs."],
  ['Box details', 'Construction, mounting, predator guards and habitat. VBS asks every year, but they rarely change, so the trail lead enters them once.'],
  ['Notes', 'For anything the next monitor should know. Always optional.']
];
const infoView = () => `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">App info and privacy</h1></div></div><main class="wrap stack">
<section class="stack" style="gap:8px"><h2>About this app</h2><p>${APP} records weekly nest box checks and uses them to fill in the Virginia Bluebird Society (VBS) trail report.</p><p><b>Designed by ${esc(DESIGNER)}.</b></p><p>Pilot version. It has not yet been adopted by ARMN, and it is not a VBS product.</p></section>
<section class="stack" style="gap:8px"><h2>Built with AI assistance</h2><p>${esc(DESIGNER)} set the requirements and directed the design. The code was written with Claude, an AI assistant made by Anthropic, and tested against one trail's 2026 records.</p><p>The app itself does not use AI. Your checks are not sent to an AI service, and the totals are ordinary arithmetic that a trail lead reviews.</p></section>
<section class="stack" style="gap:8px"><h2>What's collected</h2><p><b>What you enter:</b> your name and email, the date and time, and your answers for each box.</p><p><b>After each new check:</b> a copy is emailed to you and your trail lead.</p><p><b>If you send feedback about the app:</b> your rating, comments, name and email go to the person who manages the app.</p><p><b>If you report a problem with a box:</b> your name, email and message are emailed to the leads responsible for that trail and its boxes, and kept in the shared sheet.</p><p><b>When you connect to the shared records:</b> your name, the kind of device and browser, a random device ID, which trails you open, when you first and last connected, and how many times. Wrong passcode attempts are recorded too.</p><p><b>Why:</b> your email lets a trail lead ask you about an entry. The connection record lets them notice if someone who isn't a monitor is using the app.</p><p><b>QR codes on boxes:</b> a code holds only the app's address and the box ID. Location, trail and lead show only on phones that joined the trail.</p><p><b>Who can see totals:</b> everyone with a monitor link can see season totals for all trails together, with no names or locations.</p><p><b>Who can see details:</b> monitors with the trail link can see past checks and the names on them. Trail leads and the regional lead can also see email addresses, for every trail. Only people who can open the sheet can see the connection record.</p><p><b>Where it's kept:</b> in a Google Sheet managed by the trail lead, and on your own device. Google, and GitHub, which hosts the app, may keep their own technical logs.</p><p><b>Not collected by this app:</b> your location, contacts, photos or other activity on your device. The map background comes from OpenStreetMap, which can see which area is being viewed but not your name or any checks. The Example Trail stays on your device and is never sent.</p></section>
<section class="stack" style="gap:8px"><h2>Why these questions</h2><p>The starting point was the VBS Trail Annual Summary form, version 2025-8. Each number VBS needs was traced back to what a monitor would have to notice at the box. Those questions were then compared with ARMN's weekly form and one trail's 2026 entries.</p><p>That review found the weekly form captured what was seen each visit, but never asked how a nest ended. This app adds that question, and shows only the questions that fit what's in the box.</p><div class="list">${FIELDS.map(([a, b]) => `<div style="display:block"><b>${esc(a)}</b><br>${esc(b)}</div>`).join('')}</div></section>
<p>Questions about the app or your information? Ask your trail lead.</p><button class="go" data-act="back">Back</button></main>`;
const nameView = () => `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">${S.who && mailOk(S.email) ? 'Change your name or email' : 'Who is monitoring?'}</h1></div></div><main class="wrap stack">${field('Your full name', `<input id="wn" autocomplete="name" maxlength="60" value="${esc(typed ?? (S.who || S.me))}">`)}${field('Your email', `<input id="we" type="email" inputmode="email" autocomplete="email" autocapitalize="off" maxlength="120" value="${esc(typedMail ?? (S.email || S.mail))}">`, 'only trail leads see it, in case they have a question')}<button class="go" data-act="named">Continue</button><button class="plain" style="justify-self:start" data-act="info">App info and privacy</button></main>`;
const leadView = () => head('Trail lead sign-in') + `<main class="wrap stack"><p>For the person who manages this trail. Monitors don't need this.</p>${field('Lead passcode', '<input id="lk" type="password" autocomplete="off">')}<button class="go" data-act="signin">Sign in</button></main>`;

const views = { home, trail: trailView, box: boxView, check: checkView, visits: visitsView, visit: visitView, report: reportView, map: mapView, prior: priorView, thanks: thanksView, county: countyView, scan: scanView, labels: labelsView, setup: setupView, lead: leadView, name: nameView, info: infoView };
let drawn = '';
function render(focus) {
  const id = document.activeElement && document.activeElement.id, y = scrollY, px = $('.pager') && $('.pager').scrollLeft;
  if (!['info', 'scan'].includes(view) && owed()) { S.cur = S.owe.trail; openVisit = S.owe.visit; view = 'thanks'; }
  if (!['home', 'county', 'scan', 'name', 'info'].includes(view) && !T()) view = 'home'; if (view === 'check' && !D()) view = 'trail'; if (['setup', 'labels'].includes(view) && !isLead()) view = 'trail';
  if (needName() && !['info', 'scan'].includes(view)) { document.body.classList.remove('ex'); if ($('#wn')) { typed = $('#wn').value; typedMail = $('#we').value; } app.innerHTML = nameView(); return; }
  document.body.classList.toggle('ex', !['home', 'county', 'scan'].includes(view) && isEx());
  /* Redrawing the same screen keeps half-typed text and opened sections */
  const same = drawn === view + S.cur, kept = same ? ['jl', 'nt', 'nn', 'cu', 'ck', 'cn', 'cm', 'lk', 'glist', 'fb', 'fid'].map(k => [k, document.getElementById(k)]).filter(x => x[1]).map(([k, e]) => [k, e.value]) : [], open = same ? [...app.querySelectorAll('details.more')].filter(d => d.open).map(d => d.firstElementChild.textContent) : [];
  app.innerHTML = views[view](); drawn = view + S.cur;
  if (T() && view !== 'home') drawMap(); else if (mp) { mp.map.remove(); mp = null; }
  kept.forEach(([k, v]) => { const e = document.getElementById(k); if (e) e.value = v; }); app.querySelectorAll('details.more').forEach(d => { if (open.includes(d.firstElementChild.textContent)) d.open = true; });
  scrollTo(0, y); if (px) $('.pager') && ($('.pager').scrollLeft = px);
  const el = focus ? $(focus) : id && document.getElementById(id); if (el) { el.focus({ preventScroll: !focus }); if (focus) el.scrollIntoView({ block: 'center' }); }
}
const mark = way => { try { history[way + 'State']({ view, openVisit, openBox, openYear, cur: S.cur, i: D() && D().i }, ''); } catch (e) {} };
const go = (v, way = 'push') => { view = v; tries = false; mark(way); render(); scrollTo(0, 0); const h = $('h1'); if (h) h.focus({ preventScroll: true }); };
/* Leaving a check keeps it, unless nothing was entered or changed */
function pause() {
  const d = D(); if (view !== 'check' || !d) return;
  const was = d.editing && (S.trails[d.trail].visits.find(v => v.id === d.id)), same = was ? JSON.stringify(was.checks) === JSON.stringify(d.checks) && was.date === d.date : !Object.keys(d.checks).length;
  if (same) delete S.drafts[S.cur]; else toast('Check kept. You can continue it from the trail page.'); save();
}

/* ---- files ---- */
async function give(name, blob) {
  if (hosted) { try { const d = await window.claude.use('downloads'); if (!d) return toast('Downloads are not available in this preview.'); await d.save({ filename: name, data: blob }); } catch (e) { toast('Download cancelled.'); } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
}
const copy = async (t, done) => { try { await navigator.clipboard.writeText(t); toast(done); } catch (e) { const d = $('#dlg'); d.innerHTML = `<div class="stack"><h2>Copy this text</h2><textarea readonly rows="6">${esc(t)}</textarea><button class="go">Done</button></div>`; d.querySelector('button').onclick = () => d.close(); d.onclick = null; d.showModal(); d.querySelector('textarea').select(); } };
function csv(t) {
  const q = v => { let s = Array.isArray(v) ? v.join('; ') : String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const R = ['species', 'outcome', 'eggs', 'hatched', 'fledged', 'firstEgg', 'firstEggHow', 'hatch', 'hatchHow', 'fledge', 'fledgeHow', 'disr', 'eff', 'details'];
  const rows = [['date', 'time', 'observer', 'observer_email', 'box', 'status', 'species', 'eggs', 'live_young', 'dead_young', 'age', 'notes', 'trail_notes', 'source', ...R.map(k => 'ended_nest_' + k)]];
  for (const v of live(t)) for (const b of boxesIn(t, yearOf(v.date))) { const c = v.checks[b.id]; if (!c) continue; const res = [c.prior, c.today].filter(Boolean); (res.length ? res : [{}]).forEach(r => rows.push([v.date, v.time, v.observer, v.email, b.name, c.hs ? said(c) : lab(STATUS, c.status), c.species ? spName(c) : '', c.eggs, c.live, c.dead, lab(AGES, c.age), c.note, v.comment, v.imported ? 'Past record, results estimated' : '', ...R.map(k => k === 'species' && r.species ? spName(r) : r[k])])); }
  return rows.map(r => r.map(q).join(',')).join('\r\n');
}
const yr = () => ({ ...T(), boxes: boxesIn(T(), year) });
const fileBase = () => idFor(T().name) + '-' + year;
const touchCfg = () => { const t = T(); t.cfgAt = Date.now(); t.cfgDirty = true; save(); };
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));

const acts = {
  home: () => { pause(); go('home'); sync(); }, trail: () => { pause(); go('trail'); }, discard: async () => { if (await ask('Discard this check?', 'What was entered will be lost.', 'Discard')) { delete S.drafts[S.cur]; save(); render(); } }, visits: () => go('visits'), report: () => go('report'), setup: () => { if (!isLead()) return go('lead'); openBox = null; go('setup'); }, lead: () => go('lead'),
  signin: async () => { const t = T(), key = $('#lk').value.trim(); if (!key) return toast('Enter the lead passcode.'); try { const j = await call({ url: t.conn.url, key }, { action: 'ping', trail: S.cur }); if (j.role !== 'lead') return toast('That is the monitor passcode, not the lead passcode.'); learn(j.trails, { url: t.conn.url, key }); save(); if (isLead(t)) go('trail'); else { go('home'); toast('Signed in. Open your own trail here.'); } sync(isLead(t)); } catch (e) { toast(e.name === 'TypeError' || e.name === 'SyntaxError' ? "Couldn't reach the shared sheet." : e.message); } },
  visit: e => { openVisit = e.dataset.id; go('visit'); }, box: e => { openBox = e.dataset.id; go('box'); }, sync: () => sync(true),
  example: () => { S.cur = 'example'; year = null; if (!T()) loadExample(); save(); go('trail'); },
  example0: () => { loadExample(); save(); go('trail', 'replace'); }, example1: () => { loadExample(true); save(); go('trail', 'replace'); }, example0r: async () => { if (await ask('Start the example over?', 'Practice checks and setup changes on this phone will be cleared.', 'Start over')) acts.example0(); }, use: e => { year = null; S.cur = e.dataset.id; msg = ''; save(); go('trail'); sync(); },
  rename: () => { typed = typedMail = null; go('name'); }, info: () => { const w = $('#wn'); typed = w ? w.value : null; typedMail = w ? $('#we').value : null; go('info'); }, back: () => history.back(), named: () => { const n = $('#wn').value.trim().replace(/\s+/g, ' '); const em = $('#we').value.trim(); if (n.length < 2) return toast('Enter your name.'); if (!mailOk(em)) return toast('Enter your email address, such as name@example.com.'); const first = needName(); if (!S.mail || S.mail === S.email) S.mail = em; S.email = em; if (!S.me || S.me === S.who) S.me = n; S.who = n; typed = typedMail = null; save(); go(first && T() ? (view === 'setup' ? 'setup' : 'trail') : 'home', 'replace'); sync(); },
  offline: () => { prepareOffline(); render(); },
  join: () => { const h = $('#jl').value.trim().split('#join=')[1]; if (!h) return toast('Paste the whole link, including the part after #join.'); location.hash = '#join=' + h; },
  create: () => { const n = $('#nt').value.trim(), k = Math.min(30, Math.max(1, +$('#nn').value || 1)), id = idFor(n); if (!n) return toast('Enter a trail name.'); if (id === 'example') return toast('That name is kept for practice. Choose another.'); if (S.trails[id] && !hidden(id)) return toast('That trail is already on this phone.'); if ((S.removed || []).some(x => x.id === id) || hidden(id)) return toast('A removed trail has that name. Bring it back from the home page, or use a different name.'); const lead = Object.values(S.trails).find(t => t.conn && t.role === 'lead' && t.all); S.trails[id] = newTrail(n, k); if (lead) { S.trails[id].conn = { ...lead.conn }; S.trails[id].role = 'lead'; } S.cur = id; touchCfg(); openBox = 'b1'; go('setup'); sync(); },
  start: async () => { if (!T().boxes.length) return toast('Still loading this trail. Connect to the internet, then press Send and refresh.'); start(); },
  prev: () => { const d = D(), n = bx().length; if (d.i < 0 || (d.editing && d.i >= n)) { pause(); return go('trail'); } d.i = d.i >= n ? -1 : n; save(); go('check'); },
  next, goto: e => open(+e.dataset.i), finish,
  rest: async () => { const d = D(), left = bx().filter(b => !(d.checks[b.id] || {}).status); if (!await ask('Mark the rest as not checked?', `This marks ${plural(left.length, 'box').replace('boxs', 'boxes')} as "Not checked" for this visit.`, 'Mark not checked')) return; left.forEach(b => d.checks[b.id] = { status: 'skip', done: true }); save(); render(); },
  problem, findbox: () => findBox($('#fid').value), labels: () => go('labels'), print: () => window.print(), allTrails: () => { demo = false; go('county'); loadCounty(); }, countydemo: () => { demo = true; cYear = null; go('county'); }, countyload: () => loadCounty(), sendfb: sendFeedback, thumb: e => { rating = e.dataset.v === '1'; render(); }, setbox: setBox, boxgone: boxGone, locoff: locOff, newseason: newSeason, prioryear: e => { openYear = +e.dataset.id; if (formOnly(T(), openYear)) { year = openYear; return go('report'); } go('prior'); }, yearreport: () => { year = openYear; go('report'); },
  reactivate: e => { const b = T().boxes.find(x => x.id === e.dataset.id); delete b.off; if ((b.past || []).length && !b.boxId) b.wait = { date: today(), why: 'Location active again' }; openBox = b.id; touchCfg(); render(); toast(b.wait ? 'Active again. Save a box ID to start checking it.' : 'Active again.'); }, fix, pastegeo: pasteGeo, map: () => go('map'),
  assign: async () => { const t = T(); if (!navigator.onLine) return toast('Connect to the internet first.'); if (!/^[A-Z]{3}$/.test(t.code || '')) { toast('Enter three letters for box IDs first.'); return $('#tcode').focus(); } if (!await ask('Assign box IDs?', `${plural(t.boxes.filter(b => !b.boxId && !idle(b)).length, 'box').replace('boxs', 'boxes')} will get ${t.code}-001 or the next unused number.`, 'Assign')) return; await sync(); t.assign = true; await sync(); const why = t.codeError, left = t.assign || t.boxes.some(b => !b.boxId && !idle(b)); delete t.assign; save(); render(); toast(why || (left ? "Couldn't assign them. Check the connection and try again." : 'Box IDs assigned.')); },
  newlink: async () => { if (!await ask('Make a new monitor link?', 'The old link stops working right away. You will need to send every monitor on this trail the new one.', 'Make a new link')) return; if (!navigator.onLine) return toast('Connect to the internet first.'); T().newLink = true; await sync(); save(); toast(T().newLink ? "Couldn't reach the sheet. The link will change when it reconnects." : 'The old link is off. Copy the new one and send it to your monitors.'); },
  newnest: () => { set('same', false); save(); render(); }, ended: () => { const c = D().checks[bx()[D().i].id], pr = c.same === false ? null : prior(bx()[D().i].id); c.done = false; c.today = suggest({ checks: [...(pr ? pr.checks : []), { ...c, date: D().date }] }, D().date); if (!c.today.species || c.today.species === 'US' && !c.species) c.today.species = c.species || 'US'; save(); render(); },
  untoday: () => { delete D().checks[bx()[D().i].id].today; save(); render(); },
  edit: async e => { if (D() && !D().editing && !await ask('Unfinished check', 'Opening this check discards the unfinished one.', 'Discard and open')) return; start(T().visits.find(v => v.id === e.dataset.id)); },
  del: async e => { const v = T().visits.find(x => x.id === e.dataset.id); if (!await ask('Delete this check?', `${v.date}, ${v.observer}. This removes it for every monitor.`, 'Delete')) return; v.deleted = true; v.updated = Date.now(); v.dirty = true; save(); go('visits'); sync(); },
  vbs: () => { try { give(`${isEx() ? 'EXAMPLE ' : ''}VBS Trail Annual Summary ${fileBase()}.xlsx`, vbsWorkbook(yr(), season(yr(), year))); } catch (e) { toast(e.message); } },
  county: () => copy(countyRow(yr(), season(yr(), year)), 'Copied. Paste into column A of the county form.'), csv: () => give(`nest-checks-${fileBase()}.csv`, new Blob(['\ufeff' + csv(T())], { type: 'text/csv' })),
  addbox: () => { const t = T(), n = nextId(t); t.boxes.push({ id: 'b' + n, name: String(n) }); openBox = 'b' + n; touchCfg(); render(); },
  rmbox: async e => { const t = T(), b = t.boxes.find(x => x.id === e.dataset.id); if (t.boxes.length < 2) return toast('A trail needs at least one box.'); if ((b.past || []).length || inSeason(t).some(v => v.checks[b.id])) return toast('This location has records this season. Make it inactive instead, so they are kept.'); if (!await ask(`Remove location ${b.name}?`, 'For a location added by mistake. Earlier seasons keep it.', 'Remove')) return; t.boxes = t.boxes.filter(x => x !== b); delete S.drafts[S.cur]; touchCfg(); render(); },
  copybox: e => { const t = T(), b = t.boxes.find(x => x.id === e.dataset.id); t.boxes.forEach(x => TRAITS.forEach(([k]) => { if (b[k]) x[k] = JSON.parse(JSON.stringify(b[k])); })); touchCfg(); render(); toast('Copied to every box.'); },
  connect: async () => { const t = T(), url = $('#cu').value.trim(), key = $('#ck').value.trim() || (t.conn ? t.conn.key : ''); if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) return toast('The address should start with https://script.google.com and end in /exec.'); if (!key) return toast('Enter the lead passcode set in the script.'); if (!S.who) { const n = $('#cn').value.trim(); if (n.length < 2) return toast('Enter your name.'); S.who = n; S.me = S.me || n; } if (!mailOk(S.email)) { const em = $('#cm').value.trim(); if (!mailOk(em)) return toast('Enter your email address, such as name@example.com.'); S.email = em; S.mail = S.mail || em; } toast('Connecting...'); try { const j = await call({ url, key }, { action: 'sync', trail: S.cur, visits: [], config: null }); if (j.role === 'monitor') return toast('That is the monitor passcode. Enter the lead passcode here.'); if (j.role === 'viewer') return toast('That passcode belongs to a different trail. Ask the regional lead to set this one up.'); if (j.config && !(t.conn && t.cfgDirty)) { Object.assign(t, j.config); delete t.cfgDirty; } t.conn = { url, key, mkey: j.monitorKey }; t.role = 'lead'; $('#ck').value = ''; t.visits.forEach(v => v.dirty = true); save(); await sync(true); render(); } catch (e) { toast(e.name === 'TypeError' || e.name === 'SyntaxError' ? "Couldn't connect. Check that access is set to Anyone." : e.message); } },
  invite: () => { const c = T().conn; if (!c.mkey) return toast('Go to Home, wait a moment, then try again.'); copy(location.href.split('#')[0] + '#join=' + b64(JSON.stringify({ id: S.cur, name: T().name, url: c.url, key: c.mkey })), 'Monitor link copied.'); },
  backup: () => { const { conn, role, ...t } = T(); give(`${idFor(t.name)}-backup.json`, new Blob([JSON.stringify(t)], { type: 'application/json' })); }, restore: () => $('#file').click(), past: () => $('#pastfile').click(),
  rmall: async () => {
    const id = S.cur, t = T(); if (!navigator.onLine) return toast('Connect to the internet first.'); if (S.drafts[id]) return toast('Finish or discard the unfinished check first.');
    if (!await ask(`Remove ${t.name} from the app?`, `It has ${plural(t.boxes.length, 'box').replace('boxs', 'boxes')} and ${plural(live(t).length, 'check')}. It will disappear for everyone, and its monitor link will stop working. The all-trails dashboard will leave it out for every year. Its records stay in the Google Sheet, and you can bring it back.`, 'Remove from the app')) return;
    const conn = { ...t.conn }; await sync(); if (!S.trails[id]) return; if (t.visits.some(v => v.dirty) || t.cfgDirty) return toast("Some changes haven't reached the sheet yet. Try again in a moment.");
    try { const j = await call(conn, { action: 'remove', trail: id, target: id, on: true }); S.removed = j.removed; S.admin = conn; S.county = null; delete S.trails[id]; S.cur = null; save(); go('home', 'replace'); toast(`${t.name} was removed from the app.`); }
    catch (e) { toast(e.message === 'Unknown request.' ? 'The Google script needs updating before a trail can be removed.' : "Couldn't remove it. Check the connection and try again."); }
  },
  bringback: async e => {
    const id = e.dataset.id, x = (S.removed || []).find(r => r.id === id); if (!x || !navigator.onLine) return toast('Connect to the internet first.');
    if (!await ask(`Bring back ${x.name}?`, 'It returns for everyone, with its boxes, checks and history. Its last monitor link works again.', 'Bring it back')) return;
    try { const j = await call(S.admin, { action: 'remove', trail: id, target: id, on: false }); S.removed = j.removed; S.county = null; if (!S.trails[id]) S.trails[id] = { ...newTrail(x.name, 0), conn: { ...S.admin }, role: 'lead', all: true }; delete S.trails[id].gone; save(); render(); toast(`${x.name} is back.`); sync(); } catch (_) { toast("Couldn't bring it back. Check the connection and try again."); }
  },
  rmtrail: async () => { const t = T(), n = t.visits.filter(v => v.dirty).length; if (!await ask('Remove this trail?', t.conn && !n ? 'It stays in the shared sheet and can be opened again from Home.' : 'Checks that are only on this phone will be deleted. Download a backup first.', 'Remove')) return; delete S.trails[S.cur]; delete S.drafts[S.cur]; S.cur = null; save(); go('home', 'replace'); }
};
app.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.act) return acts[b.dataset.act](b);
  if (b.dataset.set) { const v = JSON.parse(b.dataset.val); set(b.dataset.set, v, 'multi' in b.dataset); save(); render(); const hp = $('#hsp'); if (hp && ['species', 'today.species', 'status', 'same'].includes(b.dataset.set)) { hp.scrollIntoView({ block: 'start' }); scrollBy(0, -70); } return; }
  if (b.dataset.trait) { const x = T().boxes.find(y => y.id === b.dataset.b), k = b.dataset.trait, v = b.dataset.v; openBox = x.id; if (k === 'ctrl') { const a = x[k] || []; x[k] = a.includes(v) ? a.filter(z => z !== v) : [...a, v]; } else x[k] = x[k] === v ? '' : v; touchCfg(); render(); }
});
app.addEventListener('input', e => {
  const x = e.target.dataset, v = e.target.value, box = id => T().boxes.find(b => b.id === id);
  if (x.in) set(x.in, v); else if (x.info) { T().info[x.info] = v; touchCfg(); } else if ('tname' in x && v.trim()) { T().name = v; touchCfg(); } else if (x.bname && v.trim()) { box(x.bname).name = v.trim(); touchCfg(); } else if ('code' in x) { T().code = v.trim().toUpperCase(); touchCfg(); } else if (x.bgeo) { const g = readGeo(v), b = box(x.bgeo); if (g || !v.trim()) { b.lat = g ? g.lat : null; b.lng = g ? g.lng : null; touchCfg(); } } else if (x.bheight) { box(x.bheight).height = v ? +v : ''; touchCfg(); } else if (x.bfaces) { box(x.bfaces).faces = v; touchCfg(); } else if (x.bfrom) { box(x.bfrom).boxFrom = v; touchCfg(); } else if (x.bnote) { box(x.bnote).note = v; touchCfg(); }
  save();
});
app.addEventListener('change', async e => {
  const x = e.target.dataset;
  if (x.ok) { const c = D().checks[bx()[D().i].id]; c.ok = (c.ok || []).filter(w => w !== x.ok); if (e.target.checked) c.ok.push(x.ok); save(); }
  if (x.bgeo && e.target.value.trim() && !readGeo(e.target.value)) toast('Use latitude, then longitude, such as 38.12345, -77.12345.');
  if ('skipvbs' in x) { T().skipVbs = !!e.target.value; touchCfg(); toast(T().skipVbs ? 'Left out of the VBS county totals.' : 'Counted in the VBS county totals.'); }
  if ('cyear' in x) { cYear = e.target.value; render(); }
  if ('year' in x) { year = +e.target.value; render(); }
  if (e.target.id === 'pastfile' && e.target.files[0]) { const f = e.target.files[0]; await importPast(f); e.target.value = ''; }
  if (e.target.id === 'file' && e.target.files[0]) { try { const t = JSON.parse(await e.target.files[0].text()); if (!t.name || !Array.isArray(t.boxes) || !Array.isArray(t.visits)) throw 0; const id = idFor(t.name), old = S.trails[id]; if (old && !await ask('Replace this trail?', `${t.name} is already on this phone. The backup replaces it here.`, 'Replace')) return; t.visits.forEach(v => { v.dirty = true; v.updated = Date.now(); }); S.trails[id] = { ...newTrail(t.name, 1), ...t, conn: old ? old.conn : null, role: old && old.role }; S.cur = id; save(); go('trail'); toast('Backup restored.'); sync(); } catch (_) { toast("That file isn't a nest box backup."); } e.target.value = ''; }
});

/* ---- saving the app itself for use without signal ---- */
async function prepareOffline() {
  const say = (ok, text, code = '') => { offline = { ok, text, code }; if (view === 'home') render(); };
  offline = { ok: null, text: 'Getting ready to work without cell service. Keep the app open.', code: '' };
  const iPhone = navigator.standalone !== undefined, icon = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!('serviceWorker' in navigator)) return say(false, iPhone ? 'This browser can\'t save the app. Open the page in Safari, not inside Mail, Messages or another app, and turn off Private Browsing.' : 'This browser can\'t save the app. Open the page in Chrome, not inside another app, and turn off Incognito.', 'no-sw');
  try {
    const had = navigator.serviceWorker.controller;
    if (!prepareOffline.on) { prepareOffline.on = true; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && view !== 'check') location.reload(); }); }
    const reg = await navigator.serviceWorker.register('sw.js'); reg.update().catch(() => {});
    const done = await Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(ok => setTimeout(() => ok(false), 25000))]);
    const kept = done && await caches.match(new URL('./', location.href).href);
    if (kept) return say(true, icon || !iPhone ? '' : 'Almost ready. Add this page to your home screen, then open it from the icon once while online.');
    say(false, 'The app isn\'t saved on this phone yet. Stay online and try again.', done ? 'no-cache' : 'timeout');
  } catch (e) {
    if (!navigator.onLine && navigator.serviceWorker.controller) return say(true, '');
    say(false, 'The phone refused to save the app. Check that private browsing is off and that there is free storage, then try again.', `${e.name}: ${e.message}`.slice(0, 160));
  }
}

/* ---- start up ---- */
const boot = () => {
  if (location.hash.startsWith('#join=')) {
    try { const j = JSON.parse(unb64(location.hash.slice(6))); if (!/^https:\/\/script\.google\.com\//.test(j.url)) throw 0; const id = String(j.id); S.trails[id] = S.trails[id] || newTrail(String(j.name), 0); const t = S.trails[id]; if (!(t.role === 'lead' && t.conn && t.conn.url === j.url)) { t.conn = { url: j.url, key: String(j.key) }; t.role = 'monitor'; } S.cur = id; view = 'trail'; save(); msg = 'Loading the trail.'; } catch (e) { toast("That monitor link isn't complete. Ask your trail lead for a new one."); }
    history.replaceState(null, '', location.pathname);
  }
  if (location.hash.startsWith('#box=')) {
    let id = ''; try { id = decodeURIComponent(location.hash.slice(5)); } catch (e) {}
    history.replaceState(null, '', location.pathname); if (id.trim()) { if (view === 'check') pause(); return findBox(id, 'replace'); }
  }
  mark('replace'); render(); sync();
};
addEventListener('popstate', e => { if (/^#(join|box)=/.test(location.hash)) return; const x = e.state || { view: 'home' }; if (view === 'check' && x.view !== 'check') pause(); view = x.view; openVisit = x.openVisit; openBox = x.openBox; openYear = x.openYear; if (S.trails[x.cur]) S.cur = x.cur; if (view === 'check' && D() && x.i != null) D().i = x.i; tries = false; render(); scrollTo(0, 0); });
addEventListener('online', () => { if (view === 'home') render(); sync(); }); addEventListener('offline', () => { if (view === 'home') render(); }); addEventListener('hashchange', () => { if (/^#(join|box)=/.test(location.hash)) boot(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
if (!hosted) prepareOffline();
if (!hosted && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
boot();
}
