/* app.js: draws the map, the filters and the lists. Read top to bottom:
   1 settings  2 load files  3 base map  4 filtering  5 drawing  6 controls  7 updating */
'use strict';

/* 1. Settings ------------------------------------------------------------ */
// Two views of the same export. Everything below works on whichever one is showing.
const VIEWS = {
  all: {
    title: 'Where ARMN volunteers work', note: 'Field service only; training and chapter admin are not included.',
    colors: { 'Stewardship': '#12703c', 'Education': '#d97a14', 'Citizen science': '#3f63d6' },
    biggest: 34,                                              // radius in pixels of the busiest site
    area: 'jurisdiction', areaLabel: 'Jurisdiction', areaAll: 'All jurisdictions',
    list: 'Sites by hours', find: 'Find a site', count: 'Mapped sites', share: 'Hours on map', sizes: [20, 100, 300],
    off: 'are not on the map', offText: 'These entries were logged without a place that can be pinned, so the map cannot show them. They count in the totals above.'
  },
  streams: {
    title: 'ARMN stream work', note: 'Stream monitoring, the Gulf Branch nutrient study and stream cleanups.',
    colors: { 'Macroinvertebrates': '#12703c', 'Bacteria and salt': '#d97a14', 'Nutrient study': '#7a3fa8', 'Cleanup': '#2a78d6', 'Type not stated': '#76827c' },
    biggest: 17,                                              // smaller, so the stream lines stay visible
    area: 'stream', areaLabel: 'Stream', areaAll: 'All streams',
    list: 'Streams by hours', find: 'Find a stream', count: 'Streams', share: 'Hours with a stream', sizes: [5, 20, 60],
    off: 'do not name a stream', offText: 'Nothing in these entries says which stream the work was on. They count in the totals above.'
  }
};
let view = location.hash === '#streams' ? 'streams' : 'all', V = VIEWS[view], COLORS = V.colors;
const STREAM_BLUE = '#2f7fa3';
const HOME_VIEW = [[38.822, -77.175], [38.932, -77.045]];     // Arlington and Alexandria
const REGION_VIEW = [[38.63, -77.54], [39.06, -76.98]];       // Manassas to Mason Neck to Great Falls
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const $ = id => document.getElementById(id);
const num = n => Math.round(n).toLocaleString('en-US');
const hrs = n => (n < 10 ? Math.round(n * 10) / 10 : num(n)) + ' h';
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

let data, siteLists, sites, siteByName;       // filled in by start()
let maxHours = 1;                  // hours at the busiest site: fixes the circle scale (see setScale)
const pick = { groups: new Set(Object.keys(COLORS)), activity: '', jurisdiction: '', year: '', quarters: new Set(), month: '' };   // no quarter picked = all

/* 2. Load files ----------------------------------------------------------- */
const get = (file, kind) => fetch(file).then(r => { if (!r.ok) throw new Error(file + ' did not load'); return r[kind](); });

async function start() {
  try {
    const [csv, streamCsv, lines, json] = await Promise.all([get('sites.csv', 'text'), get('streams.csv', 'text'), get('streams.geojson', 'json'), get('data.json', 'json')]);
    siteLists = { all: readCsv(csv), streams: readCsv(streamCsv) };
    addStreams(lines);
    use(json);
    map.fitBounds(HOME_VIEW);
    drawBaseMap();
    connectStore();
  } catch (e) { $('period').textContent = 'The map data could not be loaded: ' + e.message; }
}

// Switch the page to a data set (the shipped file, a saved update, or a file just chosen)
function use(next) {
  data = next;
  if (!data.quarters) {              // data.json made before the quarter filter existed
    data.quarters = {};
    for (const r of data.rows) {
      const y = data.years?.[r[0].slice(0, 4)] ?? data, [a, z] = [r[0] + '-01', r[0] + '-' + new Date(r[0].slice(0, 4), r[0].slice(5), 0).getDate()];
      const q = data.quarters[quarterOf(r[0])] ??= { first: '9999', last: '0', entries: 0, batch: y.batch ?? 0 };
      q.first = [q.first, a > y.first ? a : y.first].sort()[0]; q.last = [q.last, z < y.last ? z : y.last].sort()[1]; q.entries += r[5];
    }
  }
  setView();
}

// Point the page at one of the two views: its table, its list of places, its colors and its words
function setView() {
  V = VIEWS[view]; COLORS = V.colors;
  sites = siteLists[view];
  siteByName = new Map(sites.map(s => [s.name, s]));
  const t = view === 'streams' ? data.streams ?? { places: [], activities: [], rows: [] } : data;
  data.kinds = t.activities;
  data.table = t.rows.map(([month, place, activity, volunteer, hours, entries]) => ({
    month, year: month.slice(0, 4), quarter: quarterOf(month), place: t.places[place], activity: t.activities[activity].name,
    group: t.activities[activity].group, volunteer, hours, entries
  }));
  Object.assign(pick, { groups: new Set(Object.keys(COLORS)), activity: '', jurisdiction: '' });
  $('title').textContent = V.title; $('l-area').textContent = V.areaLabel; $('listtitle').textContent = V.list;
  $('offtext').textContent = V.offText; $('search').placeholder = V.find; $('search').value = '';
  document.body.className = view;
  $('l-activity').hidden = view === 'streams';
  for (const v in VIEWS) $('v-' + v).toggleAttribute('aria-current', v === view);
  map.closePopup();
  if (!yearsIn(data).includes(pick.year)) pick.year = '';

  pick.month = '';
  setScale(); fillSelects();
  draw();
}

const yearsIn = d => [...new Set(Object.keys(d.quarters).map(q => q.slice(0, 4)))].sort();
const inPeriod = q => (!pick.year || q.startsWith(pick.year)) && (!pick.quarters.size || pick.quarters.has(q.slice(5)));   // q like "2025 Q2"

// Circle scale. One year: the busiest site in ANY single year, so years can be compared by eye.
function setScale() {
  const bySite = sum(data.table.filter(r => siteByName.get(r.place)?.lat), r => pick.year ? r.place + r.year : r.place);
  maxHours = Math.max(1, ...bySite.values());
}

/* 3. Base map --------------------------------------------------------------- */
const map = L.map('map', { preferCanvas: true, minZoom: 8, maxZoom: 17, zoomSnap: 0.5, attributionControl: false });
map.setView([38.88, -77.1], 12);
['water', 'local', 'major', 'edges'].forEach((name, i) => { map.createPane(name).style.zIndex = 210 + i; });
const layer = (file, pane, style) => get(file, 'json').then(g =>
  L.geoJSON(g, { pane, interactive: false, renderer: L.canvas({ pane }), style }).addTo(map)).catch(() => null);

async function drawBaseMap() {
  layer('water.geojson', 'water', { stroke: false, fillColor: '#bcd9e8', fillOpacity: 1 });
  layer('boundaries.geojson', 'edges', { color: '#7d8f86', weight: 1.4, dashArray: '6 5' });
  const major = layer('roads-major.geojson', 'major', { color: '#c3ccc7', weight: 2.2 });
  const local = await layer('roads-local.geojson', 'local', { color: '#dde3e0', weight: 1 });
  const zoomed = () => local && (map.getZoom() >= 12.5 ? map.addLayer(local) : map.removeLayer(local));
  map.on('zoomend', zoomed); zoomed();

  // On an ordinary web host, use OpenStreetMap's street tiles. Claude's viewer blocks outside images.
  if (!window.claude) {
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, opacity: .75 }).addTo(map);
    tiles.once('tileload', async () => { map.off('zoomend', zoomed); [local, await major].forEach(l => l && l.remove()); });
  }
}
const label = (text, lat, lon, cls = '') => L.marker([lat, lon], { interactive: false, keyboard: false,
  icon: L.divIcon({ className: 'place ' + cls, html: text, iconSize: null }) }).addTo(map);
if (window.claude) {
  label('Arlington', 38.8785, -77.099); label('Alexandria', 38.8155, -77.078); label('Falls Church', 38.8815, -77.1775);
  label('McLean', 38.9345, -77.1775); label('Washington', 38.9075, -77.03); label('Annandale', 38.831, -77.196);
  label('Vienna', 38.901, -77.265); label('Potomac River', 38.823, -77.0345, 'water');
}

map.on('zoomend', () => $('map').classList.toggle('far', map.getZoom() < 10.5));     // hide place names when far out

// Size key, bottom left
const key = L.control({ position: 'bottomleft' });
key.onAdd = () => L.DomUtil.create('div', 'sizekey');
key.addTo(map);

/* 4. Filtering --------------------------------------------------------------- */
function sum(rows, by) {                     // total hours per value of by(row), as a Map
  const out = new Map();
  for (const r of rows) out.set(by(r), (out.get(by(r)) ?? 0) + r.hours);
  return out;
}
const keep = (r, skip) =>
  (skip === 'groups' || pick.groups.has(r.group)) &&
  (!pick.activity || r.activity === pick.activity) &&
  (!pick.jurisdiction || siteByName.get(r.place)?.[V.area] === pick.jurisdiction) &&
  inPeriod(r.quarter) &&
  (skip === 'month' || !pick.month || r.month === pick.month);
// Volunteers can only be counted within one export, because the random numbers change each time.
// Returns null when the rows mix quarters that came from different exports.
const people = rows => new Set(rows.map(r => data.quarters[r.quarter].batch ?? 0)).size > 1 ? null : new Set(rows.map(r => r.volunteer)).size;
const ranked = m => [...m].sort((a, b) => b[1] - a[1]);
const splitBar = (rows, full) => {           // bar split by type of work; full = hours that fill the width
  const g = sum(rows, r => r.group);
  return `<div class="bar">${Object.keys(COLORS).filter(k => g.get(k)).map(k =>
    `<i style="--c:${COLORS[k]};width:${g.get(k) / full * 100}%"></i>`).join('')}</div>`;
};

/* 5. Drawing ------------------------------------------------------------------ */
const circles = L.layerGroup().addTo(map), circleOf = new Map();
let siteRows = new Map();

function draw() {
  const rows = data.table.filter(r => keep(r));
  siteRows = Map.groupBy ? Map.groupBy(rows, r => r.place) : rows.reduce((m, r) => (m.set(r.place, [...(m.get(r.place) ?? []), r]), m), new Map());
  const total = rows.reduce((s, r) => s + r.hours, 0);
  const totals = ranked(sum(rows, r => r.place));
  const mapped = totals.filter(([p]) => siteByName.has(p));
  const mappedHours = mapped.reduce((s, x) => s + x[1], 0);

  const date = d => { const [y, m, day] = d.split('-'); return `${MONTHS[m - 1]} ${+day}, ${y}`; };
  const span = Object.entries(data.quarters).filter(([q]) => inPeriod(q)).map(x => x[1]);
  $('period').textContent = `${date(span.map(y => y.first).sort()[0])} to ${date(span.map(y => y.last).sort().at(-1))}${pick.quarters.size ? `, ${[...pick.quarters].sort().join(' and ').replace(/ and (?=.* and )/g, ', ')} only` : ''}. ${V.note}`;
  $('figures').innerHTML = [['Hours', num(total)], people(rows) === null ? [`Volunteers (pick a ${pick.year ? 'quarter' : 'year'})`, '–'] : ['Volunteers', num(people(rows))], [V.count, view === 'streams' ? new Set(mapped.map(([p]) => siteByName.get(p).stream)).size : mapped.length],
    [V.share, total ? Math.round(mappedHours / total * 100) + '%' : '0%']]
    .map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('');

  drawCircles(mapped.filter(([p]) => siteByName.get(p).lat));
  drawStreams(rows);
  drawTime();
  drawSiteList(mapped);
  drawOffMap(rows.filter(r => !siteByName.has(r.place)), total);
}

function drawCircles(mapped) {
  const open = circles.getLayers().find(c => c.isPopupOpen())?.siteName;
  circles.clearLayers(); circleOf.clear();
  for (const [name, hours] of mapped) {                  // biggest first, so small ones stay on top
    const s = siteByName.get(name), rows = siteRows.get(name);
    const lead = ranked(sum(rows, r => r.group))[0][0];
    const c = L.circleMarker([+s.lat, +s.lon], {
      radius: Math.max(4, V.biggest * Math.sqrt(hours / maxHours)),       // area, not radius, shows hours
      color: '#fff', weight: 1.5, fillColor: COLORS[lead], fillOpacity: .82
    }).bindTooltip(`${esc(name)}: ${hrs(hours)}`).bindPopup(() => popup(s, rows, hours), { autoPanPaddingTopLeft: [50, 12], autoPanPaddingBottomRight: [12, 70] });
    c.siteName = name;
    circles.addLayer(c); circleOf.set(name, c);
  }
  if (open) circleOf.get(open)?.openPopup();
  const size = h => { const d = 2 * Math.max(4, V.biggest * Math.sqrt(h / maxHours)); return `<div><span class="w"><b style="width:${d}px;height:${d}px"></b></span>${h} h</div>`; };
  key.getContainer().innerHTML = '<strong>Circle area = hours</strong>' + V.sizes.filter(h => h <= maxHours).map(size).join('') + `<p>Color: largest type of work${view === 'streams' ? '<br>Line width: hours on the stream' : ''}</p>`;
}

function popup(s, rows, hours) {
  const acts = ranked(sum(rows, r => r.activity)), n = rows.reduce((t, r) => t + r.entries, 0), v = people(rows);
  return `<h3>${esc(s.name)}</h3><p>${esc(s[V.area])}${s.accuracy === 'approximate' ? ', approximate position' : ''}</p>
    <p><strong>${hrs(hours)}</strong> ${v === null ? '' : `from ${v} volunteer${v > 1 ? 's' : ''} `}in ${n} log ${n > 1 ? 'entries' : 'entry'}</p>
    <div class="rows">${acts.slice(0, 5).map(([a, h]) => `<div><span>${esc(a)}</span><span>${hrs(h)}</span>${splitBar(rows.filter(r => r.activity === a), acts[0][1])}</div>`).join('')}
    ${acts.length > 5 ? `<div>and ${acts.length - 5} more activit${acts.length > 6 ? 'ies' : 'y'}</div>` : ''}</div>`;
}

/* Streams view: one line per stream, as wide as its hours */
const lineOf = new Map(), lineLayer = L.layerGroup(), nameLayer = L.layerGroup();
let streamRows = new Map();
function addStreams(geojson) {
  map.createPane('streams').style.zIndex = 390;                       // above roads, below circles
  for (const f of geojson.features) {
    const name = f.properties.name, path = f.geometry.coordinates.map(([x, y]) => [y, x]);
    const line = L.polyline(path, { pane: 'streams', renderer: L.svg({ pane: 'streams', padding: .5 }), color: STREAM_BLUE, lineCap: 'round', lineJoin: 'round' })
      .bindTooltip('', { sticky: true }).bindPopup(() => streamPopup(name), { autoPanPaddingTopLeft: [50, 12], autoPanPaddingBottomRight: [12, 70] });
    lineOf.set(name, line); lineLayer.addLayer(line);
    const [x, y] = f.properties.label;
    nameLayer.addLayer(L.marker([y, x], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'place water', html: esc(name), iconSize: null }) }));
  }
}
function drawStreams(rows) {
  const on = view === 'streams';
  for (const l of [lineLayer, nameLayer]) on ? map.addLayer(l) : map.removeLayer(l);
  if (!on) return;
  streamRows = new Map();
  for (const r of rows) {
    const s = siteByName.get(r.place)?.stream;
    if (s) streamRows.set(s, [...(streamRows.get(s) ?? []), r]);
  }
  const hours = s => (streamRows.get(s) ?? []).reduce((t, r) => t + r.hours, 0);
  const top = Math.max(1, ...[...lineOf.keys()].map(hours));
  for (const [name, line] of lineOf) {
    const h = hours(name);
    line.setStyle({ weight: h ? 3 + 11 * h / top : 2, opacity: h ? .85 : .5 });
    line.setTooltipContent(`${esc(name)}: ${h ? hrs(h) : 'no hours logged'}`);
  }
}
function streamPopup(name) {
  const rows = streamRows.get(name) ?? [], hours = rows.reduce((t, r) => t + r.hours, 0);
  if (!rows.length) return `<h3>${esc(name)}</h3><p>No hours logged with these filters.</p>`;
  const kinds = ranked(sum(rows, r => r.group)), places = ranked(sum(rows, r => r.place)), v = people(rows);
  return `<h3>${esc(name)}</h3><p><strong>${hrs(hours)}</strong>${v === null ? '' : ` from ${v} volunteer${v > 1 ? 's' : ''}`}</p>
    <div class="rows">${kinds.map(([k, h]) => `<div><span>${esc(k)}</span><span>${hrs(h)}</span>${splitBar(rows.filter(r => r.group === k), kinds[0][1])}</div>`).join('')}</div>
    <p style="margin-top:10px">${places.map(([p, h]) => `${esc(p.replace(name + ' (place', '(place').replace(/^\(place not stated\)/, 'Place not stated'))}: ${hrs(h)}`).join('<br>')}</p>`;
}
function drawStreamList() {
  const q = $('search').value.trim().toLowerCase();
  const list = ranked(new Map([...streamRows].map(([s, r]) => [s, r.reduce((t, x) => t + x.hours, 0)]))), top = list[0]?.[1] ?? 1;
  $('sites').innerHTML = list.filter(([s]) => s.toLowerCase().includes(q)).map(([s, h]) =>
    `<li><button type="button" data-stream="${esc(s)}"><span>${esc(s)}</span><span>${hrs(h)}</span>${splitBar(streamRows.get(s), top)}</button></li>`).join('')
    || '<li>No stream matches these filters.</li>';
}
function showStream(name) {
  const line = lineOf.get(name), dots = [...circleOf].filter(([p]) => siteByName.get(p).stream === name).map(x => x[1]);
  if (line) { map.fitBounds(line.getBounds(), { padding: [40, 40], maxZoom: 15, animate: false }); line.openPopup(); }
  else if (dots.length) { map.setView(dots[0].getLatLng(), 13, { animate: false }); L.popup().setLatLng(dots[0].getLatLng()).setContent(streamPopup(name)).openOn(map); }
  if (innerWidth <= 860) $('mapbox').scrollIntoView({ block: 'center' });
}

// One bar per year when several years are showing, otherwise one bar per month
function drawTime() {
  const years = yearsIn(data), byYear = !pick.year && years.length > 1, unit = byYear ? 'year' : 'month';
  const rows = data.table.filter(r => keep(r, 'month'));
  const bars = byYear ? years : [...new Set(data.table.filter(r => inPeriod(r.quarter)).map(r => r.month))].sort();
  const totals = sum(rows, r => r[unit]), top = Math.max(1, ...totals.values());
  $('charttitle').textContent = byYear ? 'Hours by year' : `Hours by month, ${pick.year || years[0]}`;
  $('charthint').textContent = byYear ? 'Select a year to see its months.' : 'Select a month to filter the map.';
  $('months').innerHTML = bars.map(b => {
    const g = sum(rows.filter(r => r[unit] === b), r => r.group), short = byYear ? b : MONTHS[b.slice(5) - 1];
    const text = `${byYear ? b : short + ' ' + b.slice(0, 4)}, ${hrs(totals.get(b) ?? 0)}`;
    return `<button type="button" id="t${b}" data-${unit}="${b}" aria-pressed="${pick[unit] === b}" title="${text}" aria-label="${text}">
      ${Object.keys(COLORS).filter(k => g.get(k)).map(k => `<i style="--c:${COLORS[k]};height:${g.get(k) / top * 92}px"></i>`).join('')}${short}</button>`;
  }).join('');
}

function drawSiteList(mapped) {
  if (view === 'streams') return drawStreamList();
  const q = $('search').value.trim().toLowerCase(), top = mapped[0]?.[1] ?? 1;
  const list = mapped.filter(([n]) => n.toLowerCase().includes(q));
  $('sites').innerHTML = list.map(([n, h]) =>
    `<li><button type="button" data-site="${esc(n)}"><span>${esc(n)}</span><span>${hrs(h)}</span>${splitBar(siteRows.get(n), top)}</button></li>`).join('')
    || '<li>No mapped site matches these filters.</li>';
}

function drawOffMap(rows, total) {
  const off = rows.reduce((s, r) => s + r.hours, 0), acts = ranked(sum(rows, r => r.activity));
  $('offmap').hidden = !off;
  $('offtitle').textContent = `${num(off)} of ${num(total)} hours ${V.off}`;
  $('offlist').innerHTML = acts.slice(0, 12).map(([a, h]) =>
    `<div><span>${esc(a)}</span><span>${hrs(h)}</span>${splitBar(rows.filter(r => r.activity === a), acts[0][1])}</div>`).join('')
    + (acts.length > 12 ? `<div>${acts.length - 12} other activities<span>${hrs(acts.slice(12).reduce((s, x) => s + x[1], 0))}</span></div>` : '');
}

/* 6. Controls -------------------------------------------------------------------- */
function fillSelects() {
  const fill = (el, first, list, value) => {
    el.innerHTML = `<option value="">${first}</option>` + list.sort().map(x => `<option>${esc(x)}</option>`).join('');
    el.value = value;
  };
  fill($('year'), 'All years', yearsIn(data), pick.year);
  drawQuarters();
  fill($('activity'), 'All activities', data.kinds.filter(a => pick.groups.has(a.group)).map(a => a.name), pick.activity);
  fill($('jurisdiction'), V.areaAll, [...new Set(sites.map(s => s[V.area]))], pick.jurisdiction);
  $('groups').innerHTML = Object.entries(COLORS).map(([g, c]) =>
    `<button type="button" data-group="${g}" aria-pressed="${pick.groups.has(g)}" style="--c:${c}"><i></i>${g}</button>`).join('');
}
$('groups').onclick = e => {
  const g = e.target.closest('button')?.dataset.group; if (!g) return;
  pick.groups.has(g) ? pick.groups.delete(g) : pick.groups.add(g);
  if (!pick.groups.size) pick.groups = new Set(Object.keys(COLORS));      // never leave an empty map
  if (!data.kinds.some(a => a.name === pick.activity && pick.groups.has(a.group))) pick.activity = '';
  fillSelects(); draw();
  document.querySelector(`[data-group="${g}"]`).focus();
};
$('activity').onchange = e => { pick.activity = e.target.value; draw(); };
$('jurisdiction').onchange = e => { pick.jurisdiction = e.target.value; draw(); };
// Quarter slicer: click one or several; click again to release. None pressed means the whole period.
function drawQuarters() {
  const have = new Set(Object.keys(data.quarters).filter(q => !pick.year || q.startsWith(pick.year)).map(q => q.slice(5)));
  for (const q of pick.quarters) if (!have.has(q)) pick.quarters.delete(q);
  $('quarters').innerHTML = ['Q1', 'Q2', 'Q3', 'Q4'].map(q =>
    `<button type="button" id="b${q}" data-quarter="${q}" aria-pressed="${pick.quarters.has(q)}" ${have.has(q) ? '' : 'disabled title="No data"'}>${q}</button>`).join('');
}
$('quarters').onclick = e => {
  const q = e.target.closest('button')?.dataset.quarter; if (!q) return;
  pick.quarters.has(q) ? pick.quarters.delete(q) : pick.quarters.add(q);
  pick.month = ''; drawQuarters(); draw(); $('b' + q).focus();
};
function pickYear(y) { pick.year = y; pick.month = ''; $('year').value = y; drawQuarters(); setScale(); draw(); }
$('year').onchange = e => pickYear(e.target.value);
$('months').onclick = e => {
  const { year, month } = e.target.closest('button')?.dataset ?? {};
  if (year) { pickYear(year); $('year').focus({ preventScroll: true }); }
  if (month) { pick.month = pick.month === month ? '' : month; draw(); $('t' + month)?.focus(); }
};
$('reset').onclick = () => {
  Object.assign(pick, { groups: new Set(Object.keys(COLORS)), activity: '', jurisdiction: '', year: '', quarters: new Set(), month: '' });
  $('search').value = ''; setScale(); fillSelects(); draw();
};
$('search').oninput = () => draw();
$('sites').onclick = e => {
  const { site: n, stream } = e.target.closest('button')?.dataset ?? {};
  if (stream) return showStream(stream);
  if (!n) return;
  const c = circleOf.get(n);
  map.setView(c.getLatLng(), Math.max(map.getZoom(), 14), { animate: false });
  c.openPopup();
  if (innerWidth <= 860) $('mapbox').scrollIntoView({ block: 'center' });
};
addEventListener('hashchange', () => {
  const next = location.hash === '#streams' ? 'streams' : 'all';
  if (next === view || !data) return;
  view = next; setView(); map.fitBounds(HOME_VIEW);
});
$('home').onclick = () => { map.closePopup(); map.fitBounds(HOME_VIEW); };
$('all').onclick = () => { map.closePopup(); map.fitBounds(REGION_VIEW); };
new ResizeObserver(() => map.invalidateSize()).observe($('map'));

/* 7. Updating -----------------------------------------------------------------------
   Visitors never see this panel. It appears in two places only: the private Claude copy, for people
   who can edit it, and a copy run on your own computer with "python -m http.server". */
let pending = null, store = null, before = null;     // before = the data on the map when a file was chosen

$('file').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  $('status').textContent = 'Reading the file…'; $('report').textContent = $('yearpick').textContent = ''; $('actions').hidden = true;
  try {
    await loadExcelReader();
    const result = convert(readWorkbook(XLSX, await file.arrayBuffer()), siteLists.all, file.name, siteLists.streams);
    before ??= data;
    chooseQuarters(result.data);
    $('status').textContent += ` ${num(result.skipped)} rows in the file were left out (training, chapter admin or incomplete).`;
    $('report').innerHTML = result.unmatched.length ? `<h2>Places typed in the export but not in sites.csv</h2>
      <p>Add a row, or an alias on an existing row, for any that matter. This list is not saved.</p>
      <ul>${result.unmatched.slice(0, 60).map(([t, x]) => `<li>${esc(t)}: ${hrs(x)}</li>`).join('')}</ul>` : '';
  } catch (err) { $('status').textContent = 'That file could not be used. ' + err.message; }
};

// One tick box per quarter in the file. A quarter starts unticked when the file holds under half the hours
// already on the map, because that is usually a few stray entries and not the whole quarter.
function chooseQuarters(fresh) {
  const total = (d, y) => d.rows.reduce((s, r) => s + (quarterOf(r[0]) === y ? r[4] : 0), 0);
  const list = Object.keys(fresh.quarters).sort().map(y => ({ y, now: total(before, y), next: total(fresh, y) }));
  $('yearpick').innerHTML = list.map(({ y, now, next }) => `<label><input type="checkbox" value="${y}" ${next >= now / 2 ? 'checked' : ''}>
    <span>${now ? `Replace ${y}: ${num(now)} h now, ${num(next)} h in this file` : `Add ${y}: ${num(next)} h`}</span></label>`).join('');
  const apply = () => {
    const chosen = new Set([...$('yearpick').querySelectorAll(':checked')].map(c => c.value));
    pending = chosen.size ? mergeQuarters(before, fresh, chosen) : null;
    use(pending ? structuredClone(pending) : before);
    $('actions').hidden = !pending;
    $('status').textContent = pending ? 'Showing the result on this screen only.' : 'No quarter is ticked, so nothing changes.';
  };
  $('yearpick').onchange = apply;
  apply();
}

function loadExcelReader() {           // SheetJS is only fetched when somebody updates the data
  if (window.XLSX) return;
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = ok; s.onerror = () => no(new Error('The Excel reader did not load; check the connection.'));
    document.head.append(s);
  });
}

// data.json, for hosting on GitHub Pages: replace the old file with this one
$('download').onclick = async () => {
  const text = JSON.stringify(pending);
  before = null;                     // a second file chosen now builds on this result
  try {
    if (window.claude) {
      const d = await claude.use('downloads');
      if (!d) throw new Error('downloads are not available in this view');
      await d.save({ filename: 'data.json', data: text });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = 'data.json'; a.click();
    }
  } catch (e) { $('status').textContent = 'data.json was not saved: ' + (e.message ?? 'cancelled'); }
};

// Shared storage, when the page runs as a Claude artifact. Rows are saved in parts, and the
// "current" record is switched last, so viewers never see a half-written update.
async function connectStore() {
  if (!window.claude) return;
  store = await claude.use('db'); if (!store) return;
  const user = await claude.use('user');
  if (user && await user.canEdit()) $('publish').hidden = $('update').hidden = false;
  let shown = '';
  store.doc('dataset/current').onSnapshot(async snap => {
    const c = snap.data(); if (!c || c.version === shown || pending) return;
    try {
      const parts = await Promise.all(Array.from({ length: c.parts }, (_, i) => store.doc(`versions/${c.version}-${i}`).get()));
      if (parts.some(p => !p.exists)) return;
      shown = c.version;
      use({ ...JSON.parse(c.about), rows: parts.flatMap(p => JSON.parse(p.data().rows)) });
    } catch (e) { $('status').textContent = 'The saved update could not be read; showing the original data.'; }
  }, () => {});
}
$('publish').onclick = async () => {
  $('publish').disabled = true; $('status').textContent = 'Saving…';
  try {
    const { rows, ...about } = pending, version = 'v' + Date.now(), size = 3000;
    const old = (await store.doc('dataset/current').get()).data();
    const parts = Math.ceil(rows.length / size);
    for (let i = 0; i < parts; i++) await store.doc(`versions/${version}-${i}`).set({ rows: JSON.stringify(rows.slice(i * size, (i + 1) * size)) });
    await store.doc('dataset/current').set({ version, parts, about: JSON.stringify(about) });
    pending = before = null; $('yearpick').textContent = '';
    $('status').textContent = 'Saved. Everyone who opens this map now sees this data.';
    $('actions').hidden = true;
    if (old) for (let i = 0; i < old.parts; i++) store.doc(`versions/${old.version}-${i}`).delete().catch(() => {});
  } catch (e) { $('status').textContent = 'Not saved: ' + (e.message ?? e.code); }
  $('publish').disabled = false;
};

// Public website: take the panel out of the page altogether
if (!window.claude) {
  if (['localhost', '127.0.0.1'].includes(location.hostname)) $('update').hidden = false;
  else $('update').remove();
}

start();
