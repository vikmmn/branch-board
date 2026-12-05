/* Branch Board v2: the standalone shell. Draws the board, takes replies in,
   stores boards on the device. All board logic lives in core.js (BB). */
{
const W = 300, GX = 90, GY = 26, O = { W, GX, GY }, COLORS = ['y', 'p', 'g', 'b'], MAXQ = 20;
const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFW = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
const EXAMPLES = ['How might I design a class that students look forward to?', 'What are unexplored directions for a notes app?', 'Why do some ideas spread while others fade?'];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const trim = BB.trimS, L = BB.LABEL;
const LS = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const vp = $('#vp'), world = $('#world'), edges = $('#edges'), nodesEl = $('#nodes'), ta = $('#ta');
const lex = s => window.marked ? marked.lexer(s) : undefined;
const lexer = window.marked ? lex : null;

let board, boards = [], sel = null, linkFrom = null, comp = null, undo = null, pasteFor = null, editId = null, promptId = null;
const H = {}, els = new Map(), urls = new Map(), longs = new Set(), opened = new Set();
const prefs = Object.assign({ apps: BB.DEFAULT_APPS, app: '', level: 'auto', effort: 'auto' }, LS.get('bb2:prefs') || {});
if (!Array.isArray(prefs.apps) || !prefs.apps.length) prefs.apps = BB.DEFAULT_APPS;
const savePrefs = () => LS.set('bb2:prefs', prefs);
{ // New default apps are offered once to people whose list was saved by an earlier version (switched off until they turn them on).
  const offered = new Set(prefs.offered || ['Claude', 'ChatGPT', 'Gemini']), have = new Set(prefs.apps.map(a => a.name));
  for (const d of BB.DEFAULT_APPS) if (!offered.has(d.name) && !have.has(d.name)) prefs.apps = [...prefs.apps, { ...d, models: [...d.models] }];
  prefs.offered = BB.DEFAULT_APPS.map(d => d.name); if (LS.get('bb2:prefs')) savePrefs();
}
const bump = n => { n._v = (n._v || 0) + 1; };
const hh = id => H[id] || 140;
const linEl = $('#lin'), linPath = $('#linPath'), linCols = $('#linCols');
const Lin = { on: !!LS.get('bb2:lin'), els: new Map(), f: LS.get('bb2:linf') || {} };   // columns view: off unless switched on, kept per device
const size = b => !b ? '' : b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
const typeName = m => !m ? 'File' : m.split('/').pop().replace(/^x-/, '').replace(/[.+-]/g, ' ').toUpperCase().slice(0, 24);

/* ---------- storage (implements the core's Storage interface) ---------- */
const Store = {
  db: null, mem: { boards: new Map(), assets: new Map() },
  async open() {
    try {
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open('branchboard2', 1);
        r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('boards', { keyPath: 'id' }); d.createObjectStore('assets', { keyPath: 'id' }); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
    } catch (e) { this.db = null; }
    return !!this.db;
  },
  tx(name, mode, fn) {
    return new Promise((res, rej) => { const t = this.db.transaction(name, mode), r = fn(t.objectStore(name)); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  },
  async list() { const all = this.db ? await this.tx('boards', 'readonly', s => s.getAll()) : [...this.mem.boards.values()]; return all.map(b => ({ id: b.id, title: b.title, updated: b.updated })).sort((a, c) => c.updated - a.updated); },
  async get(id) { return this.db ? this.tx('boards', 'readonly', s => s.get(id)) : this.mem.boards.get(id); },
  async put(b) { if (this.db) await this.tx('boards', 'readwrite', s => s.put(b)); else this.mem.boards.set(b.id, b); },
  async del(id) { if (this.db) await this.tx('boards', 'readwrite', s => s.delete(id)); else this.mem.boards.delete(id); },
  async putAsset(a) { if (this.db) await this.tx('assets', 'readwrite', s => s.put(a)); else this.mem.assets.set(a.id, a); },
  async getAsset(id) { return this.db ? this.tx('assets', 'readonly', s => s.get(id)) : this.mem.assets.get(id); },
  async delAssets(ids) { for (const id of ids) { if (this.db) await this.tx('assets', 'readwrite', s => s.delete(id)); else this.mem.assets.delete(id); } }
};
const serial = b => JSON.parse(JSON.stringify({ id: b.id, title: b.title, nodes: b.nodes, links: b.links, assets: b.assets, view: b.view, updated: b.updated, dead: b.dead, ldead: b.ldead, lu: b.lu, tu: b.tu }, (k, v) => k === '_v' ? undefined : v));
let saveT = 0, chain = Promise.resolve(), sigs = BB.snap(null), driveWanted = false;
function setSaved(t) { $('#saved').textContent = t; $('#saved2').textContent = t; $('#saved3').textContent = t; }
function saveSoon() { clearTimeout(saveT); setSaved('Saving…'); saveT = setTimeout(saveNow, 600); }
/* Work out what really changed since the last save (cards, links, title) and stamp it.
   Panning and zooming are saved on this device but are not edits, so they never go to Drive. */
function stampNow() { const now = Math.max(Date.now(), (board.updated || 0) + 1); /* always moves forward, even within one millisecond */ if (!BB.stamp(board, sigs, now)) return false; board.updated = now; driveWanted = true; return true; }
function saveNow() {
  clearTimeout(saveT); saveT = 0; stampNow(); if (!board.updated) return;
  const snap = serial(board); LS.set('bb2:last', board.id);
  const i = boards.findIndex(x => x.id === snap.id), e = { id: snap.id, title: snap.title, updated: snap.updated };
  if (i >= 0) boards[i] = e; else boards.unshift(e); boards.sort((a, c) => c.updated - a.updated);
  chain = chain.then(() => Store.put(snap)).then(() => setSaved(Store.db ? 'Saved on this device' : 'Not saved: storage is off in this view')).catch(() => setSaved('Could not save'));
  if (Drive.on() && driveWanted) { driveWanted = false; driveSoon(); }
}
async function getAsset(id) {
  let r = await Store.getAsset(id);
  const m = board && board.assets[id];
  if (!r && m && m.drive && Drive.token) { try { r = { ...m, blob: await Drive.blob(m.drive) }; await Store.putAsset(r); } catch (e) { r = null; } }
  return r;
}
async function assetUrl(id) {
  if (!id) return null; if (urls.has(id)) return urls.get(id);
  const r = await getAsset(id); if (!r || !r.blob) return null;
  const u = URL.createObjectURL(r.blob); urls.set(id, u); return u;
}

/* ---------- markdown, maths, code ---------- */
function tex(t, disp) { try { return window.katex ? katex.renderToString(t, { displayMode: disp, output: 'mathml', throwOnError: false }) : esc(t); } catch (e) { return esc(t); } }
const MATH = /(```[\s\S]*?```|`[^`\n]+`)|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$\w])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\w$])/g;
function md(src) {
  const maths = [];
  const s = String(src || '').replace(MATH, (m, code, d1, d2, i1, i2) => { if (code) return code; const t = d1 ?? d2 ?? i1 ?? i2; maths.push({ t, d: d1 != null || d2 != null }); return '@@M' + (maths.length - 1) + '@@'; });
  let html = window.marked ? marked.parse(s, { gfm: true }) : '<p>' + esc(s).replace(/\n/g, '<br>') + '</p>';
  html = window.DOMPurify ? DOMPurify.sanitize(html) : '<p>' + esc(s) + '</p>';
  return html.replace(/@@M(\d+)@@/g, (m, i) => maths[+i] ? tex(maths[+i].t, maths[+i].d) : m);
}
const pretty = (c, l) => { if (l === 'json') { try { return JSON.stringify(JSON.parse(c), null, 2).slice(0, 8000); } catch (e) {} } return String(c).slice(0, 8000); };
const langCls = l => l ? ` class="language-${esc(String(l).replace(/[^\w+-]/g, ''))}"` : '';
const loaded = {};
function loadScript(src) { return loaded[src] || (loaded[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(); }; document.head.appendChild(s); })); }

/* ---------- cards ---------- */
function fileLine(n) { const a = board.assets[n.asset] || {}; return `<div class="file"><div><b>${esc(a.name || n.title || 'File')}</b><span>${esc(typeName(a.mime))}${a.size ? ' · ' + size(a.size) : ''}</span></div>${n.asset ? '<button class="mini" data-act="save">Save</button>' : ''}</div>`; }
function linkBody(n) {
  const u = BB.cleanUrl(n.content), host = u ? new URL(u).hostname.replace(/^www\./, '') : '';
  return `<div class="lk"><div class="lkrow"><span class="lkapp">${esc(n.lang || 'Chat')}</span>${host ? `<span class="lkhost">${esc(host)}</span>` : ''}</div>`
    + (u ? `<a class="lkopen" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Open chat</a>` : '<p class="note">No address yet. Tap Edit to add the chat\'s link.</p>')
    + `<div class="lkbtns"><button class="mini" data-act="paste-passage">Paste as branch</button>${u ? '<button class="mini" data-act="copy-link">Copy link</button>' : ''}</div></div>`;
}
function body(n) {
  const c = n.content || '';
  switch (n.kind) {
    case 'text': return md(c);
    case 'table': return `<div class="tbl">${md(c)}</div>`;
    case 'code': return `<pre><code${langCls(n.lang)}>${esc(c)}</code></pre><button class="mini" data-act="copy-code">Copy code</button>`;
    case 'data': return `<pre><code${langCls(n.lang)}>${esc(pretty(c, n.lang))}</code></pre>`;
    case 'math': return `<div class="eq">${tex(c, true)}</div>`;
    case 'diagram': return n.lang === 'mermaid' ? '<div class="mmd">Drawing the diagram…</div>' : `<pre><code>${esc(c)}</code></pre><p class="note">A drawn preview for ${esc(n.lang || 'this kind of')} diagram comes in a later version.</p>`;
    case 'app': return `<pre><code${langCls(n.lang || 'html')}>${esc(c.split('\n').slice(0, 30).join('\n'))}</code></pre>${/html/i.test(n.lang || 'html') ? '<button class="mini" data-act="preview">Run preview</button>' : ''}`;
    case 'link': return linkBody(n);
    case 'image': return `<img class="media" alt="${esc(n.title || 'Image')}" data-img>`;
    case 'audio': return `<audio controls preload="metadata" data-media></audio>${fileLine(n)}`;
    case 'video': return `<video class="media" controls playsinline preload="metadata" data-media></video>${fileLine(n)}`;
    case 'pdf': return `<canvas class="media" data-pdf hidden></canvas>${fileLine(n)}`;
    default: return fileLine(n);
  }
}
function build(n) {
  const el = document.createElement('div'); el.dataset.id = n.id; el._v = n._v;
  if (n.t === 't') {
    el.innerHTML = `<div class="tcard"><div class="tlabel">My thought</div><div class="ttext">${esc(n.text)}</div><div class="acts"><button class="ask" data-act="ask">Ask</button><button data-act="link">Link</button><button data-act="edit">Edit</button><button class="rm" data-act="del">Remove</button></div></div>`;
    return el;
  }
  if (n.t === 'q') {
    const s = n.sent || {}, lab = BB.sentLabel(s);
    const meta = [lab ? `<span class="tier">${esc(lab)}</span>` : '', s.chat ? `<span class="tier">chat: ${esc(s.chat)}</span>` : '', n.mode === 'followup' ? '<span class="tier">follow-up only</span>' : ''].join('');
    const here = s.here && PROV[s.here], busy = Ask.busy.has(n.id), err = Ask.err.get(n.id), hasKey = !!Ask.key();
    const wait = n.status !== 'waiting' ? '' : busy ? `<div class="wait">${esc((here || PROV[Ask.prov()]).name)} is answering…</div>`
      : here ? `<div class="wait">${esc(err || `No answer from ${here.name} yet.`)}</div><div class="qbtns"><button class="primary sm" data-act="ask-here">Ask ${esc(here.name)} again</button><button class="ghost sm" data-act="copy-prompt">Copy prompt instead</button></div>`
      : `<div class="wait">${err ? esc(err) : `Waiting for the reply${s.app ? ' from ' + esc(s.app) : ''}`}</div><div class="qbtns">${hasKey ? `<button class="primary sm" data-act="ask-here">Answer here with ${esc(PROV[Ask.prov()].name)}</button>` : ''}<button class="${hasKey ? 'ghost' : 'primary'} sm" data-act="copy-prompt">Copy prompt</button><button class="ghost sm" data-act="paste">Paste reply</button><button class="ghost sm" data-act="view-prompt">View</button></div>`;
    el.innerHTML = `<div class="qcard"><div class="qtext">${esc(n.text)}</div>${n.quote ? `<blockquote class="quote">${esc(trim(n.quote, 280))}</blockquote>` : ''}${meta ? `<div class="meta">${meta}</div>` : ''}${wait}<div class="acts">${n.status !== 'waiting' ? '<button data-act="paste">Paste more</button><button data-act="view-prompt">Prompt</button>' : ''}<button data-act="link">Link</button><button data-act="edit">Edit</button><button class="rm" data-act="del">Remove</button></div></div>`;
    return el;
  }
  const rich = n.kind !== 'text', r = ((parseInt(n.id, 36) % 7) - 3) * 0.3;
  const kindTag = rich ? `<span class="kind">${esc(L[n.kind] + (n.lang && !['svg', 'latex'].includes(n.lang) ? ' · ' + n.lang : ''))}</span>` : '';
  const chips = (n.next || []).map((q, i) => `<button class="chip" data-act="chip" data-i="${i}">${esc(q)}</button>`).join('');
  el.innerHTML = `<div class="paper${rich ? ' rich' : ''}${n.lang === 'passage' ? ' passage' : ''}" style="--c:var(--${rich ? 'card' : COLORS[n.c || 0]});--r:${rich ? 0 : r.toFixed(2)}deg"><div class="chead"><h3>${esc(n.title || L[n.kind])}</h3>${kindTag}</div><div class="cbody">${body(n)}</div><button class="more" data-act="expand" aria-label="Show more or less"></button>${chips ? `<div class="chips">${chips}</div>` : ''}<div class="acts"><button class="ask" data-act="ask">Ask</button><button data-act="link">Link</button><button data-act="edit">Edit</button><button class="rm" data-act="del">Remove</button></div></div>`;
  return el;
}
function checkLong(el) {
  const b = el.querySelector('.cbody'), id = el.dataset.id; if (!b) return;
  const long = opened.has(id) || b.scrollHeight > b.clientHeight + 8;
  if (long) longs.add(id); else longs.delete(id); el.classList.toggle('long', long);
}
async function imgUrl(n) {
  if (n.asset) return assetUrl(n.asset);
  if (!n.content) return null;
  const k = 'svg:' + n.id + ':' + (n._v || 0); if (urls.has(k)) return urls.get(k);
  const u = URL.createObjectURL(new Blob([n.content], { type: 'image/svg+xml' })); urls.set(k, u); return u;
}
async function hydrate(el, n) {
  if (window.hljs) el.querySelectorAll('pre code[class*="language-"]').forEach(c => { try { hljs.highlightElement(c); } catch (e) {} });
  el.querySelectorAll('.cbody a[href]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  const img = el.querySelector('[data-img]');
  if (img) {
    img.onload = () => checkLong(el);
    img.onerror = () => { img.outerHTML = `<p class="note">This image type can't be shown here.</p>${fileLine(n)}`; checkLong(el); };
    const u = await imgUrl(n); if (u) img.src = u; else img.onerror();
  }
  const m = el.querySelector('[data-media]'); if (m) { m.onloadedmetadata = () => checkLong(el); const u = await assetUrl(n.asset); if (u) m.src = u; }
  const pc = el.querySelector('[data-pdf]'); if (pc) renderPdf(pc, n, el);
  const mm = el.querySelector('.mmd'); if (mm) renderMermaid(mm, n, el);
  checkLong(el);
}
let mermaidReady = false;
async function renderMermaid(box, n, el) {
  try {
    await loadScript(MERMAID);
    if (!mermaidReady) { mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default' }); mermaidReady = true; }
    const { svg } = await mermaid.render('mm' + n.id + 'v' + (n._v || 0), n.content);
    box.innerHTML = svg;
  } catch (e) { box.innerHTML = `<pre><code>${esc(n.content)}</code></pre><p class="note">This diagram couldn't be drawn, so its code is shown instead.</p>`; }
  checkLong(el);
}
const pdfCache = new Map();
async function renderPdf(canvas, n, el) {
  try {
    let url = pdfCache.get(n.asset);
    if (!url) {
      await loadScript(PDFJS); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFW;
      const r = await getAsset(n.asset); if (!r) return;
      const pdf = await pdfjsLib.getDocument({ data: await r.blob.arrayBuffer() }).promise, page = await pdf.getPage(1);
      const v0 = page.getViewport({ scale: 1 }), v = page.getViewport({ scale: 560 / v0.width });
      const c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; url = c.toDataURL('image/jpeg', 0.85); pdfCache.set(n.asset, url);
    }
    const img = new Image(); img.className = 'media'; img.alt = 'First page'; img.onload = () => checkLong(el); img.src = url; canvas.replaceWith(img);
  } catch (e) { /* the file line stays */ }
}

/* ---------- render ---------- */
let ctxIds = new Set();
const nodeClass = n => ['node', n.t === 'q' ? 'q' : n.t === 't' ? 'thought' : 'card k-' + n.kind, n.t === 'q' && n.status === 'waiting' ? 'waiting' : '', sel === n.id ? 'sel' : '', ctxIds.has(n.id) ? 'ctx' : '', longs.has(n.id) ? 'long' : '', opened.has(n.id) ? 'open' : ''].filter(Boolean).join(' ');
const ro = new ResizeObserver(es => { let ch = false; for (const e of es) { const id = e.target.dataset.id, h = e.target.offsetHeight; if (H[id] !== h) { H[id] = h; ch = true; } } if (ch) schedEdges(); });
const rStats = { n: 0, last: 0, max: 0, total: 0 };
function render() { const t = performance.now(); render0(); const d = performance.now() - t; rStats.n++; rStats.last = d; rStats.total += d; if (d > rStats.max) rStats.max = d; }
function render0() {
  ctxIds = comp ? ctxSet(comp.parent) : new Set();
  const seen = new Set();
  for (const n of Object.values(board.nodes)) {
    seen.add(n.id); let el = els.get(n.id);
    if (!el || el._v !== n._v) { const f = build(n); if (el) { ro.unobserve(el); el.replaceWith(f); } else nodesEl.appendChild(f); el = f; els.set(n.id, el); ro.observe(el); hydrate(el, n); }
    el.className = nodeClass(n); el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
  }
  for (const [id, el] of els) if (!seen.has(id)) { ro.unobserve(el); el.remove(); els.delete(id); }
  for (const [id, el] of els) H[id] = el.offsetHeight;
  drawEdges();
  $('#empty').hidden = seen.size > 0;
  document.body.classList.toggle('linking', !!linkFrom);
  if (Lin.on) renderLin();
}
function drawEdges() {
  let d = '', l = '';
  for (const n of Object.values(board.nodes)) {
    const p = n.p && board.nodes[n.p]; if (!p) continue;
    const x1 = p.x + W, y1 = p.y + Math.min(hh(p.id) / 2, 60), x2 = n.x, y2 = n.y + Math.min(hh(n.id) / 2, 60), dx = Math.max(40, Math.abs(x2 - x1) / 2);
    d += `M${x1} ${y1}C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
  }
  for (const [a, b] of board.links) {
    const A = board.nodes[a], B = board.nodes[b]; if (!A || !B) continue;
    const ax = A.x + W / 2, ay = A.y + Math.min(hh(a) / 2, 60), bx = B.x + W / 2, by = B.y + Math.min(hh(b) / 2, 60), len = Math.hypot(bx - ax, by - ay) || 1, bow = Math.min(120, len * 0.18);
    l += `M${ax} ${ay}Q${(ax + bx) / 2 - (by - ay) / len * bow} ${(ay + by) / 2 + (bx - ax) / len * bow} ${bx} ${by}`;
  }
  edges.innerHTML = `<path d="${d}" fill="none" stroke="var(--edge)" stroke-width="2" stroke-linecap="round"/><path d="${l}" fill="none" stroke="var(--acc)" stroke-width="2.2" stroke-dasharray="7 6" stroke-linecap="round"/>`;
}
let raf = 0; const schedEdges = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawEdges(); }); };
function ctxSet(pid) { const s = new Set(); if (!pid || !board.nodes[pid]) return s; for (const n of BB.pathOf(board, pid)) s.add(n.id); for (const n of BB.linkedOf(board, [...s])) s.add(n.id); return s; }

/* ---------- view ---------- */
function applyView() { const v = board.view; world.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.k})`; vp.style.backgroundSize = `${22 * v.k}px ${22 * v.k}px`; vp.style.backgroundPosition = `${v.x}px ${v.y}px`; $('#zl').textContent = Math.round(v.k * 100) + '%'; }
function zoomAt(f, cx, cy) { const v = board.view, k = Math.min(2, Math.max(0.2, v.k * f)), wx = (cx - v.x) / v.k, wy = (cy - v.y) / v.k; v.k = k; v.x = cx - wx * k; v.y = cy - wy * k; applyView(); saveSoon(); }
const bounds = ns => ({ x1: Math.min(...ns.map(n => n.x)), y1: Math.min(...ns.map(n => n.y)), x2: Math.max(...ns.map(n => n.x + W)), y2: Math.max(...ns.map(n => n.y + hh(n.id))) });
function ensureVisible(ids) {
  if (Lin.on) { linAfterAdd(ids); return; }
  const ns = ids.map(i => board.nodes[i]).filter(Boolean); if (!ns.length) return;
  const v = board.view, b = bounds(ns), sx1 = b.x1 * v.k + v.x, sy1 = b.y1 * v.k + v.y, sx2 = b.x2 * v.k + v.x;
  if (sx1 >= 10 && sy1 >= 60 && sx2 <= innerWidth - 10 && sy1 <= innerHeight - 200) return;
  const gw = (b.x2 - b.x1) * v.k; v.x = gw < innerWidth - 40 ? (innerWidth - gw) / 2 - b.x1 * v.k : 20 - b.x1 * v.k; v.y = 80 - b.y1 * v.k; applyView();
}
function fit() {
  const ns = Object.values(board.nodes); if (!ns.length) return;
  const b = bounds(ns), vw = innerWidth, vh = innerHeight - 200, k = Math.min(1.1, Math.max(0.2, Math.min((vw - 40) / (b.x2 - b.x1), vh / (b.y2 - b.y1))));
  board.view = { k, x: (vw - (b.x2 - b.x1) * k) / 2 - b.x1 * k, y: 98 + (vh - (b.y2 - b.y1) * k) / 2 - b.y1 * k }; applyView(); saveSoon();
}

/* ---------- pointer ---------- */
const ptrs = new Map(); let drag = null, pinch = null;
vp.addEventListener('pointerdown', e => {
  if (e.target.closest('button,textarea,input,a,audio,video,select,summary,img.media,th')) return;
  if (e.pointerType === 'mouse' && e.target.closest('.cbody,.qtext,.quote')) return;
  closePanels();
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) { for (const id of ptrs.keys()) { try { vp.setPointerCapture(id); } catch (_) {} } const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, v: { ...board.view } }; drag = null; return; }
  const el = e.target.closest('.node');   // a finger on any part of a card moves that card; only empty space pans the board
  drag = { tap: el ? el.dataset.id : null, id: el ? el.dataset.id : null, sx: e.clientX, sy: e.clientY, lx: 0, ly: 0, moved: false, pid: e.pointerId };
});
vp.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, v0 = pinch.v, k = Math.min(2, Math.max(0.2, v0.k * d / pinch.d));
    const wx = (pinch.mx - v0.x) / v0.k, wy = (pinch.my - v0.y) / v0.k; Object.assign(board.view, { k, x: mx - wx * k, y: my - wy * k }); applyView(); return;
  }
  if (!drag || drag.pid !== e.pointerId) return;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
    drag.moved = true; drag.lx = drag.sx; drag.ly = drag.sy; try { vp.setPointerCapture(e.pointerId); } catch (_) {}
    if (drag.id && board.nodes[drag.id]) drag.group = BB.descendants(board, drag.id).map(i => [board.nodes[i], els.get(i)]);
    else { drag.id = null; vp.classList.add('panning'); }
  }
  const dx = e.clientX - drag.lx, dy = e.clientY - drag.ly; drag.lx = e.clientX; drag.ly = e.clientY;
  if (drag.id) { const k = board.view.k; for (const [n, el] of drag.group) { n.x += dx / k; n.y += dy / k; if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; } } schedEdges(); }
  else { board.view.x += dx; board.view.y += dy; applyView(); }
});
function endPtr(e) {
  ptrs.delete(e.pointerId);
  if (pinch) { if (ptrs.size < 2) { pinch = null; saveSoon(); } drag = null; return; }
  if (!drag || drag.pid !== e.pointerId) return;
  vp.classList.remove('panning'); const d = drag; drag = null;
  if (d.moved) { saveSoon(); return; }
  tap(d.tap);
}
vp.addEventListener('pointerup', endPtr);
vp.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); pinch = null; drag = null; vp.classList.remove('panning'); });
vp.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); else { board.view.x -= e.deltaX; board.view.y -= e.deltaY; applyView(); saveSoon(); } }, { passive: false });
function tap(id) {
  if (linkFrom) { if (id && id !== linkFrom) toggleLink(linkFrom, id); endLink(); return; }
  if ((getSelection() || {}).isCollapsed === false) return;
  sel = id && sel !== id ? id : null; render();
}

/* ---------- card actions ---------- */
const cardClick = async e => {
  const th = e.target.closest('.tbl th'); if (th) { sortTable(th); return; }
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const el = b.closest('.node'), id = el.dataset.id, n = board.nodes[id]; if (!n) return; const a = b.dataset.act;
  if (a === 'open' || a === 'goto') { linGo(a === 'goto' ? b.dataset.to : id); return; }
  if (linkFrom) { if (id !== linkFrom) toggleLink(linkFrom, id); endLink(); return; }
  if (a === 'ask') openComposer(id);
  else if (a === 'chip') openComposer(id, { preset: n.next[+b.dataset.i] });
  else if (a === 'link') startLink(id);
  else if (a === 'del') removeNode(id);
  else if (a === 'edit') openEdit(id);
  else if (a === 'expand') { if (opened.has(id)) opened.delete(id); else opened.add(id); el.classList.toggle('open', opened.has(id)); checkLong(el); }
  else if (a === 'copy-prompt') copyPrompt(id);
  else if (a === 'ask-here') askAI(id);
  else if (a === 'view-prompt') openPrompt(id);
  else if (a === 'paste') openPaste(id);
  else if (a === 'copy-code') copyText(n.content, 'Code copied');
  else if (a === 'paste-passage') openPaste(id, { passage: true });
  else if (a === 'copy-link') copyText(BB.cleanUrl(n.content), 'Link copied');
  else if (a === 'preview') overlay(`<iframe sandbox="allow-scripts" title="App preview"></iframe>`, c => { c.querySelector('iframe').srcdoc = n.content; });
  else if (a === 'save') { const r = await getAsset(n.asset); if (r) saveFile(r.name || 'file', r.blob); }
};
const imgClick = e => { const img = e.target.closest('img.media'); if (img && img.src) overlay('<img alt="">', c => { c.querySelector('img').src = img.src; }); };
nodesEl.addEventListener('click', cardClick); nodesEl.addEventListener('click', imgClick);
linEl.addEventListener('click', cardClick); linEl.addEventListener('click', imgClick);
function sortTable(th) {
  const table = th.closest('table'), i = [...th.parentNode.children].indexOf(th), tb = table.tBodies[0]; if (!tb) return;
  const dir = th.dataset.dir === 'asc' ? -1 : 1; th.dataset.dir = dir > 0 ? 'asc' : 'desc';
  const rows = [...tb.rows], val = r => (r.cells[i] || {}).textContent || '', num = s => parseFloat(s.replace(/[^\d.-]/g, ''));
  rows.sort((a, b) => { const x = val(a), y = val(b), nx = num(x), ny = num(y); return (isFinite(nx) && isFinite(ny) ? nx - ny : x.localeCompare(y)) * dir; });
  rows.forEach(r => tb.appendChild(r));
}
function copyText(t, msg) { navigator.clipboard.writeText(t).then(() => toast(msg)).catch(() => dialog('Copy', 'Copying was blocked here. Select the text and copy it yourself.', t, () => hide('#dlg'), 'Done')); }
async function saveFile(name, blob) {
  try {
    const d = window.claude && claude.use ? await Promise.race([claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 1500))]) : null;
    if (d) { await d.save({ filename: name, data: blob }); return; }
  } catch (e) { if (e && e.code === 'cancelled') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
}

/* ---------- highlight-to-branch ---------- */
const selB = $('#selB');
document.addEventListener('selectionchange', () => {
  const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount || !s.toString().trim()) { selB.hidden = true; return; }
  const n0 = s.anchorNode, node = n0 && (n0.nodeType === 1 ? n0 : n0.parentElement), card = node && node.closest('.node.card');
  if (!card || !node.closest('.cbody')) { selB.hidden = true; return; }
  const r = s.getRangeAt(0).getBoundingClientRect();
  selB.hidden = false; selB.dataset.id = card.dataset.id;
  selB.style.left = Math.min(innerWidth - 200, Math.max(8, r.left)) + 'px'; selB.style.top = (r.top > 120 ? r.top - 52 : r.bottom + 10) + 'px';
});
selB.addEventListener('pointerdown', e => e.preventDefault());
selB.addEventListener('click', () => { const s = getSelection(), q = s ? s.toString().trim().slice(0, 2000) : '', id = selB.dataset.id; selB.hidden = true; if (q && board.nodes[id]) { s.removeAllRanges(); openComposer(id, { quote: q }); } });

/* ---------- remove, link, undo ---------- */
function removeNode(id) {
  const ids = BB.descendants(board, id), s = new Set(ids), par = (board.nodes[id] || {}).p;
  undo = { nodes: ids.map(i => board.nodes[i]), links: board.links.filter(([a, b]) => s.has(a) || s.has(b)), board: board.id };
  for (const i of ids) delete board.nodes[i];
  board.links = board.links.filter(([a, b]) => !s.has(a) && !s.has(b));
  if (s.has(sel)) sel = Lin.on && board.nodes[par] ? par : null; if (comp && s.has(comp.parent)) closeSheet();
  render(); saveSoon();
  toast(`Removed ${ids.length} card${ids.length > 1 ? 's' : ''}`, 'Undo', () => { if (!undo || undo.board !== board.id) return; for (const n of undo.nodes) { bump(n); board.nodes[n.id] = n; } board.links.push(...undo.links); undo = null; render(); saveSoon(); });
}
const label = n => trim(n.t === 'q' || n.t === 't' ? n.text : (n.title || L[n.kind]), 40);
function startLink(id) { linkFrom = id; banner(`Tap a card to link it to “${label(board.nodes[id])}”. Tap a linked card to unlink.`, 'Cancel', endLink); render(); }
function endLink() { linkFrom = null; hide('#banner'); render(); }
function toggleLink(a, b) { const i = board.links.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a)); if (i >= 0) board.links.splice(i, 1); else board.links.push([a, b]); saveSoon(); }

/* ---------- sheets ---------- */
function openSheet(s) { closePanels(); for (const el of document.querySelectorAll('.sheet.open')) if (el !== $(s)) el.classList.remove('open'); $(s).classList.add('open'); }
function closeSheet() { const wasComp = $('#comp').classList.contains('open'); for (const el of document.querySelectorAll('.sheet.open')) el.classList.remove('open'); if (wasComp || comp) { comp = null; render(); } }
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeSheet));

/* Ask */
const lines = () => ta.value.split('\n').map(s => s.trim()).filter(Boolean);
function toggleLine(q) { const ls = lines(), i = ls.indexOf(q); if (i >= 0) ls.splice(i, 1); else ls.push(q); ta.value = ls.join('\n'); }
function branchChat(pid) { const p = pid ? BB.pathOf(board, pid) : []; for (let i = p.length - 1; i >= 0; i--) if (p[i].t === 'q' && p[i].sent && p[i].sent.chat) return p[i].sent; return null; }
function openComposer(pid, o = {}) {
  if (!comp || comp.parent !== pid || o.quote) {
    comp = { parent: pid, quote: o.quote || '', app: '' }; ta.value = '';
    const bc = branchChat(pid); $('#chatIn').value = bc ? bc.chat : ''; $('#fu').checked = !!bc; comp.app = bc && !bc.here ? bc.app : Ask.key() ? HERE : '';
    if (!o.preset && !o.quote) ta.value = questionIn(pid && board.nodes[pid]);
  }
  if (o.preset) toggleLine(o.preset);
  sel = pid; openSheet('#comp'); fillComposer(); render();
  if (!o.preset) setTimeout(() => { ta.focus(); if (ta.value) ta.select(); }, 40);
}
/* Asking from a thought, or from a card that holds just one question, starts with its words in the box. */
function questionIn(n) {
  if (!n) return '';
  if (n.t === 't') return String(n.text || '').trim().slice(0, 2000);
  const c = n.t === 'card' && n.kind === 'text' ? String(n.content || '').trim() : '';
  return c && c.length <= 300 && /\?$/.test(c) && c.split('\n').filter(x => x.trim()).length <= 2 ? c.replace(/\s*\n\s*/g, ' ') : '';
}
function fillComposer() {
  if (!comp) return; const p = comp.parent && board.nodes[comp.parent], ls = lines();
  $('#from').innerHTML = p ? `Asking from <b>${esc(label(p))}</b>` : '<b>Start a new thread</b>';
  $('#cquote').hidden = !comp.quote; $('#cquoteT').textContent = comp.quote;
  const sugs = p && p.t === 'card' ? (p.next || []) : (Object.keys(board.nodes).length ? [] : EXAMPLES);
  $('#sugs').innerHTML = sugs.length ? `<span class="lab">${p ? 'Suggested:' : 'Try:'}</span>` + sugs.map((s, i) => `<button class="sug${ls.includes(s) ? ' on' : ''}" data-i="${i}">${esc(s)}</button>`).join('') : '';
  const on = prefs.apps.filter(a => a.on), apps = on.length ? on : prefs.apps;
  const rec = BB.recommend(ls[0] || '', prefs.apps, { hasImages: !!(p && p.t === 'card' && p.asset && p.kind === 'image') });
  const here = comp.app === HERE, appName = !here && comp.app && apps.some(a => a.name === comp.app) ? comp.app : '', hp = PROV[Ask.prov()];
  $('#segApp').innerHTML = '<span>App</span>' + `<button data-v="${HERE}" class="here${here ? ' on' : ''}">Here<small>${Ask.key() ? esc(hp.name) : 'set up'}</small></button>` + `<button data-v="" class="${appName || here ? '' : 'on'}">Auto</button>` + apps.map(a => `<button data-v="${esc(a.name)}" class="${appName === a.name ? 'on' : ''}">${esc(a.name)}</button>`).join('');
  $('#segLevel').hidden = $('#segEffort').hidden = $('#chatIn').closest('.field').hidden = here;
  const app = apps.find(a => a.name === (appName || rec.app)) || apps[0];
  $('#segLevel').innerHTML = '<span>Model</span>' + `<button data-v="auto" class="${prefs.level === 'auto' ? 'on' : ''}">Auto</button>` + BB.LEVELS.map((lv, i) => `<button data-v="${lv}" class="${prefs.level === lv ? 'on' : ''}">${cap(lv)}<small>${esc(app.models[i] || '')}</small></button>`).join('');
  for (const b of $('#segEffort').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === prefs.effort);
  $('#chats').innerHTML = [...new Set(Object.values(board.nodes).filter(n => n.t === 'q' && n.sent && n.sent.chat).map(n => n.sent.chat))].map(c => `<option value="${esc(c)}">`).join('');
  $('#fuRow').hidden = here || !$('#chatIn').value.trim();
  let cx = 'Starts a new thread with no earlier context.';
  if (p) { const path = BB.pathOf(board, p.id), lk = BB.linkedOf(board, path.map(n => n.id)).length; cx = `The prompt carries ${path.length} card${path.length === 1 ? '' : 's'} from this branch${lk ? ` and ${lk} linked card${lk === 1 ? '' : 's'}` : ''} (outlined on the board).`; }
  if (here) cx = (Ask.key() ? `<b>${esc(hp.name)} answers right here</b>; the reply arrives as cards under the question. ` : '<b>Answer right here</b> needs a free key once; Send opens the setup. ') + cx;
  else if (ls.length) { const s = sentFor(ls[0]); cx += ` <b>Suggested: ${esc(BB.sentLabel(s))}</b>. ${esc(rec.why)}.`; }
  if (here && Ask.key()) cx += ` <span class="priv">Privacy: ${esc(PRIV[Ask.prov()][0])}</span>`;
  $('#cx').innerHTML = cx; $('#recs').innerHTML = recHTML(ls, p);
  const n = Math.min(ls.length, MAXQ); $('#send').textContent = here ? (n > 1 ? `Ask ${n} questions here` : `Ask ${Ask.key() ? hp.name : 'here'}`) : n > 1 ? `Add ${n} questions` : 'Add and copy prompt'; $('#send').disabled = !n;
  $('#hint').textContent = ls.length > MAXQ ? `Only the first ${MAXQ} are added at once.` : 'Each line becomes its own branch.';
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
function sentFor(text) {
  const p = comp && comp.parent && board.nodes[comp.parent];
  const r = BB.recommend(text, prefs.apps, { hasImages: !!(p && p.t === 'card' && p.kind === 'image') });
  const on = prefs.apps.filter(a => a.on), apps = on.length ? on : prefs.apps;
  const a = apps.find(x => x.name === (comp && comp.app ? comp.app : r.app)) || apps[0];
  const level = prefs.level === 'auto' ? r.level : prefs.level, effort = prefs.effort === 'auto' ? r.effort : prefs.effort;
  return { app: a.name, level, model: a.models[BB.LEVELS.indexOf(level)] || '', effort, chat: $('#chatIn').value.trim().slice(0, 80) };
}
ta.addEventListener('input', fillComposer);
ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#send').click(); } });
$('#chatIn').addEventListener('input', () => { const bc = branchChat(comp && comp.parent); $('#fu').checked = !!(bc && bc.chat === $('#chatIn').value.trim()); fillComposer(); });
$('#sugs').addEventListener('click', e => { const b = e.target.closest('.sug'); if (!b || !comp) return; const p = comp.parent && board.nodes[comp.parent], list = p && p.t === 'card' ? (p.next || []) : EXAMPLES, s = list[+b.dataset.i]; if (s) { toggleLine(s); fillComposer(); } });
$('#recs').addEventListener('click', e => { const b = e.target.closest('[data-rec]'); if (!b || !comp) return; LS.set('bb2:aprov', b.dataset.rec); comp.app = HERE; fillComposer(); });
$('#segApp').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || !comp) return; comp.app = b.dataset.v; fillComposer(); });
$('#segLevel').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.level = b.dataset.v; savePrefs(); fillComposer(); });
$('#segEffort').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.effort = b.dataset.v; savePrefs(); fillComposer(); });
$('#cquoteX').addEventListener('click', () => { if (comp) { comp.quote = ''; fillComposer(); } });
$('#send').addEventListener('click', () => {
  const ls = lines().slice(0, MAXQ); if (!ls.length || !comp) return;
  const here = comp.app === HERE, pid = comp.parent && board.nodes[comp.parent] ? comp.parent : null, fu = !here && $('#fu').checked && !!$('#chatIn').value.trim(), quote = comp.quote;
  const ids = ls.map(text => { const id = BB.rid(); board.nodes[id] = { id, t: 'q', p: pid, x: 0, y: 0, text, quote, status: 'waiting', mode: fu ? 'followup' : 'full', sent: here ? hereSent() : sentFor(text) }; return id; });
  comp = null; closeSheet(); ta.value = ''; sel = null;
  render(); BB.place(board, pid, ids, hh, O); render(); ensureVisible(pid ? [pid, ...ids] : ids);
  if (here) { if (Ask.key()) askAll(ids); else { Ask.pending = ids; openKey(); } }
  else if (ids.length === 1) copyPrompt(ids[0]); else toast(`Added ${ids.length} questions. Copy each prompt from its card.`);
  saveSoon();
});


/* ---------- Ask AI here (direct API: Gemini free tier, Groq free tier, or Claude) ---------- */
const PROV = {
  gemini: { name: 'Gemini', model: 'gemini-flash-latest', hint: 'AIza...', url: 'aistudio.google.com/apikey', free: true },
  groq: { name: 'Groq', model: 'openai/gpt-oss-120b', hint: 'gsk_...', url: 'console.groq.com/keys', free: true },
  mistral: { name: 'Mistral', model: 'mistral-small-latest', hint: '', url: 'console.mistral.ai/api-keys', free: true },
  openrouter: { name: 'OpenRouter', model: 'openrouter/free', hint: 'sk-or-...', url: 'openrouter.ai/keys', free: true },
  grok: { name: 'Grok', model: 'grok-4.7', hint: 'xai-...', url: 'console.x.ai', free: false },
  claude: { name: 'Claude', model: 'claude-sonnet-5-5', hint: 'sk-ant-...', url: 'console.anthropic.com', free: false }
};
/* What each service does with what you send. Short = shown while asking; long = in the key setup. Policies change, so each points to the service's own page. */
const PRIV = {
  gemini: ['Free Gemini: Google may use your questions and replies to improve its products, and people may read some of them. Keep private material out.', 'Google treats a free key as an unpaid service: it may use what you send to improve its products, and human reviewers may read it. It asks you not to send sensitive, confidential or personal information. If the key belongs to a Google Cloud project with billing turned on, it counts as paid and is not used this way.'],
  groq: ['Groq says it does not keep your questions by default and does not train on them.', 'Groq says it does not keep inputs or outputs by default, though it may log them for up to 30 days to check for abuse unless you switch on Zero Data Retention in its Data Controls. It says it does not train on customer data for its own purposes.'],
  mistral: ['Mistral keeps API calls about 30 days to check for abuse and says API data is not used for training. Check your plan\'s data setting.', 'Mistral keeps API inputs and outputs for 30 rolling days to monitor abuse and says data sent through its API is not used for training. Free plans have asked users to share data in the past, so look at the data setting on your Mistral account.'],
  openrouter: ['Free models run on other companies\' servers, and some may keep or train on your questions. Keep OpenRouter\'s free-training options switched off.', 'OpenRouter passes your question to whichever company runs the model. Some providers keep prompts, and some free ones may train on them. In your OpenRouter privacy settings, leave the options that allow free (and paid) endpoints that may train on inputs switched off, so it only picks providers that do not.'],
  grok: ['xAI keeps API requests 30 days to check for abuse, then deletes them, and says it does not train on them without your permission.', 'xAI stores API requests and replies for 30 days for abuse checks, then deletes them automatically, and says it never trains on API inputs or outputs without your explicit permission.'],
  claude: ['Anthropic says it does not train on API data by default. Check its current terms.', 'Anthropic\'s terms for its API say it does not train on what you send by default. Check Anthropic\'s current terms for how long requests are kept.']
};
const Ask = {
  prov: () => LS.get('bb2:aprov') || 'gemini',
  key: p => (LS.get('bb2:akeys') || {})[p || Ask.prov()] || '',
  model: p => (LS.get('bb2:amodels') || {})[p || Ask.prov()] || PROV[p || Ask.prov()].model,
  busy: new Set(), err: new Map(), pending: null,
  setKey(p, k) { const o = LS.get('bb2:akeys') || {}; if (k) o[p] = k; else delete o[p]; LS.set('bb2:akeys', o); },
  setModel(p, m) { const o = LS.get('bb2:amodels') || {}; if (m && m !== PROV[p].model) o[p] = m; else delete o[p]; LS.set('bb2:amodels', o); }
};
const HERE = '@here';
const hereSent = p => { p = p || Ask.prov(); return { app: PROV[p].name + ' (here)', here: p, level: '', model: '', effort: '', chat: '' }; };
const askAll = ids => ids.reduce((pr, id) => pr.then(() => askAI(id)), Promise.resolve());
function addReplyCards(qid, text) {
  const specs = BB.split(text, { lexer }); if (!specs.length || !board.nodes[qid]) return 0;
  const q = board.nodes[qid]; q.status = 'answered'; bump(q);
  const ids = specs.slice(0, 60).map((s, i) => { const id = BB.rid(); board.nodes[id] = { id, t: 'card', p: qid, x: 0, y: 0, kind: s.kind, title: String(s.title || '').slice(0, 200), content: s.content || '', lang: s.lang || '', next: (s.next || []).slice(0, 4), c: i % 4 }; return id; });
  render(); BB.place(board, qid, ids, hh, O); render(); ensureVisible([qid, ...ids]); saveSoon(); return ids.length;
}
const OPENAI_STYLE = { groq: 'https://api.groq.com/openai/v1/chat/completions', grok: 'https://api.x.ai/v1/chat/completions', mistral: 'https://api.mistral.ai/v1/chat/completions', openrouter: 'https://openrouter.ai/api/v1/chat/completions' };
/* One request to the chosen provider; returns the reply text. */
async function callAI(p, key, model, text, signal) {
  let r, j;
  if (p === 'gemini') {
    r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }] }) });
    j = await r.json().catch(() => ({}));
    if (r.ok) return ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(x => x.text || '').join('\n').trim();
  } else if (OPENAI_STYLE[p]) {
    r = await fetch(OPENAI_STYLE[p], { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify({ model, max_tokens: 4096, messages: [{ role: 'user', content: text }] }) });
    j = await r.json().catch(() => ({}));
    if (r.ok) return String((((j.choices || [])[0] || {}).message || {}).content || '').trim();
  } else {
    r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify({ model, max_tokens: 4096, messages: [{ role: 'user', content: text }] }) });
    j = await r.json().catch(() => ({}));
    if (r.ok) return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  }
  const m = String((j.error && (j.error.message || j.error)) || ''), st = r.status, nm = PROV[p].name;
  throw new Error(st === 401 || st === 403 || (st === 400 && /api key|API_KEY/i.test(m)) ? `${nm} did not accept the key. Check it in More, Ask AI here.`
    : st === 429 || st === 529 ? `${nm} is busy or today's free limit is used up. Try again in a minute, or switch to another AI in More, Ask AI here.`
    : st === 413 ? 'This branch is too long for the free limit. Ask from a card nearer the top, or switch to another AI.'
    : st === 404 ? `${nm} does not know the model "${model}". Change it in More, Ask AI here.` : `${nm} could not answer (${st}).`);
}
async function askAI(qid) {
  const q = board.nodes[qid]; if (!q || Ask.busy.has(qid)) return;
  const p = q.sent && PROV[q.sent.here] ? q.sent.here : Ask.prov(); if (!Ask.key(p)) { LS.set('bb2:aprov', p); openKey(); return; }
  const mode = q.mode; q.mode = 'full'; const { text, attach } = BB.buildPrompt(board, qid); q.mode = mode;   // no earlier chat exists over the API, so always the full prompt
  Ask.busy.add(qid); Ask.err.delete(qid); q.status = 'waiting'; q.sent = hereSent(p); bump(q); render(); saveSoon();
  if (attach.length) toast('Attached images and files are not sent this way, only the words.');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 170000);
  try {
    const reply = await callAI(p, Ask.key(p), Ask.model(p), text, ctl.signal);
    const n = addReplyCards(qid, reply);
    if (!n) throw new Error(`${PROV[p].name} sent an empty reply.`);
  } catch (e) {
    const m = e.name === 'AbortError' ? `${PROV[p].name} took too long.` : (e.message && !/fetch|network|load failed/i.test(e.message) ? e.message : `Could not reach ${PROV[p].name}. Check the connection.`);
    Ask.err.set(qid, m); toast(m);
  } finally { clearTimeout(t); Ask.busy.delete(qid); const n = board.nodes[qid]; if (n) { bump(n); render(); } }
}
function keyFill() {
  const p = $('#kProv').value, P = PROV[p];
  $('#kIn').value = ''; $('#kIn').placeholder = Ask.key(p) ? 'A key is saved. Paste a new one to replace it.' : P.hint;
  $('#kModel').value = Ask.model(p); $('#kOff').hidden = !Ask.key(p);
  $('#kHelp').innerHTML = (P.free ? 'Free to start. ' : 'Paid per use. ') + `Get a key at <b>${P.url}</b>.`;
  $('#kPriv').innerHTML = `<b>What happens to your questions.</b> ${esc(PRIV[p][1])} <i>Policies change, so check the service's own page.</i>`;
}
function openKey() {
  $('#kProv').value = Ask.prov(); keyFill();
  $('#kStatus').textContent = Ask.pending ? 'Add a key once and your question is answered right away.' : Ask.key() ? `On, using ${PROV[Ask.prov()].name}. New questions are answered here unless you pick another app when asking.` : 'Off. Add a key to turn it on.';
  closePanels(); openSheet('#ks');
}
/* Recommendations in the ask sheet: best free and best paid for this question; a tap picks it. */
function recHTML(ls, p) {
  if (!ls.length) return '';
  const path = p ? BB.pathOf(board, p.id) : [], context = path.map(n => BB.cardText ? BB.cardText(board, n) : String(n.content || n.text || '')).join('\n').slice(0, 30000);
  const keys = Object.keys(PROV).filter(k => Ask.key(k)), r = BB.recommendAI(ls[0], { context, hasImages: !!(p && p.t === 'card' && p.kind === 'image'), keys });
  const btn = (kind, x) => x ? `<button class="rec${comp && comp.app === HERE && Ask.prov() === x.id ? ' on' : ''}" data-rec="${x.id}"><small>Best ${kind}</small><b>${esc(x.name)}</b><small>${x.hasKey ? 'key saved' : 'needs a key'}</small></button>` : '';
  const f = r.free, pd = r.paid;
  return `<div class="recs">${btn('free', f)}${btn('paid', pd)}</div><div class="cx">Fits: ${esc(r.labels.join(', '))}. ${f ? `<b>Free:</b> ${esc(f.why)}` : ''} ${pd ? `<b>Paid:</b> ${esc(pd.why)}` : ''}</div>`
    + (r.sensitive ? '<div class="cx warn"><b>This looks private.</b> I left out the free AIs that may train on what you send. Better still, keep it out of cloud AIs, or use a paid one.</div>' : '')
    + r.notes.map(n => `<div class="cx warn">${esc(n)}</div>`).join('');
}
$('#keyB').addEventListener('click', openKey);
$('#kProv').addEventListener('change', keyFill);
$('#kGo').addEventListener('click', () => {
  const p = $('#kProv').value, v = $('#kIn').value.trim();
  if (v && v.length < 20) { toast('That key looks too short. Copy the whole key.'); return; }
  if (v) Ask.setKey(p, v);
  if (!Ask.key(p)) { toast('Paste a key first.'); return; }
  Ask.setModel(p, $('#kModel').value.trim()); LS.set('bb2:aprov', p);
  closeSheet(); toast(`Saved. Ask AI here is on, using ${PROV[p].name}.`);
  const pend = (Ask.pending || []).filter(id => board.nodes[id]); Ask.pending = null;
  if (pend.length) { for (const id of pend) board.nodes[id].sent = hereSent(p); askAll(pend); }   // the questions go to the AI whose key was just saved
});
$('#kOff').addEventListener('click', () => { const p = $('#kProv').value; Ask.setKey(p, ''); closeSheet(); toast(`${PROV[p].name} key removed from this device.`); });
$('#psAsk').addEventListener('click', () => { const id = promptId; closeSheet(); askAI(id); });

/* Prompt */
const APP_HOME = { Claude: 'https://claude.ai/new', ChatGPT: 'https://chatgpt.com/', Gemini: 'https://gemini.google.com/app', DeepSeek: 'https://chat.deepseek.com/', Perplexity: 'https://www.perplexity.ai/', Grok: 'https://grok.com/' };
/* Where to paste: the nearest chat link up this branch (or linked to it), so the chat carries on; else a new chat in the suggested app. */
function chatTarget(id) {
  const path = BB.pathOf(board, id), isLink = n => n && n.t === 'card' && n.kind === 'link' && BB.cleanUrl(n.content);
  const c = [...path].reverse().find(isLink) || BB.linkedOf(board, path.map(n => n.id)).find(isLink) || null;
  if (c) return { url: BB.cleanUrl(c.content), name: c.title || c.lang || 'that chat', chat: true };
  const app = ((board.nodes[id] || {}).sent || {}).app; return APP_HOME[app] ? { url: APP_HOME[app], name: app, chat: false } : null;
}
function copyPrompt(id) {
  const q = board.nodes[id], { text, attach } = BB.buildPrompt(board, id), lab = BB.sentLabel(q.sent), tg = chatTarget(id);
  navigator.clipboard.writeText(text).then(() => toast(`Prompt copied. Paste it into ${tg && tg.chat ? `your chat “${trim(tg.name, 30)}”` : lab || 'your AI app'}${attach.length ? `, and add ${attach.length} attachment${attach.length > 1 ? 's' : ''} (tap View)` : ''}.`, tg ? (tg.chat ? 'Open chat' : 'Open ' + tg.name) : '', tg && (() => window.open(tg.url, '_blank', 'noopener'))))
    .catch(() => openPrompt(id, true));
}
function openPrompt(id, blocked) {
  const q = board.nodes[id]; if (!q) return; promptId = id;
  const { text, attach } = BB.buildPrompt(board, id);
  $('#psH').innerHTML = `Prompt for <b>${esc(trim(q.text, 60))}</b>`;
  $('#psRec').innerHTML = (q.sent && q.sent.app ? `Use <b>${esc(BB.sentLabel(q.sent))}</b>${q.sent.chat ? ` in your chat “${esc(q.sent.chat)}”` : ', in a new chat'}.` : '') + (blocked ? ' Copying was blocked here: select the text below and copy it.' : '');
  for (const b of $('#psMode').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === q.mode);
  $('#psT').value = text;
  $('#psShare').hidden = !navigator.share;
  const tg = chatTarget(id); $('#psOpen').hidden = !tg; if (tg) { $('#psOpen').textContent = tg.chat ? 'Copy and open the chat' : `Copy and open ${tg.name}`; $('#psOpen').title = tg.chat ? `Opens “${tg.name}” so the conversation carries on there` : 'Opens a new chat'; }
  $('#psAsk').textContent = `Ask ${PROV[Ask.prov()].name} here`;
  $('#psAtt').innerHTML = attach.length ? '<p class="cx">Add these to the chat too:</p>' + attach.map(cid => { const c = board.nodes[cid], a = c.asset && board.assets[c.asset]; return `<div class="att" data-id="${cid}"><span>${esc(a ? a.name : (c.title || 'Image'))}</span>${c.kind === 'image' ? '<button class="mini" data-a="copy">Copy image</button>' : ''}${navigator.share ? '<button class="mini" data-a="share">Share</button>' : ''}<button class="mini" data-a="save">Save</button></div>`; }).join('') : '';
  openSheet('#ps');
}
$('#psMode').addEventListener('click', e => { const b = e.target.closest('button'), q = board.nodes[promptId]; if (!b || !q) return; q.mode = b.dataset.v; bump(q); render(); saveSoon(); openPrompt(promptId); });
$('#psCopy').addEventListener('click', () => copyText($('#psT').value, 'Prompt copied'));
$('#psOpen').addEventListener('click', () => { const tg = chatTarget(promptId); if (!tg) return; navigator.clipboard.writeText($('#psT').value).catch(() => {}); window.open(tg.url, '_blank', 'noopener'); });
$('#psShare').addEventListener('click', () => { navigator.share({ text: $('#psT').value }).catch(() => {}); });
$('#psPaste').addEventListener('click', () => openPaste(promptId));
async function fileFor(cid) {
  const c = board.nodes[cid]; if (!c) return null;
  if (c.asset) { const r = await getAsset(c.asset); return r ? new File([r.blob], r.name || 'file', { type: r.mime || r.blob.type }) : null; }
  if (c.kind === 'image' && c.content) return new File([c.content], (c.title || 'image').replace(/[^\w.-]+/g, '-').slice(0, 40) + '.svg', { type: 'image/svg+xml' });
  return null;
}
async function toPng(file) {
  if (file.type === 'image/png') return file;
  const img = new Image(), u = URL.createObjectURL(file); img.src = u; await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth || 1024; c.height = img.naturalHeight || 1024; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
  return new Promise(r => c.toBlob(r, 'image/png'));
}
$('#psAtt').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b) return; const f = await fileFor(b.closest('.att').dataset.id); if (!f) { toast('That file is missing.'); return; }
  try {
    if (b.dataset.a === 'copy') { const png = await toPng(f); await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); toast('Image copied'); }
    else if (b.dataset.a === 'share') { if (navigator.canShare && !navigator.canShare({ files: [f] })) throw 0; await navigator.share({ files: [f] }); }
    else saveFile(f.name, f);
  } catch (err) { if (!err || err.name !== 'AbortError') toast(b.dataset.a === 'copy' ? 'Copying images is blocked here. Use Save, then attach the file.' : 'Sharing is not available here. Use Save instead.'); }
});

/* Paste reply */
let td = null;
function turndown() {
  if (td || !window.TurndownService) return td;
  td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' });
  if (window.turndownPluginGfm) td.use(turndownPluginGfm.gfm);
  const texOf = n => { const a = n.querySelector && n.querySelector('annotation[encoding="application/x-tex"]'); return a ? a.textContent.trim() : null; };
  td.addRule('katex', { filter: n => n.nodeName === 'SPAN' && n.classList && (n.classList.contains('katex-display') || n.classList.contains('katex')), replacement: (c, n) => { const t = texOf(n); if (t == null) return c; return n.classList.contains('katex-display') || (n.parentNode && n.parentNode.classList && n.parentNode.classList.contains('katex-display')) ? `\n\n$$${t}$$\n\n` : `$${t}$`; } });
  td.addRule('mathml', { filter: 'math', replacement: (c, n) => { const t = texOf(n); return t == null ? c : n.getAttribute('display') === 'block' ? `\n\n$$${t}$$\n\n` : `$${t}$`; } });
  td.addRule('fencedLang', { filter: n => n.nodeName === 'PRE' && n.querySelector('code'), replacement: (c, n) => { const code = n.querySelector('code'), m = /language-([\w+-]+)/.exec(code.className || ''); return `\n\n\`\`\`${m ? m[1] : ''}\n${code.textContent.replace(/\n$/, '')}\n\`\`\`\n\n`; } });
  td.remove(['script', 'style', 'button']);
  return td;
}
const MDMARK = /^#{1,6}\s|^\s*[-*+]\s|^\s*\d+\.\s|\|.*\||```|\*\*|\$\$/m;
function fromClipboard(html, plain) {
  const useHtml = html && /<(table|h[1-6]|ul|ol|pre|strong|b|em|blockquote|code|math)\b/i.test(html) && !(plain && MDMARK.test(plain));
  if (useHtml && turndown()) { try { return td.turndown(html).trim(); } catch (e) {} }
  return plain || '';
}
function insertAt(el, t) { const s = el.selectionStart ?? el.value.length, e = el.selectionEnd ?? s; el.value = el.value.slice(0, s) + t + el.value.slice(e); el.selectionStart = el.selectionEnd = s + t.length; }
const PT_HINT = $('#pt').placeholder;
function openPaste(qid, o = {}) {
  const passage = !!o.passage && !!qid && !!board.nodes[qid];   // a passage from a chat: pasted whole, as one card under a chat link
  pasteFor = { qid: qid && board.nodes[qid] ? qid : null, files: [], passage };
  $('#pt').value = ''; $('#pAsk').hidden = !!pasteFor.qid; $('#pAskIn').value = '';
  $('#pTo').innerHTML = passage ? `Passage from <b>${esc(trim(label(board.nodes[qid]), 60))}</b>` : pasteFor.qid ? `Reply to <b>${esc(trim(board.nodes[qid].text, 70))}</b>` : '<b>Paste a reply</b>';
  $('#pt').placeholder = passage ? 'Paste the passage you want to branch from. It stays whole, as one card you can highlight and question.' : PT_HINT;
  $('#pdrop').hidden = $('#pfiles').hidden = passage; $('#pdone').textContent = passage ? 'Add passage' : 'Add cards';
  $('#pclip').hidden = !(navigator.clipboard && navigator.clipboard.read);
  pasteFiles(); openSheet('#pp'); setTimeout(() => $('#pt').focus(), 40);
}
/* One pasted passage becomes one card (kept whole, marked as a passage) under `pid`. */
function addPassage(pid, text) {
  text = String(text || '').trim(); if (!text) return null;
  const parent = pid && board.nodes[pid] ? pid : null, id = BB.rid();
  board.nodes[id] = { id, t: 'card', p: parent, x: 0, y: 0, kind: 'text', title: BB.titleOf(text), content: text.slice(0, 200000), lang: 'passage', next: [], c: 1 };
  render(); BB.place(board, parent, [id], hh, O); render(); ensureVisible(parent ? [parent, id] : [id]); saveSoon(); return id;
}
function addFiles(list) { if (pasteFor.passage) return; for (const f of list) if (f && f.size < 200 * 1048576 && pasteFor.files.length < 30) pasteFor.files.push(f); pasteFiles(); }
function pasteFiles() {
  $('#pfiles').innerHTML = pasteFor.files.map((f, i) => `<li><span>${esc(f.name || 'pasted image')}</span><small>${esc(L[BB.fileKind(f.type, f.name)] || 'Text')} · ${size(f.size)}</small><button class="mini" data-i="${i}">Remove</button></li>`).join('');
  pastePreview();
}
function pastePreview() {
  if (pasteFor.passage) { const has = !!$('#pt').value.trim(); $('#pprev').textContent = has ? 'Makes 1 card: the passage, kept whole.' : 'Paste the passage.'; $('#pdone').disabled = !has; return; }
  const specs = BB.split($('#pt').value, { lexer }), counts = {};
  for (const s of specs) counts[s.kind] = (counts[s.kind] || 0) + 1;
  for (const f of pasteFor.files) { const k = BB.fileKind(f.type, f.name); counts[k === 'textfile' ? 'text file' : k] = (counts[k === 'textfile' ? 'text file' : k] || 0) + 1; }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('#pprev').textContent = total ? `Makes about ${total} card${total > 1 ? 's' : ''}: ` + Object.entries(counts).map(([k, v]) => `${v} ${(L[k] || k).toLowerCase()}${v > 1 ? 's' : ''}`).join(', ') + '.' : 'Paste text, or add images and files.';
  $('#pdone').disabled = !total;
}
$('#pt').addEventListener('paste', e => {
  const cd = e.clipboardData; if (!cd) return;
  const files = [...(cd.files || [])], html = cd.getData('text/html'), plain = cd.getData('text/plain');
  const onlyImg = html && !plain && /^\s*(<meta[^>]*>)?\s*<img[^>]*>\s*$/i.test(html);
  if (files.length) addFiles(files);
  if ((html && !onlyImg) || plain) { e.preventDefault(); insertAt($('#pt'), fromClipboard(onlyImg ? '' : html, plain)); }
  else if (files.length) e.preventDefault();
  pastePreview();
});
$('#pt').addEventListener('input', pastePreview);
$('#pfile').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
$('#pfiles').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) { pasteFor.files.splice(+b.dataset.i, 1); pasteFiles(); } });
const drop = $('#pdrop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });
$('#pclip').addEventListener('click', async () => {
  try {
    const items = await navigator.clipboard.read(); let html = '', plain = '';
    for (const it of items) for (const t of it.types) {
      if (t.startsWith('image/')) { const b = await it.getType(t); addFiles([new File([b], 'pasted-image.' + t.split('/')[1], { type: t })]); }
      else if (t === 'text/html') html = await (await it.getType(t)).text();
      else if (t === 'text/plain') plain = await (await it.getType(t)).text();
    }
    if (html || plain) insertAt($('#pt'), fromClipboard(html, plain)); pastePreview();
  } catch (e) { toast('Reading the clipboard was blocked. Long-press in the box and choose Paste.'); }
});
$('#pdone').addEventListener('click', async () => {
  const btn = $('#pdone'); btn.disabled = true;
  try {
    if (pasteFor.passage) { const qid = pasteFor.qid; closeSheet(); if (addPassage(qid, $('#pt').value)) toast('Passage added. Highlight words in it to branch from just that part.'); return; }
    const specs = BB.split($('#pt').value, { lexer });
    for (const f of pasteFor.files) {
      const k = BB.fileKind(f.type, f.name), ext = (f.name.split('.').pop() || '').toLowerCase();
      if (k === 'textfile') {
        const t = await f.text();
        if (ext === 'csv' || ext === 'tsv') specs.push({ kind: 'table', title: f.name, content: BB.csvToMd(t, ext === 'tsv' ? '\t' : ',') });
        else if (['json', 'yaml', 'yml', 'toml'].includes(ext)) specs.push({ kind: 'data', lang: ext, title: f.name, content: t.slice(0, 200000) });
        else specs.push(...BB.split(t, { lexer }));
        continue;
      }
      const id = BB.rid(), meta = { id, mime: f.type || 'application/octet-stream', name: f.name || 'pasted-file', size: f.size };
      await Store.putAsset({ ...meta, blob: f }); board.assets[id] = meta;
      specs.push({ kind: k, title: meta.name, asset: id });
    }
    if (!specs.length) { toast('Nothing to add yet.'); return; }
    let qid = pasteFor.qid;
    if (!qid || !board.nodes[qid]) {
      qid = BB.rid(); board.nodes[qid] = { id: qid, t: 'q', p: null, x: 0, y: 0, text: $('#pAskIn').value.trim().slice(0, 4000) || 'Pasted from an AI chat', quote: '', status: 'answered', mode: 'full', sent: { app: '', level: '', model: '', effort: '', chat: '' } };
      render(); BB.place(board, null, [qid], hh, O);
    }
    const q = board.nodes[qid]; q.status = 'answered'; bump(q);
    const ids = specs.slice(0, 60).map((s, i) => { const id = BB.rid(); const c = { id, t: 'card', p: qid, x: 0, y: 0, kind: s.kind, title: String(s.title || '').slice(0, 200), content: s.content || '', lang: s.lang || '', next: (s.next || []).slice(0, 4), c: i % 4 }; if (s.asset) c.asset = s.asset; board.nodes[id] = c; return id; });
    closeSheet(); render(); BB.place(board, qid, ids, hh, O); render(); ensureVisible([qid, ...ids]); saveSoon();
    toast(`Added ${ids.length} card${ids.length > 1 ? 's' : ''}.`);
  } finally { btn.disabled = false; }
});
$('#pasteB').addEventListener('click', () => openPaste(null));

/* Chat links: a card that holds the address of a chat in any AI app */
let linkFor = null;
function openLink(o = {}) {
  const n = o.edit && board.nodes[o.edit], under = !n && sel && board.nodes[sel] ? sel : null;
  linkFor = { edit: n ? n.id : null, passage: o.passage || '', under, touched: !!n || !!o.app };
  $('#lkH').innerHTML = n ? '<b>Edit chat link</b>' : '<b>Link to a chat</b>';
  $('#lkUrl').value = n ? n.content : (o.url || ''); $('#lkTitle').value = n ? n.title : (o.title || '');
  $('#lkApp').value = n ? n.lang : (o.app || BB.appFromUrl($('#lkUrl').value) || '');
  $('#lkApps').innerHTML = [...new Set([...prefs.apps.map(a => a.name), 'Claude', 'ChatGPT', 'Gemini', 'DeepSeek', 'Perplexity', 'Grok', 'Copilot', 'Mistral'])].map(a => `<option value="${esc(a)}">`).join('');
  $('#lkUnderRow').hidden = !under; $('#lkUnder').checked = !!under; $('#lkUnderT').textContent = under ? `Place it under “${label(board.nodes[under])}”` : '';
  $('#lkNote').textContent = linkFor.passage ? 'This passage needs a chat card to sit under. Add the chat\'s address, or leave it blank and just name the chat.' : 'Keep a chat from any AI app on the board. Tap the card to open the chat there, and paste passages from it back as branches.';
  $('#lkSave').textContent = n ? 'Save' : linkFor.passage ? 'Add chat card and passage' : 'Add link card';
  $('#lkPaste').hidden = !(navigator.clipboard && navigator.clipboard.readText);
  openSheet('#lk'); setTimeout(() => $(n || $('#lkUrl').value ? '#lkTitle' : '#lkUrl').focus(), 40);
}
$('#lkUrl').addEventListener('input', () => { if (linkFor && !linkFor.touched) $('#lkApp').value = BB.appFromUrl($('#lkUrl').value) || ''; });
$('#lkApp').addEventListener('input', () => { if (linkFor) linkFor.touched = true; });
$('#lkPaste').addEventListener('click', () => navigator.clipboard.readText().then(t => { $('#lkUrl').value = t.trim(); $('#lkUrl').dispatchEvent(new Event('input')); }).catch(() => toast('Reading the clipboard was blocked. Long-press in the box and choose Paste.')));
$('#lkSave').addEventListener('click', () => {
  if (!linkFor) return;
  const raw = $('#lkUrl').value.trim(), url = BB.cleanUrl(raw);
  if (raw && !url) { toast('That doesn\'t look like a web address. It should start with https://'); return; }
  const app = $('#lkApp').value.trim().slice(0, 40) || BB.appFromUrl(url) || 'Chat', title = $('#lkTitle').value.trim().slice(0, 200) || (app === 'Chat' ? 'Chat' : `${app} chat`);
  if (linkFor.edit) { const n = board.nodes[linkFor.edit]; if (n) { n.title = title; n.content = url; n.lang = app; bump(n); } closeSheet(); render(); saveSoon(); return; }
  const parent = linkFor.under && $('#lkUnder').checked && board.nodes[linkFor.under] ? linkFor.under : null, id = BB.rid(), passage = linkFor.passage;
  board.nodes[id] = { id, t: 'card', p: parent, x: 0, y: 0, kind: 'link', title, content: url, lang: app, next: [], c: 0 };
  linkFor = null; closeSheet(); render(); BB.place(board, parent, [id], hh, O); render();
  if (passage) { addPassage(id, passage); toast('Chat card and passage added.'); }
  else { ensureVisible(parent ? [parent, id] : [id]); saveSoon(); toast(url ? 'Chat link added. Tap Open chat, or paste a passage back under it.' : 'Chat card added. Tap Edit to add its link.'); }
});
$('#newL').addEventListener('click', () => openLink());

/* Android's Share menu: the installed app appears there, and what you share arrives here as a branch. */
let shareFor = null;
function handleShare() {
  const q = new URLSearchParams(location.search); if (!['title', 'text', 'url'].some(k => q.has(k))) return;
  const item = BB.parseShare({ title: q.get('title'), text: q.get('text'), url: q.get('url') });
  try { history.replaceState(null, '', location.pathname); } catch (e) {}   // so a reload doesn't add it twice
  if (item.text || item.url) openShare(item);
}
function openShare(item) {
  closeSheet(); shareFor = item; const chats = Object.values(board.nodes).filter(n => n.t === 'card' && n.kind === 'link'), same = item.url && chats.find(c => BB.cleanUrl(c.content) === item.url);
  $('#shH').innerHTML = item.text ? '<b>Shared to Branch Board</b>' : '<b>Shared a chat link</b>';
  $('#shQ').textContent = [item.text, item.url].filter(Boolean).join('\n\n');
  $('#shTo').innerHTML = chats.map(c => `<option value="${esc(c.id)}">${esc(trim(c.title || 'Chat', 40))} · ${esc(c.lang || 'Chat')}</option>`).join('') + '<option value="new">A new chat card…</option><option value="none">On its own, under no chat</option>';
  // Which chat: the one with the same address; a new card if it brings an address we don't have; else the chat the selected card sits under, or the newest chat.
  const up = sel && board.nodes[sel] ? BB.pathOf(board, sel).reverse().find(n => n.t === 'card' && n.kind === 'link') : null;
  $('#shTo').value = same ? same.id : item.url ? 'new' : up ? up.id : chats.length ? chats[chats.length - 1].id : 'new';
  $('#shToF').hidden = $('#shAdd').hidden = !item.text;
  $('#shLink').hidden = !item.url || !!same; $('#shLink').className = item.text ? 'ghost' : 'primary';
  openSheet('#sh');
}
$('#shAdd').addEventListener('click', () => {
  if (!shareFor) return; const it = shareFor, to = $('#shTo').value; shareFor = null; closeSheet();
  if (to === 'new') openLink({ passage: it.text, url: it.url, title: it.title });
  else { addPassage(to === 'none' ? null : to, it.text); toast('Added as a branch.'); }
});
$('#shLink').addEventListener('click', () => { if (!shareFor) return; const it = shareFor; shareFor = null; closeSheet(); openLink({ url: it.url, title: it.title }); });

/* Edit, split, merge */
const TEXTY = ['text', 'table', 'code', 'data', 'math', 'diagram', 'app'];
function openEdit(id) {
  const n = id === 'new-thought' ? { t: 't', text: '' } : board.nodes[id]; if (!n) return;
  if (n.t === 'card' && n.kind === 'link') { openLink({ edit: id }); return; }
  editId = id;
  const isQ = n.t === 'q' || n.t === 't', texty = isQ || TEXTY.includes(n.kind) || (n.kind === 'image' && !n.asset);
  $('#esH').innerHTML = id === 'new-thought' ? '<b>Add a thought</b>' : `Edit <b>${esc(label(n) || 'thought')}</b>`; $('#esTitleF').hidden = isQ; $('#esTitle').value = isQ ? '' : n.title;
  $('#esT').hidden = !texty; $('#esT').value = isQ ? n.text : (n.content || '');
  $('#esSplit').hidden = isQ || !TEXTY.includes(n.kind); $('#esMerge').hidden = isQ || n.kind !== 'text' || !nextSib(n);
  $('#esT').placeholder = n.t === 't' ? 'Write anything: a hunch, a question, a connection. Drag it next to related cards, link it, or ask from it.' : '';
  openSheet('#es'); if (n.t === 't') setTimeout(() => $('#esT').focus(), 40);
}
const nextSib = n => { const s = BB.children(board, n.p); const i = s.findIndex(x => x.id === n.id); return s.slice(i + 1).find(x => x.t === 'card' && x.kind === 'text'); };
$('#esSave').addEventListener('click', () => {
  if (editId === 'new-thought') {
    const t = $('#esT').value.trim(); if (!t) { closeSheet(); return; }
    const v = board.view, id = BB.rid();
    board.nodes[id] = { id, t: 't', p: null, x: (innerWidth / 2 - W / 2 - v.x) / v.k + (Math.random() * 40 - 20), y: (innerHeight / 3 - v.y) / v.k + (Math.random() * 40 - 20), text: t.slice(0, 8000) };
    closeSheet(); render(); saveSoon(); toast('Thought added. Drag it next to related cards.'); return;
  }
  const n = board.nodes[editId]; if (!n) return;
  if (n.t === 't') n.text = $('#esT').value.trim().slice(0, 8000) || n.text;
  else if (n.t === 'q') n.text = $('#esT').value.trim().slice(0, 4000) || n.text; else { n.title = $('#esTitle').value.trim().slice(0, 200); if (!$('#esT').hidden) n.content = $('#esT').value; }
  bump(n); closeSheet(); render(); saveSoon();
});
$('#esSplit').addEventListener('click', () => {
  const n = board.nodes[editId], t = $('#esT'), pos = t.selectionStart; if (!n) return;
  const a = t.value.slice(0, pos).trim(), b = t.value.slice(pos).trim();
  if (!a || !b) { toast('Put the cursor where the card should split.'); return; }
  n.content = a; n.title = $('#esTitle').value.trim() || n.title; bump(n);
  const id = BB.rid(); board.nodes[id] = { id, t: 'card', p: n.p, x: n.x, y: n.y + hh(n.id) + GY, kind: n.kind, title: BB.titleOf(b), content: b, lang: n.lang, next: [], c: ((n.c || 0) + 1) % 4 };
  closeSheet(); render(); BB.tidy(board, hh, O); render(); saveSoon(); toast('Split into two cards.');
});
$('#esMerge').addEventListener('click', () => {
  const n = board.nodes[editId], m = n && nextSib(n); if (!m) return;
  n.content = ($('#esT').value.trim() + '\n\n' + (m.content || '')).trim(); n.next = [...(n.next || []), ...(m.next || [])].slice(0, 4);
  for (const k of Object.values(board.nodes)) if (k.p === m.id) k.p = n.id;
  board.links = board.links.map(([a, b]) => [a === m.id ? n.id : a, b === m.id ? n.id : b]).filter(([a, b]) => a !== b);
  delete board.nodes[m.id]; bump(n); closeSheet(); render(); saveSoon(); toast('Merged.');
});

/* AI apps */
function openApps() {
  $('#appsL').innerHTML = prefs.apps.map((a, i) => `<div class="applist" data-i="${i}"><div class="top"><input type="checkbox" ${a.on ? 'checked' : ''} aria-label="Use ${esc(a.name)}"><input data-f="name" value="${esc(a.name)}" maxlength="30" aria-label="App name">${i ? '<button class="mini" data-up>Move up</button>' : ''}</div><div class="models">${BB.LEVELS.map((lv, j) => `<div><label>${cap(lv)}</label><input data-f="m${j}" value="${esc(a.models[j] || '')}" maxlength="40"></div>`).join('')}</div><label class="check"><input type="checkbox" data-f="images" ${a.images ? 'checked' : ''}> Can make images</label></div>`).join('');
  openSheet('#ss');
}
function readApps() {
  return [...$('#appsL').children].map(d => ({ name: d.querySelector('[data-f=name]').value.trim().slice(0, 30) || 'App', on: d.querySelector('.top input[type=checkbox]').checked, models: [0, 1, 2].map(j => d.querySelector(`[data-f=m${j}]`).value.trim().slice(0, 40)), images: d.querySelector('[data-f=images]').checked }));
}
$('#appsL').addEventListener('click', e => { const b = e.target.closest('[data-up]'); if (!b) return; const i = +b.closest('.applist').dataset.i, a = readApps(); [a[i - 1], a[i]] = [a[i], a[i - 1]]; prefs.apps = a; openApps(); });
$('#appAdd').addEventListener('click', () => { prefs.apps = [...readApps(), { name: 'New app', on: true, models: ['', '', ''], images: false }]; openApps(); });
$('#appsSave').addEventListener('click', () => { prefs.apps = readApps(); savePrefs(); closeSheet(); toast('Saved your AI apps.'); });
$('#appsB').addEventListener('click', openApps);

/* ---------- Google Drive (hosted version only) ---------- */
const DAPI = 'https://www.googleapis.com/drive/v3', DUP = 'https://www.googleapis.com/upload/drive/v3';
/* The Google client ID is public by design (it only names this app, it is not a password), so every device uses it and nobody has to type one. */
/* The connector Worker also does Google's token exchange, so the app can stay signed in to Drive without any renewal window (see connector/src/index.js, /google/...). */
const WORKER = 'https://branch-board-connector.vikrammaan-s-trehan.workers.dev';
const DEFAULT_CLIENT = '1074271280862-t6ao4br7rr8m0b302t9q2444ft198he0.apps.googleusercontent.com';
const Drive = {
  gready: null, gt: 0, refresh: LS.get('bb2:drt') || '',
  token: null, exp: 0, conf: Object.assign({ client: '', folder: '', folderName: '', files: {}, sync: {}, signed: false }, LS.get('bb2:drive') || {}),
  save() { LS.set('bb2:drive', this.conf); },
  on() { return !!(this.conf.client && this.conf.folder); },
  live() { return !!(this.token && Date.now() < this.exp - 60000); },
  near() { return !!this.token && Date.now() > this.exp - 6 * 60000; },   // within 6 minutes of running out
  /* Is the Worker set up to keep us signed in? (cached; false when it cannot be reached, so the old way still works) */
  async checkReady() {
    if (this.gready !== null && Date.now() - this.gt < 600000) return this.gready;
    try { const r = await fetch(WORKER + '/google/ready'); this.gready = !!(await r.json()).ready; this.gt = Date.now(); } catch (e) {}
    return !!this.gready;
  },
  /* A fresh hour of access from the long-lived key: an ordinary request, so nothing flashes. */
  async viaRefresh() {
    let r; try { r = await fetch(WORKER + '/google/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: this.refresh }) }); } catch (e) { throw { net: true }; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) { if (j.error === 'invalid_grant') { this.refresh = ''; LS.set('bb2:drt', null); } throw { refreshFailed: true }; }
    this.token = j.access_token; this.exp = Date.now() + (+j.expires_in || 3600) * 1000; LS.set('bb2:dtok', { t: this.token, e: this.exp }); return this.token;
  },
  /* The one visible sign-in, once per device: a Google window that hands its result to the Worker, which gives us the long-lived key. Must start from a tap. */
  codeSignIn() {
    const s = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => (b % 36).toString(36)).join('');
    return new Promise((res, rej) => {
      const w = window.open(WORKER + '/google/start?s=' + s, 'bbgoogle', 'width=480,height=660');
      if (!w) return rej({ type: 'popup_failed_to_open' });
      let done = false; const end = () => { done = true; removeEventListener('message', on); clearInterval(iv); clearTimeout(to); };
      const on = e => {
        const d = e.data; if (e.origin !== WORKER || !d || d.bb !== 'google' || d.state !== s || done) return; end();
        if (d.error || !d.access_token) return rej({ type: 'denied' });
        this.token = d.access_token; this.exp = Date.now() + (+d.expires_in || 3600) * 1000; LS.set('bb2:dtok', { t: this.token, e: this.exp });
        if (d.refresh_token) { this.refresh = d.refresh_token; LS.set('bb2:drt', this.refresh); }
        if (!this.conf.signed) { this.conf.signed = true; this.save(); } res(this.token);
      };
      addEventListener('message', on);
      const iv = setInterval(() => { if (w.closed && !done) { end(); rej({ type: 'popup_closed' }); } }, 600), to = setTimeout(() => { if (!done) { end(); rej({ type: 'timeout' }); } }, 300000);
    });
  },
  async auth(prompt = '') {
    if (this.live()) return this.token;
    if (this.refresh) { try { return await this.viaRefresh(); } catch (e) { if (e && e.net) throw e; } }
    if (this.gready === true) return this.codeSignIn();
    await loadScript('https://accounts.google.com/gsi/client');
    return new Promise((res, rej) => {
      const tc = google.accounts.oauth2.initTokenClient({ client_id: this.conf.client, scope: 'https://www.googleapis.com/auth/drive.file',
        callback: r => { if (r.error) return rej(r); this.token = r.access_token; this.exp = Date.now() + (+r.expires_in || 3600) * 1000; LS.set('bb2:dtok', { t: this.token, e: this.exp }); if (!this.conf.signed) { this.conf.signed = true; this.save(); } res(this.token); },
        error_callback: e => rej(e) });
      tc.requestAccessToken({ prompt });
    });
  },
  /* Renew the sign-in without asking: Google already has your permission, so with prompt 'none' it hands back a fresh hour with no screen.
     If the browser blocks that (it needs a tap), we give up quietly and try again on your next tap. */
  async silent() { if (this.refresh) return this.viaRefresh(); if (await this.checkReady()) throw { needSignIn: true }; await Promise.race([this.auth('none'), new Promise((_, no) => setTimeout(() => no({ timeout: true }), 10000))]); },
  async req(url, opt = {}) {
    if (!this.live()) throw { auth: true };
    const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + this.token } });
    if (r.status === 401) { this.token = null; LS.set('bb2:dtok', null); throw { auth: true }; }
    if (!r.ok) throw { status: r.status };
    return r;
  },
  async json(url, opt) { return (await this.req(url, opt)).json(); },
  async blob(fid) { return (await this.req(`${DAPI}/files/${encodeURIComponent(fid)}?alt=media`)).blob(); },
  async upload(fid, meta, blob) {
    const b = 'bb' + Math.random().toString(36).slice(2);
    const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${b}--`]);
    const url = fid ? `${DUP}/files/${encodeURIComponent(fid)}?uploadType=multipart&fields=id,version` : `${DUP}/files?uploadType=multipart&fields=id,version`;
    return this.json(url, { method: fid ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
  },
  async folder() {
    if (this.conf.folder) return this.conf.folder;
    const q = encodeURIComponent("mimeType='application/vnd.google-apps.folder' and name='Branch Board' and trashed=false");
    const f = (await this.json(`${DAPI}/files?q=${q}&fields=files(id,name)`)).files || [];
    const id = f[0] ? f[0].id : (await this.json(`${DAPI}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Branch Board', mimeType: 'application/vnd.google-apps.folder' }) })).id;
    this.conf.folder = id; this.conf.folderName = 'Branch Board'; this.save(); return id;
  },
  async list() {
    const q = encodeURIComponent(`'${this.conf.folder}' in parents and appProperties has { key='bbv' and value='2' } and trashed=false`);
    return (await this.json(`${DAPI}/files?q=${q}&fields=files(id,name,version,appProperties)&pageSize=200`)).files || [];
  }
};
if (!Drive.conf.client) Drive.conf.client = DEFAULT_CLIENT;
{ const k = LS.get('bb2:dtok'); if (k && k.t && k.e > Date.now() + 120000) { Drive.token = k.t; Drive.exp = k.e; } }   // a reload within the hour keeps the sign-in
let driveT = 0, driveChain = Promise.resolve(), driveNagged = false, driveBusy = false;
function driveSoon() { clearTimeout(driveT); driveT = setTimeout(() => { const b = board; driveChain = driveChain.then(() => drivePush(b)).catch(driveErr); }, 2500); }
function driveErr(e) {
  if (e && e.auth) { setSaved('On this device · Drive needs reconnecting'); if (!driveNagged) { driveNagged = true; toast('Reconnect Google Drive to keep syncing.', 'Reconnect', driveConnect); } }
  else setSaved('On this device · Drive sync failed, will retry');
}
/* Send one board to Drive (its files first, then the board) and remember which Drive version we sent. */
async function uploadBoard(b) {
  const folder = Drive.conf.folder;
  for (const m of Object.values(b.assets)) {
    if (m.drive) continue; const r = await Store.getAsset(m.id); if (!r) continue;
    m.drive = (await Drive.upload(null, { name: `file ${m.id} ${m.name}`.slice(0, 200), parents: [folder], appProperties: { bba: m.id } }, r.blob)).id;
  }
  const upd = b.updated, j = BB.toJSON(b), fid = Drive.conf.files[b.id];
  const meta = { name: `${b.title} (${b.id}).json`.slice(0, 200), appProperties: { bbv: '2', bb: b.id, updated: String(upd) } };
  if (!fid) meta.parents = [folder];
  const r = await Drive.upload(fid, meta, new Blob([JSON.stringify(j)], { type: 'application/json' }));
  Drive.conf.files[b.id] = r.id; Drive.conf.sync[b.id] = { ver: r.version, base: upd }; Drive.save();
  await Store.put(serial(b)); setSaved('Saved to Google Drive');
}
/* Save to Drive. First look at Drive's copy: if another device changed it since we last agreed,
   merge before sending, so nothing the other device did is overwritten. */
async function drivePush(b) {
  if (Drive.on() && !Drive.live() && Drive.refresh) await Drive.viaRefresh().catch(() => {});
  if (!Drive.on() || !Drive.live()) throw { auth: true };
  const fid = Drive.conf.files[b.id];
  if (fid) {
    let meta = null;
    try { meta = await Drive.json(`${DAPI}/files/${encodeURIComponent(fid)}?fields=id,version,trashed,appProperties`); }
    catch (e) { if (!(e && e.status === 404)) throw e; }
    if (!meta || meta.trashed) { delete Drive.conf.files[b.id]; delete Drive.conf.sync[b.id]; }
    else {
      const st = Drive.conf.sync[b.id];
      if (!st || st.ver !== meta.version) { await pullMerge(b.id, meta); return; }
      if (st.base === b.updated) return;   // nothing new since the last upload
    }
  }
  await uploadBoard(b);
}
/* Drive's copy of a board has changed (or we have never compared). Download it, merge it card by card
   with ours, keep the result on this device, and send it back if Drive is missing something of ours. */
async function pullMerge(id, f) {
  const remoteUpd = +((f.appProperties || {}).updated) || 0;
  const raw = await (await Drive.req(`${DAPI}/files/${encodeURIComponent(f.id)}?alt=media`)).json();
  const remote = BB.clean(raw, { id, updated: remoteUpd });
  const stored = await Store.get(id).catch(() => null);
  // Nothing is awaited between here and applying the merge, so nothing typed meanwhile can slip through.
  const isOpen = id === board.id;
  if (isOpen) stampNow();
  const mine = isOpen ? BB.clean(serial(board), { id }) : stored ? BB.clean(stored, { id }) : null;
  if (!mine) {   // a board this device has never seen
    await Store.put(serial(remote));
    const e = { id, title: remote.title, updated: remote.updated }, i = boards.findIndex(x => x.id === id); if (i >= 0) boards[i] = e; else boards.push(e);
    Drive.conf.sync[id] = { ver: f.version, base: remote.updated }; Drive.save(); return;
  }
  const st = Drive.conf.sync[id], m = BB.merge(mine, remote, st ? st.base : Math.min(mine.updated, remote.updated), Date.now());
  if (m.localChanged) {
    if (isOpen) applyMerged(m.board);
    else { await Store.put(serial(m.board)); const e = { id, title: m.board.title, updated: m.board.updated }, i = boards.findIndex(x => x.id === id); if (i >= 0) boards[i] = e; else boards.push(e); }
  }
  if (m.localAhead) await uploadBoard(isOpen ? board : m.board);
  else { Drive.conf.sync[id] = { ver: f.version, base: m.board.updated }; Drive.save(); }
  if (isOpen && m.localChanged) {
    if (m.conflicts) toast(`${m.conflicts} card${m.conflicts > 1 ? 's were' : ' was'} changed on two devices at once. The older wording is kept beside it as a “Conflict copy”.`);
    else setSaved('Updated from another device');
  }
}
/* Put a merged board into the open board in place, so the view, selection and any open sheet stay where they are. */
function applyMerged(src) {
  const old = board.nodes;
  for (const n of Object.values(src.nodes)) { const o = old[n.id]; if (o) { const v = BB.sigOf(o) !== BB.sigOf(n) ? (o._v || 0) + 1 : o._v; if (v !== undefined) n._v = v; } }
  Object.assign(board, { nodes: src.nodes, links: src.links, assets: src.assets, title: src.title, dead: src.dead, ldead: src.ldead, lu: src.lu, tu: src.tu, updated: src.updated });
  sigs = BB.snap(board);
  if (sel && !board.nodes[sel]) sel = null;
  if (linkFrom && !board.nodes[linkFrom]) endLink();
  if (comp && comp.parent && !board.nodes[comp.parent]) closeSheet();
  if (document.activeElement !== $('#title')) $('#title').value = board.title;
  render(); saveNow(); renderBoards();
}
/* Boards deleted here have their Drive file moved to the Drive bin. If the sign-in had lapsed at that moment, the file waits in a queue. */
async function driveTrashPending() {
  for (const fid of [...(Drive.conf.trash || [])]) {
    try { await Drive.req(`${DAPI}/files/${encodeURIComponent(fid)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); }
    catch (e) { if (e && (e.auth || e.status !== 404)) { if (e && e.auth) throw e; continue; } }
    Drive.conf.trash = Drive.conf.trash.filter(x => x !== fid); Drive.save();
  }
}
/* Look at everything in the Drive folder: merge whatever changed, upload boards Drive has never seen. */
async function driveSync() {
  await driveTrashPending();
  const waiting = new Set(Drive.conf.trash || []), files = (await Drive.list()).filter(f => !waiting.has(f.id)), seen = new Set();
  for (const f of files) {
    const id = (f.appProperties || {}).bb; if (!BB.okId(id)) continue;
    seen.add(id); Drive.conf.files[id] = f.id;
    const st = Drive.conf.sync[id];
    if (!st || st.ver !== f.version) { await pullMerge(id, f); continue; }
    // Drive is unchanged since we last looked. If this device has edits that never got sent (it was offline), send them now.
    if (id === board.id) stampNow();
    const lb = id === board.id ? board : boards.find(x => x.id === id);
    if (lb && lb.updated > st.base) { const r = id === board.id ? board : await Store.get(id).then(x => x && BB.clean(x)); if (r && r.updated > st.base) await uploadBoard(r); }
  }
  Drive.save();
  // Boards Drive has never seen are uploaded. A board that WAS on Drive and is now gone was deleted on another device:
  // it is left here untouched, not re-uploaded, so a deletion is never undone behind your back.
  for (const lb of boards) if (!seen.has(lb.id) && !Drive.conf.sync[lb.id]) { const r = lb.id === board.id ? board : await Store.get(lb.id).then(x => x && BB.clean(x)); if (r) { delete Drive.conf.files[lb.id]; await uploadBoard(r); } }
  if (board.updated && !seen.has(board.id) && !Drive.conf.sync[board.id] && !boards.some(x => x.id === board.id)) { delete Drive.conf.files[board.id]; await uploadBoard(board); }
  await connSetupSync().catch(() => {});                                       // the connector address follows you between devices
  boards.sort((a, c) => c.updated - a.updated); renderBoards(); if (!saveT) setSaved('Saved to Google Drive');
}
/* The background check: about once a minute while the page is visible and online, and the moment you come back to it. */
let renewing = false, renewT = 0, renewFails = 0;
/* Google's quiet renewal flashes a small window for a second or two, so it is rationed: at most once per 5 minutes, and after a failure the wait doubles (10, 20, 40, 60 minutes). A tap never retries inside that wait. */
const renewOk = () => Drive.refresh ? Date.now() - renewT > 20000 : Date.now() - renewT > Math.min(60, 5 * 2 ** renewFails) * 60000;   // with the long-lived key there is no window, so no rationing
const needRenew = () => !Drive.live() || (!!Drive.refresh && Drive.near());
/* Once per session, and only on a device that has not done the one-time sign-in yet. */
let askedGoogle = false;
function askGoogle() { if (askedGoogle) return; askedGoogle = true; banner('Sign in to Google Drive once, and it will never ask again.', 'Sign in', () => { hide('#banner'); driveConnect(); }); setTimeout(() => { if ($('#bannerB').textContent === 'Sign in') hide('#banner'); }, 40000); }
async function driveRenew() {
  if (renewing || !Drive.on() || !Drive.conf.signed) return false;
  renewing = true; renewT = Date.now();
  try { await Drive.silent(); renewFails = 0; } catch (e) { if (e && e.needSignIn) { setSaved('On this device · sign in to Drive once to sync'); askGoogle(); } else if (!(e && e.net)) renewFails = Math.min(renewFails + 1, 4); }
  renewing = false; return Drive.live();
}
function driveTick() {
  if (!Drive.on() || document.hidden || navigator.onLine === false || driveBusy) return;
  if (needRenew() && renewOk())       // the sign-in lasts about an hour; with the long-lived key it is renewed just before it runs out, otherwise only once it has
    driveRenew().then(ok => { if (ok) driveTick(); else if (!Drive.live()) setSaved('On this device · Drive syncs on your next tap'); });
  if (!Drive.live()) return;
  if (drag && drag.moved) return;                                              // never in the middle of a drag
  driveBusy = true; driveChain = driveChain.then(driveSync).catch(driveErr).finally(() => { driveBusy = false; });
}
setInterval(driveTick, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) driveTick(); });
addEventListener('online', driveTick);
/* Browsers only allow the quiet renewal from a tap, so any tap on the page while the sign-in is stale or nearly out renews it, with nothing shown. */
addEventListener('pointerdown', () => { if (Drive.on() && Drive.conf.signed && !renewing && needRenew() && renewOk()) driveRenew().then(ok => { if (ok) { driveNagged = false; driveTick(); } }); }, true);
async function driveConnect() {
  if (!Drive.conf.client) { openDrive(); return; }
  try { setSaved('Connecting to Google Drive…'); await Drive.auth(); await Drive.folder(); driveChain = driveChain.then(driveSync).catch(driveErr); await driveChain; driveNagged = false; if ($('#ds').classList.contains('open')) openDrive(); }
  catch (e) { setSaved('On this device'); toast(e && e.auth === undefined && e.type === 'popup_closed' ? 'Google sign-in was closed.' : 'Could not connect to Google Drive. Check the client ID and this page\'s address in Google Cloud.'); }
}
function openDrive() {
  Drive.checkReady();
  loadScript('https://accounts.google.com/gsi/client').catch(() => {});
  $('#dClient').value = Drive.conf.client || '';
  $('#dStatus').innerHTML = Drive.on() ? `Syncing to the <b>${esc(Drive.conf.folderName || 'Branch Board')}</b> folder in your Drive${Drive.live() ? '' : ' (tap Connect to sign in again)'}. You can move that folder anywhere, such as into Readables; syncing follows it.` : 'Not connected. Boards are saved on this device only.';
  $('#dOff').hidden = !Drive.on(); openSheet('#ds');
}
$('#driveB').addEventListener('click', () => { closePanels(); openDrive(); });
$('#dGo').addEventListener('click', () => { const c = $('#dClient').value.trim(); if (!/\.apps\.googleusercontent\.com$/.test(c)) { toast('That doesn\'t look like a Google OAuth client ID.'); return; } if (c !== Drive.conf.client) { Drive.conf = { client: c, folder: '', folderName: '', files: {}, sync: {} }; Drive.token = null; } Drive.save(); driveConnect(); });
$('#dOff').addEventListener('click', () => { LS.set('bb2:dtok', null); LS.set('bb2:drt', null); Drive.refresh = ''; Drive.conf = { client: Drive.conf.client, folder: '', folderName: '', files: {}, sync: {} }; Drive.token = null; Drive.save(); for (const b of Object.values(board.assets)) delete b.drive; openDrive(); setSaved('Saved on this device'); toast('Drive disconnected. Your Drive files stay where they are.'); });

/* ---------- flash, overlay, dialog ---------- */
function hide(s) { const el = $(s); el.classList.remove('open'); if (s === '#dlg' || s === '#ov') el.hidden = true; }
function banner(t, btn, fn) { $('#bannerT').textContent = t; $('#bannerB').textContent = btn; $('#bannerB').onclick = fn; $('#banner').classList.add('open'); }
let toastT = 0;
function toast(t, btn, fn) { $('#toastT').textContent = t; const b = $('#toastB'); b.hidden = !btn; b.textContent = btn || ''; b.onclick = () => { hide('#toast'); fn && fn(); }; $('#toast').classList.add('open'); clearTimeout(toastT); toastT = setTimeout(() => hide('#toast'), 7000); }
function notice(t) { const n = $('#notice'); n.textContent = t; n.hidden = false; n.title = 'Tap to dismiss'; clearTimeout(notice.t); notice.t = setTimeout(() => { n.hidden = true; }, 12000); }
$('#notice').addEventListener('click', () => { $('#notice').hidden = true; });
function overlay(html, fill) { $('#ovC').innerHTML = html; fill && fill($('#ovC')); $('#ov').hidden = false; }
$('#ovX').addEventListener('click', () => { $('#ovC').innerHTML = ''; hide('#ov'); });
function dialog(h, p, val, ok, okText) { $('#dlgH').textContent = h; $('#dlgP').textContent = p; $('#dlgT').value = val; $('#dlgOk').textContent = okText || 'OK'; $('#dlgOk').onclick = ok; $('#dlg').hidden = false; setTimeout(() => { $('#dlgT').focus(); if (val) $('#dlgT').select(); }, 30); }
$('#dlgX').addEventListener('click', () => hide('#dlg'));

/* ---------- boards ---------- */
function show(b) {
  board = b; sigs = BB.snap(b); sel = null; linkFrom = null; comp = null; hide('#banner'); closeSheet(); closeHome();
  for (const [, el] of els) { ro.unobserve(el); el.remove(); } els.clear(); longs.clear(); opened.clear(); Lin.els.clear(); linCols.replaceChildren();
  if (Lin.on && Lin.f[b.id] && b.nodes[Lin.f[b.id]]) sel = Lin.f[b.id];
  $('#title').value = board.title; applyView(); render(); renderBoards(); if (Lin.on) linScroll();
  if (!Object.keys(board.nodes).length) openComposer(null);
}
async function openBoard(id) {
  if (saveT) saveNow(); await chain;
  const r = await Store.get(id); if (!r) { toast('That board could not be opened.'); return; }
  show(BB.clean(r)); LS.set('bb2:last', id); closePanels();
}
/* The boards home screen: a grid of boards, each with a small map of its branches. Pins and colours are kept on this device. */
const PINS = () => LS.get('bb2:pins') || [], COLS = () => LS.get('bb2:cols') || {}, TAGS = ['', '--y', '--p', '--g', '--b'];
let sums = new Map(), homeQ = '', homeConfirm = null;
function summarize(b) {
  const nodes = Object.values(b.nodes || {}), pts = [], txt = [b.title || ''];
  let q = 0, n = 0;
  for (const x of nodes) {
    if (x.t === 'q') q++; else n++;
    if (pts.length < 150) pts.push({ id: x.id, p: x.p, t: x.t, c: x.c | 0, x: +x.x || 0, y: +x.y || 0 });
    txt.push(x.t === 'card' ? (x.title || '') + ' ' + (x.kind === 'text' || x.kind === 'code' || x.kind === 'math' || x.kind === 'table' ? (x.content || '').slice(0, 600) : '') : (x.text || ''));
  }
  return { id: b.id, title: b.title || 'Untitled board', updated: b.updated || 0, q, n, pts, text: txt.join(' ').slice(0, 20000).toLowerCase() };
}
function thumb(s) {
  if (!s.pts.length) return '<div class="hempty">Empty board</div>';
  const W = 300, H = 90, pm = new Map(s.pts.map(p => [p.id, p]));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + W); y1 = Math.max(y1, p.y + H); }
  const m = 40, vw = Math.max(x1 - x0 + 2 * m, 600), vh = Math.max(y1 - y0 + 2 * m, 360), ox = x0 - m - (vw - (x1 - x0 + 2 * m)) / 2, oy = y0 - m - (vh - (y1 - y0 + 2 * m)) / 2;
  const line = s.pts.filter(p => p.p && pm.has(p.p)).map(p => { const a = pm.get(p.p); return `<line x1="${a.x + W / 2}" y1="${a.y + H / 2}" x2="${p.x + W / 2}" y2="${p.y + H / 2}"/>`; }).join('');
  const box = s.pts.map(p => `<rect class="${p.t === 'q' ? 'tq' : p.t === 't' ? 'tt' : 'tc' + (p.c % 4)}" x="${p.x}" y="${p.y}" width="${W}" height="${H}" rx="18"/>`).join('');
  return `<svg viewBox="${ox} ${oy} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><g class="tl">${line}</g>${box}</svg>`;
}
async function loadSums() {
  const all = Store.db ? await Store.tx('boards', 'readonly', s => s.getAll()).catch(() => []) : [...Store.mem.boards.values()];
  sums = new Map(all.map(b => [b.id, summarize(b)]));
  sums.set(board.id, summarize(board));                      // the open board, as it is right now
}
function renderHome() {
  const pins = new Set(PINS()), cols = COLS(), q = homeQ.trim().toLowerCase();
  const list = [...sums.values()].filter(s => !q || s.text.includes(q)).sort((a, b) => (pins.has(b.id) - pins.has(a.id)) || b.updated - a.updated);
  const card = s => {
    const tag = TAGS[cols[s.id] | 0], d = s.updated ? new Date(s.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'new';
    const foot = homeConfirm === s.id ? '<span class="hask">Delete this board and its files?</span><button class="mini danger" data-yes>Delete</button><button class="mini" data-no>Keep</button>'
      : `<button class="mini" data-pin aria-pressed="${pins.has(s.id)}">${pins.has(s.id) ? 'Unpin' : 'Pin'}</button><button class="mini" data-col>Colour</button><button class="mini" data-del>Delete</button>`;
    return `<article class="hcard${s.id === board.id ? ' cur' : ''}" data-id="${esc(s.id)}"${tag ? ` style="--tag:var(${tag})"` : ''}>
      <button class="hopen" data-open aria-label="Open ${esc(s.title)}"><div class="hthumb">${thumb(s)}${pins.has(s.id) ? '<span class="hbadge">Pinned</span>' : ''}${s.id === board.id ? '<span class="hbadge now">Open now</span>' : ''}</div>
      <div class="htitle">${esc(s.title)}</div><div class="hmeta">${s.q} ${s.q === 1 ? 'question' : 'questions'} · ${s.n} ${s.n === 1 ? 'note' : 'notes'} · ${esc(d)}</div></button>
      <div class="hfoot">${foot}</div></article>`;
  };
  $('#hgrid').innerHTML = `<button class="hnew" id="hnew"><span>+</span>New board</button>` + list.map(card).join('') + (q && !list.length ? `<p class="hnone">No boards match “${esc(homeQ.trim())}”.</p>` : '');
}
function renderBoards() { if (!$('#home').hidden) loadSums().then(renderHome); }
async function openHome() {
  if (saveT) saveNow(); await chain;                         // so this board's own picture is up to date
  closePanels(); closeSheet(); homeQ = ''; $('#hq').value = ''; homeConfirm = null;
  await loadSums(); renderHome(); $('#home').hidden = false;
}
function closeHome() { homeConfirm = null; $('#home').hidden = true; }
$('#hq').addEventListener('input', e => { homeQ = e.target.value; renderHome(); });
$('#hback').addEventListener('click', closeHome);
$('#hgrid').addEventListener('click', e => {
  if (e.target.closest('#hnew')) { if (saveT) saveNow(); show(BB.newBoard()); return; }
  const r = e.target.closest('.hcard'); if (!r) return; const id = r.dataset.id;
  if (e.target.closest('[data-open]')) { if (id !== board.id) openBoard(id); else closeHome(); }
  else if (e.target.closest('[data-pin]')) { const p = PINS(); LS.set('bb2:pins', p.includes(id) ? p.filter(x => x !== id) : [...p, id]); renderHome(); }
  else if (e.target.closest('[data-col]')) { const c = COLS(); c[id] = ((c[id] | 0) + 1) % TAGS.length; LS.set('bb2:cols', c); renderHome(); }
  else if (e.target.closest('[data-del]')) { homeConfirm = id; renderHome(); }
  else if (e.target.closest('[data-no]')) { homeConfirm = null; renderHome(); }
  else if (e.target.closest('[data-yes]')) { homeConfirm = null; deleteBoard(id); }
});
async function deleteBoard(id) {
  const r = id === board.id ? serial(board) : await Store.get(id), onHome = !$('#home').hidden;
  boards = boards.filter(b => b.id !== id); sums.delete(id); LS.set('bb2:pins', PINS().filter(x => x !== id)); { const c = COLS(); delete c[id]; LS.set('bb2:cols', c); }
  if (r) await Store.delAssets(Object.keys(r.assets || {}));
  const fid = Drive.conf.files[id];
  if (fid) { Drive.conf.trash = [...(Drive.conf.trash || []), fid]; delete Drive.conf.files[id]; delete Drive.conf.sync[id]; Drive.save(); if (Drive.live()) driveChain = driveChain.then(driveTrashPending).catch(() => {}); }
  await Store.del(id);
  if (id === board.id) { clearTimeout(saveT); saveT = 0; if (boards[0]) await openBoard(boards[0].id); else show(BB.newBoard()); }
  if (onHome) await openHome(); toast('Board deleted');
}
function closePanels() { $('#moreP').classList.remove('open'); }
$('#boardsB').addEventListener('click', openHome);
$('#moreB').addEventListener('click', () => { const o = $('#moreP').classList.contains('open'); closePanels(); if (!o) $('#moreP').classList.add('open'); });
$('#title').addEventListener('input', e => { board.title = e.target.value.slice(0, 80) || 'Untitled board'; saveSoon(); });
$('#tidyB').addEventListener('click', () => { render(); BB.tidy(board, hh, O); render(); fit(); });
$('#fitB').addEventListener('click', fit);
$('#newQ').addEventListener('click', () => openComposer(null));
$('#newT').addEventListener('click', () => openEdit('new-thought'));
$('#zIn').addEventListener('click', () => zoomAt(1.2, innerWidth / 2, innerHeight / 2));
$('#zOut').addEventListener('click', () => zoomAt(1 / 1.2, innerWidth / 2, innerHeight / 2));
$('#zl').addEventListener('click', () => zoomAt(1 / board.view.k, innerWidth / 2, innerHeight / 2));
$('#delCur').addEventListener('click', async () => { await openHome(); homeConfirm = board.id; renderHome(); });
const slug = s => (String(s || 'board').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board').slice(0, 50);
$('#exportB').addEventListener('click', async () => {
  closePanels(); if (!window.JSZip) { toast('Export needs the zip library, which did not load.'); return; }
  const zip = new JSZip(), j = BB.toJSON(board), used = new Set(Object.values(board.nodes).map(n => n.asset).filter(Boolean));
  j.assets = j.assets.filter(a => used.has(a.id));
  for (const a of j.assets) { const r = await getAsset(a.id); if (r) { a.path = `assets/${a.id}-${slug(a.name.replace(/\.[^.]+$/, ''))}${/\.[a-z0-9]{1,5}$/i.test(a.name) ? a.name.slice(a.name.lastIndexOf('.')).toLowerCase() : ''}`; zip.file(a.path, r.blob); } }
  zip.file('board.json', JSON.stringify(j, null, 1));
  saveFile(slug(board.title) + '.branchboard', await zip.generateAsync({ type: 'blob' }));
});
$('#importB').addEventListener('click', () => { closePanels(); $('#importF').click(); });
$('#importF').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    let raw, blobs = {};
    if (/\.json$/i.test(f.name) || f.type === 'application/json') raw = JSON.parse(await f.text());
    else { const zip = await JSZip.loadAsync(f), bj = zip.file('board.json'); if (!bj) throw 0; raw = JSON.parse(await bj.async('string')); for (const a of raw.assets || []) if (a && a.path && zip.file(a.path)) blobs[a.id] = await zip.file(a.path).async('blob'); }
    const b = BB.clean(raw, { newId: true, remapAssets: true, title: String((raw && raw.title) || 'Imported board').slice(0, 70) });
    for (const [oldId, newId] of Object.entries(b._amap)) { const m = b.assets[newId]; if (blobs[oldId]) await Store.putAsset({ ...m, blob: new Blob([blobs[oldId]], { type: m.mime }) }); else delete b.assets[newId]; }
    if (!Object.keys(b.nodes).length) { toast('No cards found in that file.'); return; }
    if (saveT) saveNow(); show(b); sigs = BB.snap(null); saveSoon(); setTimeout(fit, 60); toast('Board imported.');
  } catch (err) { toast('That file could not be read as a board.'); }
});
$('#copyB').addEventListener('click', () => { closePanels(); copyText(JSON.stringify(BB.toJSON(board), null, 1), 'Board copied as JSON'); });
let installEv = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; $('#installB').hidden = false; });
$('#installB').addEventListener('click', async () => { closePanels(); if (installEv) { installEv.prompt(); await installEv.userChoice.catch(() => {}); installEv = null; $('#installB').hidden = true; } });
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!$('#dlg').hidden) hide('#dlg'); else if (!$('#ov').hidden) $('#ovX').click(); else if (!$('#home').hidden) closeHome(); else if (linkFrom) endLink(); else if (document.querySelector('.sheet.open')) closeSheet(); else closePanels(); });
addEventListener('pagehide', () => { if (saveT) saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) saveNow(); });

/* ---------- Columns view (like Lineage in Obsidian) ---------- */
/* A second way to look at the same board. The first column holds the starting points (cards with nothing above them). Tap one and the
   next column shows what sits directly under it; tap again to go further. The selected card (sel) is the one you are on, so Ask, Link, Edit
   and the highlight-to-branch button work as on the canvas. Nothing is stored in the board: the view is only a setting on this device. */
const linKids = id => id ? BB.children(board, id) : Object.values(board.nodes).filter(n => !n.p || !board.nodes[n.p]).sort((a, b) => a.y - b.y || a.x - b.x);
const linChain = () => sel && board.nodes[sel] ? BB.pathOf(board, sel).map(n => n.id) : [];
function linDecor(el, n) {
  let d = el.querySelector('.lx'); if (!d) { d = document.createElement('div'); d.className = 'lx'; el.appendChild(d); }
  const nk = BB.children(board, n.id).length;
  const lk = board.links.filter(([a, b]) => a === n.id || b === n.id).map(([a, b]) => board.nodes[a === n.id ? b : a]).filter(Boolean);
  const h = (nk ? `<button class="lgo" data-act="open" aria-label="Open the ${nk} below">${nk} ›</button>` : '') + lk.map(m => `<button class="llk" data-act="goto" data-to="${esc(m.id)}" title="Linked card">↔ ${esc(trim(label(m), 26))}</button>`).join('');
  if (d._h !== h) { d.innerHTML = h; d._h = h; } d.hidden = !h;
}
function renderLin() {
  const chain = linChain(), onPath = new Set(chain), levels = [{ pid: null, items: linKids(null) }], fresh = [];
  for (const id of chain) { const k = BB.children(board, id); if (k.length) levels.push({ pid: id, items: k }); }
  while (linCols.children.length > levels.length) linCols.lastElementChild.remove();
  levels.forEach((lv, i) => {
    let col = linCols.children[i];
    if (!col) { col = document.createElement('div'); col.className = 'lincol'; col.innerHTML = '<div class="lcolh"></div>'; linCols.appendChild(col); }
    const pn = lv.pid && board.nodes[lv.pid], head = col.firstElementChild, keep = col.scrollTop, same = col._pid === lv.pid;
    head.textContent = (pn ? 'Under: ' + trim(label(pn), 30) : 'Start') + ' · ' + lv.items.length; col._pid = lv.pid;
    const list = lv.items.map(n => {
      let el = Lin.els.get(n.id);
      if (!el || el._v !== n._v) { el = build(n); Lin.els.set(n.id, el); fresh.push([el, n]); }
      el.className = nodeClass(n) + (onPath.has(n.id) ? ' lpath' : '') + (n.id === sel ? ' lfocus' : '');
      linDecor(el, n); return el;
    });
    col.replaceChildren(head, ...list); col.scrollTop = same ? keep : 0;
  });
  for (const id of [...Lin.els.keys()]) if (!board.nodes[id]) Lin.els.delete(id);
  for (const [el, n] of fresh) hydrate(el, n);
  const crumbs = [['', 'Start', !chain.length], ...chain.map((id, i) => [id, trim(label(board.nodes[id]), 22), i === chain.length - 1])], out = [];
  crumbs.forEach(([id, t, cur], i) => {
    if (i) { const s = document.createElement('span'); s.className = 'sep'; s.textContent = '›'; s.setAttribute('aria-hidden', 'true'); out.push(s); }
    const b = document.createElement('button'); b.className = 'crumb' + (cur ? ' cur' : ''); b.dataset.id = id; b.textContent = t; out.push(b);
  });
  linPath.replaceChildren(...out);
  $('#linEmpty').hidden = levels[0].items.length > 0;
}
/* Bring the card you are on into view in each column, and the column of what lies under it into view sideways (one column at a time on a phone). */
function linScroll() {
  requestAnimationFrame(() => {
    if (!Lin.on) return;
    const chain = linChain();
    chain.forEach((id, i) => {
      const c = linCols.children[i], el = Lin.els.get(id); if (!c || !el) return;
      const r = el.getBoundingClientRect(), cr = c.getBoundingClientRect();
      if (r.top < cr.top + 44 || r.bottom > cr.bottom) c.scrollTop += r.top - cr.top - 48;
    });
    const t = Math.min(linCols.children.length - 1, chain.length), col = linCols.children[t]; if (!col) return;
    const l = col.offsetLeft, w = col.offsetWidth, v = linCols.clientWidth;
    if (innerWidth < 700) linCols.scrollTo({ left: Math.max(0, l - 14), behavior: 'smooth' });
    else if (l < linCols.scrollLeft) linCols.scrollTo({ left: Math.max(0, l - 14), behavior: 'smooth' });
    else if (l + w > linCols.scrollLeft + v) linCols.scrollTo({ left: l + w - v + 14, behavior: 'smooth' });
  });
}
function linGo(id) {
  sel = id && board.nodes[id] ? id : null;
  if (sel) Lin.f[board.id] = sel; else delete Lin.f[board.id]; LS.set('bb2:linf', Lin.f);
  render(); linScroll();
}
/* After cards are added (ensureVisible is called with the new ones), move to them, unless you have already gone somewhere else. */
function linAfterAdd(ids) {
  const first = ids.find(i => board.nodes[i]); if (!first) return;
  if (!sel || BB.pathOf(board, first).some(n => n.id === sel)) linGo(first);
}
function applyLin() {
  document.body.classList.toggle('lin', Lin.on); linEl.hidden = !Lin.on;
  const b = $('#viewB'); b.setAttribute('aria-pressed', String(Lin.on)); b.setAttribute('aria-label', Lin.on ? 'Back to the canvas' : 'Columns view'); b.title = Lin.on ? 'Back to the canvas' : 'Columns view';
  $('#linState').textContent = Lin.on ? 'On' : 'Off';
}
function setLin(on) {
  closePanels(); Lin.on = on; LS.set('bb2:lin', on); applyLin();
  if (on) { if (!sel && Lin.f[board.id] && board.nodes[Lin.f[board.id]]) sel = Lin.f[board.id]; render(); linScroll(); }
  else { linCols.replaceChildren(); Lin.els.clear(); if (sel && board.nodes[sel]) ensureVisible([sel]); }
}
$('#viewB').addEventListener('click', () => setLin(!Lin.on));
$('#linRow').addEventListener('click', () => setLin(!Lin.on));
linPath.addEventListener('click', e => { const b = e.target.closest('.crumb'); if (b) linGo(b.dataset.id || null); });
/* Tapping a card (not one of its buttons or text you are selecting) moves you to it. While linking, it links instead. */
linEl.addEventListener('click', e => {
  if (e.target.closest('button,a,input,textarea,select,summary,audio,video,th,img.media,.tbl')) return;
  if ((getSelection() || {}).isCollapsed === false) return;
  const el = e.target.closest('.node'); if (!el) return; const id = el.dataset.id;
  if (linkFrom) { if (id !== linkFrom) toggleLink(linkFrom, id); endLink(); return; }
  linGo(id);
});

/* ---------- Claude connector ---------- */
/* Off until it is switched on in More. When on, this device (1) collects the chats and passages Claude has sent to the connector and
   merges them into boards, and (2) leaves a plain-text copy of each board there so Claude can read it back. No images or files go there. */
const Conn = {
  conf: Object.assign({ url: '', secret: '', on: false }, LS.get('bb2:conn') || {}),
  up: LS.get('bb2:connUp') || {}, done: LS.get('bb2:connDone') || [], map: LS.get('bb2:connChats') || {},
  busy: false, err: '', last: 0, got: 0, waiting: 0,
  live() { return !!(this.conf.on && /^https:\/\//.test(this.conf.url) && this.conf.secret); },
  save() { LS.set('bb2:conn', this.conf); },
  keep() { LS.set('bb2:connUp', this.up); LS.set('bb2:connDone', this.done.slice(-300)); LS.set('bb2:connChats', this.map); },
  async call(path, method, body, conf) {
    const c = conf || this.conf, r = await fetch(c.url.replace(/\/+$/, '') + '/api/' + encodeURIComponent(c.secret) + path, { method: method || 'GET', headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error('connector ' + r.status), { status: r.status });
    return r.json();
  }
};
const connSlug = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
const estH = n => !n ? 100 : n.t === 'q' ? Math.min(260, 64 + 19 * Math.ceil(String(n.text || '').length / 30)) : Math.min(420, 70 + 17 * Math.min(18, Math.ceil(String(n.content || n.text || '').length / 34)));
function connFindBoard(ref) {
  ref = String(ref || '').trim().toLowerCase(); if (!ref) return null;
  let m = boards.filter(x => x.id === ref); if (!m.length) m = boards.filter(x => (x.title || '').toLowerCase() === ref);
  if (!m.length) m = boards.filter(x => (x.title || '').toLowerCase().includes(ref));
  return m.length === 1 ? m[0] : null;
}
/* Add chat turns under `tail` (a card or a question still waiting for its answer). Questions hang from the last card of the reply before them. */
function connAddTurns(b, it, tail, open) {
  const h = open ? hh : id => estH(b.nodes[id]);
  const place = (pid, ids) => { if (open) render(); BB.place(b, pid, ids, h, O); if (open) render(); };
  const sent = () => ({ app: 'Claude', level: '', model: '', effort: '', chat: String(it.chat || '').slice(0, 80) });
  let cur = b.nodes[tail] ? tail : null, lastQ = cur && b.nodes[cur].t === 'q' && b.nodes[cur].status === 'waiting' ? cur : null;
  for (const t of it.turns) {
    if (t.role === 'user') {
      const id = BB.rid(), tx = String(t.text);
      b.nodes[id] = { id, t: 'q', p: cur, x: 0, y: 0, text: tx.length > 4000 ? tx.slice(0, 3999) + '…' : tx, quote: '', status: 'waiting', mode: 'full', sent: sent() };
      place(cur, [id]); lastQ = cur = id;
    } else {
      let qid = lastQ;
      if (!qid) { qid = BB.rid(); b.nodes[qid] = { id: qid, t: 'q', p: cur, x: 0, y: 0, text: 'Claude (continued)', quote: '', status: 'answered', mode: 'full', sent: sent() }; place(cur, [qid]); }
      const q = b.nodes[qid]; q.status = 'answered'; if (open) bump(q);
      let specs = BB.split(t.text, { lexer }); if (!specs.length) specs = [{ kind: 'text', title: BB.titleOf(t.text), content: String(t.text).slice(0, 200000), lang: '', next: [] }];
      const ids = specs.slice(0, 60).map((s, i) => { const id = BB.rid(); b.nodes[id] = { id, t: 'card', p: qid, x: 0, y: 0, kind: s.kind, title: String(s.title || '').slice(0, 200), content: s.content || '', lang: s.lang || '', next: (s.next || []).slice(0, 4), c: i % 4 }; return id; });
      place(qid, ids); cur = ids[ids.length - 1]; lastQ = null;
    }
  }
  return cur;
}
/* Returns true when the item is on a board (so it can be acknowledged), false to leave it waiting. */
async function connApply(it) {
  const old = Date.now() - (it.at || 0) > 15 * 60e3;
  let ent = null, tail = '', isNew = false;
  const slug = connSlug(it.chat), info = it.kind === 'turns' ? (Conn.map[slug] || it.chatInfo) : null;
  if (it.kind === 'turns') {
    if (info && info.board) { ent = boards.find(x => x.id === info.board) || null; if (ent) tail = info.tail || ''; else if (!Conn.map[slug] && !old) return false; }   // its board may not have reached this device yet
    if (!ent) { tail = ''; ent = connFindBoard(it.board); }
  } else {
    ent = connFindBoard(it.board);
    if (!ent && it.under) { for (const x of boards) { const r = x.id === board.id ? board : await Store.get(x.id); if (r && r.nodes && r.nodes[it.under]) { ent = x; break; } } }
    if (!ent) ent = boards.find(x => x.title === 'From Claude') || null;
  }
  const open = !!ent && ent.id === board.id;
  let b = open ? board : ent ? BB.clean(await Store.get(ent.id)) : null;
  if (!b) { b = BB.newBoard(it.kind === 'turns' ? String(it.chat || 'Claude chat').slice(0, 80) : 'From Claude'); isNew = true; }
  const before = open ? null : BB.snap(isNew ? null : b);
  let newTail = tail;
  if (it.kind === 'turns') {
    const url = !tail ? BB.cleanUrl(it.link) : '';
    if (url) {
      const id = BB.rid(); b.nodes[id] = { id, t: 'card', p: null, x: 0, y: 0, kind: 'link', title: String(it.chat).slice(0, 200), content: url, lang: BB.appFromUrl(url) || 'Claude', next: [], c: 0 };
      if (open) render(); BB.place(b, null, [id], open ? hh : id2 => estH(b.nodes[id2]), O); if (open) render(); tail = id;
    }
    newTail = connAddTurns(b, it, tail, open);
  } else {
    const id = BB.rid(), parent = it.under && b.nodes[it.under] ? it.under : null, text = String(it.text);
    b.nodes[id] = { id, t: 'card', p: parent, x: 0, y: 0, kind: 'text', title: String(it.title || BB.titleOf(text)).slice(0, 200), content: text.slice(0, 200000), lang: 'passage', next: [], c: 1 };
    if (open) render(); BB.place(b, parent, [id], open ? hh : id2 => estH(b.nodes[id2]), O); if (open) render();
  }
  if (open) { saveSoon(); if (!Lin.on) ensureVisible(Object.keys(b.nodes).slice(-3)); }
  else {
    const now = Math.max(Date.now(), (b.updated || 0) + 1); if (BB.stamp(b, before, now)) b.updated = now;
    await Store.put(serial(b));
    const e = { id: b.id, title: b.title, updated: b.updated }, i = boards.findIndex(x => x.id === b.id); if (i >= 0) boards[i] = e; else boards.unshift(e);
    boards.sort((a, c) => c.updated - a.updated); renderBoards();
  }
  if (it.kind === 'turns') { Conn.map[slug] = { board: b.id, tail: newTail }; Conn.keep(); Conn.call('/chat', 'POST', { name: it.chat, board: b.id, tail: newTail }).catch(() => {}); }
  return true;
}
/* Leave a plain-text copy of each board that changed since the last copy, and remove copies of boards that are gone. */
const connSlim = b => ({ id: b.id, title: b.title, updated: b.updated, links: b.links, nodes: Object.values(b.nodes).map(n => { const o = { id: n.id, p: n.p, t: n.t, x: n.x, y: n.y }; if (n.t === 'card') { o.kind = n.kind; o.title = n.title; o.content = n.content; o.lang = n.lang; } else { o.text = n.text; if (n.t === 'q') { o.quote = n.quote; o.status = n.status; } } return o; }) });
async function connUpload() {
  let n = 0;
  for (const e of boards.slice()) {
    if (Conn.up[e.id] === e.updated || n >= 6) continue;
    const r = e.id === board.id ? board : await Store.get(e.id).then(x => x && BB.clean(x)); if (!r) continue;
    const body = JSON.stringify(connSlim(r)); n++;
    if (body.length < 11e6) await Conn.call('/board/' + e.id, 'PUT', body);
    Conn.up[e.id] = e.updated;
  }
  const have = new Set(boards.map(x => x.id));
  if (boards.length) for (const id of Object.keys(Conn.up)) if (!have.has(id)) { await Conn.call('/board/' + id, 'DELETE').catch(() => {}); delete Conn.up[id]; }
  Conn.keep();
}
async function connTick(force) {
  if (!Conn.live() || Conn.busy || (!force && (document.hidden || navigator.onLine === false))) return;
  Conn.busy = true;
  try {
    for (let round = 0; round < 5; round++) {
      const r = await Conn.call('/inbox?limit=20'), blocked = new Set(); let did = 0; Conn.waiting = 0;
      for (const it of r.items) {
        const slug = it.kind === 'turns' ? connSlug(it.chat) : '';
        if (Conn.done.includes(it.seq)) { await Conn.call('/ack', 'POST', { seqs: [it.seq] }); continue; }
        if (slug && blocked.has(slug)) { Conn.waiting++; continue; }                  // keep each chat's turns in order
        let ok = false; try { ok = await connApply(it); } catch (e) { console.warn('connector item failed', e); }
        if (!ok) { if (slug) blocked.add(slug); Conn.waiting++; continue; }
        Conn.done.push(it.seq); Conn.keep(); await Conn.call('/ack', 'POST', { seqs: [it.seq] }); did++; Conn.got++;
      }
      if (!r.remaining || !did) break;
    }
    await connUpload(); Conn.err = ''; Conn.last = Date.now();
  } catch (e) { Conn.err = e && (e.status === 404 || e.status === 503) ? 'The address or secret is not right.' : 'Could not reach the connector.'; }
  finally { Conn.busy = false; if ($('#cs').classList.contains('open')) connStatus(); }
}
/* The connector address and secret travel with Google Drive, so a new device that is already signed in to Drive turns the connector on by itself.
   It sits in your own Branch Board folder (this app's files only). A device where you pressed Off keeps its own choice and is never switched back on. */
async function connSetupSync() {
  if (!Drive.live()) return;
  const q = encodeURIComponent(`'${Drive.conf.folder}' in parents and appProperties has { key='bbc' and value='1' } and trashed=false`);
  const f = ((await Drive.json(`${DAPI}/files?q=${q}&fields=files(id)&pageSize=1`)).files || [])[0];
  if (Conn.live() && (!f || Drive.conf.connSent !== Conn.conf.url + '|' + Conn.conf.secret)) {
    const meta = { name: 'claude-connector.json', appProperties: { bbc: '1' } }; if (!f) meta.parents = [Drive.conf.folder];
    await Drive.upload(f && f.id, meta, new Blob([JSON.stringify({ url: Conn.conf.url, secret: Conn.conf.secret })], { type: 'application/json' }));
    Drive.conf.connSent = Conn.conf.url + '|' + Conn.conf.secret; Drive.save();
  } else if (f && !Conn.conf.secret) {
    let j; try { j = JSON.parse(await (await Drive.blob(f.id)).text()); } catch (e) { return; }
    if (!j || !/^https:\/\//.test(j.url || '') || String(j.secret || '').length < 16) return;
    Conn.conf = { url: j.url, secret: j.secret, on: true }; Conn.save(); Drive.conf.connSent = j.url + '|' + j.secret; Drive.save(); connStatus(); connTick(true); toast('Claude connector turned on from your Drive.');
  }
}
function connStatus() {
  const t = !Conn.conf.on ? 'Off. Nothing is collected or sent while it is off.' : Conn.err ? Conn.err : `On. ${Conn.last ? 'Last checked ' + new Date(Conn.last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Checking…'}${Conn.got ? ` · ${Conn.got} item${Conn.got > 1 ? 's' : ''} added this session` : ''}${Conn.waiting ? ` · ${Conn.waiting} waiting for a board to sync` : ''}.`;
  $('#cStatus').textContent = t; $('#cOff').hidden = !Conn.conf.on;
}
function openConn() { $('#cUrl').value = Conn.conf.url || ''; $('#cSecret').value = Conn.conf.secret || ''; connStatus(); openSheet('#cs'); }
$('#connB').addEventListener('click', () => { closePanels(); openConn(); });
$('#cGo').addEventListener('click', async () => {
  let url = $('#cUrl').value.trim(), secret = $('#cSecret').value.trim();
  try { const u = new URL(/^[a-z]+:\/\//i.test(url) ? url : 'https://' + url), m = /^\/(?:mcp|api)\/([^/]+)/.exec(u.pathname); url = u.origin; if (m && !secret) secret = decodeURIComponent(m[1]); } catch (e) { toast('That doesn\'t look like a web address.'); return; }
  if (!/^https:\/\//.test(url) || secret.length < 16) { toast('Needs the https address and the secret (at least 16 characters).'); return; }
  $('#cGo').disabled = true;
  try { await Conn.call('/ping', 'GET', undefined, { url, secret }); }
  catch (e) { $('#cGo').disabled = false; toast(e && (e.status === 404 || e.status === 503) ? 'The connector said no: check the secret.' : 'Could not reach that address.'); return; }
  $('#cGo').disabled = false;
  if (url !== Conn.conf.url || secret !== Conn.conf.secret) Conn.up = {};
  Conn.conf = { url, secret, on: true }; Conn.save(); Conn.err = ''; $('#cUrl').value = url; $('#cSecret').value = secret; connStatus(); connTick(true); toast('Claude connector is on.');
});
$('#cOff').addEventListener('click', () => { Conn.conf.on = false; Conn.save(); connStatus(); toast('Claude connector is off.'); });
setInterval(() => connTick(), 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) connTick(); });
addEventListener('online', () => connTick());
setTimeout(() => connTick(), 4000);
/* First time on a device: offer Drive sync with one tap (Google's sign-in window needs a tap, so it cannot start by itself). Asked once per device. */
setTimeout(async () => {
  if (Drive.on() || LS.get('bb2:driveAsk') || !Drive.conf.client || navigator.onLine === false) return;
  await Drive.checkReady();                      // so the Connect tap can open Google's window straight away
  LS.set('bb2:driveAsk', 1);
  banner('Keep your boards in sync with Google Drive?', 'Connect', () => { hide('#banner'); driveConnect(); });
  setTimeout(() => { if ($('#bannerB').textContent === 'Connect') hide('#banner'); }, 30000);
}, 6000);

/* ---------- updates ---------- */
/* VERSION goes up with every release, together with the cache name in sw.js (bb-vN). */
const VERSION = 19;
let updateReady = false;
$('#hverT').textContent = 'Branch Board version ' + VERSION;
(function updates() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:' || window.self !== window.top) return;
  const hadSW = !!navigator.serviceWorker.controller;
  $('#updB').hidden = false; $('#verT').textContent = 'Version ' + VERSION; $('#hupd').hidden = false; $('#hupd').addEventListener('click', () => $('#updB').click());   // stays on the boards screen; the message shows over it
  const reloadNow = () => { if (saveT) saveNow(); setTimeout(() => location.reload(), 200); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {     // a newer version has just taken over: the page you see is still the old one
    if (!hadSW || updateReady) return; updateReady = true; $('#updT').textContent = 'Reload to use the new version'; toast('A new version is ready.', 'Reload', reloadNow);
  });
  $('#updB').addEventListener('click', async () => {
    if (updateReady) { reloadNow(); return; }
    closePanels(); toast('Checking for updates…');
    try {
      const reg = await navigator.serviceWorker.getRegistration(); if (!reg) throw 0;
      await reg.update();
      if (reg.installing || reg.waiting) toast('Downloading the new version…');
      else toast(`You have the latest version (${VERSION}).`);
    } catch (e) { toast(navigator.onLine === false ? 'You are offline, so updates cannot be checked.' : 'Could not check for updates. Try again in a moment.'); }
  });
})();


/* ---------- hooks for the bug reporter (bug.js) ---------- */
window.BBApp = {
  version: VERSION,
  state() {
    const ns = Object.values(board.nodes), kinds = {};
    for (const n of ns) { const k = n.t + (n.kind ? ':' + n.kind : ''); kinds[k] = (kinds[k] || 0) + 1; }
    let bytes = 0; try { bytes = JSON.stringify(serial(board)).length; } catch (e) {}
    const exp = Drive.token ? Math.round((Drive.exp - Date.now()) / 60000) : null;
    return {
      board: { id: board.id, title: board.title, nodes: ns.length, kinds, assets: Object.keys(board.assets || {}).length, jsonBytes: bytes, view: board.view, selected: document.querySelectorAll('.node.sel').length },
      boardsOnDevice: boards.length, homeOpen: !$('#home').hidden,
      open: [...document.querySelectorAll('.sheet.open, .panel.open, #ov:not([hidden]), #dlg:not([hidden])')].map(e => e.id),
      savedText: $('#saved').textContent, notice: $('#notice').hidden ? '' : $('#notice').textContent,
      toast: $('#toast').classList.contains('open') ? $('#toastT').textContent : '',
      render: { count: rStats.n, lastMs: +rStats.last.toFixed(1), maxMs: +rStats.max.toFixed(1), avgMs: rStats.n ? +(rStats.total / rStats.n).toFixed(1) : 0 },
      libs: { marked: !!window.marked, hljs: !!window.hljs, jszip: !!window.JSZip, katex: !!window.katex },
      updateReady, storeOk: Store.ok !== false,
      drive: { configured: Drive.on(), signedInBefore: !!Drive.conf.signed, tokenLive: Drive.live(), minutesLeft: exp, boardsSynced: Object.keys(Drive.conf.files || {}).length },
    };
  },
  node(id) { const n = board.nodes[id]; return n ? { t: n.t, kind: n.kind || '', text: String(n.text || n.title || n.content || '').slice(0, 120) } : null; },
  boardJSON() { return BB.toJSON(board); },
  driveReady() { return Drive.on(); },
  /* Put report files in Branch Board / Bug reports on Drive. [{name, blob}] -> names saved. */
  async sendToDrive(files) {
    await Drive.auth('');
    const make = async () => {
      if (Drive.conf.bugFolder) return Drive.conf.bugFolder;
      const q = encodeURIComponent(`mimeType='application/vnd.google-apps.folder' and name='Bug reports' and '${Drive.conf.folder}' in parents and trashed=false`);
      const f = (await Drive.json(`${DAPI}/files?q=${q}&fields=files(id)`)).files || [];
      const id = f[0] ? f[0].id : (await Drive.json(`${DAPI}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Bug reports', mimeType: 'application/vnd.google-apps.folder', parents: [Drive.conf.folder] }) })).id;
      Drive.conf.bugFolder = id; Drive.save(); return id;
    };
    let fid = await make();
    const done = [];
    for (const f of files) {
      try { await Drive.upload(null, { name: f.name, parents: [fid], appProperties: { bbbug: '1' } }, f.blob); }
      catch (e) { if (e && e.status === 404 && Drive.conf.bugFolder) { delete Drive.conf.bugFolder; Drive.save(); fid = await make(); await Drive.upload(null, { name: f.name, parents: [fid], appProperties: { bbbug: '1' } }, f.blob); } else throw e; }
      done.push(f.name);
    }
    return done;
  },
  toast,
};

/* ---------- start ---------- */
(async () => {
  const ok = await Store.open();
  if (!ok) notice('Saving is off in this view: boards last until you close the page. Export to keep one.');
  if (!window.marked) notice('Some libraries did not load, so replies show as plain text. Check your connection.');
  boards = await Store.list().catch(() => []);
  const last = LS.get('bb2:last'); let b = null;
  for (const id of [last, boards[0] && boards[0].id]) { if (b || !id) continue; const r = await Store.get(id).catch(() => null); if (r) b = BB.clean(r); }
  const sharing = ['title', 'text', 'url'].some(k => new URLSearchParams(location.search).has(k));
  applyLin(); show(b || BB.newBoard()); handleShare();
  if (boards.length >= 2 && !sharing) openHome();                 // like Keep: with several boards, open on the boards screen
  if (Drive.on()) {
    Drive.checkReady();
    if (!Drive.refresh) loadScript('https://accounts.google.com/gsi/client').catch(() => {});
    // No question at startup. If the sign-in is still good, sync now. If not, renew it quietly; if the browser needs a tap for that,
    // the first tap anywhere on the page does it (see the pointerdown handler), so you are never asked to "Connect" again.
    if (Drive.live()) driveTick();
    else { setSaved('On this device · syncing soon'); driveRenew().then(ok => { if (ok) driveTick(); }); }
  }
  try { if ('serviceWorker' in navigator && location.protocol === 'https:' && window.self === window.top) navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {}
})();
}
