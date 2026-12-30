/* Screens, saving and sending. Season logic is in logic.js; the VBS form is in vbs.js. */
{
const APP = 'ARMN Nest Box Monitoring'; /* also in index.html and manifest.webmanifest */
const KEY = 'nestbox.v1', $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const clock = () => new Date().toTimeString().slice(0, 5);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hosted = !!window.claude, hasExample = typeof EXAMPLE !== 'undefined';

/* ---- saved state ---- */
let S = { trails: {}, drafts: {}, cur: null, me: '', who: '', dev: '' }, storeOk = true;
try { S = Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { storeOk = false; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); storeOk = true; } catch (e) { storeOk = false; } };
let offline = null, openVisit = null, view = 'home', tries = false, openBox = null, year = null, busy = false, msg = '';
const T = () => S.trails[S.cur];
/* Monitors joined by link. The sheet's script decides this from the passcode, not the phone. */
const isLead = (t = T()) => { return !t || !t.conn || t.role !== 'monitor'; };
/* Tidy data saved by earlier versions: old practice trails, and one draft per trail instead of one per phone */
for (const id of ['example-july', 'example-full']) delete S.trails[id];
if (S.draft && S.trails[S.draft.trail]) S.drafts[S.draft.trail] = S.draft; delete S.draft;
if (S.trails.example && !hasExample) delete S.trails.example;
if (!S.trails[S.cur]) S.cur = null;
if (!S.dev) S.dev = uid();
save();
const live = t => t.visits.filter(v => !v.deleted).sort(byDate);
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
const needName = () => !S.who && Object.values(S.trails).some(t => t.conn);
async function call(conn, body) {
  const r = await fetch(conn.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: conn.key, who: S.who, dev: S.dev, kind: kind(), ...body }), redirect: 'follow' });
  const j = await r.json(); if (!j.ok) throw new Error(j.error || 'The sheet refused the request.'); return j;
}
async function syncOne(id) {
  const t = S.trails[id], sent = t.visits.filter(v => v.dirty).map(v => ({ ...v, dirty: undefined })), cfg = t.cfgDirty && isLead(t) ? { name: t.name, info: t.info, boxes: t.boxes, cfgAt: t.cfgAt } : null;
  const j = await call(t.conn, { action: 'sync', trail: id, visits: sent, config: cfg });
  for (const v of sent) { const m = t.visits.find(x => x.id === v.id); if (m && m.updated === v.updated) delete m.dirty; }
  if (cfg && t.cfgAt === cfg.cfgAt) delete t.cfgDirty;
  for (const v of j.visits) { const i = t.visits.findIndex(x => x.id === v.id); if (i < 0) t.visits.push(v); else if (!t.visits[i].dirty) t.visits[i] = v; }
  if (j.role) t.role = j.role; if (j.monitorKey) t.conn.mkey = j.monitorKey;
  if (t.role === 'monitor') delete t.cfgDirty;
  if (j.config && !t.cfgDirty && (t.role === 'monitor' || (j.config.cfgAt || 0) >= (t.cfgAt || 0))) Object.assign(t, j.config);
  t.synced = Date.now();
  /* Trails added to the same sheet appear on the home page by themselves */
  for (const x of j.trails || []) if (!S.trails[x.id]) S.trails[x.id] = { ...newTrail(x.name, 0), conn: { ...t.conn }, role: t.role }; else if (!S.trails[x.id].boxes.length) S.trails[x.id].name = x.name;
}
async function sync(loud) {
  const ids = Object.keys(S.trails).filter(id => { const t = S.trails[id]; return t.conn && (t.boxes.length || id === S.cur || t.visits.some(v => v.dirty)); });
  if (!ids.length || busy || needName()) return;
  if (!navigator.onLine) { if (loud) toast('No signal. Checks are saved on this phone and will send later.'); return; }
  busy = true; msg = '';
  for (const id of ids) try { await syncOne(id); } catch (e) { msg = e.message === 'Failed to fetch' || e.name === 'SyntaxError' || e.name === 'TypeError' ? "Couldn't reach the shared sheet. Checks are safe on this phone." : e.message === 'Wrong passcode.' ? (isLead(S.trails[id]) ? 'The passcode for this trail has changed. Update it in Trail setup.' : 'This trail has a new link. Ask your trail lead for it.') : e.message; }
  if (loud) toast(msg || 'Up to date with the shared sheet.');
  busy = false; save(); if (view === 'setup' && !isLead()) view = 'trail'; if (['home', 'trail', 'visits', 'visit', 'report'].includes(view)) render();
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
const boxLine = n => { if (!n) return 'No nest'; const c = n.checks[n.checks.length - 1], w = lab(SPECIES, nestSpecies(n).species).replace('Not sure yet', 'Unknown'); return { nest: 'Nest started', eggs: c.eggs === 'u' ? 'Eggs' : c.eggs + (c.eggs === 1 ? ' egg' : ' eggs'), young: c.live === 'u' ? 'Young' : c.live + ' young', closed: 'Left closed' }[c.status] + `<br>${esc(w)}`; };
/* One box from one check, in plain words */
function said(c) {
  const n = (v, one, many) => v === 'u' ? `${many}, not counted` : `${v} ${v === 1 ? one : many}`, sp = c.species ? spName(c) : '';
  const main = { empty: 'Empty', old: 'Old nest, not in use', skip: 'Not checked', nest: 'Nest, no eggs yet', closed: 'Active, left closed', eggs: n(c.eggs, 'egg', 'eggs'),
    young: [n(c.live, 'live young', 'live young'), c.age && c.age !== 'u' ? lab(AGES, c.age).toLowerCase() : '', c.dead ? `${c.dead} dead` : '', c.eggs ? n(c.eggs, 'unhatched egg', 'unhatched eggs') : ''].filter(Boolean).join(', ') }[c.status] || 'No answer';
  return (sp ? sp + ': ' + main.charAt(0).toLowerCase() + main.slice(1) : main);
}
const ended = r => `${spName(r)} nest ended: ${lab(OUTCOMES, r.outcome).toLowerCase()}${r.outcome === 'noeggs' ? '' : `, ${r.eggs === 'u' ? 'unknown' : r.eggs} eggs, ${r.hatched === 'u' ? 'unknown' : r.hatched} hatched, ${r.fledged === 'u' ? 'unknown' : r.fledged} fledged`}.${r.disr.filter(d => d !== 'none').length ? ' Disrupted by: ' + r.disr.filter(d => d !== 'none').map(d => lab(DISRUPTORS, d).toLowerCase()).join(', ') + '.' : ''}${r.eff.length ? ' Losses: ' + r.eff.map(d => lab(EFFECTS, d).toLowerCase()).join(', ') + '.' : ''}${r.details ? ' ' + r.details : ''}`;
const boxRows = v => `<div class="list">${T().boxes.map(b => { const c = v.checks[b.id]; return `<div style="display:block"><b>Box ${esc(b.name)}</b><br>${c ? esc(said(c)) : 'No answer'}${c && c.prior ? `<br>${esc(ended(c.prior))}` : ''}${c && c.today ? `<br>${esc(ended(c.today))}` : ''}${c && c.note ? `<br><b>Note:</b> ${esc(c.note)}` : ''}</div>`; }).join('')}</div>`;
const UP = { trail: [], visits: [], visit: ['visits'], report: [], setup: [], box: [], lead: [], check: [] };
const crumbs = () => `<nav class="crumbs" aria-label="Where you are"><div class="wrap"><button data-act="home"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M6 10v10h12V10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>Home</button>${view !== 'trail' && T() ? `<button data-act="trail">${esc(T().name)}</button>` : ''}${(UP[view] || []).map(v => `<button data-act="${v}">Past checks</button>`).join('')}</div></nav>`;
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
  const ids = Object.keys(S.trails).filter(id => id !== 'example').sort((a, b) => S.trails[a].name.localeCompare(S.trails[b].name)), lead = ids.some(id => S.trails[id].conn && isLead(S.trails[id])), fresh = !ids.length;
  const wait = ids.reduce((n, id) => n + (S.trails[id].conn ? S.trails[id].visits.filter(v => v.dirty).length : 0), 0);
  const card = id => { const t = S.trails[id], vs = live(t), last = vs[vs.length - 1], k = t.boxes.filter(b => activeNest(vs, b.id, '9999')).length;
    return `<button class="card" data-act="use" data-id="${esc(id)}"><span><b>${esc(t.name)}</b><br>${t.boxes.length ? `${plural(t.boxes.length, 'box').replace('boxs', 'boxes')}, ${last ? `last checked ${short(last.date)}` : 'no checks yet'}${k ? `, ${plural(k, 'active nest')}` : ''}` : 'Tap to load this trail'}${S.drafts[id] ? '<br><span class="bad">Unfinished check</span>' : ''}</span><span class="open">Open</span></button>`; };
  const extra = (open, title, html) => open ? html : `<details class="more"><summary>${title}</summary>${html}</details>`;
  return `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">${APP}</h1><p style="margin-top:6px">${fresh ? 'Weekly nest box checks for bluebird trails.' : 'Choose a trail to see its last check or start a new one.'}</p><div class="trail">${heroArt.map(n => `<span style="flex:0 0 84px">${boxArt(n)}</span>`).join('')}</div></div><div class="grass"></div></div>
<main class="wrap stack">${!storeOk ? '<div class="err">This browser is blocking saved data. Checks will be lost when the page closes. Turn off private browsing.</div>' : ''}${fresh ? '' : `<h2>Trails</h2>${ids.map(card).join('')}`}
${wait || msg ? `<div class="row" style="justify-content:space-between"><span class="bad">${esc(msg || plural(wait, 'check') + ' waiting to send.')}</span><button data-act="sync">Send and refresh</button></div>` : ''}
${hosted ? '' : extra(fresh, 'Join a trail with a link', joinPanel)}${lead || hosted || !ids.some(id => S.trails[id].conn) ? extra(hosted && fresh, lead || hosted ? 'Set up a new trail' : 'Trail leads: set up a new trail', newPanel) : ''}${S.who && !fresh ? `<p class="hint">Monitoring as ${esc(S.who)}. <button class="plain" style="min-height:0;padding:4px" data-act="rename">Change name</button></p>` : ''}${hasExample ? `<section class="stack" style="gap:10px;margin-top:14px"><h2>Practice</h2><button class="card practice" data-act="example"><span><b>Example Trail</b><br>For training and demos. Nothing entered here reaches a real trail.${S.drafts.example ? '<br><span class="bad">Unfinished practice check</span>' : ''}</span><span class="open">Open</span></button></section>` : ''}
${offline ? `<div style="margin-top:14px" aria-live="polite"><p id="off" class="${offline.ok === false ? 'bad' : 'hint'}" style="font-size:15px">${esc(offline.text || serviceLine())}</p>${offline.ok === false ? `${offline.code ? `<p class="hint">Details: ${esc(offline.code)}</p>` : ''}<button data-act="offline" style="margin-top:8px">Try again</button>` : ''}</div>` : ''}
<footer class="row" style="border-top:1.5px solid var(--line);padding-top:8px;gap:4px 14px"><span class="hint">App version 12</span><button class="plain" data-act="info">App info and privacy</button></footer></main>`;
}
function trailView() {
  const t = T();
  if (!t.boxes.length) return head(t.name) + `<main class="wrap stack"><p>${esc(msg || (navigator.onLine ? 'Loading this trail.' : 'Connect to the internet once to load this trail.'))}</p><button data-act="sync">Try again</button></main>`;
  const vs = live(t), ex = isEx(), at = ex ? '9999' : today(), last = vs[vs.length - 1], n = t.visits.filter(v => v.dirty).length;
  const unsent = t.conn ? (n ? `${n} check${n > 1 ? 's' : ''} waiting to send.` : t.synced ? 'Everything is in the shared sheet.' : 'Not sent yet.') : ex ? '' : 'Saved on this phone only.';
  return `${crumbs()}<div class="top"><div class="wrap"><h1 tabindex="-1">${esc(t.name)}</h1><p style="margin-top:6px">${last ? `Last checked ${short(last.date)}` : 'No checks yet'}</p><div class="trail">${t.boxes.map(b => { const a = activeNest(vs, b.id, at); return `<button data-act="box" data-id="${b.id}" id="box-${b.id}">${boxArt(a)}<span>Box ${esc(b.name)}<br><small>${boxLine(a)}</small></span></button>`; }).join('')}</div></div><div class="grass"></div></div>
<main class="wrap stack">${ex ? `<section class="panel" style="gap:10px"><b>Example Trail: practice only</b><p>${t.full ? 'This is the finished 2026 season. Open the VBS annual report to see the result.' : last && last.date > '2026-07-25' ? 'Your practice check is saved. Look at it under Past checks, or start over.' : 'Practice the August 1 check. What the real monitors found: Box 1 empty with the young fledged, Boxes 2 to 4 empty, and Box 5 left closed with adults still feeding young.'} Built from real 2026 records with names removed. Some dates and outcomes are estimates.</p><div class="row"><button data-act="${t.full ? 'example0' : 'example1'}">${t.full ? 'Go back to the August 1 practice check' : 'Skip to the finished season'}</button><button data-act="example0r">Start over</button></div></section>` : ''}${!storeOk ? '<div class="err">This browser is blocking saved data. Checks will be lost when the page closes. Turn off private browsing.</div>' : ''}
<button class="go" data-act="start" style="min-height:60px;font-size:20px">${D() ? `Continue the ${short(D().date)} check` : ex ? 'Start a practice check' : "Start today's check"}</button>${D() ? '<button class="plain bad" style="justify-self:start" data-act="discard">Discard the unfinished check</button>' : ''}
${unsent || msg ? `<div class="row" style="justify-content:space-between"><span class="${n || msg ? 'bad' : 'hint'}">${esc(msg || unsent)}</span>${t.conn ? '<button data-act="sync">Send and refresh</button>' : ''}</div>` : ''}
${last ? `<section class="stack" style="gap:10px"><div><h2>Last check: ${short(last.date)}</h2><p class="hint">Entered by ${esc(last.observer)}</p></div>${last.comment ? `<p><b>Trail notes:</b> ${esc(last.comment)}</p>` : ''}${boxRows(last)}</section>` : ''}
<div class="list"><button data-act="visits">Past checks <span class="hint">${vs.length}</span></button>${isLead() ? '<button data-act="report">VBS annual report</button>' + (ex ? '' : '<button data-act="setup">Trail setup</button>') : ''}</div>${isLead() ? '' : '<button class="plain" style="justify-self:start" data-act="lead">Trail lead sign-in</button>'}</main>`;
}
function boxView() {
  const t = T(), b = t.boxes.find(x => x.id === openBox), ns = nestsIn(live(t), b.id).reverse();
  return head('Box ' + b.name) + `<main class="wrap stack">${ns.length ? ns.map(n => { const r = n.result; return `<section class="panel" style="gap:8px"><h2>${esc(spName(r || nestSpecies(n)))}</h2><p>${r ? esc(lab(OUTCOMES, r.outcome)) + (r.outcome === 'noeggs' ? '' : `. ${r.eggs === 'u' ? 'Unknown' : r.eggs} eggs, ${r.hatched === 'u' ? 'unknown' : r.hatched} hatched, ${r.fledged === 'u' ? 'unknown' : r.fledged} fledged.`) : 'Still active'}</p><p class="hint">${n.checks.map(c => `${short(c.date)}: ${c.status === 'eggs' ? (c.eggs === 'u' ? 'eggs' : c.eggs + ' eggs') : c.status === 'young' ? (c.live === 'u' ? 'young' : c.live + ' young') : c.status === 'closed' ? 'left closed' : 'nest'}`).join(', ')}${r ? `, ended by ${short(n.ended)}` : ''}</p>${r && r.details ? `<p>${esc(r.details)}</p>` : ''}</section>`; }).join('') : '<p>No nests recorded in this box.</p>'}</main>`;
}

/* ---- weekly check ---- */
const D = () => S.drafts[S.cur];
const prior = b => activeNest(live(T()), b, D().date, D().id);
function start(v) {
  if (v) S.drafts[S.cur] = { ...JSON.parse(JSON.stringify(v)), trail: S.cur, i: 0, editing: true };
  else if (!D()) S.drafts[S.cur] = { id: uid(), trail: S.cur, date: isEx() ? fromDay(day(live(T()).pop().date) + 7) : today(), time: clock(), observer: S.me || S.who, weather: '', comment: '', checks: {}, i: -1 };
  tries = false; save(); go('check');
}
function resultForm(k, r, title, note) {
  const p = k + '.', how = [['seen', 'Seen'], ['est', 'Estimated'], ['unk', 'Unknown']];
  const dt = (f, l) => field(l, `<div class="stack" style="gap:8px">${chips(p + f + 'How', r[f + 'How'], how)}${r[f + 'How'] === 'unk' ? '' : input(p + f, r[f], `type="date" max="${D().date}" aria-label="${l}"`)}</div>`);
  const eggs = r.outcome && r.outcome !== 'noeggs';
  return `<section class="panel"><div><h2>${title}</h2><p class="hint">${note}</p></div>${field('How did it end?', chips(p + 'outcome', r.outcome, OUTCOMES))}${field('Species', chips(p + 'species', r.species, SPECIES))}${r.species === 'ON' ? field('Which bird?', input(p + 'sname', r.sname)) : ''}
${eggs ? field('Eggs laid', nums(p + 'eggs', r.eggs, 0, 9, 'Unknown')) + field('Eggs that hatched', nums(p + 'hatched', r.hatched, 0, 9, 'Unknown')) + field('Young that fledged', nums(p + 'fledged', r.fledged, 0, 9, 'Unknown')) + dt('firstEgg', 'First egg') + (r.hatched !== 0 && r.hatched != null ? dt('hatch', 'First hatch') : '') + (r.fledged !== 0 && r.fledged != null ? dt('fledge', 'Fledged') : '') : ''}
${field('What disrupted it?', chips(p + 'disr', r.disr, [['none', 'Nothing seen'], ...DISRUPTORS], 1), 'all that apply')}${r.outcome ? field('What was lost?', chips(p + 'eff', r.eff, EFFECTS, 1), 'all that apply') : ''}
${field('Details for VBS', `<textarea id="${p}details" data-in="${p}details">${esc(r.details)}</textarea>`, 'required for takeovers and other causes')}</section>`;
}
function checkView() {
  const d = D(), t = T(), last = t.boxes.length;
  const pager = `<nav class="pager" aria-label="Boxes">${t.boxes.map((b, i) => { const c = d.checks[b.id]; return `<button data-act="goto" data-i="${i}" id="pg${i}" aria-label="Box ${esc(b.name)}" ${i === d.i ? 'aria-current="step"' : ''} class="${c && c.done ? 'ok' : ''}">${esc(b.name)}</button>`; }).join('')}</nav>`;
  if (d.i < 0) return head(d.editing ? 'Edit check' : 'New check') + `<main class="wrap stack"><div class="two">${field('Date', input('@date', d.date, `type="date" max="${isEx() ? '' : today()}"`))}${field('Time', input('@time', d.time, 'type="time"'))}</div>${field('Your name', input('@observer', d.observer, 'autocomplete="name"'))}${field('Weather and trail notes', `<textarea id="@comment" data-in="@comment">${esc(d.comment)}</textarea>`, 'optional')}${tries ? errs(headErrs()) : ''}</main><div class="bar"><div class="wrap"><button class="go" data-act="next">Go to Box ${esc(t.boxes[0].name)}</button></div></div>`;
  if (d.i >= last) {
    const skipped = t.boxes.filter(b => d.checks[b.id].status === 'skip').length;
    return head('Check complete', pager) + `<main class="wrap stack"><p>${esc(d.observer)}, ${short(d.date)}</p><div class="list">${t.boxes.map((b, i) => { const c = d.checks[b.id]; return `<button data-act="goto" data-i="${i}"><span><b>Box ${esc(b.name)}</b><br><span class="hint">${lab(STATUS, c.status)}${c.status === 'eggs' ? `: ${c.eggs === 'u' ? 'uncounted' : c.eggs}` : c.status === 'young' ? `: ${c.live === 'u' ? 'uncounted' : c.live}` : ''}${c.prior ? '. Earlier nest finished' : ''}${c.today ? '. Nest ended' : ''}</span></span><span class="hint">Edit</span></button>`; }).join('')}</div>${skipped ? `<p class="bad">${skipped} box${skipped > 1 ? 'es' : ''} not checked.</p>` : ''}</main><div class="bar"><div class="wrap"><button data-act="prev">Back</button><button class="go" data-act="finish">Save check</button></div></div>`;
  }
  const b = t.boxes[d.i], c = d.checks[b.id] || {}, pr = prior(b.id), act = ACTIVE.includes(c.status), pl = pr && pr.checks[pr.checks.length - 1], x = tries ? checkBox(c, pr, d.date) : null;
  const pname = pr && nestSpecies(pr).species !== 'US' ? spName(nestSpecies(pr)) : 'earlier';
  const lv = live(T()).filter(v => v.id !== d.id && (v.date + (v.time || '')) < (d.date + (d.time || '')) && v.checks[b.id] && v.checks[b.id].status && v.checks[b.id].status !== 'skip').pop();
  const old = pl && ['7', '10', '13'].includes(pl.age) && pl.status === 'young' && c.status !== 'closed' && (+pl.age + gap(pl.date, d.date)) >= 11;
  let h = head('Box ' + b.name, pager) + `<main class="wrap stack">${lv ? `<div class="panel" style="gap:4px"><b>Last time, ${short(lv.date)}, ${esc(lv.observer)}</b><p>${esc(said(lv.checks[b.id]))}</p>${lv.checks[b.id].prior ? `<p>${esc(ended(lv.checks[b.id].prior))}</p>` : ''}${lv.checks[b.id].today ? `<p>${esc(ended(lv.checks[b.id].today))}</p>` : ''}${lv.checks[b.id].note ? `<p><b>Note:</b> ${esc(lv.checks[b.id].note)}</p>` : ''}</div>` : ''}${old ? '<p class="warn">Young may be 11 days or older. Opening the box can make them jump too early. Watch from a distance and choose "Active, left closed".</p>' : ''}
${field("What's in the box now?", chips('status', c.status, STATUS, 0, 'pick'))}`;
  if (pr && mustAsk(c, pr)) h += field('Is this the same nest as last time?', chips('same', c.same, [[true, 'Same nest'], [false, 'New nest']]));
  if (c.prior) h += resultForm('prior', c.prior, `How the ${esc(pname)} nest ended`, 'Filled in from past checks. Correct anything that is wrong.');
  if (act) {
    h += field('Species', chips('species', c.species, SPECIES)); if (c.species === 'ON') h += field('Which bird?', input('sname', c.sname));
    if (c.status === 'eggs') h += field('Eggs', nums('eggs', c.eggs, 1, 9, "Couldn't count"));
    if (c.status === 'young') h += field('Live young', nums('live', c.live, 0, 9, "Couldn't count")) + field('Dead young', nums('dead', c.dead, 0, 9)) + field('Eggs not hatched', nums('eggs', c.eggs, 0, 9, "Couldn't tell")) + field('Age of young', chips('age', c.age, AGES));
    if (c.status === 'young' && ['10', '13'].includes(c.age)) h += '<p class="warn">Leave this box closed at the next visit so the young don\'t jump early.</p>';
    if (c.today) h += resultForm('today', c.today, 'How this nest ended today', 'For a nest that failed, was taken over or was removed on this visit.') + '<button class="plain" data-act="untoday">This nest is still active</button>';
    else h += `<div class="row">${pr && c.same !== false && !mustAsk(c, pr) ? '<button data-act="newnest">This is a new nest</button>' : ''}<button data-act="ended">This nest ended or was removed today</button></div>`;
  }
  if (c.status && c.status !== 'skip') h += field('Notes for next week', `<textarea id="note" data-in="note">${esc(c.note)}</textarea>`, 'optional');
  if (x) h += errs(x.err) + x.warn.map((w, i) => `<label class="warn"><input type="checkbox" id="w${i}" data-ok="${esc(w)}" ${(c.ok || []).includes(w) ? 'checked' : ''}><span><b>Please check</b>${esc(w)} Tick if your answers are right.</span></label>`).join('');
  return h + `</main><div class="bar"><div class="wrap"><button data-act="prev">Back</button><button class="go" data-act="next">${d.i + 1 < last ? 'Next: Box ' + esc(t.boxes[d.i + 1].name) : 'Review'}</button></div></div>`;
}
const errs = l => l.length ? `<div class="err" id="errs" tabindex="-1"><b>Before you go on</b><ul>${l.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
const headErrs = () => { const d = D(), e = []; if (!validDate(d.date)) e.push('Enter the date.'); else if (d.date > today() && S.cur !== 'example') e.push('The date is in the future.'); if (!d.observer.trim()) e.push('Enter your name.'); if (live(T()).some(v => v.date === d.date && v.id !== d.id && (v.time || '') === (d.time || ''))) e.push('There is already a check for this date and time. Edit it from Past checks.'); return e; };
/* Keep follow-up answers in step with the main ones */
function settle(b, c) {
  const pr = prior(b), act = ACTIVE.includes(c.status);
  if (!pr || c.status === 'skip' || !c.status) delete c.prior;
  else if (!act || c.same === false) c.prior = c.prior || suggest(pr, D().date);
  else delete c.prior;
  if (!act) { delete c.today; ['species', 'eggs', 'live', 'dead', 'age', 'same'].forEach(k => delete c[k]); }
  else {
    if (c.status !== 'young') ['live', 'dead', 'age'].forEach(k => delete c[k]);
    if (c.status === 'nest') c.eggs = 0; else if (c.status === 'closed') delete c.eggs;
    if (pr && !c.species && c.same !== false) { const s = nestSpecies(pr); c.species = s.species; c.sname = s.sname; }
    if (pr && c.same != null && c.same !== false && !mustAsk(c, pr)) delete c.same;
  }
}
function set(path, val, multi) {
  const d = D(); if (path[0] === '@') { d[path.slice(1)] = val; if (path === '@observer') S.me = val; return; }
  const b = T().boxes[d.i].id, c = d.checks[b] = d.checks[b] || {}, ks = path.split('.'), k = ks.pop(), o = ks.length ? c[ks[0]] : c; c.done = false;
  if (multi) { let a = o[k] || []; a = a.includes(val) ? a.filter(x => x !== val) : val === 'none' ? ['none'] : [...a.filter(x => x !== 'none'), val]; o[k] = a; }
  else {
    if (k === 'status' && c.status !== val) { ['same', 'eggs'].forEach(q => delete c[q]); }
    if (!ks.length && k === 'same' && val === false) { delete c.species; }
    o[k] = val;
    if (k === 'outcome') { if (val === 'failed') o.fledged = 0; if (val === 'noeggs') { o.eggs = o.hatched = o.fledged = 0; } else if (o.eggs === 0) { o.eggs = o.hatched = null; if (val !== 'failed') o.fledged = null; } if (val !== 'failed' && val !== 'noeggs' && o.fledged === 0) o.fledged = null; }
  }
  if (!ks.length) settle(b, c);
}
function step(to) {
  const d = D(), t = T();
  if (d.i < 0) { tries = true; if (headErrs().length) return render('#errs'); }
  else if (d.i < t.boxes.length && to > d.i) {
    const b = t.boxes[d.i].id, c = d.checks[b] = d.checks[b] || {}; tries = true;
    const x = checkBox(c, prior(b), d.date); if (x.err.length) return render('#errs');
    if (x.warn.some(w => !(c.ok || []).includes(w))) return render('.warn input:not(:checked)');
    c.done = true;
  }
  if (to > d.i + 1) { const miss = t.boxes.findIndex((b, i) => i < to && !(d.checks[b.id] || {}).done); if (miss >= 0) to = Math.min(to, miss); }
  d.i = to; tries = false; save(); go('check');
}
function finish() {
  const d = D(), t = T(), miss = t.boxes.findIndex(b => { const c = d.checks[b.id], x = checkBox(c, prior(b.id), d.date); return x.err.length || x.warn.some(w => !((c && c.ok) || []).includes(w)); });
  if (miss >= 0) { d.i = miss; tries = true; return render('#errs, .warn'); }
  const v = { id: d.id, date: d.date, time: d.time, observer: d.observer.trim(), comment: d.comment, checks: d.checks, updated: Date.now(), dirty: true };
  const i = t.visits.findIndex(x => x.id === v.id); if (i < 0) t.visits.push(v); else t.visits[i] = v;
  delete S.drafts[S.cur]; save(); go('trail'); toast(storeOk ? 'Check saved.' : 'Not saved: this browser is blocking storage.'); sync();
}

/* ---- past checks, report, setup ---- */
const visitsView = () => head('Past checks') + `<main class="wrap stack">${live(T()).length ? `<div class="list">${live(T()).reverse().map(v => `<button data-act="visit" data-id="${v.id}"><span>${short(v.date)}/${v.date.slice(0, 4)}<br><span class="hint">${esc(v.observer)}${v.dirty && T().conn ? ', waiting to send' : ''}</span></span><span class="hint">View</span></button>`).join('')}</div>` : '<p>No checks yet.</p>'}</main>`;
function visitView() {
  const all = live(T()), i = all.findIndex(v => v.id === openVisit), v = all[i]; if (!v) return visitsView();
  const nav = (x, l) => x ? `<button data-act="visit" data-id="${x.id}">${l}: ${short(x.date)}</button>` : '';
  return head(`Check on ${short(v.date)}/${v.date.slice(0, 4)}`) + `<main class="wrap stack"><p>Entered by ${esc(v.observer)}${v.time ? ` at ${esc(v.time)}` : ''}</p>${v.comment ? `<p><b>Trail notes:</b> ${esc(v.comment)}</p>` : ''}${boxRows(v)}<div class="row">${nav(all[i - 1], 'Earlier')}${nav(all[i + 1], 'Later')}</div><div class="row"><button class="plain" data-act="edit" data-id="${v.id}">Correct a mistake in this check</button>${isLead() ? `<button class="plain bad" data-act="del" data-id="${v.id}">Delete</button>` : ''}</div></main>`;
}
function reportView() {
  const t = T(), ys = [...new Set([...live(t).map(v => +v.date.slice(0, 4)), +today().slice(0, 4)])].sort().reverse(); if (!ys.includes(year)) year = ys.length > 1 && !live(t).some(v => v.date.startsWith(ys[0])) ? ys[1] : ys[0];
  const s = season(t, year), G = [['BB', 'Bluebird'], ['C', 'Chickadee'], ['TS', 'Tree Swallow'], ['HW', 'House Wren'], ['O', 'Other native']], cols = ['First egg', 'First hatch', 'First fledge', 'Last fledge'], dis = [...DISRUPTORS, ...EFFECTS].map(([, l], i) => [l, s.rows.reduce((a, r) => a + [...r.disr, ...r.eff][i], 0)]).filter(x => x[1]);
  return head('VBS annual report') + `<main class="wrap stack">${field('Season', `<select id="yr" data-year>${ys.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>`)}
<section><h2>Nests with at least one egg</h2><div class="scroll"><table><thead><tr><th>Species</th><th>Nests</th><th>Eggs</th><th>Hatched</th><th>Fledged</th></tr></thead><tbody>${G.map(([g, l]) => `<tr><td>${l}</td>${s.totals[g].map(n => `<td>${n}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
<section><h2>Season dates</h2><div class="scroll"><table><thead><tr><th>Species</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${[['Bluebird', s.bb], [s.next === 'N/A' ? 'Next most common' : esc(s.next), s.nextDates]].map(([l, a]) => `<tr><td>${l}</td>${a.map(x => `<td>${validDate(x) ? short(x) : 'N/A'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
<section><h2>Disruptions and losses</h2><p>${dis.length ? dis.map(([l, n]) => `${l}: ${n}`).join('. ') + '.' : 'None recorded.'}</p></section>
${s.flags.length ? `<section class="err"><h3>Check before sending (${s.flags.length})</h3><ul>${s.flags.map(f => `<li>${esc(f)}</li>`).join('')}</ul></section>` : `<p style="color:var(--good)">${s.nests.length ? 'Nothing left to check.' : 'No nests recorded this season.'}</p>`}
<button class="go" data-act="vbs">Download the filled-in VBS trail form</button><button data-act="county">Copy the totals row for the county form</button><button data-act="csv">Download all checks (CSV)</button></main>`;
}
function setupView() {
  const t = T(), I = t.info, f = (k, l, a = '') => field(l, `<input id="inf-${k}" data-info="${k}" value="${esc(I[k])}" ${a}>`), yn = (k, l) => field(l, `<select id="inf-${k}" data-info="${k}"><option></option>${['Yes', 'No'].map(o => `<option ${I[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`);
  return head('Trail setup') + `<main class="wrap stack"><section class="stack"><h2>Trail details for VBS</h2>${field('Trail name', `<input id="tname" data-tname value="${esc(t.name)}">`)}<div class="two">${f('county', 'County or city')}${f('address', 'Trail address')}${f('lead', 'Trail lead')}${f('email', 'Lead email', 'type="email"')}${f('phone', 'Lead phone', 'type="tel"')}${yn('vbs', 'VBS member?')}${yn('nabs', 'NABS member?')}</div>${field('Trail-wide notes', `<textarea id="inf-notes" data-info="notes">${esc(I.notes)}</textarea>`)}</section>
<section class="stack"><h2>Boxes</h2><p class="hint">Set these once. They carry over every year.</p>${t.boxes.map((b, i) => `<details class="panel" ${openBox === b.id ? 'open' : ''} data-b="${b.id}"><summary><b>Box ${esc(b.name)}</b></summary><div class="stack" style="margin-top:16px">${field('Box number or name', `<input id="bn-${b.id}" data-bname="${b.id}" value="${esc(b.name)}">`)}${TRAITS.map(([k, l, m, o]) => field(l, `<div class="chips">${o.map(([v, x]) => `<button id="tr-${b.id}-${k}-${v}" data-trait="${k}" data-v="${v}" data-b="${b.id}" aria-pressed="${[].concat(b[k] || []).includes(v)}">${esc(x)}</button>`).join('')}</div>`)).join('')}${field('Comments for VBS', `<textarea id="bx-${b.id}" data-bnote="${b.id}">${esc(b.note)}</textarea>`, 'needed for any "Other"; include repairs')}<div class="row">${t.boxes.length > 1 ? `<button data-act="copybox" data-id="${b.id}">Copy these answers to every box</button>` : ''}<button class="plain bad" data-act="rmbox" data-id="${b.id}">Remove box</button></div></div></details>`).join('')}${t.boxes.length < 30 ? '<button data-act="addbox">Add a box</button>' : ''}</section>
<section class="stack"><h2>Shared Google Sheet</h2>${hosted ? '<p class="hint">This preview can\'t reach a Google Sheet. Host the app on your site to connect it.</p>' : `<p class="hint">Connect a sheet so every monitor sees the same record.</p>${field('Web app address', `<input id="cu" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(t.conn && t.conn.url)}">`)}${field('Lead passcode', `<input id="ck" type="password" autocomplete="off" placeholder="${t.conn ? 'Saved. Enter it again only to change it' : ''}">`)}${S.who ? '' : field('Your full name', '<input id="cn" autocomplete="name" maxlength="60">', 'recorded in the access log')}<button class="go" data-act="connect">${t.conn ? 'Reconnect' : 'Connect'}</button>${t.conn ? '<button data-act="invite">Copy the link for monitors</button><p class="hint">Monitors can add and correct checks with this link. They can\'t delete checks or change the trail setup.</p>' : ''}`}</section>
<section class="stack"><h2>Backup</h2><div class="row"><button data-act="backup">Download backup</button><button data-act="restore">Restore a backup</button><input id="file" type="file" accept=".json,application/json" hidden></div><button class="plain bad" style="justify-self:start" data-act="rmtrail">Remove this trail from this phone</button></section></main>`;
}
let typed = null;
const DESIGNER = 'Kayla Hinrichs';
const FIELDS = [
  ['Date, time and monitor', 'Puts checks in order and shows who to ask about an entry.'],
  ["What's in the box", 'One required answer per box, so a blank never has to be interpreted later. It also decides which questions appear next.'],
  ['Species', 'VBS totals nests separately for bluebirds, chickadees, Tree Swallows, House Wrens and other native birds.'],
  ['Eggs, live young and dead young', 'VBS asks for eggs, hatched and fledged. Weekly counts are the evidence for those totals.'],
  ['Age of young', 'Helps estimate hatch and fledge dates, and warns monitors to leave the box closed when young could jump too early.'],
  ['How the nest ended', 'The final egg, hatched and fledged numbers are asked for while the monitor still remembers, instead of being worked out at the end of the year.'],
  ['First egg, hatch and fledge dates', 'VBS asks for season dates. Each one is marked seen, estimated or unknown, so a guess is never mistaken for an observation.'],
  ['Disruptions and losses', "Uses VBS's own categories, such as snakes, ants, House Sparrows and missing eggs."],
  ['Box details', 'Construction, mounting, predator guards and habitat. VBS asks every year, but they rarely change, so the trail lead enters them once.'],
  ['Notes', 'For anything the next monitor should know. Always optional.']
];
const infoView = () => `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">App info and privacy</h1></div></div><main class="wrap stack">
<section class="stack" style="gap:8px"><h2>About this app</h2><p>${APP} records weekly nest box checks and uses them to fill in the Virginia Bluebird Society (VBS) trail report.</p><p><b>Designed by ${esc(DESIGNER)}.</b></p><p>Pilot version. It has not yet been adopted by ARMN, and it is not a VBS product.</p></section>
<section class="stack" style="gap:8px"><h2>Built with AI assistance</h2><p>${esc(DESIGNER)} set the requirements and directed the design. The code was written with Claude, an AI assistant made by Anthropic, and tested against one trail's 2026 records.</p><p>The app itself does not use AI. Your checks are not sent to an AI service, and the totals are ordinary arithmetic that a trail lead reviews.</p></section>
<section class="stack" style="gap:8px"><h2>What's collected</h2><p><b>What you enter:</b> your name, the date and time, and your answers for each box.</p><p><b>When you connect to the shared records:</b> your name, the kind of device and browser, a random device ID, which trails you open, when you first and last connected, and how many times. Wrong passcode attempts are recorded too.</p><p><b>Why:</b> so trail leads can notice if someone who isn't a monitor is using the app.</p><p><b>Who can see it:</b> monitors with the trail link can see past checks and the names on them. Only trail leads can see the connection record.</p><p><b>Where it's kept:</b> in a Google Sheet managed by the trail lead, and on your own device. Google, and GitHub, which hosts the app, may keep their own technical logs.</p><p><b>Not collected by this app:</b> your location, contacts, photos or other activity on your device. The Example Trail stays on your device and is never sent.</p></section>
<section class="stack" style="gap:8px"><h2>Why these questions</h2><p>The starting point was the VBS Trail Annual Summary form, version 2025-8. Each number VBS needs was traced back to what a monitor would have to notice at the box. Those questions were then compared with ARMN's weekly form and one trail's 2026 entries.</p><p>That review found the weekly form captured what was seen each visit, but never asked how a nest ended. This app adds that question, and shows only the questions that fit what's in the box.</p><div class="list">${FIELDS.map(([a, b]) => `<div style="display:block"><b>${esc(a)}</b><br>${esc(b)}</div>`).join('')}</div></section>
<p>Questions about the app or your information? Ask your trail lead.</p><button class="go" data-act="back">Back</button></main>`;
const nameView = () => `<div class="top" style="padding-top:max(10px,env(safe-area-inset-top))"><div class="wrap"><h1 tabindex="-1">${S.who ? 'Change your name' : 'Who is monitoring?'}</h1></div></div><main class="wrap stack">${field('Your full name', `<input id="wn" autocomplete="name" maxlength="60" value="${esc(typed ?? (S.who || S.me))}">`)}<button class="go" data-act="named">Continue</button><button class="plain" style="justify-self:start" data-act="info">App info and privacy</button></main>`;
const leadView = () => head('Trail lead sign-in') + `<main class="wrap stack"><p>For the person who manages this trail. Monitors don't need this.</p>${field('Lead passcode', '<input id="lk" type="password" autocomplete="off">')}<button class="go" data-act="signin">Sign in</button></main>`;

const views = { home, trail: trailView, box: boxView, check: checkView, visits: visitsView, visit: visitView, report: reportView, setup: setupView, lead: leadView, name: nameView, info: infoView };
let drawn = '';
function render(focus) {
  const id = document.activeElement && document.activeElement.id, y = scrollY, px = $('.pager') && $('.pager').scrollLeft;
  if (view !== 'home' && !T()) view = 'home'; if (view === 'check' && !D()) view = 'trail'; if (view === 'setup' && (!isLead() || isEx())) view = 'trail';
  if (needName() && view !== 'info') { document.body.classList.remove('ex'); app.innerHTML = nameView(); return; }
  document.body.classList.toggle('ex', view !== 'home' && isEx());
  /* Redrawing the same screen keeps half-typed text and opened sections */
  const same = drawn === view + S.cur, kept = same ? ['jl', 'nt', 'nn', 'cu', 'ck', 'cn', 'lk'].map(k => [k, document.getElementById(k)]).filter(x => x[1]).map(([k, e]) => [k, e.value]) : [], open = same ? [...app.querySelectorAll('details.more')].filter(d => d.open).map(d => d.firstElementChild.textContent) : [];
  app.innerHTML = views[view](); drawn = view + S.cur;
  kept.forEach(([k, v]) => { const e = document.getElementById(k); if (e) e.value = v; }); app.querySelectorAll('details.more').forEach(d => { if (open.includes(d.firstElementChild.textContent)) d.open = true; });
  scrollTo(0, y); if (px) $('.pager') && ($('.pager').scrollLeft = px);
  const el = focus ? $(focus) : id && document.getElementById(id); if (el) { el.focus({ preventScroll: !focus }); if (focus) el.scrollIntoView({ block: 'center' }); }
}
const mark = way => { try { history[way + 'State']({ view, openVisit, openBox, cur: S.cur, i: D() && D().i }, ''); } catch (e) {} };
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
  const rows = [['date', 'time', 'observer', 'box', 'status', 'species', 'eggs', 'live_young', 'dead_young', 'age', 'notes', 'trail_notes', ...R.map(k => 'ended_nest_' + k)]];
  for (const v of live(t)) for (const b of t.boxes) { const c = v.checks[b.id]; if (!c) continue; const res = [c.prior, c.today].filter(Boolean); (res.length ? res : [{}]).forEach(r => rows.push([v.date, v.time, v.observer, b.name, lab(STATUS, c.status), c.species ? spName(c) : '', c.eggs, c.live, c.dead, lab(AGES, c.age), c.note, v.comment, ...R.map(k => k === 'species' && r.species ? spName(r) : r[k])])); }
  return rows.map(r => r.map(q).join(',')).join('\r\n');
}
const fileBase = () => idFor(T().name) + '-' + year;
const touchCfg = () => { const t = T(); t.cfgAt = Date.now(); t.cfgDirty = true; save(); };
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));

const acts = {
  home: () => { pause(); go('home'); sync(); }, trail: () => { pause(); go('trail'); }, discard: async () => { if (await ask('Discard this check?', 'What was entered will be lost.', 'Discard')) { delete S.drafts[S.cur]; save(); render(); } }, visits: () => go('visits'), report: () => go('report'), setup: () => { if (!isLead()) return go('lead'); openBox = null; go('setup'); }, lead: () => go('lead'),
  signin: async () => { const t = T(), key = $('#lk').value.trim(); if (!key) return toast('Enter the lead passcode.'); try { const j = await call({ url: t.conn.url, key }, { action: 'ping' }); if (j.role !== 'lead') return toast('That is the monitor passcode, not the lead passcode.'); t.conn = { url: t.conn.url, key }; for (const x of Object.values(S.trails)) if (x.conn && x.conn.url === t.conn.url) { x.conn.key = key; x.role = 'lead'; } save(); go('trail'); sync(true); } catch (e) { toast(e.name === 'TypeError' || e.name === 'SyntaxError' ? "Couldn't reach the shared sheet." : e.message); } },
  visit: e => { openVisit = e.dataset.id; go('visit'); }, box: e => { openBox = e.dataset.id; go('box'); }, sync: () => sync(true),
  example: () => { S.cur = 'example'; year = null; if (!T()) loadExample(); save(); go('trail'); },
  example0: () => { loadExample(); save(); go('trail', 'replace'); }, example1: () => { loadExample(true); save(); go('trail', 'replace'); }, example0r: async () => { if (await ask('Start the example over?', 'Practice checks on this phone will be cleared.', 'Start over')) acts.example0(); }, use: e => { year = null; S.cur = e.dataset.id; msg = ''; save(); go('trail'); sync(); },
  rename: () => { typed = null; go('name'); }, info: () => { const w = $('#wn'); typed = w ? w.value : null; go('info'); }, back: () => history.back(), named: () => { const n = $('#wn').value.trim().replace(/\s+/g, ' '); if (n.length < 2) return toast('Enter your name.'); const first = !S.who; if (!S.me || S.me === S.who) S.me = n; S.who = n; typed = null; save(); go(first && T() ? (view === 'setup' ? 'setup' : 'trail') : 'home', 'replace'); sync(); },
  offline: () => { prepareOffline(); render(); },
  join: () => { const h = $('#jl').value.trim().split('#join=')[1]; if (!h) return toast('Paste the whole link, including the part after #join.'); location.hash = '#join=' + h; },
  create: () => { const n = $('#nt').value.trim(), k = Math.min(30, Math.max(1, +$('#nn').value || 1)), id = idFor(n); if (!n) return toast('Enter a trail name.'); if (id === 'example') return toast('That name is kept for practice. Choose another.'); if (S.trails[id]) return toast('That trail is already on this phone.'); const lead = Object.values(S.trails).find(t => t.conn && t.role === 'lead'); S.trails[id] = newTrail(n, k); if (lead) { S.trails[id].conn = { ...lead.conn }; S.trails[id].role = 'lead'; } S.cur = id; touchCfg(); openBox = 'b1'; go('setup'); sync(); },
  start: async () => { if (!T().boxes.length) return toast('Still loading this trail. Connect to the internet, then press Send and refresh.'); start(); },
  prev: () => { const d = D(); if (d.i <= (d.editing ? 0 : -1)) { pause(); return go('trail'); } d.i--; save(); go('check'); },
  next: () => step(D().i + 1), goto: e => { const i = +e.dataset.i; if (D().i < 0) return step(0); step(i); }, finish,
  newnest: () => { set('same', false); save(); render(); }, ended: () => { const c = D().checks[T().boxes[D().i].id], pr = c.same === false ? null : prior(T().boxes[D().i].id); c.done = false; c.today = suggest({ checks: [...(pr ? pr.checks : []), { ...c, date: D().date }] }, D().date); if (!c.today.species || c.today.species === 'US' && !c.species) c.today.species = c.species || 'US'; save(); render(); },
  untoday: () => { delete D().checks[T().boxes[D().i].id].today; save(); render(); },
  edit: async e => { if (D() && !D().editing && !await ask('Unfinished check', 'Opening this check discards the unfinished one.', 'Discard and open')) return; start(T().visits.find(v => v.id === e.dataset.id)); },
  del: async e => { const v = T().visits.find(x => x.id === e.dataset.id); if (!await ask('Delete this check?', `${v.date}, ${v.observer}. This removes it for every monitor.`, 'Delete')) return; v.deleted = true; v.updated = Date.now(); v.dirty = true; save(); go('visits'); sync(); },
  vbs: () => { try { give(`${isEx() ? 'EXAMPLE ' : ''}VBS Trail Annual Summary ${fileBase()}.xlsx`, vbsWorkbook(T(), season(T(), year))); } catch (e) { toast(e.message); } },
  county: () => copy(countyRow(T(), season(T(), year)), 'Copied. Paste into column A of the county form.'), csv: () => give(`nest-checks-${fileBase()}.csv`, new Blob(['\ufeff' + csv(T())], { type: 'text/csv' })),
  addbox: () => { const t = T(), n = 1 + Math.max(0, ...t.boxes.map(b => +b.id.slice(1))); t.boxes.push({ id: 'b' + n, name: String(n) }); openBox = 'b' + n; touchCfg(); render(); },
  rmbox: async e => { const t = T(), b = t.boxes.find(x => x.id === e.dataset.id); if (t.boxes.length < 2) return toast('A trail needs at least one box.'); if (!await ask(`Remove Box ${b.name}?`, 'Its past checks will no longer appear in reports, including past years.', 'Remove')) return; t.boxes = t.boxes.filter(x => x !== b); delete S.drafts[S.cur]; touchCfg(); render(); },
  copybox: e => { const t = T(), b = t.boxes.find(x => x.id === e.dataset.id); t.boxes.forEach(x => TRAITS.forEach(([k]) => { if (b[k]) x[k] = JSON.parse(JSON.stringify(b[k])); })); touchCfg(); render(); toast('Copied to every box.'); },
  connect: async () => { const t = T(), url = $('#cu').value.trim(), key = $('#ck').value.trim() || (t.conn ? t.conn.key : ''); if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) return toast('The address should start with https://script.google.com and end in /exec.'); if (!key) return toast('Enter the lead passcode set in the script.'); if (!S.who) { const n = $('#cn').value.trim(); if (n.length < 2) return toast('Enter your name.'); S.who = n; S.me = S.me || n; } toast('Connecting...'); try { const j = await call({ url, key }, { action: 'sync', trail: S.cur, visits: [], config: null }); if (j.role === 'monitor') return toast('That is the monitor passcode. Enter the lead passcode here.'); if (j.config && !(t.conn && t.cfgDirty)) { Object.assign(t, j.config); delete t.cfgDirty; } t.conn = { url, key, mkey: j.monitorKey }; t.role = 'lead'; $('#ck').value = ''; t.visits.forEach(v => v.dirty = true); save(); await sync(true); render(); } catch (e) { toast(e.name === 'TypeError' || e.name === 'SyntaxError' ? "Couldn't connect. Check that access is set to Anyone." : e.message); } },
  invite: () => { const c = T().conn; if (!c.mkey) return toast('Go to Home, wait a moment, then try again.'); copy(location.href.split('#')[0] + '#join=' + b64(JSON.stringify({ id: S.cur, name: T().name, url: c.url, key: c.mkey })), 'Monitor link copied.'); },
  backup: () => { const { conn, role, ...t } = T(); give(`${idFor(t.name)}-backup.json`, new Blob([JSON.stringify(t)], { type: 'application/json' })); }, restore: () => $('#file').click(),
  rmtrail: async () => { const t = T(), n = t.visits.filter(v => v.dirty).length; if (!await ask('Remove this trail?', t.conn && !n ? 'It stays in the shared sheet and can be opened again from Home.' : 'Checks that are only on this phone will be deleted. Download a backup first.', 'Remove')) return; delete S.trails[S.cur]; delete S.drafts[S.cur]; S.cur = null; save(); go('home', 'replace'); }
};
app.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.act) return acts[b.dataset.act](b);
  if (b.dataset.set) { const v = JSON.parse(b.dataset.val); set(b.dataset.set, v, 'multi' in b.dataset); save(); return render(); }
  if (b.dataset.trait) { const x = T().boxes.find(y => y.id === b.dataset.b), k = b.dataset.trait, v = b.dataset.v; openBox = x.id; if (k === 'ctrl') { const a = x[k] || []; x[k] = a.includes(v) ? a.filter(z => z !== v) : [...a, v]; } else x[k] = x[k] === v ? '' : v; touchCfg(); render(); }
});
app.addEventListener('input', e => {
  const x = e.target.dataset, v = e.target.value, box = id => T().boxes.find(b => b.id === id);
  if (x.in) set(x.in, v); else if (x.info) { T().info[x.info] = v; touchCfg(); } else if ('tname' in x && v.trim()) { T().name = v; touchCfg(); } else if (x.bname && v.trim()) { box(x.bname).name = v.trim(); touchCfg(); } else if (x.bnote) { box(x.bnote).note = v; touchCfg(); }
  save();
});
app.addEventListener('change', async e => {
  const x = e.target.dataset;
  if (x.ok) { const c = D().checks[T().boxes[D().i].id]; c.ok = (c.ok || []).filter(w => w !== x.ok); if (e.target.checked) c.ok.push(x.ok); save(); }
  if ('year' in x) { year = +e.target.value; render(); }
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
  mark('replace'); render(); sync();
};
addEventListener('popstate', e => { if (location.hash.startsWith('#join=')) return; const x = e.state || { view: 'home' }; if (view === 'check' && x.view !== 'check') pause(); view = x.view; openVisit = x.openVisit; openBox = x.openBox; if (S.trails[x.cur]) S.cur = x.cur; if (view === 'check' && D() && x.i != null) D().i = x.i; tries = false; render(); scrollTo(0, 0); });
addEventListener('online', () => { if (view === 'home') render(); sync(); }); addEventListener('offline', () => { if (view === 'home') render(); }); addEventListener('hashchange', () => { if (location.hash.startsWith('#join=')) boot(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
if (!hosted) prepareOffline();
if (!hosted && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
boot();
}
