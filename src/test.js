import { loadOfac, loadUn, loadEu, loadUk, buildIndex, screen } from './lib.js';
const t0 = Date.now();
const [o, u, e, k] = await Promise.all([loadOfac(), loadUn(), loadEu(), loadUk()]);
console.log('loaded', o.length, u.length, e.length, k.length, Date.now() - t0, 'ms', Math.round(process.memoryUsage().rss / 1e6) + 'MB');
const idx = buildIndex([...o, ...u, ...e, ...k]); console.log('names', idx.names.length);
for (const q of ['Saddam Hussein', 'Hussein Saddam', 'Aeroccaribean Airlines', 'Sberbank', 'Wagner Group', 'John Smith', 'Mohammed Ali Hassan', 'Jaana Virtanen', 'Vladimir Putin', 'Bank Melli Iran', 'Acme Plumbing']) {
  const t = Date.now(); const r = screen(idx, q);
  console.log(q, '=>', r.map(x => `${x.score} ${x.source}:${x.matchedName}`).slice(0, 3), Date.now() - t + 'ms');
}
