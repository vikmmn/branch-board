import { boot, sleep, putBoard, readBoards } from './boot.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const calls = []; let mode = 'ok';
const fetchImpl = async (url, o = {}) => {
  url = String(url); calls.push(url);
  if (url.includes('generativelanguage')) {
    if (mode === 'busy') return new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '## Hello\n\nI am well, thanks.\n\n## And you\n\nHow is your day?' }] } }] }), { status: 200 });
  }
  return new Response('{}', { status: 404 });
};
const mkBoard = BB => { const b = BB.newBoard('test'); b.id = 'bt000001'; b.updated = 1700000000000; b.tu = b.updated;
  b.nodes.th1 = { id: 'th000001', t: 't', p: null, x: 40, y: 40, text: 'How are you?' };
  b.nodes.lk1 = { id: 'lk000001', t: 'card', kind: 'link', p: null, x: 400, y: 40, title: 'Design chat', content: 'https://claude.ai/chat/abc', lang: 'Claude' };
  b.nodes.cq1 = { id: 'cq000001', t: 'card', kind: 'text', p: 'lk000001', x: 400, y: 300, title: 'Q', content: 'How do I share a part of a chat?' };
  b.nodes.cl1 = { id: 'cl000001', t: 'card', kind: 'text', p: null, x: 800, y: 40, title: 'Long', content: 'A long answer that ends with a question. '.repeat(20) + 'Want more?' };
  return b; };
const opened = [], clip = [];
const run = async (key) => boot({ fetchImpl, seed: async (w, idb) => { await putBoard(idb, mkBoard(w.BB)); w.localStorage.setItem('bb2:last', JSON.stringify('bt000001')); if (key) w.localStorage.setItem('bb2:akeys', JSON.stringify({ gemini: 'AIzaTESTKEYTESTKEYTESTKEY' })); },
  pre: w => { Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async t => { clip.push(t); } }, configurable: true }); w.open = (u) => { opened.push(u); return null; }; } });
const $ = (w, s) => w.document.querySelector(s);
const act = (w, id, a) => $(w, `.node[data-id="${id}"] button[data-act="${a}"]`);

// ---- with a key
{ const { w, errs, idb } = await run(true);
  act(w, 'th000001', 'ask').click(); await sleep(80);
  ok($(w, '#ta').value === 'How are you?', 'thought text prefilled: ' + $(w, '#ta').value);
  ok($(w, '#segApp button.here.on'), 'Here is the default when a key is saved');
  ok($(w, '#segLevel').hidden && $(w, '#segEffort').hidden && $(w, '#chatIn').closest('.field').hidden, 'model/effort/chat rows hidden for Here');
  ok($(w, '#send').textContent === 'Ask Gemini', 'send says Ask Gemini: ' + $(w, '#send').textContent);
  const p0 = w.document.querySelectorAll('.node .paper').length;
  $(w, '#send').click(); await sleep(200);
  ok(calls.some(u => u.includes('generativelanguage')), 'Gemini was called');
  const st = w.BBApp.state ? null : null;
  const qs = [...w.document.querySelectorAll('.node .qcard')];
  ok(qs.length === 1, 'one question card');
  const qid = qs[0].closest('.node').dataset.id;
  ok(w.document.querySelectorAll('.node .paper').length > p0, 'reply cards added under question ' + p0 + ' -> ' + w.document.querySelectorAll('.node .paper').length + ' ' + [...w.document.querySelectorAll('.node .paper h3')].map(e=>e.textContent).join(','));
  ok(!qs[0].closest('.node').querySelector('[data-act="copy-prompt"]'), 'no copy prompt on an answered here-question');
  ok(/Gemini \(here\)/.test(qs[0].textContent), 'label shows Gemini (here)');

  // failure then retry
  mode = 'busy';
  act(w, 'cq000001', 'ask').click(); await sleep(80);
  ok($(w, '#ta').value === 'How do I share a part of a chat?', 'one-question card prefilled');
  $(w, '#send').click(); await sleep(200);
  const q2 = [...w.document.querySelectorAll('.node .qcard')].map(e => e.closest('.node')).find(e => e.textContent.includes('share a part'));
  ok(q2 && /busy|limit/.test(q2.querySelector('.wait').textContent), 'error stays on the card: ' + (q2 && q2.querySelector('.wait').textContent));
  ok(q2 && q2.querySelector('[data-act="ask-here"]') && /again/.test(q2.querySelector('[data-act="ask-here"]').textContent), 'Ask again button');
  mode = 'ok'; q2.querySelector('[data-act="ask-here"]').click(); await sleep(200);
  const q2b = w.document.querySelector(`.node[data-id="${q2.dataset.id}"]`);
  ok(!q2b.querySelector('.wait'), 'answered after retry');
  // copy prompt instead route + chat target (cq1 hangs under link card)
  act(w, 'cl000001', 'ask').click(); await sleep(60);
  ok($(w, '#ta').value === '', 'long card not prefilled');
  w.document.querySelector('#ta').value = 'Tell me more'; w.document.querySelector('#ta').dispatchEvent(new w.Event('input'));
  [...w.document.querySelectorAll('#segApp button')].find(b => b.textContent === 'Claude').click(); await sleep(30);
  ok(!$(w, '#segLevel').hidden, 'model rows back for an external app');
  ok($(w, '#send').textContent === 'Add and copy prompt', 'external send label');
  const before = calls.length; $(w, '#send').click(); await sleep(100);
  ok(calls.length === before, 'external route does not call Gemini');
  ok(clip.length >= 1, 'prompt copied');
  const q3 = [...w.document.querySelectorAll('.node .qcard')].map(e => e.closest('.node')).find(e => e.textContent.includes('Tell me more'));
  ok(q3.querySelector('[data-act="ask-here"]') && /Answer here with Gemini/.test(q3.textContent), 'external waiting card offers Answer here');
  // a question under the link-card branch → prompt sheet opens the chat
  const q2id = q2.dataset.id; act(w, q2id, 'view-prompt') ? act(w, q2id, 'view-prompt').click() : w.document.querySelector(`.node[data-id="${q2id}"] [data-act="view-prompt"]`).click(); await sleep(50);
  ok(!$(w, '#psOpen').hidden && /chat/.test($(w, '#psOpen').textContent), 'prompt sheet offers the linked chat: ' + $(w, '#psOpen').textContent);
  $(w, '#psOpen').click(); await sleep(30);
  ok(opened.includes('https://claude.ai/chat/abc'), 'opens the linked chat');
  ok(!errs.length, 'no errors: ' + errs.join(' | '));
  await sleep(1500); const bs = await readBoards(idb); const b = bs.find(x => x.id === 'bt000001');
  ok(b && Object.values(b.nodes).some(n => n.t === 'q' && n.sent && n.sent.here === 'gemini'), 'saved with here marker');
}
// ---- no key: Here needs setup, question waits, then answered after Save
{ calls.length = 0; const { w, errs } = await run(false);
  act(w, 'th000001', 'ask').click(); await sleep(60);
  ok(!$(w, '#segApp button.here.on'), 'Here not default without a key');
  ok(/set up/.test($(w, '#segApp button.here').textContent), 'Here shows set up');
  ok($(w, '#send').textContent === 'Add and copy prompt', 'default copy route without key');
  $(w, '#segApp button.here').click(); await sleep(30);
  ok($(w, '#send').textContent === 'Ask here', 'Ask here label without key');
  $(w, '#send').click(); await sleep(60);
  ok($(w, '#ks').classList.contains('open'), 'key sheet opens');
  ok(/answered right away/.test($(w, '#kStatus').textContent), 'key sheet explains');
  $(w, '#kIn').value = 'AIzaTESTKEYTESTKEYTESTKEY'; $(w, '#kGo').click(); await sleep(200);
  ok(calls.some(u => u.includes('generativelanguage')), 'pending question asked after Save');
  ok(![...w.document.querySelectorAll('.node .qcard .wait')].length, 'no waiting cards left');
  ok(!errs.length, 'no errors: ' + errs.join(' | '));
}
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
