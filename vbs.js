/* Fills the official VBS Trail Annual Summary workbook (template text is in vbs-template.js). */
const colName = n => { let s = ''; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };
const colNum = s => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
/* One VBS row, columns M to BS */
const rowValues = r => [...['BB', 'C', 'TS', 'HW', 'O'].flatMap(g => r.act[g]), ...r.disr, ...r.eff, ...r.traits];
const sumRows = s => s.rows.map(rowValues).reduce((a, b) => a.map((x, i) => x + b[i]), Array(59).fill(0));
const boxNotes = r => r.notes.join('; ');

function zip(files) {
  const T = [...Array(256)].map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = -1; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
  const head = (sig, f) => { const a = new DataView(new ArrayBuffer(sig === 1 ? 30 : 46)), o = sig === 1 ? 4 : 6; a.setUint32(0, sig === 1 ? 0x04034b50 : 0x02014b50, true); if (sig !== 1) a.setUint16(4, 20, true);
    a.setUint16(o, 20, true); a.setUint16(o + 2, 0x800, true); a.setUint16(o + 8, 0x5921, true); a.setUint32(o + 10, f.crc, true); a.setUint32(o + 14, f.b.length, true); a.setUint32(o + 18, f.b.length, true); a.setUint16(o + 22, f.n.length, true); if (sig !== 1) a.setUint32(42, f.at, true); return new Uint8Array(a.buffer); };
  for (const [name, text] of Object.entries(files)) { const f = { n: enc.encode(name), b: enc.encode(text), at }; f.crc = crc(f.b); const h = head(1, f); parts.push(h, f.n, f.b); at += h.length + f.n.length + f.b.length; dir.push(head(2, f), f.n); }
  const size = dir.reduce((a, x) => a + x.length, 0), e = new DataView(new ArrayBuffer(22)), n = Object.keys(files).length;
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, n, true); e.setUint16(10, n, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function vbsWorkbook(trail, s) {
  if (trail.boxes.length > 30) throw new Error('The VBS form has 30 box rows. Split this trail into two.');
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', path = 'xl/worksheets/sheet1.xml';
  const doc = new DOMParser().parseFromString(VBS_TEMPLATE[path], 'application/xml'), cells = {};
  for (const c of doc.getElementsByTagNameNS(NS, 'c')) cells[c.getAttribute('r')] = c;
  const put = (ref, val, keep) => {
    const c = cells[ref]; if (!c) throw new Error('The VBS template has no cell ' + ref);
    const f = keep && c.getElementsByTagNameNS(NS, 'f')[0];
    while (c.firstChild) c.removeChild(c.firstChild); c.removeAttribute('t'); if (f) c.appendChild(f);
    if (validDate(val)) val = day(val) + 25569;
    if (val === '' || val == null) return;
    if (isNum(val)) { const v = doc.createElementNS(NS, 'v'); v.textContent = val; c.appendChild(v); }
    else if (f) { c.setAttribute('t', 'str'); const v = doc.createElementNS(NS, 'v'); v.textContent = val; c.appendChild(v); }
    else { c.setAttribute('t', 'inlineStr'); const i = doc.createElementNS(NS, 'is'), t = doc.createElementNS(NS, 't'); t.setAttribute('xml:space', 'preserve'); t.textContent = val; i.appendChild(t); c.appendChild(i); }
  };
  const L = trail.info || {};
  put('A3', 'Year: ' + s.year);
  [trail.name, L.county, L.address, L.lead, L.email, L.phone, L.vbs, L.nabs].forEach((v, i) => put('C' + (5 + i), v || ''));
  put('A15', L.notes || '');
  for (let i = 0; i < 30; i++) {
    const r = s.rows[i], at = 5 + i, nm = r ? r.box.name : String(i + 1);
    put('L' + at, /^\d+$/.test(nm) ? +nm : nm);
    if (r) { rowValues(r).forEach((v, j) => put(colName(13 + j) + at, v)); put('BT' + at, boxNotes(r)); }
  }
  put('A38', trail.name, true); put('B38', L.lead || '', true);
  [...s.bb, s.next, ...s.nextDates, trail.boxes.length].forEach((v, i) => put(colName(3 + i) + '38', v));
  sumRows(s).forEach((v, j) => put(colName(13 + j) + '38', v, true));
  return zip({ ...VBS_TEMPLATE, [path]: new XMLSerializer().serializeToString(doc) });
}
/* The same totals row as tab-separated text, for the county form (columns A to BT). */
const countyRow = (trail, s) => { const d = v => validDate(v) ? `${+v.slice(5, 7)}/${+v.slice(8)}/${v.slice(0, 4)}` : v;
  return [trail.name, (trail.info || {}).lead || '', ...s.bb.map(d), s.next, ...s.nextDates.map(d), trail.boxes.length, ...sumRows(s), s.rows.filter(r => r.notes.length).map(r => `Box ${r.box.name}: ${boxNotes(r)}`).join(' | ')].map(x => String(x).replace(/[\t\r\n]+/g, ' ')).join('\t'); };
