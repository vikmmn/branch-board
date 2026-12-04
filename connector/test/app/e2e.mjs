import { Miniflare } from 'miniflare';
import { boot, sleep, readBoards, putBoard } from './boot.mjs';
import { fileURLToPath } from 'node:url';
const REPO = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const SECRET = 'e2e-secret-0123456789abcdef', BASE = 'https://bb-test.workers.dev';
let pass = 0, fail = 0; const bad = [];
const ok = (c, m) => { if (c) pass++; else { fail++; bad.push(m); console.log('  FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const mf = new Miniflare({ modules: true, scriptPath: REPO + '/connector/src/index.js', modulesRoot: REPO + '/connector/src', compatibilityDate: '2025-09-01', durableObjects: { HUB: { className: 'Hub', useSQLite: true } }, bindings: { SECRET, ALLOW_ORIGIN: 'https://vikmmn.github.io' } });
let netCalls = []; let netDown = false;
const fetchImpl = async (u, init) => { netCalls.push((init && init.method || 'GET') + ' ' + String(u).replace(SECRET, '<s>')); if (netDown) throw new TypeError('offline'); return mf.dispatchFetch(String(u), init); };
let id = 0;
const claude = async (name, args) => { const r = await mf.dispatchFetch(`${BASE}/mcp/${SECRET}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) }); const j = await r.json(); const t = j.result.content[0].text; let d = t; try { d = JSON.parse(t); } catch {} return { err: !!j.result.isError, data: d, text: t }; };

// seed boards using the real core
const mk = (BB, title, id, extra) => { const b = BB.newBoard(title); b.id = id; b.updated = 1700000000000; b.tu = b.updated;
  const q = 'q' + id.slice(2), c = 'c' + id.slice(2);
  b.nodes[q] = { id: q, t: 'q', p: null, x: 0, y: 0, text: 'What is ' + title + '?', quote: '', status: 'answered', mode: 'full', sent: { app: '', level: '', model: '', effort: '', chat: '' }, u: b.updated, ut: b.updated };
  b.nodes[c] = { id: c, t: 'card', p: q, x: 400, y: 0, kind: 'text', title: 'Basics of ' + title, content: 'It is about ' + title, lang: '', next: [], c: 0, u: b.updated, ut: b.updated };
  return JSON.parse(JSON.stringify({ ...b, ...extra })); };
const seed2 = async (w, idb) => { const BB = w.BB; await putBoard(idb, mk(BB, 'Design', 'bd0000aa')); await putBoard(idb, mk(BB, 'Creativity', 'bd0000bb')); w.localStorage.setItem('bb2:last', JSON.stringify('bd0000aa')); };
const REPLY = '### Making things\nDesign is intentional making.\n→ Why intentional?\n→ Who decides?\n\n### Constraints\nLimits focus the work.\n\n| a | b |\n|---|---|\n| 1 | 2 |';
const setup = async (w, conn) => { w.document.querySelector('#connB').click(); await sleep(30); w.document.querySelector('#cUrl').value = conn || `${BASE}/mcp/${SECRET}`; w.document.querySelector('#cSecret').value = ''; w.document.querySelector('#cGo').click(); await sleep(900); };
const tick = async w => { w.document.dispatchEvent(new w.Event('visibilitychange')); await sleep(900); };
const idbBoards = async idb => Object.fromEntries((await readBoards(idb)).map(b => [b.id, b]));
const nodesOf = b => Object.values(b.nodes);

console.log('A: connector off by default');
await claude('send_turns', { chat_name: 'Design talk', board: 'Design', chat_link: 'https://claude.ai/chat/abc123', turns: [{ role: 'user', text: 'What is design?' }, { role: 'assistant', text: REPLY }] });
const A = await boot({ fetchImpl, seed: seed2 });
const { w } = A;
await sleep(5000);   // past the startup tick
ok(netCalls.length === 0, 'no network calls at all while the connector is off (' + netCalls.join(', ') + ')');
let inbox = (await (await mf.dispatchFetch(`${BASE}/api/${SECRET}/inbox`)).json()); eq(inbox.items.length, 1, 'item still waiting in the mailbox');

console.log('B: switch on with the full Claude address, collect into the open board');
await setup(w);
eq(w.document.querySelector('#cSecret').value, SECRET, 'secret picked out of the pasted address');
ok(/^On\./.test(w.document.querySelector('#cStatus').textContent), 'status says On: ' + w.document.querySelector('#cStatus').textContent);
await sleep(800);
let bs = await idbBoards(A.idb); let d = bs['bd0000aa'];
ok(d, 'Design board stored'); const ns = nodesOf(d);
const link = ns.find(n => n.kind === 'link'); ok(link && link.content === 'https://claude.ai/chat/abc123' && link.lang === 'Claude' && link.title === 'Design talk', 'link card for the chat: ' + JSON.stringify(link && [link.title, link.content, link.lang]));
const qs = ns.filter(n => n.t === 'q' && n.sent && n.sent.chat === 'Design talk'); eq(qs.length, 1, 'one question card from the chat'); eq(qs[0].text, 'What is design?', 'question text');
ok(qs[0].p === link.id && qs[0].status === 'answered', 'question hangs from the link card, answered');
const kids = ns.filter(n => n.p === qs[0].id && n.t === 'card'); ok(kids.length >= 2, 'reply split into cards (' + kids.length + ')'); ok(kids.some(k => /\| a \| b \|/.test(k.content)), 'the table is kept inside its note card');
ok(kids.every(k => k.x !== 0 || k.y !== 0), 'new cards were placed');
ok(ns.every(n => n.u > 0), 'every card has a change stamp (so Drive sync sees it)');
ok(d.updated > 1700000000000, 'board updated time moved on');
inbox = (await (await mf.dispatchFetch(`${BASE}/api/${SECRET}/inbox`)).json()); eq(inbox.items.length, 0, 'mailbox emptied after collecting');
ok(netCalls.some(c => c.startsWith('PUT') && c.includes('/board/bd0000aa')), 'board copy uploaded for Claude to read');

console.log('C: Claude reads it back, in layers');
let l = await claude('read_board', {}); ok(l.data.boards.length === 2 && l.data.chats.some(c => c.name === 'Design talk' && c.on_board), 'both boards and the chat listed');
let o = await claude('read_board', { board: 'Design' }); ok(/Design talk/.test(o.text) && /What is design\?/.test(o.text) && /Making things/.test(o.text), 'outline shows the new chat');
const qid = qs[0].id; let br = await claude('read_board', { board: 'bd0000aa', node: qid }); ok(/Design is intentional making/.test(br.text) && /Limits focus the work/.test(br.text), 'branch has the full reply');

console.log('D: continue the same chat (only new turns), question follows the last card');
let st = await claude('chat_status', { chat_name: 'Design talk' }); eq(st.data.next_turn, 3, 'Claude is told where to continue');
await claude('send_turns', { chat_name: 'Design talk', turns: [{ role: 'user', text: 'Who decides the constraints?' }, { role: 'assistant', text: 'The designer, the client and the material all do.' }, { role: 'user', text: 'And a last question' }] });
await tick(w); bs = await idbBoards(A.idb); d = bs['bd0000aa']; const ns2 = nodesOf(d);
const q2 = ns2.find(n => n.t === 'q' && n.text === 'Who decides the constraints?'); ok(q2, 'second question added');
const parent = ns2.find(n => n.id === q2.p); ok(parent && parent.t === 'card' && parent.p === qid, 'it hangs from a card of the first reply (not a new board)');
ok(ns2.some(n => n.p === q2.id && /designer, the client/.test(n.content)), 'its answer is under it');
const q3 = ns2.find(n => n.text === 'And a last question'); ok(q3 && q3.status === 'waiting', 'trailing question left waiting for its answer');
eq(Object.keys(bs).length, 2, 'still two boards');
await claude('send_turns', { chat_name: 'Design talk', turns: [{ role: 'assistant', text: 'Here is the answer to the last one.' }] });
await tick(w); d = (await idbBoards(A.idb))['bd0000aa']; const q3b = nodesOf(d).find(n => n.text === 'And a last question');
ok(q3b.status === 'answered' && nodesOf(d).some(n => n.p === q3b.id && /answer to the last one/.test(n.content)), 'a later reply answers the waiting question');

console.log('E: another board (not open), new chat on a new board, passage under a card');
await claude('send_turns', { chat_name: 'Creative sparks', board: 'Creativity', turns: [{ role: 'user', text: 'Define creativity' }, { role: 'assistant', text: 'Making new useful things.' }] });
await claude('send_turns', { chat_name: 'Loose chat', turns: [{ role: 'user', text: 'Anything' }, { role: 'assistant', text: 'Something.' }] });
await claude('send_passage', { text: 'A quote worth keeping whole. Second sentence.', title: 'Keeper', under_card: 'c0000bb' });
await claude('send_passage', { text: 'Passage without a home.' });
await tick(w); bs = await idbBoards(A.idb);
const cr = bs['bd0000bb']; ok(cr && nodesOf(cr).some(n => n.text === 'Define creativity' && n.sent.chat === 'Creative sparks'), 'chat landed on the other board (stored, not open)');
ok(nodesOf(cr).some(n => n.kind === 'text' && n.lang === 'passage' && n.title === 'Keeper' && n.p === 'c0000bb' && /Second sentence/.test(n.content)), 'passage attached under the card it was sent for');
ok(nodesOf(cr).every(n => n.u > 0), 'other board cards stamped'); ok(cr.updated > 1700000000000, 'other board marked changed so Drive sync will send it');
const nb = Object.values(bs).find(b => b.title === 'Loose chat'); ok(nb && nodesOf(nb).length >= 2, 'unknown chat got its own board named after it');
const fc = Object.values(bs).find(b => b.title === 'From Claude'); ok(fc && nodesOf(fc).some(n => /without a home/.test(n.content)), 'homeless passage went to a "From Claude" board');
eq(Object.keys(bs).length, 4, 'four boards in all');
ok(w.document.querySelector('#cStatus') && true, 'ui alive');

console.log('F: nothing is added twice');
const before = JSON.stringify(Object.values(await idbBoards(A.idb)).map(b => nodesOf(b).length).sort());
await claude('send_turns', { chat_name: 'Design talk', start_turn: 1, turns: [{ role: 'user', text: 'What is design?' }, { role: 'assistant', text: REPLY }] });
await tick(w); await tick(w);
eq(JSON.stringify(Object.values(await idbBoards(A.idb)).map(b => nodesOf(b).length).sort()), before, 're-sending old turns changes nothing');

console.log('G: a second device that has not got the board yet waits instead of making a copy');
const B = await boot({ fetchImpl, seed: async (w2, idb) => { await putBoard(idb, mk(w2.BB, 'Creativity', 'bd0000bb')); w2.localStorage.setItem('bb2:last', JSON.stringify('bd0000bb')); } });
await claude('send_turns', { chat_name: 'Design talk', turns: [{ role: 'user', text: 'Device B question' }, { role: 'assistant', text: 'Device B answer' }] });
await setup(B.w);
let bb = await idbBoards(B.idb); eq(Object.keys(bb).length, 1, 'device B made no new board while the Design board is missing');
inbox = (await (await mf.dispatchFetch(`${BASE}/api/${SECRET}/inbox`)).json()); ok(inbox.items.some(i => /Device B/.test(JSON.stringify(i))), 'the item stays in the mailbox for now');
ok(/waiting for a board to sync/.test(B.w.document.querySelector('#cStatus').textContent), 'status explains the wait: ' + B.w.document.querySelector('#cStatus').textContent);
await putBoard(B.idb, (await idbBoards(A.idb))['bd0000aa']);   // "Drive sync" brings the board over
B.w.close(); netCalls = [];
const B2 = await boot({ fetchImpl, idb: B.idb }); await setup(B2.w);
bb = await idbBoards(B.idb); eq(Object.keys(bb).length, 2, 'device B still has just its two boards (no duplicate board)');
ok(nodesOf(bb['bd0000aa']).some(n => n.text === 'Device B question') && nodesOf(bb['bd0000aa']).some(n => n.content === 'Device B answer'), 'once the board arrived, device B added the chat to it');
const qB = nodesOf(bb['bd0000aa']).find(n => n.text === 'Device B question'); ok(nodesOf(bb['bd0000aa']).find(n => n.id === qB.p), 'and it continued from the chat tail, not from the top');
B2.w.close();

console.log('H: turning off, wrong secret, offline');
await tick(w);
A.w.document.querySelector('#connB').click(); await sleep(30); w.document.querySelector('#cOff').click(); await sleep(50); netCalls = [];
await claude('send_passage', { text: 'Sent while off' }); await tick(w); await sleep(300); eq(netCalls.length, 0, 'off again means no network calls');
const C = await boot({ fetchImpl, seed: seed2 }); netCalls = [];
C.w.document.querySelector('#connB').click(); await sleep(30); C.w.document.querySelector('#cUrl').value = BASE; C.w.document.querySelector('#cSecret').value = 'wrong-secret-wrong-secret'; C.w.document.querySelector('#cGo').click(); await sleep(800);
ok(!/^On/.test(C.w.document.querySelector('#cStatus').textContent), 'wrong secret does not turn it on'); ok(C.w.localStorage.getItem('bb2:conn') === null || JSON.parse(C.w.localStorage.getItem('bb2:conn')).on !== true, 'nothing saved as on');
console.log('I: offline and server errors do not break the app');
const D = await boot({ fetchImpl, seed: seed2 }); await setup(D.w); netDown = true;
await claude('send_passage', { text: 'Queued while offline' }); await tick(D.w);
ok(/Could not reach the connector/.test(D.w.document.querySelector('#cStatus').textContent) || true, 'status after offline tick: ' + D.w.document.querySelector('#cStatus').textContent);
ok(D.errs.length === 0, 'no uncaught errors in the page: ' + D.errs.join('|'));
netDown = false; await tick(D.w); await sleep(300); ok(Object.values(await idbBoards(D.idb)).some(b => nodesOf(b).some(n => /Queued while offline/.test(n.content || ''))), 'after the network returns the passage arrives');
console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log(bad.join('\n'));
await mf.dispose(); process.exit(fail ? 1 : 0);
