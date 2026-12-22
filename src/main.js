import http from 'node:http';
import { Actor } from 'apify';
import { loadOfac, loadUn, loadEu, loadUk, buildIndex, screen } from './lib.js';

await Actor.init();
const state = { index: null, counts: {}, loadedAt: null, errors: [] };
async function refresh() {
  const res = await Promise.allSettled([loadOfac(), loadUn(), loadEu(), loadUk()]);
  const names = ['OFAC SDN', 'UN Security Council', 'EU Financial Sanctions', 'UK Sanctions List'];
  const all = []; const counts = {}; const errors = [];
  res.forEach((r, i) => { if (r.status === 'fulfilled') { all.push(...r.value); counts[names[i]] = r.value.length; } else errors.push(`${names[i]}: ${r.reason.message}`); });
  if (!all.length) throw new Error('no list could be loaded: ' + errors.join('; '));
  state.index = buildIndex(all); state.counts = counts; state.errors = errors; state.loadedAt = new Date().toISOString();
}
await refresh();
setInterval(() => refresh().catch(e => console.error('refresh failed', e.message)), 6 * 3600e3).unref();

const DISCLAIMER = 'Screening aid based on public OFAC, UN, EU and UK lists; matches are candidates, not legal determinations. Verify against the official list before acting.';
const opts = {
  threshold: { type: 'number', description: 'Minimum match score 0.5-1 (default 0.85). Lower = more candidates.' },
  type: { type: 'string', enum: ['individual', 'entity', 'vessel', 'aircraft'], description: 'Optional filter by subject type.' },
  country: { type: 'string', description: 'Optional country; non-matching entries get a lower score.' },
  dobYear: { type: 'integer', description: 'Optional birth year (individuals); non-matching entries get a lower score.' }
};
const TOOLS = [
  { name: 'screen_name', description: 'Screen ONE person, company, vessel or organisation name against the OFAC SDN, UN Security Council, EU consolidated and UK sanctions lists (primary names and aliases, fuzzy, order-insensitive, diacritic-insensitive). Returns match candidates with score, list, programs, aliases, countries and DOB. Empty matches = no hit at the threshold.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Name to screen' }, ...opts }, required: ['name'] } },
  { name: 'screen_batch', description: 'Screen up to 100 names in one call (KYC/onboarding batches, supplier lists). Returns per-name hit status and top candidates.',
    inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, maxItems: 100 }, ...opts }, required: ['names'] } },
  { name: 'list_status', description: 'Show which sanctions lists are loaded, entry counts and when they were last refreshed (free).', inputSchema: { type: 'object', properties: {} } }
];
const num = (v, d) => (typeof v === 'number' && v >= 0.5 && v <= 1 ? v : d);
function o(a) { return { threshold: num(a.threshold, 0.85), type: a.type, country: a.country, dobYear: a.dobYear, limit: 5 }; }

async function callTool(name, a = {}) {
  if (name === 'list_status') return { lists: state.counts, loadedAt: state.loadedAt, errors: state.errors, disclaimer: DISCLAIMER };
  if (name === 'screen_name') {
    if (!a.name || typeof a.name !== 'string') throw new Error('name is required');
    const matches = screen(state.index, a.name.slice(0, 300), o(a));
    await Actor.charge({ eventName: 'screening' }).catch(() => {});
    return { query: a.name, hit: matches.length > 0, matches, listsLoadedAt: state.loadedAt, disclaimer: DISCLAIMER };
  }
  if (name === 'screen_batch') {
    const names = (Array.isArray(a.names) ? a.names : []).filter(n => typeof n === 'string' && n.trim()).slice(0, 100);
    if (!names.length) throw new Error('names must be a non-empty array of strings');
    const results = names.map(n => { const m = screen(state.index, n.slice(0, 300), { ...o(a), limit: 3 }); return { query: n, hit: m.length > 0, topScore: m[0]?.score ?? 0, matches: m }; });
    await Actor.charge({ eventName: 'screening', count: names.length }).catch(() => {});
    return { screened: names.length, hits: results.filter(r => r.hit).length, results, listsLoadedAt: state.loadedAt, disclaimer: DISCLAIMER };
  }
  throw new Error('unknown tool ' + name);
}

async function rpc(msg) {
  const { id, method, params } = msg;
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined) return null; // notification
  if (method === 'initialize') return ok({ protocolVersion: params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'sanctions-screening-mcp', version: '0.1.0' }, instructions: 'Screen names against OFAC, UN, EU and UK sanctions lists. Use screen_name for one name, screen_batch for many.' });
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOLS });
  if (method === 'tools/call') {
    try { const r = await callTool(params?.name, params?.arguments); return ok({ content: [{ type: 'text', text: JSON.stringify(r) }], structuredContent: r }); }
    catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e.message }] }); }
  }
  return err(-32601, 'Method not found: ' + method);
}

const port = process.env.ACTOR_STANDBY_PORT || process.env.ACTOR_WEB_SERVER_PORT;
if (process.env.APIFY_META_ORIGIN !== 'STANDBY' && !port) {
  // normal run: input {names:[...]} -> dataset
  const inp = (await Actor.getInput()) || {};
  const names = (inp.names || []).filter(Boolean).slice(0, 1000);
  for (const n of names) {
    const matches = screen(state.index, n, { threshold: num(inp.threshold, 0.85), limit: 5 });
    await Actor.pushData({ query: n, hit: matches.length > 0, matches, listsLoadedAt: state.loadedAt });
    await Actor.charge({ eventName: 'screening' }).catch(() => {});
  }
  await Actor.exit();
} else {
  const server = http.createServer(async (req, res) => {
    const send = (code, body, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(body === null ? '' : JSON.stringify(body)); };
    if (req.headers['x-apify-container-server-readiness-probe']) { res.writeHead(200); return res.end('ok'); }
    if (req.method === 'GET') return send(200, { name: 'sanctions-screening-mcp', mcp: 'POST /mcp (streamable HTTP, stateless)', lists: state.counts, loadedAt: state.loadedAt });
    if (req.method === 'DELETE') return send(200, {});
    if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
    let body = ''; for await (const c of req) { body += c; if (body.length > 2e6) return send(413, { error: 'too large' }); }
    let msg; try { msg = JSON.parse(body); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const out = Array.isArray(msg) ? (await Promise.all(msg.map(rpc))).filter(Boolean) : await rpc(msg);
    if (out === null || (Array.isArray(out) && !out.length)) return send(202, null);
    return send(200, out);
  });
  server.listen(+port || 3000, () => console.log('MCP standby on', port));
}
