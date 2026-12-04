import { Miniflare } from 'miniflare';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const SECRET = 'test-secret-0123456789abcdef';
const ORIGIN = 'https://vikmmn.github.io';
let pass = 0, fail = 0; const failures = [];
const ok = (c, m) => { if (c) pass++; else { fail++; failures.push(m); console.log('  FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const make = (bindings = { SECRET, ALLOW_ORIGIN: ORIGIN }) => new Miniflare({
  modules: true, scriptPath: path.join(here, '../src/index.js'), compatibilityDate: '2025-09-01',
  durableObjects: { HUB: { className: 'Hub', useSQLite: true } }, bindings
});
const mf = make();
const B = 'http://x';
const call = (p, init) => mf.dispatchFetch(B + p, init);
let rid = 0;
const rpc = async (method, params, sec = SECRET) => {
  const r = await call(`/mcp/${sec}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) });
  return { status: r.status, body: r.status === 202 ? null : await r.json() };
};
const tool = async (name, args) => {
  const { body } = await rpc('tools/call', { name, arguments: args });
  const res = body.result; const text = res.content[0].text; let data = text; try { data = JSON.parse(text); } catch {}
  return { err: !!res.isError, data, text };
};
const api = async (p, method = 'GET', body, headers = {}) => {
  const r = await call(`/api/${SECRET}${p}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch {}
  return { status: r.status, data: d, headers: r.headers };
};

console.log('doors and secret');
{
  let r = await call('/'); ok(r.status === 200, 'root answers');
  r = await call('/mcp/wrong-secret-wrong-secret', { method: 'POST', body: '{}' }); eq(r.status, 404, 'wrong secret in MCP door is 404');
  r = await call('/api/wrong-secret-wrong-secret/ping'); eq(r.status, 404, 'wrong secret in API door is 404');
  r = await call(`/mcp/${SECRET}`); eq(r.status, 405, 'GET on MCP door is 405');
  r = await call('/elsewhere'); eq(r.status, 404, 'unknown path 404');
  const mf2 = make({}); r = await mf2.dispatchFetch(`${B}/mcp/${SECRET}`, { method: 'POST', body: '{}' }); eq(r.status, 503, 'no SECRET set gives 503'); await mf2.dispose();
  const mf3 = make({ SECRET: 'short' }); r = await mf3.dispatchFetch(`${B}/mcp/short`, { method: 'POST', body: '{}' }); eq(r.status, 503, 'short SECRET gives 503'); await mf3.dispose();
}

console.log('MCP handshake');
{
  let r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  eq(r.body.result.protocolVersion, '2025-06-18', 'echoes supported protocol'); ok(r.body.result.capabilities.tools, 'declares tools');
  r = await rpc('initialize', { protocolVersion: '1999-01-01' }); ok(['2025-11-25'].includes(r.body.result.protocolVersion), 'unknown protocol gets our newest');
  const n = await call(`/mcp/${SECRET}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  eq(n.status, 202, 'notification gets 202');
  r = await rpc('ping'); eq(r.body.result, {}, 'ping');
  r = await rpc('tools/list'); eq(r.body.result.tools.map(t => t.name), ['chat_status', 'send_turns', 'send_passage', 'read_board'], 'four tools');
  ok(JSON.stringify(r.body.result.tools).length < 4500, 'tool descriptions stay small (' + JSON.stringify(r.body.result.tools).length + ' chars)');
  r = await rpc('nope'); eq(r.body.error.code, -32601, 'unknown method');
  r = await rpc('tools/call', { name: 'zzz', arguments: {} }); eq(r.body.error.code, -32602, 'unknown tool');
  const bad = await call(`/mcp/${SECRET}`, { method: 'POST', body: 'not json' }); eq(bad.status, 400, 'bad JSON 400');
  const batch = await call(`/mcp/${SECRET}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'ping' }]) });
  eq((await batch.json()).length, 2, 'batch returns only replies');
}

console.log('sending turns and tracking what was sent');
const T = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ role: (from + i) % 2 ? 'user' : 'assistant', text: `turn ${from + i} text` }));
{
  let r = await tool('chat_status', { chat_name: 'Design talk' }); eq(r.data.next_turn, 1, 'new chat starts at 1'); eq(r.data.exists, false, 'new chat not known');
  r = await tool('send_turns', { chat_name: 'Design talk', turns: T(4), chat_link: 'https://claude.ai/chat/abc', board: 'Design' });
  eq([r.err, r.data.received, r.data.next_turn], [false, 4, 5], 'first 4 turns');
  r = await tool('chat_status', { chat_name: '  design   TALK ' }); eq([r.data.next_turn, r.data.turns_received], [5, 4], 'status after send, name matched loosely');
  r = await tool('send_turns', { chat_name: 'Design talk', start_turn: 3, turns: T(4, 3) });
  eq([r.data.received, r.data.skipped_already_sent, r.data.next_turn], [2, 2, 7], 'overlap is skipped, only new turns kept');
  r = await tool('send_turns', { chat_name: 'Design talk', start_turn: 3, turns: T(2, 3) });
  eq([r.data.received, r.data.next_turn], [0, 7], 'resending all old turns changes nothing');
  r = await tool('send_turns', { chat_name: 'Design talk', start_turn: 20, turns: T(1, 20) }); ok(r.err && /Next expected turn is 7/.test(r.text), 'gap refused with the next turn named');
  r = await tool('send_turns', { chat_name: 'Design talk', turns: T(1, 7) }); eq(r.data.next_turn, 8, 'start_turn can be left out');
  r = await tool('send_turns', { chat_name: 'Design talk', turns: [{ role: 'robot', text: 'x' }] }); ok(r.err, 'bad role refused');
  r = await tool('send_turns', { chat_name: 'Design talk', turns: [{ role: 'user', text: '   ' }] }); ok(r.err, 'empty text refused');
  r = await tool('send_turns', { chat_name: '', turns: T(1) }); ok(r.err, 'missing name refused');
  r = await tool('send_turns', { chat_name: 'Design talk', turns: [] }); ok(r.err, 'empty list refused');
  r = await tool('send_turns', { chat_name: 'Big', turns: T(41) }); ok(r.err && /at most 40/.test(r.text), 'too many turns refused');
  r = await tool('send_turns', { chat_name: 'Big', turns: [{ role: 'user', text: 'a'.repeat(60001) }] }); ok(r.err, 'one huge turn refused');
  r = await tool('send_turns', { chat_name: 'Big', turns: Array.from({ length: 6 }, () => ({ role: 'user', text: 'a'.repeat(55000) })) }); ok(r.err && /300000/.test(r.text), 'call over 300k chars refused');
  r = await tool('chat_status', { chat_name: 'Big' }); eq(r.data.next_turn, 1, 'refused sends leave nothing behind');
  // a long chat sent in parts, the way Claude would
  let next = 1; for (let part = 0; part < 5; part++) { r = await tool('send_turns', { chat_name: 'Long one', turns: T(20, next), start_turn: next }); next = r.data.next_turn; }
  eq(next, 101, 'a 100-turn chat arrives in 5 parts'); r = await tool('chat_status', { chat_name: 'Long one' }); eq(r.data.turns_received, 100, 'all 100 counted');
  r = await tool('send_turns', { chat_name: 'Unicode', turns: [{ role: 'user', text: 'नमस्ते 🌿 café — “quotes” \n\n```js\nlet a = 1;\n```' }] });
  eq(r.data.received, 1, 'unicode and code accepted');
}

console.log('the app collects its inbox');
{
  let r = await api('/inbox'); eq(r.status, 200, 'inbox 200'); ok(r.data.items.length > 0, 'has items');
  const first = r.data.items[0];
  eq([first.kind, first.chat, first.start, first.turns.length, first.board, first.link], ['turns', 'Design talk', 1, 4, 'Design', 'https://claude.ai/chat/abc'], 'first item is chat start with link and board hint');
  eq(first.chatInfo.board, '', 'no board assigned yet');
  const seqs = r.data.items.map(i => i.seq); eq([...seqs].sort((a, b) => a - b), seqs, 'oldest first');
  r = await api('/inbox?limit=2'); eq(r.data.items.length, 2, 'limit honoured'); ok(r.data.remaining > 0, 'remaining counted');
  const set = await api('/chat', 'POST', { name: 'Design talk', board: 'abcd1234', tail: 'tail9999' }); eq(set.data.ok, true, 'chat mapping saved');
  r = await api('/inbox'); const again = r.data.items.find(i => i.chat === 'Design talk');
  eq([again.chatInfo.board, again.chatInfo.tail], ['abcd1234', 'tail9999'], 'later items carry where the chat lives');
  const p = await tool('send_passage', { text: 'A passage to keep whole.', title: 'Quote', board: 'Design', under_card: 'abcd1234' }); ok(!p.err, 'passage queued');
  r = await api('/inbox?limit=50'); const ps = r.data.items.find(i => i.kind === 'passage'); eq([ps.text, ps.title, ps.under, ps.board], ['A passage to keep whole.', 'Quote', 'abcd1234', 'Design'], 'passage arrives as sent');
  const before = r.data.items.length + r.data.remaining;
  const a = await api('/ack', 'POST', { seqs: r.data.items.slice(0, 3).map(i => i.seq) }); eq(a.data.ok, true, 'ack ok');
  r = await api('/inbox?limit=50'); eq(r.data.items.length + r.data.remaining, before - 3, 'acked items are gone');
  const miss = await tool('chat_status', { chat_name: 'Design talk' }); eq(miss.data.next_turn, 8, 'acking the inbox does not forget what was sent');
}

console.log('boards: leaving copies and reading them back');
const board = (title, extra = 0) => {
  const nodes = [
    { id: 'q1aaaaaa', t: 'q', p: null, x: 0, y: 0, text: 'What is design?', status: 'answered' },
    { id: 'c1aaaaaa', t: 'card', p: 'q1aaaaaa', x: 1, y: 0, kind: 'text', title: 'Making things', content: 'Design is intentional making.\nSecond line.', lang: '' },
    { id: 'c2aaaaaa', t: 'card', p: 'q1aaaaaa', x: 1, y: 1, kind: 'table', title: 'Kinds', content: '| a | b |\n|---|---|\n| 1 | 2 |', lang: '' },
    { id: 'q2aaaaaa', t: 'q', p: 'c1aaaaaa', x: 2, y: 0, text: 'Why intentional?', status: 'answered', quote: 'intentional' },
    { id: 'c3aaaaaa', t: 'card', p: 'q2aaaaaa', x: 3, y: 0, kind: 'text', title: '', content: 'Because choices matter.', lang: 'passage' },
    { id: 'q3aaaaaa', t: 'q', p: null, x: 0, y: 5, text: 'Unrelated branch', status: 'waiting' },
    { id: 'c4aaaaaa', t: 'card', p: 'q3aaaaaa', x: 1, y: 5, kind: 'code', title: 'snippet', content: 'x'.repeat(extra) || 'print(1)', lang: 'py' }
  ];
  return { format: 'branch-board/2', id: 'bd000001', title, updated: 1700000000000, nodes, links: [['c2aaaaaa', 'c4aaaaaa']], assets: [{ id: 'as000001', mime: 'image/png', name: 'x.png', size: 5 }], view: { x: 0, y: 0, k: 1 } };
};
{
  let r = await api('/board/bd000001', 'PUT', board('Design')); eq(r.data.ok, true, 'board stored');
  r = await api('/board/bd000002', 'PUT', board('Designing for Creativity')); eq(r.data.ok, true, 'second board stored');
  r = await api('/board/NOT-VALID!', 'PUT', board('x')); eq(r.status, 404, 'bad board id refused');
  r = await api('/board/bd000009', 'PUT', 'not json'); eq(r.status, 400, 'bad body refused');
  let l = await tool('read_board', {}); eq(l.data.boards.length, 2, 'two boards listed'); eq(l.data.boards[0].cards, 4, 'card count'); eq(l.data.boards[0].qs, 3, 'question count');
  ok(l.data.chats.some(c => c.name === 'Design talk' && c.turns_received === 7), 'chats listed with counts');
  let o = await tool('read_board', { board: 'bd000001' }); ok(!o.err && /\[q1aaaaaa\] Q: What is design\?/.test(o.text), 'outline by id');
  ok(/\n {2}\[c1aaaaaa\] text: Making things/.test(o.text) && /\n {4}\[q2aaaaaa\] Q: Why intentional\?/.test(o.text), 'outline is indented by follow-up depth');
  ok(/passage:/.test(o.text), 'passage tagged'); ok(/c2aaaaaa~c4aaaaaa/.test(o.text), 'links shown'); ok(!/as000001/.test(o.text), 'assets not shown');
  o = await tool('read_board', { board: 'Designing' }); ok(!o.err && /Designing for Creativity/.test(o.text), 'board found by part of its title');
  o = await tool('read_board', { board: 'des' }); ok(o.err && /More than one board/.test(o.text), 'ambiguous part of a name asks for an id');
  ok(/bd000001/.test(o.text) && /bd000002/.test(o.text), 'ambiguity message lists ids');
  o = await tool('read_board', { board: 'design' }); ok(!o.err && /Board "Design"/.test(o.text), 'an exact title (any case) wins over longer titles that contain it');
  o = await tool('read_board', { board: 'bd000001', node: 'c1aaaaaa' });
  ok(!o.err && /Path to this branch: \[q1aaaaaa\]/.test(o.text), 'branch shows path'); ok(/Design is intentional making\.\nSecond line\./.test(o.text) && /Because choices matter\./.test(o.text), 'branch has full text of cards and descendants');
  ok(/LINKED/.test(o.text) === false, 'no link section when branch has none');
  o = await tool('read_board', { board: 'bd000001', node: 'c2aaaaaa' }); ok(/LINKED/.test(o.text) && /print\(1\)/.test(o.text), 'dotted-linked card from another branch is included');
  o = await tool('read_board', { board: 'bd000001', node: 'zzzz' }); ok(o.err, 'unknown node refused');
  o = await tool('read_board', { board: 'nothing here' }); ok(o.err && /No board matches/.test(o.text), 'unknown board refused');
  o = await tool('read_board', { board: 'bd000001', mode: 'card', node: 'c2aaaaaa' }); ok(/^\[c2aaaaaa\] table: Kinds/.test(o.text), 'single card');
  o = await tool('read_board', { board: 'bd000001', mode: 'branch' }); ok(o.err, 'branch needs a node');
  // large board spanning several stored parts, and paging a long card
  const big = board('Big board', 900000); r = await api('/board/bd000003', 'PUT', big); eq(r.data.ok, true, 'big board stored');
  o = await tool('read_board', { board: 'bd000003', node: 'c4aaaaaa', mode: 'card', max_chars: 5000 }); ok(o.text.length < 5200 && /offset=5000/.test(o.text), 'long card is paged');
  o = await tool('read_board', { board: 'bd000003', node: 'c4aaaaaa', mode: 'card', max_chars: 100000, offset: 899000 }); ok(o.text.length > 900 && !/more text/.test(o.text), 'last page reached');
  o = await tool('read_board', { board: 'bd000003', node: 'q3aaaaaa', max_chars: 2000 }); ok(/not shown|cut/.test(o.text) && o.text.length < 3000, 'branch is capped and says what was left out');
  const huge = board('Too big', 12100000); r = await api('/board/bd000004', 'PUT', huge); eq(r.status, 400, 'over 12 MB refused');
  // replace and delete
  const b2 = board('Design'); b2.nodes[0].text = 'Changed question'; await api('/board/bd000001', 'PUT', b2);
  o = await tool('read_board', { board: 'bd000001' }); ok(/Changed question/.test(o.text), 'upload replaces the old copy');
  r = await api('/board/bd000003', 'DELETE'); eq(r.data.ok, true, 'delete'); l = await tool('read_board', {}); eq(l.data.boards.length, 2, 'deleted board gone from list');
}

console.log('browser access (CORS)');
{
  let r = await call(`/api/${SECRET}/inbox`, { method: 'OPTIONS', headers: { origin: ORIGIN } });
  eq(r.status, 204, 'preflight 204'); eq(r.headers.get('access-control-allow-origin'), ORIGIN, 'allows the app origin');
  r = await call(`/api/${SECRET}/inbox`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }); eq(r.headers.get('access-control-allow-origin'), null, 'other origins get no permission');
  r = await call(`/api/${SECRET}/ping`, { headers: { origin: ORIGIN } }); eq(r.headers.get('access-control-allow-origin'), ORIGIN, 'real calls carry the header');
}

console.log('mailbox limits');
{
  let last; for (let i = 0; i < 405; i++) { last = await tool('send_passage', { text: 'p' + i }); if (last.err) break; }
  ok(last.err && /mailbox is full/.test(last.text), 'mailbox refuses when piled up, tells how to clear it');
  const items = (await api('/inbox?limit=50')).data; let left = items.remaining + items.items.length;
  for (let k = 0; k < 20 && left > 0; k++) { const it = (await api('/inbox?limit=50')).data; await api('/ack', 'POST', { seqs: it.items.map(i => i.seq) }); left = it.remaining; }
  const again = await tool('send_passage', { text: 'after clearing' }); ok(!again.err, 'accepts again once collected');
}


console.log('google sign-in helper');
{
  const GCID = 'cid.apps.googleusercontent.com'; const seen = [];
  const mg = new Miniflare({ modules: true, scriptPath: path.join(here, '../src/index.js'), compatibilityDate: '2025-09-01',
    durableObjects: { HUB: { className: 'Hub', useSQLite: true } }, bindings: { SECRET, ALLOW_ORIGIN: ORIGIN, GOOGLE_CLIENT_ID: GCID, GOOGLE_SECRET: 'gsec-123' },
    outboundService: async req => { const body = Object.fromEntries(new URLSearchParams(await req.text())); seen.push({ url: req.url, body });
      if (body.grant_type === 'authorization_code') return body.code === 'good' ? Response.json({ access_token: 'AT1', expires_in: 3599, refresh_token: 'RT-long-lived-key' }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
      return body.refresh_token === 'RT-long-lived-key' ? Response.json({ access_token: 'AT2', expires_in: 3599 }) : Response.json({ error: 'invalid_grant' }, { status: 400 }); } });
  const g = (p, init) => mg.dispatchFetch(B + p, init);
  eq(await (await g('/google/ready', { headers: { origin: ORIGIN } })).json(), { ready: true }, 'ready when configured');
  eq(await (await call('/google/ready', { headers: { origin: ORIGIN } })).json(), { ready: false }, 'not ready without the Google secret');
  eq((await call('/google/refresh', { method: 'POST', headers: { origin: ORIGIN }, body: '{}' })).status, 503, 'refresh refused when not configured');
  const st = await g('/google/start?s=abcdefghijklmnop1234', { redirect: 'manual' });
  const loc = new URL(st.headers.get('location'));
  ok(st.status === 302 && loc.host === 'accounts.google.com' && loc.searchParams.get('access_type') === 'offline' && loc.searchParams.get('prompt') === 'consent' && loc.searchParams.get('client_id') === GCID
    && loc.searchParams.get('scope') === 'https://www.googleapis.com/auth/drive.file' && loc.searchParams.get('state') === 'abcdefghijklmnop1234' && loc.searchParams.get('redirect_uri') === B + '/google/callback', 'start sends the popup to Google with offline access and only the Drive file scope');
  eq((await g('/google/start?s=short')).status, 400, 'start refuses a weak state');
  const cb = await (await g('/google/callback?code=good&state=abcdefghijklmnop1234')).text();
  ok(cb.includes('RT-long-lived-key') && cb.includes('postMessage') && cb.includes(JSON.stringify(ORIGIN)) && !cb.includes('gsec-123'), 'callback hands tokens only to the app origin and never shows the secret');
  const sent = seen.find(s => s.body.grant_type === 'authorization_code'); ok(sent && sent.body.client_secret === 'gsec-123' && sent.body.redirect_uri === B + '/google/callback', 'code is swapped using the secret kept in the Worker');
  const bad = await (await g('/google/callback?code=nope&state=abcdefghijklmnop1234')).text(); ok(bad.includes('invalid_grant') && !bad.includes('AT1'), 'a bad code gives an error page, no tokens');
  const rf = await g('/google/refresh', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: 'RT-long-lived-key' }) });
  eq(await rf.json(), { access_token: 'AT2', expires_in: 3599 }, 'refresh gives a fresh hour');
  ok(rf.headers.get('access-control-allow-origin') === ORIGIN, 'refresh allowed for the app origin');
  eq((await g('/google/refresh', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ refresh_token: 'RT-long-lived-key' }) })).status, 403, 'refresh refused from other sites');
  eq((await g('/google/refresh', { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify({ refresh_token: 'RT-revoked-key-xx' }) })).status, 400, 'a revoked key is reported');
  eq((await g('/google/refresh', { method: 'POST', headers: { origin: ORIGIN }, body: 'nope' })).status, 400, 'junk body refused');
  await mg.dispose();
}

await mf.dispose();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log(failures.join('\n')); process.exit(1); }
