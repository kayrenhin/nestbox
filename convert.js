/* convert.js: turns the VMN volunteer export into the small, name-free table the map uses.
   Runs in the browser when someone loads a new export; nothing is uploaded by this file. */

// Only field-service hours go on the map. Continuing education and chapter admin are left out.
const GROUPS = {
  'VMN Stewardship': 'Stewardship',
  'VMN Education and Outreach': 'Education',
  'VMN Citizen Science': 'Citizen science'
};
const REMOTE = '~Home, online or remote';
const NO_SITE = '~No specific site recorded';

// "Ft. C. F. Smith Park" -> "fort c f smith park", so spelling variants compare equal
function norm(text) {
  return String(text ?? '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/\bft\b/g, 'fort');
}

// '2025-05' or '2025-05-17' -> '2025 Q2' (calendar quarters)
const quarterOf = date => date.slice(0, 4) + ' Q' + Math.ceil(date.slice(5, 7) / 3);

// Small CSV reader for sites.csv (no quoted commas allowed in that file)
function readCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/).map(line => line.split(','));
  return lines.map(cells => Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()])));
}

// One entry -> the name of a site in sites.csv, or REMOTE, or NO_SITE
function findSite(row, aliases) {
  const match = text => aliases.find(a => (' ' + text + ' ').includes(' ' + a.text + ' ')
                                       || (a.text.length > 7 && text.includes(a.text)))?.site;
  // 1. Drop-down fields first: they are the most reliable
  for (const field of ['Park - Arlington', 'Park - Alexandria', 'Park - Fairfax', 'Park - Falls Church',
    'Park - National Park Service (NPS)', 'Park - NOVA Park', 'Nature Center', 'Native Plant Nursery',
    'Nature Conservancy Property', 'School', 'Ecologically Significant Private Property']) {
    const value = row['FF - ' + field];
    if (!value || /other \(enter/i.test(value)) continue;
    const site = match(norm(field.replace('Park - ', '') + ' ' + value));
    if (site) return site;
  }
  // 2. Then the free-text location, unless it says the work was done from home or online
  const typed = norm((row['FF - Location'] ?? '') + ' ' + (row['FF - Other Location'] ?? ''));
  if (/\b(home|computer|backyard|back yard|zoom|virtual|online|on line|phone|email)\b/.test(typed)) return REMOTE;
  if (typed) {
    const site = match(norm(row['FF - Jurisdiction']).split(' ')[0] + ' ' + typed);
    if (site) return site;
  }
  // 3. Finally the activity itself, when its name contains a place ("Pollutant Monitoring Gulf Branch")
  return match(norm(row.ActivityName)) ?? NO_SITE;
}

/* Streams view: which entries belong, what kind of work, and which stream(s) the description names */
const isStreamWork = r => /stream|pollutant monitoring/i.test(r.ActivityName);

function streamType(r, text) {
  if (/cleanup/i.test(r.ActivityName)) return 'Cleanup';
  if (/pollutant/i.test(r.ActivityName) || /nitrogen|nutrient|suspended|culpep/.test(text)) return 'Nutrient study';
  if (/bacteria|e coli|salt|salin|chloride|\b(fmr|lbr|dr|ulb|llb) ?\d/.test(text)) return 'Bacteria and salt';
  if (/macro|invert|benthic/.test(text)) return 'Macroinvertebrates';
  return 'Type not stated';
}

// Returns one or more places from streams.csv. Aliases are tried longest first and each match is removed
// from the text, so "little pimmit run" is never also counted as "pimmit run".
function findStreams(text, aliases) {
  let left = ' ' + text + ' ';
  const found = new Map();
  for (const a of aliases) {
    const hit = ' ' + a.text;                     // whole word at the start; plural or suffix allowed at the end
    const at = a.text.length > 5 ? left.indexOf(hit) : left.indexOf(hit + ' ');
    if (at < 0) continue;
    left = left.slice(0, at) + ' ' + left.slice(at + hit.length);
    for (const same of aliases) if (same.text === a.text) found.set(same.site, same);   // "dr 1 2" names two sites
  }
  // Naming a park beats naming only the stream it is on
  const exact = [...found.values()].filter(a => a.exact).map(a => a.stream);
  const keep = [...found.values()].filter(a => a.exact || !exact.includes(a.stream)).map(a => a.site);
  return keep.length ? keep : [NO_STREAM];
}
const NO_STREAM = '~No stream named';

function convert(rows, sites, sourceName, streams = []) {
  // Longest alias first, so "lubber run community" is tried before "lubber run"
  const aliases = sites.flatMap(s => s.aliases.split('|').map(a => ({ text: norm(a), site: s.name })))
    .sort((a, b) => b.text.length - a.text.length);

  const kept = rows.filter(r => GROUPS[r.ActivityReportGroupName] && r.HoursWorked > 0 && r.DateVolunteered);
  if (!kept.length) throw new Error('No volunteer entries found. The file needs the columns DateVolunteered, HoursWorked, ActivityName and ActivityReportGroupName.');

  // Names become numbers in random order. The name list is discarded when this function ends.
  const people = [...new Set(kept.map(r => norm(r.FirstName + ' ' + r.LastName)))];
  for (let i = people.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [people[i], people[j]] = [people[j], people[i]];
  }
  const personNo = new Map(people.map((p, i) => [p, i]));

  const places = [], activities = [], totals = new Map(), unmatched = new Map();
  const st = { places: [], activities: [], totals: new Map() };
  const streamAliases = streams.flatMap(s => s.aliases.split('|').map(a =>
    ({ text: norm(a), site: s.name, stream: s.stream, exact: !!s.lat }))).sort((a, b) => b.text.length - a.text.length);
  const index = (list, value) => { let i = list.indexOf(value); if (i < 0) i = list.push(value) - 1; return i; };
  const quarters = {};                              // per quarter: first day, last day, number of entries

  for (const r of kept) {
    const day = isoDay(r.DateVolunteered);
    const y = quarters[quarterOf(day)] ??= { first: day, last: day, entries: 0, source: sourceName };
    if (day < y.first) y.first = day;
    if (day > y.last) y.last = day;
    y.entries += 1;
    const site = findSite(r, aliases);
    if (site === NO_SITE && r['FF - Location']) {
      const t = String(r['FF - Location']).trim();
      unmatched.set(t, (unmatched.get(t) ?? 0) + r.HoursWorked);
    }
    // Add up hours per month + place + activity + person
    const person = personNo.get(norm(r.FirstName + ' ' + r.LastName));
    const add = (into, p, a, h) => {
      const key = [day.slice(0, 7), p, a, person].join(','), t = into.get(key) ?? [0, 0];
      t[0] += h; t[1] += 1;
      into.set(key, t);
    };
    add(totals, index(places, site), index(activities, r.ActivityName.trim() + '|' + GROUPS[r.ActivityReportGroupName]), r.HoursWorked);

    // Streams view: the description is read here for a stream name and then dropped, never saved
    if (streams.length && isStreamWork(r)) {
      const text = norm([r['FF - Description'], r['FF - Location'], /pollutant/i.test(r.ActivityName) ? r.ActivityName : ''].join(' '));
      const kind = streamType(r, text), names = findStreams(text, streamAliases);
      for (const n of names) add(st.totals, index(st.places, n), index(st.activities, kind + '|' + kind), r.HoursWorked / names.length);
    }
  }
  const pack = map => [...map].map(([k, [h, n]]) => {
    const [m, p, a, v] = k.split(',');
    return [m, +p, +a, +v, Math.round(h * 100) / 100, n];
  });
  const named = list => list.map(a => { const [name, group] = a.split('|'); return { name, group }; });

  return {
    data: {
      quarters, places,
      activities: named(activities),
      columns: ['month', 'place', 'activity', 'volunteer', 'hours', 'entries'],
      streams: { places: st.places, activities: named(st.activities), rows: pack(st.totals) },
      rows: pack(totals)
    },
    skipped: rows.length - kept.length,
    unmatched: [...unmatched].sort((a, b) => b[1] - a[1])   // shown to the person updating, never saved
  };
}

// Put the chosen quarters of a new export into the data already on the map; the others stay as they are.
// Volunteer numbers are random per export, so the new ones are shifted to keep the two sets apart.
function mergeQuarters(old, fresh, chosen) {
  const none = { places: [], activities: [], rows: [] };
  const out = { quarters: {}, places: [], activities: [], columns: fresh.columns, rows: [] };
  // The streams table has the same shape, so it is merged the same way
  if (fresh.streams) out.streams = mergeQuarters({ ...(old.streams ?? none), quarters: {} }, { ...fresh.streams, quarters: {} }, chosen);
  const shift = old.rows.reduce((m, r) => Math.max(m, r[3] + 1), 0);
  const placeNo = new Map(), activityNo = new Map();
  const add = (map, list, id, value) => { if (!map.has(id)) map.set(id, list.push(value) - 1); return map.get(id); };
  const take = (data, wanted, plus) => {
    for (const q in data.quarters) if (wanted(q)) out.quarters[q] = { ...data.quarters[q], batch: (data.quarters[q].batch ?? 0) + plus };
    for (const [m, p, a, v, h, n] of data.rows) {
      if (!wanted(quarterOf(m))) continue;
      const act = data.activities[a];
      out.rows.push([m, add(placeNo, out.places, data.places[p], data.places[p]),
        add(activityNo, out.activities, act.name + '|' + act.group, act), v + plus, h, n]);
    }
  };
  take(old, q => !chosen.has(q), 0);
  take(fresh, q => chosen.has(q), shift);          // "batch" records which export a quarter came from
  return out;
}

function isoDay(d) {
  if (!(d instanceof Date)) d = new Date(d);
  d = new Date(d.getTime() + 12 * 3600e3);   // noon, so no time zone can move the date
  return d.toISOString().slice(0, 10);
}

// Pick the worksheet with the most detail: the one with the most of the expected columns
function readWorkbook(XLSX, bytes) {
  const book = XLSX.read(bytes, { cellDates: true, UTC: true });
  let best = [], score = -1;
  for (const name of book.SheetNames) {
    const head = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, range: 0 })[0] ?? [];
    const s = head.includes('DateVolunteered') ? head.length : -1;
    if (s > score) { score = s; best = XLSX.utils.sheet_to_json(book.Sheets[name], { UTC: true }); }
  }
  return best;
}

if (typeof module !== 'undefined') module.exports = { convert, mergeQuarters, readCsv, readWorkbook };
