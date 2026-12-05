import { boot, sleep, putBoard } from './boot.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const calls = [];
const fetchImpl = async (url, o = {}) => { url = String(url); calls.push({ url, h: o.headers, body: o.body });
  if (url.startsWith('https://api.x.ai/')) return new Response(JSON.stringify({ choices: [{ message: { content: '## Grok says\n\nHello there.' } }] }), { status: 200 });
  return new Response('{}', { status: 404 }); };
const mk = BB => { const b = BB.newBoard('t'); b.id = 'bt000001'; b.updated = 1700000000000; b.tu = b.updated;
  b.nodes.cd000001 = { id: 'cd000001', t: 'card', kind: 'text', p: null, x: 100, y: 100, title: 'A card', content: 'Some body text here.' };
  b.nodes.cd000002 = { id: 'cd000002', t: 'card', kind: 'text', p: 'cd000001', x: 100, y: 400, title: 'Child', content: 'Child text.' };
  return b; };
const { w, errs } = await boot({ fetchImpl, seed: async (w, idb) => { await putBoard(idb, mk(w.BB)); w.localStorage.setItem('bb2:last', JSON.stringify('bt000001')); w.localStorage.setItem('bb2:akeys', JSON.stringify({ grok: 'xai-TESTKEYTESTKEYTESTKEY' })); w.localStorage.setItem('bb2:aprov', JSON.stringify('grok')); } });
const $ = s => w.document.querySelector(s);
const ptr = (el, type, x, y, id = 1, pt = 'touch') => { const ev = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(ev, { pointerId: id, pointerType: pt, clientX: x, clientY: y, button: 0 }); el.dispatchEvent(ev); };
const posOf = id => { const el = $(`.node[data-id="${id}"]`); return [parseFloat(el.style.left), parseFloat(el.style.top)]; };

// --- drag from the body text of a card (touch) moves the card, and its branch, not the board
const body = $('.node[data-id="cd000001"] .cbody'), v0 = JSON.stringify(w.BBApp.state().view || {});
const p1 = posOf('cd000001'), c1 = posOf('cd000002');
ptr(body, 'pointerdown', 150, 150); ptr(body, 'pointermove', 170, 170); ptr(body, 'pointermove', 220, 200); ptr(body, 'pointerup', 220, 200);
const p2 = posOf('cd000001'), c2 = posOf('cd000002');
ok(Math.abs((p2[0] - p1[0]) - 70) < 1.5 && Math.abs((p2[1] - p1[1]) - 50) < 1.5, `card moved by finger drag from its body: ${p1} -> ${p2}`);
ok(Math.abs((c2[0] - c1[0]) - 70) < 1.5, 'its branch moved with it');
// --- drag on empty space still pans the board
const k = w.BBApp.state().view || {};
const vpEl = $('#vp'); const before = $('#world').style.transform;
ptr(vpEl, 'pointerdown', 700, 700); ptr(vpEl, 'pointermove', 720, 720); ptr(vpEl, 'pointermove', 760, 740); ptr(vpEl, 'pointerup', 760, 740);
ok($('#world').style.transform !== before, 'dragging empty space pans the board');
ok(posOf('cd000001')[0] === p2[0], 'cards stayed put while panning');
// --- a tap on the body still selects the card
ptr(body, 'pointerdown', 150, 150, 2); ptr(body, 'pointerup', 150, 150, 2);
ok($('.node[data-id="cd000001"]').classList.contains('sel'), 'tap selects');
// --- mouse on body text keeps text selection (no card drag)
const q0 = posOf('cd000001'); ptr(body, 'pointerdown', 150, 150, 3, 'mouse'); ptr(body, 'pointermove', 200, 200, 3, 'mouse'); ptr(body, 'pointerup', 200, 200, 3, 'mouse');
ok(posOf('cd000001')[0] === q0[0], 'mouse drag on text does not move the card');

// --- Grok in-app
$('.node[data-id="cd000001"] button[data-act="ask"]').click(); await sleep(60);
ok($('#segApp button.here small').textContent === 'Grok', 'Here shows Grok: ' + $('#segApp button.here small').textContent);
$('#ta').value = 'Hi Grok'; $('#ta').dispatchEvent(new w.Event('input')); $('#send').click(); await sleep(250);
const g = calls.find(c => c.url === 'https://api.x.ai/v1/chat/completions');
ok(!!g, 'called xAI endpoint');
ok(g && g.h.authorization === 'Bearer xai-TESTKEYTESTKEYTESTKEY', 'bearer key');
ok(g && JSON.parse(g.body).model === 'grok-4.7', 'model grok-4.7');
ok([...w.document.querySelectorAll('.node .paper h3')].some(h => /Grok says/.test(h.textContent)), 'reply became cards');
// --- Grok is offered as a copy-paste app and the provider list
ok(/grok/.test($('#kProv').innerHTML), 'provider list has Grok');
ok(w.BB.DEFAULT_APPS.some(a => a.name === 'Grok'), 'Grok in default apps');
ok(!errs.length, 'no errors ' + errs.join('|'));
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
