// Columns (Lineage-style) view: off by default, starting points first, drill down by tapping, crumbs, linked chips, canvas untouched.
import { boot, sleep, putBoard } from './boot.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const fetchImpl = async () => new Response('{}', { status: 404 });
const mkBoard = BB => { const b = BB.newBoard('lin'); b.id = 'bl000001'; b.updated = 1700000000000; b.tu = b.updated;
  const T = (id, text, p, y) => (b.nodes[id] = { id, t: 't', p, x: 0, y, text });
  const Q = (id, text, p, y) => (b.nodes[id] = { id, t: 'q', p, x: 0, y, text, status: 'answered', mode: 'full', sent: {} });
  const C = (id, title, p, y) => (b.nodes[id] = { id, t: 'card', kind: 'text', p, x: 0, y, title, content: 'Body of ' + title, lang: '', next: [], c: 0 });
  T('th000001', 'Understanding design', null, 0); Q('qa000001', 'What is design?', 'th000001', 0); C('ca000001', 'Intentional change', 'qa000001', 0); C('ca000002', 'Sense-making', 'qa000001', 200);
  Q('qb000001', 'Why intentional?', 'ca000001', 0); C('cb000001', 'Because choices matter', 'qb000001', 0);
  T('th000002', 'Creativity notes', null, 400); Q('qr000001', 'A loose question', null, 800);
  b.links = [['ca000002', 'th000002']];
  return b; };
const { w, errs } = await boot({ fetchImpl, seed: async (w, idb) => { await putBoard(idb, mkBoard(w.BB)); w.localStorage.setItem('bb2:last', JSON.stringify('bl000001')); } });
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
const cols = () => $$('#linCols .lincol').map(c => $$('#linCols .lincol').indexOf(c) + ':' + [...c.querySelectorAll(':scope > .node')].map(n => n.dataset.id).join(','));

ok($('#lin').hidden && !w.document.body.classList.contains('lin'), 'off by default');
ok($('#viewB') && $('#viewB').getAttribute('aria-pressed') === 'false', 'toggle button present, not pressed');
ok($$('#nodes .node').length === 8, 'canvas has all 8 cards: ' + $$('#nodes .node').length);

$('#viewB').click(); await sleep(60);
ok(!$('#lin').hidden && w.document.body.classList.contains('lin'), 'columns view on');
ok(w.localStorage.getItem('bb2:lin') === 'true', 'setting kept on this device');
ok(cols().length === 1 && cols()[0] === '0:th000001,th000002,qr000001', 'first column = the three starting points: ' + cols());
ok($$('#linPath .crumb').length === 1 && /Start/.test($('#linPath').textContent), 'crumbs show Start only');
ok($('#linEmpty').hidden, 'empty message hidden');
ok(/Start · 3/.test($('#linCols .lcolh').textContent), 'column header counts: ' + $('#linCols .lcolh').textContent);
ok($('#lin .node[data-id="th000001"] .lgo') && /1 ›/.test($('#lin .node[data-id="th000001"] .lgo').textContent), 'child count button on the thought');
ok(!$('#lin .node[data-id="qr000001"] .lgo'), 'no count on a card with nothing under it');

// tap a starting point: its children open in column 2
$('#lin .node[data-id="th000001"] .tcard').click(); await sleep(40);
ok(cols().length === 2 && cols()[1] === '1:qa000001', 'tap thought opens its question: ' + cols());
ok($('#lin .node[data-id="th000001"]').classList.contains('lpath') && $('#lin .node[data-id="th000001"]').classList.contains('lfocus'), 'path and focus classes');
// open button goes down
$('#lin .node[data-id="qa000001"] .lgo').click(); await sleep(40);
ok(cols().length === 3 && cols()[2] === '2:ca000001,ca000002', 'two answers in column 3: ' + cols());
ok($$('#linPath .crumb').length === 3 && $('#linPath .crumb.cur').textContent.includes('What is design'), 'crumbs follow the path');
$('#lin .node[data-id="ca000001"] .paper').click(); await sleep(40);
ok(cols().length === 4 && cols()[3] === '3:qb000001', 'drill to column 4: ' + cols());
// linked chip jumps to the other branch
const chip = $('#lin .node[data-id="ca000002"] .llk'); ok(chip && /Creativity notes/.test(chip.textContent), 'linked chip on the card: ' + (chip && chip.textContent));
chip.click(); await sleep(40);
ok(cols().length === 1 && $('#lin .node[data-id="th000002"]').classList.contains('lfocus'), 'chip jumps to the linked card: ' + cols());
ok($('#lin .node[data-id="th000001"] .lx .llk') === null, 'no chip where there is no link');
// crumb back
$('#lin .node[data-id="th000001"] .tcard').click(); await sleep(40); $('#lin .node[data-id="qa000001"] .lgo').click(); await sleep(40);
$$('#linPath .crumb')[1].click(); await sleep(40);
ok(cols().length === 2 && $('#lin .node[data-id="th000001"]').classList.contains('lfocus'), 'crumb goes back up: ' + cols());
$$('#linPath .crumb')[0].click(); await sleep(40);
ok(cols().length === 1 && !$('#lin .lfocus'), 'Start crumb clears the path');

// Ask from a card in columns works: opens the composer under that card
$('#lin .node[data-id="th000001"] .tcard').click(); await sleep(30);
$('#lin .node[data-id="th000001"] button[data-act="ask"]').click(); await sleep(60);
ok($('#comp').classList.contains('open'), 'Ask opens the composer from a column card');
$('#comp [data-close]').click(); await sleep(30);

// link mode: tapping a card links it, the count buttons still move around
$('#lin .node[data-id="th000001"] button[data-act="link"]').click(); await sleep(30);
$('#lin .node[data-id="qr000001"] .qcard').click(); await sleep(40);
ok(w.document.querySelector('#banner').classList.contains('open') === false, 'link mode ended after tapping a card');

// remove the focused card: focus moves to its parent
$('#lin .node[data-id="qa000001"] .lgo') || $('#lin .node[data-id="th000001"] .lgo').click(); await sleep(30);
$('#lin .node[data-id="qa000001"] .qcard').click(); await sleep(30);
$('#lin .node[data-id="qa000001"] button[data-act="del"]').click(); await sleep(40);
ok(!$('#lin .node[data-id="qa000001"]') && $('#lin .node[data-id="th000001"]').classList.contains('lfocus'), 'after removing, focus returns to the parent');

// the focus is remembered for this board, and back to the canvas works
$('#viewB').click(); await sleep(60);
ok($('#lin').hidden && !w.document.body.classList.contains('lin'), 'back to canvas');
ok(w.localStorage.getItem('bb2:lin') === 'false', 'setting off again');
ok($$('#nodes .node').length === 3, 'canvas still has its cards: ' + $$('#nodes .node').length);
$('#linRow').click(); await sleep(60);
ok(!$('#lin').hidden && $('#lin .node[data-id="th000001"]').classList.contains('lfocus'), 'More row turns it on again, focus remembered');
ok(errs.length === 0, 'no script errors: ' + errs.join('; '));
console.log(`lin: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
