// Sanctions list loading + fuzzy name matching. Sources are official public lists (OFAC SDN, UN SC consolidated, EU FSF).
const OFAC = 'https://www.treasury.gov/ofac/downloads/';
const UN = 'https://scsanctions.un.org/resources/xml/en/consolidated.xml';
const UK = 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml';
const EU = 'https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw';

export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const nz = s => { s = (s ?? '').trim(); return s === '-0-' ? '' : s; };
const dec = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const tag = (b, t) => { const m = b.match(new RegExp(`<${t}>([^<]*)</${t}>`)); return m ? dec(m[1]).trim() : ''; };
const attr = (b, a) => { const m = b.match(new RegExp(`\\b${a}="([^"]*)"`)); return m ? dec(m[1]).trim() : ''; };

async function get(url) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'sanctions-screening-mcp' } });
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
  return r.text();
}

export async function loadOfac() {
  const [sdn, alt, add] = await Promise.all(['sdn.csv', 'alt.csv', 'add.csv'].map(f => get(OFAC + f)));
  const ents = new Map();
  for (const r of parseCsv(sdn)) {
    if (r.length < 12 || !/^\d+$/.test(r[0])) continue;
    ents.set(r[0], { source: 'OFAC SDN', id: r[0], name: nz(r[1]), type: nz(r[2]).toLowerCase() || 'entity', programs: nz(r[3]).split(/\]\s*\[|[;,]\s*/).map(x => x.replace(/[\[\]]/g, '')).filter(Boolean), title: nz(r[4]), aliases: [], countries: [], remarks: nz(r[11]) });
  }
  for (const r of parseCsv(alt)) { const e = ents.get(r[0]); if (e && nz(r[3])) e.aliases.push(nz(r[3])); }
  for (const r of parseCsv(add)) { const e = ents.get(r[0]); if (e && nz(r[4])) e.countries.push(nz(r[4])); }
  for (const e of ents.values()) {
    e.countries = [...new Set(e.countries)];
    const m = e.remarks.match(/DOB ([^;]+)/); e.dob = m ? m[1].trim() : '';
    e.url = 'https://sanctionssearch.ofac.treas.gov/';
  }
  return [...ents.values()];
}

export async function loadUn() {
  const xml = await get(UN); const out = [];
  for (const [kind, type] of [['INDIVIDUAL', 'individual'], ['ENTITY', 'entity']]) {
    for (const m of xml.matchAll(new RegExp(`<${kind}>([\\s\\S]*?)</${kind}>`, 'g'))) {
      const b = m[1];
      const name = ['FIRST_NAME', 'SECOND_NAME', 'THIRD_NAME', 'FOURTH_NAME'].map(t => tag(b, t)).filter(Boolean).join(' ');
      const aliases = [...b.matchAll(/<ALIAS_NAME>([^<]+)<\/ALIAS_NAME>/g)].map(x => dec(x[1]).trim()).filter(Boolean);
      const yrs = [...b.matchAll(/<YEAR>(\d{4})<\/YEAR>/g)].map(x => x[1]);
      out.push({ source: 'UN Security Council', id: tag(b, 'REFERENCE_NUMBER'), name, type, programs: [tag(b, 'UN_LIST_TYPE')].filter(Boolean), title: '', aliases, countries: [...b.matchAll(/<COUNTRY>([^<]+)<\/COUNTRY>/g)].map(x => dec(x[1]))
        .concat([...b.matchAll(/<NATIONALITY>\s*<VALUE>([^<]+)</g)].map(x => dec(x[1]))).filter((v, i, a) => a.indexOf(v) === i), remarks: tag(b, 'COMMENTS1').slice(0, 400), dob: yrs.join(', '), listedOn: tag(b, 'LISTED_ON'), url: 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list' });
    }
  }
  return out;
}

export async function loadEu() {
  const xml = await get(EU); const out = [];
  for (const m of xml.matchAll(/<sanctionEntity\b([^>]*)>([\s\S]*?)<\/sanctionEntity>/g)) {
    const head = m[1], b = m[2];
    const names = [...b.matchAll(/<nameAlias\b([^>]*)>/g)].map(x => attr(x[1], 'wholeName')).filter(Boolean);
    if (!names.length) continue;
    const st = b.match(/<subjectType\b[^>]*classificationCode="([^"]*)"/);
    const prog = [...new Set([...b.matchAll(/<regulation\b[^>]*programme="([^"]*)"/g)].map(x => x[1]).filter(Boolean))];
    const cit = [...new Set([...b.matchAll(/<citizenship\b[^>]*countryDescription="([^"]*)"/g)].map(x => x[1]).filter(Boolean))];
    const dob = [...new Set([...b.matchAll(/<birthdate\b([^>]*)>/g)].map(x => attr(x[1], 'birthdate') || attr(x[1], 'year')).filter(Boolean))];
    out.push({ source: 'EU Financial Sanctions', id: attr(head, 'euReferenceNumber') || attr(head, 'logicalId'), name: names[0], type: st?.[1] === 'P' ? 'individual' : st?.[1] === 'E' ? 'entity' : 'other', programs: prog, title: '', aliases: names.slice(1), countries: cit, remarks: (tag(b, 'remark') || '').slice(0, 400), dob: dob.join(', '), url: 'https://www.sanctionsmap.eu/' });
  }
  return out;
}

// ---- matching ----
export function norm(s) {
  return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/đ/g, 'd').replace(/ł/g, 'l')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const STOP = new Set(['ltd', 'llc', 'inc', 'co', 'corp', 'company', 'limited', 'the', 'of', 'and', 'jsc', 'ooo', 'gmbh', 'sa', 'ag', 'bv', 'plc', 'fze', 'fzco', 'trading', 'al', 'el', 'bin', 'ibn', 'abu']);
function lev(a, b) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
  return p[b.length];
}
const sim = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length, 1);

export function buildIndex(entries) {
  const names = []; const byTok = new Map();
  for (const e of entries) {
    for (const [i, n] of [e.name, ...e.aliases].entries()) {
      const k = norm(n); if (!k) continue;
      const toks = k.split(' ');
      const rec = { e, n, k, toks, strong: toks.filter(t => !STOP.has(t) && t.length > 1), isAlias: i > 0 };
      const idx = names.push(rec) - 1;
      for (const t of new Set(rec.strong.length ? rec.strong : toks)) { if (!byTok.has(t)) byTok.set(t, []); byTok.get(t).push(idx); }
    }
  }
  return { names, byTok };
}

function score(q, r) {
  if (q.k === r.k) return 1;
  const sortedQ = [...q.toks].sort().join(' '), sortedR = [...r.toks].sort().join(' ');
  if (sortedQ === sortedR) return 0.99;
  // token-wise best matching, order-insensitive
  const A = q.strong.length ? q.strong : q.toks, B = r.strong.length ? r.strong : r.toks;
  const used = new Set(); let tot = 0;
  for (const a of A) { let best = 0, bi = -1; B.forEach((b, i) => { if (used.has(i)) return; const s = a === b ? 1 : (a.length > 2 && b.length > 2 ? sim(a, b) : 0); if (s > best) { best = s; bi = i; } }); if (bi >= 0 && best >= 0.75) { used.add(bi); tot += best; } }
  const cov = tot / Math.max(A.length, B.length);
  const whole = sim(sortedQ, sortedR);
  return Math.max(cov * 0.97, whole * 0.95);
}

export function screen(index, query, { threshold = 0.85, limit = 5, type, country, dobYear } = {}) {
  const k = norm(query); if (!k) return [];
  const toks = k.split(' '); const strong = toks.filter(t => !STOP.has(t) && t.length > 1);
  const q = { k, toks, strong };
  const cand = new Set();
  for (const t of new Set(strong.length ? strong : toks)) {
    if (index.byTok.has(t)) index.byTok.get(t).forEach(i => cand.add(i));
    else if (t.length >= 4) for (const [it, arr] of index.byTok) { if (Math.abs(it.length - t.length) <= 2 && it[0] === t[0] && lev(it, t) <= (t.length > 6 ? 2 : 1)) arr.forEach(i => cand.add(i)); }
  }
  const best = new Map();
  for (const i of cand) {
    const r = index.names[i]; let s = score(q, r);
    if (s < threshold) continue;
    const e = r.e;
    if (type && e.type !== type) continue;
    if (country && !(e.countries || []).some(c => norm(c) === norm(country) || norm(c).includes(norm(country)))) s -= 0.05;
    if (dobYear && e.dob && !e.dob.includes(String(dobYear))) s -= 0.1;
    if (s < threshold) continue;
    const key = e.source + e.id;
    if (!best.has(key) || best.get(key).score < s) best.set(key, { score: +s.toFixed(3), matchedName: r.n, matchedOn: r.isAlias ? 'alias' : 'primary name', ...e, aliases: e.aliases.slice(0, 10) });
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function loadUk() {
  const xml = await get(UK); const out = [];
  for (const m of xml.matchAll(/<Designation>([\s\S]*?)<\/Designation>/g)) {
    const b = m[1];
    const names = [];
    for (const n of b.matchAll(/<Name>([\s\S]*?)<\/Name>/g)) {
      const parts = [1, 2, 3, 4, 5, 6].map(i => tag(n[1], 'Name' + i)).filter(Boolean);
      const nm = parts.join(' ').trim();
      if (nm) names.push({ nm, primary: tag(n[1], 'NameType') === 'Primary Name' });
    }
    if (!names.length) continue;
    names.sort((a, c) => (c.primary ? 1 : 0) - (a.primary ? 1 : 0));
    const ent = tag(b, 'IndividualEntityShip');
    const dob = [...new Set([...b.matchAll(/<DOB>([^<]+)<\/DOB>/g)].map(x => dec(x[1]).trim()))];
    const countries = [...new Set([...b.matchAll(/<(?:Nationality|AddressCountry|CountryOfBirth)>([^<]+)</g)].map(x => dec(x[1]).trim()).filter(Boolean))];
    out.push({ source: 'UK Sanctions List (OFSI/FCDO)', id: tag(b, 'UniqueID'), name: names[0].nm, type: ent === 'Individual' ? 'individual' : ent === 'Entity' ? 'entity' : ent === 'Ship' ? 'vessel' : 'other',
      programs: [tag(b, 'RegimeName')].filter(Boolean), title: '', aliases: [...new Set(names.slice(1).map(x => x.nm))], countries, remarks: tag(b, 'OtherInformation').slice(0, 400), dob: dob.join(', '), listedOn: tag(b, 'DateDesignated'), url: 'https://www.gov.uk/government/publications/the-uk-sanctions-list' });
  }
  return out;
}
