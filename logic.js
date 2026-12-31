/* Season logic: turns weekly box checks into finished nests, checks them, and totals them for VBS.
   No screen code here, so it can be tested on its own. */
const SPECIES = [
  ['BB', 'Eastern Bluebird', 'BB'], ['CC', 'Carolina Chickadee', 'C'], ['TS', 'Tree Swallow', 'TS'],
  ['HW', 'House Wren', 'HW'], ['CW', 'Carolina Wren', 'O'], ['TT', 'Tufted Titmouse', 'O'],
  ['WN', 'White-breasted Nuthatch', 'O'], ['ON', 'Other bird', 'O'],
  ['HS', 'House Sparrow', 'HS'], ['US', 'Not sure yet', 'US']
];
const STATUS = [
  ['empty', 'Empty'], ['nest', 'Nest, no eggs yet'], ['eggs', 'Eggs'], ['young', 'Young'],
  ['closed', 'Active, left closed'], ['old', 'Old nest, not in use'], ['skip', 'Not checked']
];
const AGES = [['1', 'Newly hatched to 2 days', 1], ['4', '3 to 5 days', 4], ['7', '6 to 8 days', 7],
  ['10', '9 to 11 days', 10], ['13', '12 days or more', 13], ['u', "Couldn't tell", null]];
const OUTCOMES = [['fledged', 'At least one fledged'], ['failed', 'Failed: none fledged'],
  ['noeggs', 'Ended before any eggs'], ['unknown', "Can't tell"]];
/* Order matches columns AG to AP on the VBS form */
const DISRUPTORS = [['insect', 'Insects or spiders'], ['hs', 'House Sparrow'], ['bbt', 'Bluebird takeover'],
  ['tst', 'Tree Swallow takeover'], ['hwt', 'House Wren takeover'], ['snake', 'Snake'],
  ['mammal', 'Cat, opossum or raccoon'], ['vandal', 'Vandalism'], ['bear', 'Bear'], ['other', 'Other or unknown']];
/* Order matches columns AQ to AT */
const EFFECTS = [['unh', 'Unhatched eggs in nest'], ['eggs', 'Missing or damaged eggs'],
  ['young', 'Missing or dead young'], ['adult', 'Dead adult']];
/* Order matches columns AU to BS */
const TRAITS = [
  ['build', 'Construction', 0, [['rect', 'Rectangular / Carl Little'], ['two', '2 hole'], ['pet', 'Peterson'], ['gil', 'Gilbertson (PVC)'], ['ox', 'Other']]],
  ['hole', 'Opening', 0, [['round', '1 1/2" round'], ['oval', 'Oval'], ['ox', 'Other']]],
  ['mount', 'Mounting', 0, [['pole', 'Metal pole'], ['lunch', 'Lunch box (on fence, post, tree or building)'], ['ox', 'Other']]],
  ['ctrl', 'Controls (all that apply)', 1, [['noel', 'Noel guard'], ['b8', 'Stovepipe baffle 8"'], ['b6', 'Stovepipe baffle 6"'], ['pair', 'Box pairs'], ['ox', 'Other']]],
  ['prop', 'Property', 0, [['park', 'Park'], ['school', 'School'], ['cem', 'Cemetery'], ['golf', 'Golf course'], ['ox', 'Other']]],
  ['hab', 'Habitat', 0, [['mow', 'Mowed grass'], ['mead', 'Meadow / long grass'], ['wood', 'Wooded area'], ['ox', 'Other']]]
];
const lab = (list, k) => (list.find(x => x[0] === k) || [, ''])[1];
const spName = o => !o || !o.species ? 'Unknown bird' : o.species === 'ON' && o.sname ? o.sname : lab(SPECIES, o.species);
const group = k => (SPECIES.find(x => x[0] === k) || [])[2];
const isNum = v => typeof v === 'number' && isFinite(v);
const day = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const fromDay = n => new Date(n * 864e5).toISOString().slice(0, 10);
const gap = (a, b) => day(b) - day(a);
const validDate = s => /^20\d\d-\d\d-\d\d$/.test(s || '');
const short = s => validDate(s) ? +s.slice(5, 7) + '/' + +s.slice(8) : 'unknown';
const ACTIVE = ['nest', 'eggs', 'young', 'closed'];

const byDate = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));

/* Walk one box's checks in date order and split them into nests. */
function nestsIn(visits, box) {
  const out = []; let cur = null;
  for (const v of [...visits].sort(byDate)) {
    const c = v.checks && v.checks[box]; if (!c || !c.status) continue;
    if (c.prior) { const n = cur || { box, checks: [] }; n.result = c.prior; n.ended = v.date; if (!cur) out.push(n); cur = null; }
    if (ACTIVE.includes(c.status)) {
      if (!cur) { cur = { box, checks: [] }; out.push(cur); }
      cur.checks.push({ date: v.date, ...c });
      if (c.today) { cur.result = c.today; cur.ended = v.date; cur = null; }
    }
  }
  return out;
}
/* Reads "38.84, -77.10" from typed or pasted text */
function readGeo(s) { const m = /(-?\d{1,2}\.\d+)\s*°?\s*[, \t]\s*(-?\d{1,3}\.\d+)/.exec(s || ''); return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? { lat: +m[1], lng: +m[2], at: m.index } : null; }
/* One location per line, such as "Box 1-1: 38.12345, -77.12345" */
function readList(text) {
  const out = [], bad = []; for (const l of String(text).split(/\r?\n/)) { if (!l.trim()) continue; const g = readGeo(l), name = g ? l.slice(0, g.at).replace(/^[\s*•\-–]+/, '').replace(/^(nest\s*box|box|location|site)\b\s*#?/i, '').replace(/[\s:,;=]+$/, '').trim() : ''; if (g && name && name.length <= 30 && !out.some(x => x.name === name)) out.push({ name, lat: g.lat, lng: g.lng }); else bad.push(l.trim()); }
  return { out, bad };
}
const hasGeo = b => isNum(b.lat) && isNum(b.lng);
/* The unfinished nest in a box just before a date, or null. */
function activeNest(visits, box, date, skipId) {
  const n = nestsIn(visits.filter(v => v.id !== skipId && v.date <= date), box).pop();
  return n && !n.result ? n : null;
}
const maxOf = (n, k) => Math.max(0, ...n.checks.map(c => isNum(c[k]) ? c[k] : 0));
const nestSpecies = n => { const c = [...n.checks].reverse().find(c => c.species && c.species !== 'US') || n.checks[n.checks.length - 1] || {}; return { species: c.species || 'US', sname: c.sname || '' }; };

/* Start the "how did it end" answers from what was already recorded. */
function suggest(nest, date) {
  const ch = nest.checks.map(c => c.status === 'closed' && c.live === 'u' ? { ...c, live: undefined } : c), eggs = maxOf(nest, 'eggs'), young = Math.max(0, ...ch.map(c => (isNum(c.live) ? c.live : 0) + (isNum(c.dead) ? c.dead : 0)));
  const r = { ...nestSpecies(nest), outcome: '', eggs: Math.max(eggs, young) || (ch.some(c => c.eggs === 'u' || c.live === 'u') ? 'u' : 0), hatched: young || (ch.some(c => c.live === 'u') ? 'u' : 0), fledged: null,
    firstEgg: '', firstEggHow: '', hatch: '', hatchHow: '', fledge: '', fledgeHow: '', disr: [], eff: [], details: '' };
  const fe = ch.findIndex(c => isNum(c.eggs) && c.eggs > 0);
  if (fe >= 0) {
    let d = day(ch[fe].date) - (ch[fe].eggs - 1);
    const before = ch[fe - 1]; if (before && before.eggs === 0) d = Math.max(d, day(before.date));
    r.firstEgg = fromDay(d); r.firstEggHow = 'est';
  }
  const fy = ch.findIndex(c => c.status === 'young');
  if (fy >= 0) {
    const a = AGES.find(x => x[0] === ch[fy].age), prev = ch[fy - 1];
    let d = a && a[2] != null ? day(ch[fy].date) - a[2] : prev ? Math.round((day(prev.date) + day(ch[fy].date)) / 2) : day(ch[fy].date);
    if (prev && prev.status === 'eggs') d = Math.max(d, day(prev.date) + (prev.date === ch[fy].date ? 0 : 1));
    r.hatch = fromDay(Math.min(d, day(ch[fy].date))); r.hatchHow = 'est';
    const last = [...ch].reverse().find(c => c.status === 'young' || c.status === 'closed');
    /* Halfway between last seen and now, but not before the young could be about 15 days old */
    r.fledge = fromDay(Math.min(day(date), Math.max(Math.round((day(last.date) + day(date)) / 2), day(r.hatch) + 15))); r.fledgeHow = 'est';
  }
  if (!r.eggs) r.outcome = 'noeggs';
  return r;
}

/* First egg and first hatch dates that earlier checks already settled for this nest. Monitors see them but don't re-enter them. */
function carried(prior, date) {
  if (!prior || nestSpecies(prior).species === 'HS') return {};
  const s = suggest(prior, date), o = {}; for (const k of ['firstEgg', 'hatch']) if (validDate(s[k])) o[k] = s[k];
  return o.firstEgg && o.hatch && gap(o.firstEgg, o.hatch) <= 0 ? {} : o;  // two estimates that clash stay editable
}
/* Missing or impossible answers in a finished nest (err) and unlikely ones to confirm (warn). */
function checkResult(r, date) {
  const err = [], warn = [];
  if (r.species === 'HS') return { err, warn };  // VBS doesn't monitor House Sparrows
  if (!r.species) err.push('Choose the species.');
  if (!r.outcome) err.push('Choose how the nest ended.');
  if (!r.disr.length) err.push('Choose what disrupted the nest, or "Nothing seen".');
  if ((r.disr.some(d => ['bbt', 'tst', 'hwt', 'other'].includes(d))) && !r.details.trim()) err.push('Add a detail about the takeover or other cause. VBS asks for one.');
  if (r.outcome === 'noeggs' || !r.outcome) return { err, warn };
  if (r.species === 'US') err.push('Eggs were laid, so choose the most likely species.');
  for (const [k, l] of [['eggs', 'eggs laid'], ['hatched', 'eggs that hatched'], ['fledged', 'young that fledged']]) if (r[k] == null) err.push(`Enter the number of ${l}, or "Unknown".`);
  if (r.eggs === 0) err.push('No eggs recorded. Choose "Ended before any eggs", or enter the eggs.');
  if (isNum(r.hatched) && isNum(r.eggs) && r.hatched > r.eggs) err.push(`${r.hatched} hatched is more than ${r.eggs} eggs.`);
  if (isNum(r.fledged) && isNum(r.hatched) && r.fledged > r.hatched) err.push(`${r.fledged} fledged is more than ${r.hatched} hatched.`);
  if (r.outcome === 'fledged' && r.fledged === 0) err.push('The outcome says young fledged, but the number is 0.');
  if (r.outcome === 'failed' && isNum(r.fledged) && r.fledged > 0) err.push('The outcome says none fledged, but the number is above 0.');
  const need = [['firstEgg', 'first egg', r.eggs !== 0], ['hatch', 'first hatch', r.hatched !== 0 && r.hatched != null], ['fledge', 'fledge', r.fledged !== 0 && r.fledged != null]];
  const got = {};
  for (const [k, l, on] of need) {
    if (!on) continue;
    if (!r[k + 'How']) err.push(`Say whether the ${l} date was seen, estimated or unknown.`);
    else if (r[k + 'How'] !== 'unk') {
      if (!validDate(r[k])) err.push(`Enter the ${l} date.`);
      else if (r[k] > date) err.push(`The ${l} date is after this visit.`);
      else got[k] = r[k];
    }
  }
  if (got.firstEgg && got.hatch) { const g = gap(got.firstEgg, got.hatch); if (g <= 0) err.push('First hatch must be after the first egg.'); else if (g < 11 || g > 26) warn.push(`First egg to first hatch is ${g} days. About 13 to 22 is usual.`); }
  if (got.hatch && got.fledge) { const g = gap(got.hatch, got.fledge); if (g <= 0) err.push('Fledging must be after hatching.'); else if (g < 12 || g > 26) warn.push(`Hatch to fledge is ${g} days. About 14 to 22 is usual.`); }
  if (isNum(r.eggs) && isNum(r.hatched) && r.eggs > r.hatched && !r.eff.includes('unh') && !r.eff.includes('eggs')) warn.push(`${r.eggs - r.hatched} of ${r.eggs} eggs didn't hatch. Were they left in the nest, or missing?`);
  if (isNum(r.fledged) && isNum(r.hatched) && r.hatched > r.fledged && !r.eff.includes('young')) warn.push(`${r.hatched - r.fledged} of ${r.hatched} young didn't fledge. Were they missing or dead?`);
  if (isNum(r.eggs) && r.eggs > 8) warn.push(`${r.eggs} eggs is a very large clutch.`);
  return { err, warn };
}

/* Does the answer suggest the earlier nest is over? Then ask. */
function mustAsk(c, prior) {
  if (!prior || !ACTIVE.includes(c.status)) return false;
  const had = k => prior.checks.some(x => x.status === k), was = nestSpecies(prior).species;
  if (c.species === 'HS' && was === 'HS') return false;
  return (c.status === 'nest' && (had('eggs') || had('young'))) || (c.status === 'eggs' && had('young')) ||
    !!(c.species && c.species !== 'US' && was !== 'US' && c.species !== was);
}
function checkBox(c, prior, date) {
  const err = [], warn = [];
  if (!c || !c.status) return { err: ['Choose what you found.'], warn };
  if (c.status === 'skip') return { err, warn };
  const act = ACTIVE.includes(c.status);
  if (c.status === 'old') { if (!c.species) err.push('Choose the species, or "Not sure yet".'); if (c.species === 'ON' && !(c.sname || '').trim()) err.push('Name the bird.'); if (c.gone == null) err.push('Say whether you removed the old nest.'); }
  if (c.status === 'closed' && c.species !== 'HS' && c.live == null) err.push('Enter the number of young seen or heard, or "Couldn\'t tell".');
  if (act && !c.species) err.push('Choose the species, or "Not sure yet".');
  if (act && c.species === 'ON' && !(c.sname || '').trim()) err.push('Name the bird.');
  const hs = act && c.species === 'HS';
  if (hs && !c.hs) err.push('Say whether you removed the House Sparrow nest.');
  if (!hs && c.status === 'eggs' && c.eggs == null) err.push('Enter the number of eggs.');
  if (!hs && c.status === 'young') {
    if (c.live == null) err.push('Enter the number of live young.');
    if (c.dead == null) err.push('Enter the number of dead young, even if 0.');
    if (c.eggs == null) err.push('Enter the number of eggs still unhatched, even if 0.');
    if (!c.age) err.push('Choose an age for the young.');
  }
  if (prior && !act && !c.prior) err.push('Say how the earlier nest ended.');
  if (mustAsk(c, prior) && c.same == null) err.push('Say whether this is the same nest as last time.');
  if (prior && act && c.same !== false) {
    const best = maxOf(prior, 'eggs');
    if (c.status === 'eggs' && isNum(c.eggs) && c.eggs < best) warn.push(`Eggs went down from ${best} to ${c.eggs}. Note any missing or broken eggs.`);
    if (c.status === 'young' && isNum(c.live) && best && c.live + (c.dead || 0) + (isNum(c.eggs) ? c.eggs : 0) > best) warn.push(`More young and eggs than the ${best} eggs counted before.`);
    const wasYoung = maxOf(prior, 'live');
    if (c.status === 'young' && isNum(c.live) && c.live < wasYoung && !c.dead) warn.push(`Live young went down from ${wasYoung} to ${c.live}.`);
  }
  if (isNum(c.eggs) && c.eggs > 8) warn.push(`${c.eggs} eggs is a very large clutch.`);
  for (const k of ['prior', 'today']) if (c[k]) { const x = checkResult(c[k], date); err.push(...x.err); warn.push(...x.warn); }
  return { err, warn };
}

/* Everything the VBS trail form needs for one year. */
function season(trail, year) {
  const visits = trail.visits.filter(v => !v.deleted && v.date.startsWith(String(year)));
  const flags = [], nests = [], G = ['BB', 'C', 'TS', 'HW', 'O'];
  const rows = trail.boxes.map(b => {
    const ns = nestsIn(visits, b.id), row = { box: b, act: {}, disr: DISRUPTORS.map(() => 0), eff: EFFECTS.map(() => 0), notes: [] };
    G.forEach(g => row.act[g] = [0, 0, 0, 0]);
    ns.forEach((n, i) => {
      nests.push(n); const r = n.result;
      if (!r && nestSpecies(n).species === 'HS') { row.disr[1]++; flags.push(`Box ${b.name}: the House Sparrow nest from ${short(n.checks[0].date)} is still marked as awaiting removal.`); return; }
      if (!r) { flags.push(`Box ${b.name}: the ${spName(nestSpecies(n))} nest from ${short(n.checks[0].date)} was never marked finished, so it isn't counted.`); return; }
      const eggs = r.outcome === 'noeggs' ? 0 : r.eggs, g = group(r.species);
      if (g === 'HS') row.disr[1]++;
      else if (G.includes(g) && (eggs === 'u' || eggs > 0)) {
        row.act[g][0]++;
        ['eggs', 'hatched', 'fledged'].forEach((k, j) => { if (isNum(r[k])) row.act[g][j + 1] += r[k]; else flags.push(`Box ${b.name}, ${spName(r)}, ended ${short(n.ended)}: number ${k === 'eggs' ? 'of eggs' : k} is unknown and counts as 0.`); });
        if (g === 'O') row.notes.push('Other native species: ' + spName(r));
        const x = checkResult(r, n.ended); x.warn.forEach(w => flags.push(`Box ${b.name}, ${spName(r)}, ended ${short(n.ended)}: ${w}`));
        for (const [k, l, on] of [['firstEgg', 'first egg', 1], ['hatch', 'hatch', r.hatched], ['fledge', 'fledge', r.fledged]]) if (on && r[k + 'How'] === 'unk') flags.push(`Box ${b.name}, ${spName(r)}, ended ${short(n.ended)}: ${l} date is unknown.`);
      }
      const nextHS = ns[i + 1] && ns[i + 1].result && ns[i + 1].result.species === 'HS';
      DISRUPTORS.forEach(([k], j) => { if (r.disr.includes(k) && !(k === 'hs' && (g === 'HS' || nextHS))) row.disr[j]++; });
      EFFECTS.forEach(([k], j) => { if (r.eff.includes(k)) row.eff[j]++; });
      if (r.details && r.details.trim()) row.notes.push(`${spName(r)} (${short(n.ended)}): ${r.details.trim()}`);
    });
    row.traits = TRAITS.flatMap(([k, , , o]) => o.map(([v]) => [].concat(b[k] || []).includes(v) ? 1 : 0));
    const miss = TRAITS.filter(([k]) => ![].concat(b[k] || []).length).map(t => t[1].split(' (')[0].toLowerCase());
    if (miss.length) flags.push(`Box ${b.name}: ${miss.join(', ')} not set in Setup.`);
    if (b.note) row.notes.push(b.note);
    return row;
  });
  const done = nests.filter(n => n.result && n.result.outcome !== 'noeggs' && (n.result.eggs === 'u' || n.result.eggs > 0));
  const dates = list => {
    const get = k => list.map(n => n.result).filter(r => r[k + 'How'] && r[k + 'How'] !== 'unk' && validDate(r[k]) && (k !== 'fledge' || r.fledged)).filter(r => k !== 'hatch' || r.hatched).map(r => r[k]).sort();
    const e = get('firstEgg'), h = get('hatch'), f = get('fledge'); return [e[0], h[0], f[0], f[f.length - 1]].map(x => x || 'N/A');
  };
  const tally = {};
  done.forEach(n => { const g = group(n.result.species); if (!['BB', 'HS', 'US'].includes(g)) { const k = spName(n.result); (tally[k] = tally[k] || { k, n: 0, e: 0, list: [] }).n++; tally[k].e += +n.result.eggs || 0; tally[k].list.push(n); } });
  const next = Object.values(tally).sort((a, b) => b.n - a.n || b.e - a.e)[0];
  const totals = {}; G.forEach(g => totals[g] = [0, 1, 2, 3].map(j => rows.reduce((s, r) => s + r.act[g][j], 0)));
  return { year, visits, rows, nests, flags, totals, bb: dates(done.filter(n => n.result.species === 'BB')), next: next ? next.k : 'N/A', nextDates: next ? dates(next.list) : ['N/A', 'N/A', 'N/A', 'N/A'] };
}
if (typeof module !== 'undefined') module.exports = { season, nestsIn, activeNest, suggest, checkResult, checkBox, mustAsk, carried, readList, readGeo };
