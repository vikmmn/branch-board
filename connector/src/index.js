/* Branch Board connector.
   One Cloudflare Worker with two doors, both behind a secret in the address:
     /mcp/<SECRET>        the MCP door Claude uses (Streamable HTTP, JSON replies, no session)
     /api/<SECRET>/...    the app door Branch Board uses to collect its inbox and leave board copies
   Everything is kept in one Durable Object (SQLite), so "turns already sent" is always exact. */
import { DurableObject } from 'cloudflare:workers';

const VERSION = 1;
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LIMITS = { turnsPerCall: 40, turnChars: 60000, callChars: 300000, inbox: 400, boardChars: 12000000, part: 400000, keepDays: 45 };

/* ---------------- small helpers ---------------- */
const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...extra } });
const slugOf = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) : s; };
function same(a, b) { // constant-time compare
  a = String(a); b = String(b); let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
// Errors that cross from the Durable Object keep their message but may lose other fields, so the message itself carries the mark.
class Bad extends Error { constructor(m) { super('BAD:' + m); } }
const badMsg = e => { const m = e && typeof e.message === 'string' ? e.message : ''; const i = m.indexOf('BAD:'); return i >= 0 ? m.slice(i + 4) : null; };

/* ---------------- the Durable Object ---------------- */
export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS chats (slug TEXT PRIMARY KEY, name TEXT, link TEXT, hint TEXT, board TEXT, tail TEXT, next INTEGER, updated INTEGER);
      CREATE TABLE IF NOT EXISTS inbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, body TEXT);
      CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, title TEXT, updated INTEGER, cards INTEGER, qs INTEGER, size INTEGER, at INTEGER);
      CREATE TABLE IF NOT EXISTS parts (id TEXT, i INTEGER, part TEXT, PRIMARY KEY (id, i));`);
  }
  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }

  chatRow(name) { return this.rows('SELECT * FROM chats WHERE slug = ?', slugOf(name))[0] || null; }

  chatStatus(name) {
    if (!slugOf(name)) throw new Bad('chat_name is required.');
    const c = this.chatRow(name);
    if (!c) return { exists: false, turns_received: 0, next_turn: 1, note: 'Nothing from this chat has been sent yet. Start at turn 1.' };
    return { exists: true, name: c.name, turns_received: c.next - 1, next_turn: c.next, link: c.link || '', board_hint: c.hint || '', on_board: !!c.board, last_sent: new Date(c.updated).toISOString() };
  }

  sendTurns(a, now = Date.now()) {
    const name = clip(a.chat_name, 80).trim(); if (!name) throw new Bad('chat_name is required.');
    const turns = Array.isArray(a.turns) ? a.turns : []; if (!turns.length) throw new Bad('turns must be a non-empty list.');
    if (turns.length > LIMITS.turnsPerCall) throw new Bad(`Send at most ${LIMITS.turnsPerCall} turns per call; send the rest in another call.`);
    let total = 0; const clean = turns.map((t, i) => {
      const role = t && t.role === 'user' ? 'user' : t && t.role === 'assistant' ? 'assistant' : null;
      const text = String(t && t.text != null ? t.text : '').replace(/\r\n?/g, '\n').trim();
      if (!role) throw new Bad(`Turn ${i + 1} needs role "user" or "assistant".`);
      if (!text) throw new Bad(`Turn ${i + 1} has no text.`);
      if (text.length > LIMITS.turnChars) throw new Bad(`Turn ${i + 1} is over ${LIMITS.turnChars} characters. Send it as several passages with send_passage instead.`);
      total += text.length; return { role, text };
    });
    if (total > LIMITS.callChars) throw new Bad(`That is over ${LIMITS.callChars} characters in one call; send fewer turns per call.`);
    const c = this.chatRow(name), next = c ? c.next : 1, start = a.start_turn == null ? next : Math.floor(+a.start_turn);
    if (!(start >= 1)) throw new Bad('start_turn must be 1 or more.');
    if (start > next) throw new Bad(`Gap: turns ${next} to ${start - 1} have not been sent. Next expected turn is ${next}. Send from there (or call chat_status).`);
    const skip = next - start, fresh = clean.slice(skip);
    if (!fresh.length) return { ok: true, received: 0, skipped_already_sent: clean.length, next_turn: next, note: 'All of those turns were already sent. Nothing changed.' };
    this.room();
    const link = a.chat_link ? clip(a.chat_link, 600) : '';
    const item = { kind: 'turns', chat: name, start: next, turns: fresh, board: clip(a.board, 80) || (c && c.hint) || '', link: link || (c && c.link) || '' };
    const after = next + fresh.length;
    this.sql.exec('INSERT INTO inbox (at, body) VALUES (?, ?)', now, JSON.stringify(item));
    if (c) this.sql.exec('UPDATE chats SET next = ?, updated = ?, link = ?, hint = ? WHERE slug = ?', after, now, item.link, item.board, c.slug);
    else this.sql.exec('INSERT INTO chats (slug, name, link, hint, board, tail, next, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', slugOf(name), name, item.link, item.board, '', '', after, now);
    return { ok: true, received: fresh.length, skipped_already_sent: skip, next_turn: after, note: 'Queued. Branch Board adds it to the board the next time it is open (within about a minute) and the connector setting is on.' };
  }

  sendPassage(a, now = Date.now()) {
    const text = String(a.text || '').replace(/\r\n?/g, '\n').trim(); if (!text) throw new Bad('text is required.');
    if (text.length > LIMITS.turnChars * 2) throw new Bad('That passage is very long; send it in smaller passages.');
    this.room();
    const item = { kind: 'passage', text, title: clip(a.title, 200), chat: clip(a.chat_name, 80), board: clip(a.board, 80), under: clip(a.under_card, 24), link: clip(a.chat_link, 600) };
    this.sql.exec('INSERT INTO inbox (at, body) VALUES (?, ?)', now, JSON.stringify(item));
    return { ok: true, note: 'Queued as one passage card. Branch Board adds it the next time it is open with the connector on.' };
  }

  room() { // keep the mailbox tidy: drop very old items, refuse when piled up
    this.sql.exec('DELETE FROM inbox WHERE at < ?', Date.now() - LIMITS.keepDays * 864e5);
    const n = this.rows('SELECT COUNT(*) AS n FROM inbox')[0].n;
    if (n >= LIMITS.inbox) throw new Bad('The mailbox is full. Open Branch Board (connector setting on) so it collects the waiting items, then try again.');
  }

  /* ---- app side ---- */
  inbox(limit = 20) {
    limit = Math.min(50, Math.max(1, +limit || 20));
    const out = this.rows('SELECT seq, at, body FROM inbox ORDER BY seq LIMIT ?', limit).map(r => {
      const it = JSON.parse(r.body), c = it.kind === 'turns' ? this.chatRow(it.chat) : null;
      return { seq: r.seq, at: r.at, ...it, chatInfo: c ? { slug: c.slug, board: c.board || '', tail: c.tail || '' } : null };
    });
    return { items: out, remaining: this.rows('SELECT COUNT(*) AS n FROM inbox')[0].n - out.length };
  }
  ack(seqs) { for (const s of (Array.isArray(seqs) ? seqs : []).slice(0, 200)) this.sql.exec('DELETE FROM inbox WHERE seq = ?', Math.floor(+s)); return { ok: true }; }
  setChat(name, board, tail) {
    const c = this.chatRow(name); if (!c) return { ok: false };
    this.sql.exec('UPDATE chats SET board = ?, tail = ? WHERE slug = ?', clip(board, 24), clip(tail, 24), c.slug); return { ok: true };
  }
  putBoard(id, raw, meta, now = Date.now()) {
    if (raw.length > LIMITS.boardChars) throw new Bad('Board is too large for the connector copy.');
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM parts WHERE id = ?', id);
      for (let i = 0, k = 0; i < raw.length; i += LIMITS.part, k++) this.sql.exec('INSERT INTO parts (id, i, part) VALUES (?, ?, ?)', id, k, raw.slice(i, i + LIMITS.part));
      this.sql.exec('INSERT OR REPLACE INTO boards (id, title, updated, cards, qs, size, at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, meta.title, meta.updated, meta.cards, meta.qs, raw.length, now);
    });
    return { ok: true };
  }
  dropBoard(id) { this.sql.exec('DELETE FROM parts WHERE id = ?', id); this.sql.exec('DELETE FROM boards WHERE id = ?', id); return { ok: true }; }
  listBoards() { return { boards: this.rows('SELECT id, title, updated, cards, qs FROM boards ORDER BY updated DESC'), chats: this.rows('SELECT name, next, board, link FROM chats ORDER BY updated DESC LIMIT 30').map(c => ({ name: c.name, turns_received: c.next - 1, on_board: !!c.board })) }; }
  getBoard(ref) {
    ref = String(ref || '').trim(); const all = this.rows('SELECT id, title FROM boards'); if (!ref) return null;
    const low = ref.toLowerCase();
    let m = all.filter(b => b.id === ref); if (!m.length) m = all.filter(b => b.title.toLowerCase() === low);
    if (!m.length) m = all.filter(b => b.title.toLowerCase().includes(low));
    if (m.length !== 1) return { error: m.length ? 'More than one board matches "' + ref + '": ' + m.map(b => `${b.title} (${b.id})`).join('; ') + '. Use the id.' : 'No board matches "' + ref + '". Call read_board with no board to list them.' };
    const raw = this.rows('SELECT part FROM parts WHERE id = ? ORDER BY i', m[0].id).map(r => r.part).join('');
    return { id: m[0].id, board: JSON.parse(raw) };
  }
}

/* ---------------- reading a board back (kept short on purpose) ---------------- */
const label = (n, k = 90) => {
  const s = n.t === 'card' ? (n.title || String(n.content || '').split('\n').find(x => x.trim()) || '') : (n.text || '');
  const one = String(s).replace(/\s+/g, ' ').trim(); return one.length > k ? one.slice(0, k - 1) + '…' : one;
};
const tag = n => n.t === 'q' ? 'Q' : n.t === 't' ? 'thought' : n.kind === 'text' && n.lang === 'passage' ? 'passage' : (n.kind || 'text');
const kids = (nodes, id) => nodes.filter(n => n.p === id).sort((a, b) => (a.y || 0) - (b.y || 0));
function full(n) {
  if (n.t === 'card') return `[${n.id}] ${tag(n)}${n.title ? ': ' + n.title : ''}${n.lang && n.lang !== 'passage' ? ' (' + n.lang + ')' : ''}\n${n.content || n.text || ''}`;
  if (n.t === 't') return `[${n.id}] thought\n${n.text || ''}`;
  return `[${n.id}] QUESTION${n.status === 'waiting' ? ' (not answered yet)' : ''}${n.quote ? '\nabout this passage: ' + n.quote : ''}\n${n.text || ''}`;
}
export function outline(b, cap) {
  const nodes = Array.isArray(b.nodes) ? b.nodes : Object.values(b.nodes || {}), byId = new Map(nodes.map(n => [n.id, n]));
  const roots = nodes.filter(n => !n.p || !byId.has(n.p)).sort((a, c) => (a.y || 0) - (c.y || 0));
  const lines = []; const seen = new Set();
  const walk = (n, d) => { if (seen.has(n.id) || d > 60) return; seen.add(n.id); lines.push('  '.repeat(d) + `[${n.id}] ${tag(n)}: ${label(n)}`); for (const c of kids(nodes, n.id)) walk(c, d + 1); };
  roots.forEach(r => walk(r, 0));
  const links = (b.links || []).map(l => l.join('~')).join(' ');
  let out = `Board "${b.title}" (${nodes.length} items). Indented = follow-up. Dotted links between branches: ${links || 'none'}\n` + lines.join('\n');
  return out.length > cap ? out.slice(0, cap) + `\n… outline cut at ${cap} characters (${lines.length} lines in all). Read one branch with node=<id>.` : out;
}
export function branch(b, id, cap) {
  const nodes = Array.isArray(b.nodes) ? b.nodes : Object.values(b.nodes || {}), byId = new Map(nodes.map(n => [n.id, n]));
  if (!byId.has(id)) throw new Bad(`No item "${id}" on that board. Use an id from the outline.`);
  const path = []; for (let n = byId.get(id), g = 0; n && g++ < 80; n = byId.get(n.p)) path.unshift(n);
  const ids = [id]; for (let i = 0; i < ids.length; i++) for (const c of kids(nodes, ids[i])) if (!ids.includes(c.id)) ids.push(c.id);
  const set = new Set(ids), linked = new Set();
  for (const [a, c] of b.links || []) { if (set.has(a) && !set.has(c) && byId.has(c)) linked.add(c); else if (set.has(c) && !set.has(a) && byId.has(a)) linked.add(a); }
  let out = `Path to this branch: ${path.slice(0, -1).map(n => `[${n.id}] ${label(n, 60)}`).join(' > ') || '(top level)'}\n\n=== BRANCH ===\n`;
  const parts = ids.map(i => full(byId.get(i)));
  if (linked.size) parts.push('=== LINKED (dotted links to other branches) ===', ...[...linked].map(i => full(byId.get(i))));
  let used = out.length, kept = 0;
  for (const p of parts) { if (used + p.length + 2 > cap && kept) break; out += (p.length > cap ? p.slice(0, cap) + '\n… cut; read this item alone with mode=card for the rest.' : p) + '\n\n'; used = out.length; kept++; }
  if (kept < parts.length) out += `… ${parts.length - kept} more item(s) not shown (limit ${cap} characters). Raise max_chars, or read items one at a time with mode=card.`;
  return out;
}
export function card(b, id, cap, offset) {
  const nodes = Array.isArray(b.nodes) ? b.nodes : Object.values(b.nodes || {}), n = nodes.find(x => x.id === id);
  if (!n) throw new Bad(`No item "${id}" on that board.`);
  const t = full(n), o = Math.max(0, offset | 0), slice = t.slice(o, o + cap);
  return slice + (o + cap < t.length ? `\n… more text: call again with offset=${o + cap}.` : '');
}

/* ---------------- the tools Claude sees (kept few and short: every tool costs quota each chat) ---------------- */
const TOOLS = [
  { name: 'chat_status', description: 'Ask what has already been sent to Branch Board from a chat, so you send only the new turns. Call this first when the chat may be partly sent.',
    inputSchema: { type: 'object', properties: { chat_name: { type: 'string', description: 'Short name for this chat, as used before.' } }, required: ['chat_name'] } },
  { name: 'send_turns', description: 'Send chat turns to Branch Board, in order. A turn is one message; turn 1 is the first message. Send text exactly as written, never shorten it. For long chats call repeatedly with at most about 10 turns or 20,000 characters each, continuing from next_turn. Use chat_status to find where to start for "only new turns".',
    inputSchema: { type: 'object', properties: {
      chat_name: { type: 'string', description: 'Short name for the chat (reuse the same name every time).' },
      turns: { type: 'array', items: { type: 'object', properties: { role: { type: 'string', enum: ['user', 'assistant'] }, text: { type: 'string' } }, required: ['role', 'text'] } },
      start_turn: { type: 'integer', description: 'Number of the first turn in this call. Omit to continue from next_turn.' },
      chat_link: { type: 'string', description: 'Optional web address of the chat, if the person gave it; becomes a link card.' },
      board: { type: 'string', description: 'Optional name or id of the board to add to (see read_board). Default: a new board named after the chat.' } }, required: ['chat_name', 'turns'] } },
  { name: 'send_passage', description: 'Send one passage (a quote or part of a chat) as a single card that is never split. Use when the person wants just this part on the board.',
    inputSchema: { type: 'object', properties: {
      text: { type: 'string' }, title: { type: 'string' }, chat_name: { type: 'string' }, board: { type: 'string', description: 'Optional board name or id.' },
      under_card: { type: 'string', description: 'Optional card id (from read_board) to attach the passage under as a branch.' } }, required: ['text'] } },
  { name: 'read_board', description: 'Read from Branch Board so you can continue a thought. No arguments: list boards. With board: outline of that board. With board and node: that branch in full plus its linked cards. mode=card reads one item alone. Start with the outline; read one branch, not everything.',
    inputSchema: { type: 'object', properties: {
      board: { type: 'string', description: 'Board name or id.' }, node: { type: 'string', description: 'Item id from the outline.' },
      mode: { type: 'string', enum: ['outline', 'branch', 'card'] }, max_chars: { type: 'integer', description: 'Output limit, default 12000 for outline and 30000 otherwise.' }, offset: { type: 'integer', description: 'For mode=card: where to continue reading.' } } } }
];

async function callTool(hub, name, a) {
  a = a && typeof a === 'object' ? a : {};
  switch (name) {
    case 'chat_status': return await hub.chatStatus(a.chat_name);
    case 'send_turns': return await hub.sendTurns(a);
    case 'send_passage': return await hub.sendPassage(a);
    case 'read_board': {
      if (!a.board) return await hub.listBoards();
      const r = await hub.getBoard(a.board); if (r && r.error) throw new Bad(r.error);
      const mode = a.mode || (a.node ? 'branch' : 'outline'), cap = Math.min(100000, Math.max(500, +a.max_chars || (mode === 'outline' ? 12000 : 30000)));
      if (mode === 'outline') return outline(r.board, cap);
      if (!a.node) throw new Bad('node is required for this mode. Use an id from the outline.');
      return mode === 'card' ? card(r.board, String(a.node), cap, +a.offset || 0) : branch(r.board, String(a.node), cap);
    }
    default: throw new Bad('Unknown tool ' + name);
  }
}

async function mcp(msg, hub) {
  const id = msg && msg.id, reply = result => ({ jsonrpc: '2.0', id, result }), fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
  if (id === undefined) return null; // notification
  switch (msg.method) {
    case 'initialize': {
      const want = msg.params && msg.params.protocolVersion;
      return reply({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'branch-board', version: String(VERSION) },
        instructions: 'Branch Board turns chats into a branching board of cards. Send turns exactly as written. Prefer "only new turns" and "this passage" to save the person\'s quota.' });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      const p = msg.params || {};
      if (!TOOLS.some(t => t.name === p.name)) return fail(-32602, 'Unknown tool: ' + p.name);
      try { const r = await callTool(hub, p.name, p.arguments); return reply({ content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r) }] }); }
      catch (e) { const bm = badMsg(e); if (bm !== null) return reply({ isError: true, content: [{ type: 'text', text: bm }] }); console.error(e && e.stack || e); return reply({ isError: true, content: [{ type: 'text', text: 'The connector had a problem. Try again in a moment.' }] }); }
    }
    default: return fail(-32601, 'Method not found');
  }
}

/* ---------------- the Worker ---------------- */
/* ---- Google sign-in helper: lets the app stay signed in to Drive without Google's flashing renewal window ----
   /google/start     sends the popup to Google (offline access, consent shown once)
   /google/callback  Google returns here with a code; we swap it for tokens and hand them to the app window
   /google/refresh   the app trades its long-lived key for a fresh hour of access (plain request, no window)
   /google/ready     says whether this is set up (needs the GOOGLE_SECRET secret and the GOOGLE_CLIENT_ID variable)
   Tokens are never stored here: the long-lived key lives on the user's own device. */
const GSCOPE = 'https://www.googleapis.com/auth/drive.file';
async function gtoken(env, params) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_SECRET, ...params }) });
  let j = {}; try { j = await r.json(); } catch {} return { ok: r.ok, j };
}
const page = (msg, script = '') => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Branch Board</title><body style="font:16px system-ui;padding:2rem"><p>${msg}</p><script>${script}</script>`,
  { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
async function google(req, env, url, what, cors, allow) {
  const ready = !!(env.GOOGLE_SECRET && env.GOOGLE_CLIENT_ID);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (what === 'ready' && req.method === 'GET') return json({ ready }, 200, cors);
  if (!ready) return json({ error: 'not_configured' }, 503, cors);
  if (what === 'start' && req.method === 'GET') {
    const s = url.searchParams.get('s') || ''; if (!/^[A-Za-z0-9_-]{16,64}$/.test(s)) return new Response('Bad request', { status: 400 });
    const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: url.origin + '/google/callback', response_type: 'code', scope: GSCOPE, access_type: 'offline', prompt: 'consent', state: s });
    return new Response(null, { status: 302, headers: { location: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, 'cache-control': 'no-store' } });
  }
  if (what === 'callback' && req.method === 'GET') {
    const code = url.searchParams.get('code'), state = url.searchParams.get('state') || '';
    const send = m => page(m.error ? 'Sign-in did not finish. You can close this window.' : 'Signed in. You can close this window.',
      `try{opener.postMessage(${JSON.stringify({ bb: 'google', state, ...m }).replace(/</g, '\\u003c')},${JSON.stringify(allow[0] === '*' ? '*' : allow[0])})}catch(e){}setTimeout(function(){close()},400)`);
    if (url.searchParams.get('error') || !code || !/^[A-Za-z0-9_-]{16,64}$/.test(state)) return send({ error: url.searchParams.get('error') || 'no_code' });
    const { ok, j } = await gtoken(env, { code, grant_type: 'authorization_code', redirect_uri: url.origin + '/google/callback' });
    if (!ok || !j.access_token) return send({ error: j.error || 'exchange_failed' });
    return send({ access_token: j.access_token, expires_in: j.expires_in || 3600, refresh_token: j.refresh_token || '' });
  }
  if (what === 'refresh' && req.method === 'POST') {
    if (!cors['access-control-allow-origin']) return json({ error: 'origin' }, 403, cors);
    let b; try { b = await req.json(); } catch { return json({ error: 'bad_request' }, 400, cors); }
    if (typeof b.refresh_token !== 'string' || b.refresh_token.length < 10 || b.refresh_token.length > 2048) return json({ error: 'bad_request' }, 400, cors);
    const { ok, j } = await gtoken(env, { refresh_token: b.refresh_token, grant_type: 'refresh_token' });
    if (!ok || !j.access_token) return json({ error: j.error || 'refresh_failed' }, 400, cors);
    return json({ access_token: j.access_token, expires_in: j.expires_in || 3600 }, 200, cors);
  }
  return new Response('Not found', { status: 404 });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), seg = url.pathname.split('/').filter(Boolean);
    const origin = req.headers.get('origin') || '', allow = String(env.ALLOW_ORIGIN || 'https://vikmmn.github.io').split(',').map(s => s.trim());
    const cors = origin && (allow.includes('*') || allow.includes(origin)) ? { 'access-control-allow-origin': origin, vary: 'origin', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } : {};
    if (!seg.length) return new Response('Branch Board connector is running.', { headers: { 'content-type': 'text/plain' } });
    if (seg[0] === 'google') return google(req, env, url, seg[1], cors, allow);
    if (!['mcp', 'api'].includes(seg[0])) return new Response('Not found', { status: 404 });
    if (!env.SECRET || String(env.SECRET).length < 16) return new Response('Set the SECRET variable (at least 16 characters) in the Worker settings.', { status: 503 });
    if (!same(seg[1] || '', env.SECRET)) return new Response('Not found', { status: 404 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const hub = env.HUB.get(env.HUB.idFromName('hub'));
    try {
      if (seg[0] === 'mcp') {
        if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
        let body; try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
        if (Array.isArray(body)) { const out = (await Promise.all(body.map(m => mcp(m, hub)))).filter(Boolean); return out.length ? json(out) : new Response(null, { status: 202 }); }
        const r = await mcp(body, hub); return r ? json(r) : new Response(null, { status: 202 });
      }
      const [, , what, arg] = seg;
      if (what === 'ping' && req.method === 'GET') return json({ ok: true, version: VERSION }, 200, cors);
      if (what === 'inbox' && req.method === 'GET') return json(await hub.inbox(url.searchParams.get('limit')), 200, cors);
      if (what === 'ack' && req.method === 'POST') return json(await hub.ack((await req.json()).seqs), 200, cors);
      if (what === 'chat' && req.method === 'POST') { const b = await req.json(); return json(await hub.setChat(b.name, b.board, b.tail), 200, cors); }
      if (what === 'board' && /^[a-z0-9]{4,24}$/.test(arg || '')) {
        if (req.method === 'DELETE') return json(await hub.dropBoard(arg), 200, cors);
        if (req.method === 'PUT') {
          const raw = await req.text(); let b; try { b = JSON.parse(raw); } catch { throw new Bad('Not JSON.'); }
          const nodes = Array.isArray(b.nodes) ? b.nodes : Object.values(b.nodes || {}); if (!nodes.length && !b.title) throw new Bad('Not a board.');
          delete b.assets; const slim = JSON.stringify(b);
          return json(await hub.putBoard(arg, slim, { title: clip(b.title, 80) || 'Untitled board', updated: +b.updated || 0, cards: nodes.filter(n => n.t === 'card').length, qs: nodes.filter(n => n.t === 'q').length }), 200, cors);
        }
      }
      return new Response('Not found', { status: 404, headers: cors });
    } catch (e) {
      const bm = badMsg(e); if (bm !== null) return json({ error: bm }, 400, cors);
      console.error(e && e.stack || e); return json({ error: 'Server problem' }, 500, cors);
    }
  }
};
