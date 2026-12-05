import '../../../core.js';
import { boot, sleep, putBoard } from './boot.mjs';
const BB = globalThis.BB; let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const R = (t, c) => BB.recommendAI(t, c);
// --- recommender
let r = R('What is ikigai?');
ok(r.free.id === 'groq' && r.paid.id === 'grok', `quick: ${r.free.id}/${r.paid.id}`);
r = R('Why does design thinking often fail in practice, and how should a school compare it with other frameworks?');
ok(r.free.id === 'gemini' && r.paid.id === 'claude', `explain: ${r.free.id}/${r.paid.id}`);
r = R('Write a python function that parses a JSON file and fix the bug in it');
ok(r.traits.includes('code') && r.free.id === 'groq', `code free: ${r.free.id}`);
r = R('Summarise this', { context: 'x'.repeat(9000) });
ok(r.traits.includes('long') && r.free.id === 'gemini' && r.paid.id === 'claude', `long: ${r.free.id}/${r.paid.id}`);
r = R('मुझे बताइए कि रचनात्मकता क्या है और इसे कैसे बढ़ाएं');
ok(r.traits.includes('multi') && ['gemini', 'mistral'].includes(r.free.id), `multi: ${r.free.id}`);
r = R('Draft a short story about a teacher');
ok(r.traits.includes('creative'), 'creative detected');
r = R('What is the latest news on this today?');
ok(r.web && r.notes.some(n => /web search/.test(n)), 'web note');
r = R('Explain this chart', { hasImages: true });
ok(r.notes.some(n => /images/.test(n)), 'image note');
r = R('Draw an image of a poster for my class');
ok(r.notes.some(n => /draws images/.test(n)), 'make-image note');
r = R('My student salary is 40000 and her email is a.b@x.com, how do I explain it?');
ok(r.sensitive && r.free.id !== 'gemini' && r.free.id !== 'openrouter', `sensitive excludes shared: ${r.free.id}`);
r = R('Hello there', { keys: ['mistral'] });
ok(r.free.hasKey || r.free.id === 'groq', 'key bonus does not break');
r = R('compare these', { keys: ['gemini', 'groq'] }); ok(r.free && r.paid, 'always one free and one paid');
ok(Object.values(BB.PROFILES).every(p => p.name && p.blurb && p.s && p.priv), 'profiles complete');

// --- app
const calls = [];
const fetchImpl = async (url, o = {}) => { url = String(url); calls.push({ url, h: o.headers, body: o.body });
  if (/openrouter\.ai|api\.mistral\.ai/.test(url)) return new Response(JSON.stringify({ choices: [{ message: { content: '## Done\n\nAnswer.' } }] }), { status: 200 });
  return new Response('{}', { status: 404 }); };
const mk = BB => { const b = BB.newBoard('t'); b.id = 'bt000001'; b.updated = 1700000000000; b.tu = b.updated;
  b.nodes.th000001 = { id: 'th000001', t: 't', p: null, x: 40, y: 40, text: 'What is ikigai?' }; return b; };
const { w, errs } = await boot({ fetchImpl, seed: async (w, idb) => { await putBoard(idb, mk(w.BB)); w.localStorage.setItem('bb2:last', JSON.stringify('bt000001')); w.localStorage.setItem('bb2:akeys', JSON.stringify({ gemini: 'AIzaTESTKEYTESTKEYTESTKEY' })); } });
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
$('.node[data-id="th000001"] button[data-act="ask"]').click(); await sleep(80);
ok($$('#recs .rec').length === 2, 'two recommendation buttons');
ok(/Best free/.test($('#recs').textContent) && /Best paid/.test($('#recs').textContent), 'free and paid labelled');
ok(/Privacy: Free Gemini/.test($('#cx').textContent), 'privacy line shown for Here: ' + $('#cx').textContent.slice(-160));
ok(/Fits: a short, simple question/.test($('#recs').textContent), 'fit line');
// tap Best free (Groq, no key) → provider switches; Send opens key sheet; save key -> asked
$('#recs [data-rec="groq"]').click(); await sleep(40);
ok($('#send').textContent === 'Ask here' || /Groq/.test($('#send').textContent), 'send reflects Groq: ' + $('#send').textContent);
// key sheet privacy
$('#send').click(); await sleep(80);
ok($('#ks').classList.contains('open'), 'key sheet opened');
ok(/Groq says it does not keep/.test($('#kPriv').textContent), 'key sheet shows Groq privacy: ' + $('#kPriv').textContent.slice(0, 80));
for (const id of ['gemini', 'groq', 'mistral', 'openrouter', 'grok', 'claude']) { $('#kProv').value = id; $('#kProv').dispatchEvent(new w.Event('change')); ok($('#kPriv').textContent.length > 80, 'privacy text for ' + id); }
// OpenRouter: save its key while a question is waiting -> that question goes to OpenRouter
calls.length = 0; $('#kProv').value = 'openrouter'; $('#kProv').dispatchEvent(new w.Event('change'));
$('#kIn').value = 'key-openrouter-TESTTESTTEST'; $('#kGo').click(); await sleep(300);
let c = calls.find(x => x.url === 'https://openrouter.ai/api/v1/chat/completions');
ok(c && c.h.authorization === 'Bearer key-openrouter-TESTTESTTEST' && JSON.parse(c.body).model === 'openrouter/free', 'openrouter request: ' + (c ? JSON.parse(c.body).model : 'none'));
// Mistral: save key, then ask from the composer
calls.length = 0; $('#keyB').click(); await sleep(40); $('#kProv').value = 'mistral'; $('#kProv').dispatchEvent(new w.Event('change'));
$('#kIn').value = 'key-mistral-TESTTESTTEST'; $('#kGo').click(); await sleep(60);
$('.node[data-id="th000001"] button[data-act="ask"]').click(); await sleep(80);
ok(/Mistral/.test($('#send').textContent), 'send says Mistral: ' + $('#send').textContent);
$('#send').click(); await sleep(300);
c = calls.find(x => x.url === 'https://api.mistral.ai/v1/chat/completions');
ok(c && c.h.authorization === 'Bearer key-mistral-TESTTESTTEST' && JSON.parse(c.body).model === 'mistral-small-latest', 'mistral request');
ok(!errs.length, 'no errors ' + errs.join('|'));
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
