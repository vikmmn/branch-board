/* Branch Board core (v2). No screen, no storage: the standalone app and a future
   Serendipity plugin both call these functions. Depends only on an optional
   Markdown lexer passed in by the shell (marked.lexer). */
(function (root) {
'use strict';
const BB = {};
const rid = () => Math.random().toString(36).slice(2, 10);
const okId = s => typeof s === 'string' && /^[a-z0-9]{4,24}$/.test(s);
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
const trimS = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };
const KINDS = ['text', 'table', 'code', 'math', 'diagram', 'data', 'app', 'image', 'audio', 'video', 'pdf', 'file', 'link'];
const LEVELS = ['fast', 'strong', 'strongest'], EFFORTS = ['low', 'medium', 'high'];
const LABEL = { text: 'Note', table: 'Table', code: 'Code', math: 'Equation', diagram: 'Diagram', data: 'Data', app: 'App', image: 'Image', audio: 'Audio', video: 'Video', pdf: 'PDF', file: 'File', link: 'Link' };
Object.assign(BB, { rid, okId, KINDS, LEVELS, EFFORTS, LABEL, trimS });

/* ---------- board model ---------- */
/* Sync bookkeeping, all additive so older readers just ignore it:
   node.u   when this card last changed (ms)
   dead     {cardId: ms}   cards deleted, so a deletion can travel between devices
   lu       {"a|b": ms}    when a dotted link was added
   ldead    {"a|b": ms}    when a dotted link was removed
   tu       when the board title last changed */
BB.newBoard = title => ({ id: rid(), title: title || 'Untitled board', nodes: {}, links: [], assets: {}, view: { x: 40, y: 120, k: 1 }, updated: 0, dead: {}, ldead: {}, lu: {}, tu: 0 });
const LINKKEY = /^[a-z0-9]{4,24}\|[a-z0-9]{4,24}$/;
const tsMap = (o, ok) => { const out = {}; if (o && typeof o === 'object') for (const k of Object.keys(o)) { const v = +o[k]; if (ok(k) && v > 0 && isFinite(v)) out[k] = v; } return out; };

/* Accepts v2 boards, v1 Branch Board JSON and stored copies; returns a safe board.
   opt: {id, title, updated, newId, remapAssets}. Old→new asset ids land on b._amap. */
BB.clean = function (raw, opt = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const b = BB.newBoard(str(opt.title || src.title || 'Untitled board', 80));
  if (okId(opt.id)) b.id = opt.id; else if (okId(src.id) && !opt.newId) b.id = src.id;
  b.updated = +opt.updated || +src.updated || 0;
  if (!opt.newId) { b.dead = tsMap(src.dead, okId); b.ldead = tsMap(src.ldead, k => LINKKEY.test(k)); b.lu = tsMap(src.lu, k => LINKKEY.test(k)); b.tu = +src.tu || 0; }
  const amap = {};
  const assets = Array.isArray(src.assets) ? src.assets : Object.values(src.assets || {});
  for (const a of assets) {
    if (!a || !okId(a.id)) continue;
    const id = opt.remapAssets ? rid() : a.id; amap[a.id] = id;
    b.assets[id] = { id, mime: str(a.mime, 120), name: str(a.name, 200) || 'file', size: +a.size || 0 };
    if (a.drive && !opt.remapAssets) b.assets[id].drive = str(a.drive, 120);
  }
  const list = Array.isArray(src.nodes) ? src.nodes : Object.values(src.nodes || {});
  const map = {};
  for (const n of list) if (n && typeof n.id === 'string') map[n.id] = okId(n.id) && !opt.newId ? n.id : rid();
  for (const n of list) {
    if (!n || !map[n.id]) continue;
    const id = map[n.id], base = { id, p: map[n.p] || null, x: +n.x || 0, y: +n.y || 0, u: +n.u || b.updated, ut: +n.ut || +n.u || b.updated };
    if (n.t === 't') { b.nodes[id] = { ...base, t: 't', text: str(n.text, 8000) }; continue; }
    if (n.t === 'q') {
      const s = n.sent && typeof n.sent === 'object' ? n.sent : {};
      b.nodes[id] = { ...base, t: 'q', text: str(n.text, 4000), quote: str(n.quote, 2000), status: n.status === 'waiting' ? 'waiting' : 'answered', mode: n.mode === 'followup' ? 'followup' : 'full',
        sent: { app: str(s.app, 40), level: LEVELS.includes(s.level) ? s.level : '', model: str(s.model, 60), effort: EFFORTS.includes(s.effort) ? s.effort : '', chat: str(s.chat, 80) } };
    } else {
      const c = { ...base, t: 'card', kind: KINDS.includes(n.kind) ? n.kind : 'text', title: str(n.title, 200), content: str(n.content != null ? n.content : n.text, 200000), lang: str(n.lang, 30),
        next: (Array.isArray(n.next) ? n.next : []).map(s => str(s, 240)).filter(Boolean).slice(0, 4), c: Math.abs(+n.c || 0) % 4 };
      if (n.asset && amap[n.asset]) c.asset = amap[n.asset];
      b.nodes[id] = c;
    }
  }
  b.links = (Array.isArray(src.links) ? src.links : []).map(l => Array.isArray(l) ? [map[l[0]], map[l[1]]] : null)
    .filter(l => l && l[0] && l[1] && l[0] !== l[1] && b.nodes[l[0]] && b.nodes[l[1]]);
  const v = src.view;
  if (v && isFinite(v.x) && isFinite(v.y) && isFinite(v.k) && +v.k > 0) b.view = { x: +v.x, y: +v.y, k: Math.min(2, Math.max(0.2, +v.k)) };
  Object.defineProperty(b, '_amap', { value: amap, enumerable: false });
  return b;
};

/* The portable file: branch-board/2. Cards also carry `text` so v1 boards can read them. */
BB.toJSON = b => ({
  format: 'branch-board/2', id: b.id, title: b.title, updated: b.updated,
  nodes: Object.values(b.nodes).map(n => { const o = { ...n }; delete o._v; if (o.t === 'card') o.text = o.content; return o; }),
  links: b.links, assets: Object.values(b.assets), view: b.view,
  dead: b.dead || {}, ldead: b.ldead || {}, lu: b.lu || {}, tu: b.tu || 0
});

/* ---------- sync: change stamps and card-by-card merge ---------- */
const hash = s => { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36); };
// A card's fingerprint ignores its change stamp and screen cache, and the order its fields were written in.
const canon = (k, v) => k === '_v' || k === 'u' || k === 'ut' ? undefined : (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((o, x) => (o[x] = v[x], o), {}) : v);
const sigOf = n => hash(JSON.stringify(n, canon));
const lk = (a, c) => a < c ? a + '|' + c : c + '|' + a;
const linkKeys = b => (b.links || []).map(([x, y]) => lk(x, y));
const DAY = 864e5;
// The words of a card (as opposed to where it sits): what two devices can genuinely disagree about.
const textKey = n => n.t === 'card' ? [n.kind, n.title, n.content, n.lang || ''].join('\u0001') : [n.text, n.quote || ''].join('\u0001');
const TEXTF = { card: ['kind', 'title', 'content', 'lang'], q: ['text', 'quote'], t: ['text'] };
Object.assign(BB, { sigOf, lk });

/* What the board looked like when it was last saved, so the next save can tell what changed. */
BB.snap = b => {
  const s = { n: {}, x: {}, l: {}, t: b ? b.title : '' };
  if (b) { for (const n of Object.values(b.nodes)) { s.n[n.id] = sigOf(n); s.x[n.id] = hash(textKey(n)); } for (const [x, y] of b.links) s.l[lk(x, y)] = 1; }
  return s;
};
/* Compare the board with its snapshot: stamp changed cards with `now`, record deletions.
   Updates both the board and the snapshot. Returns true if anything real changed. */
BB.stamp = function (b, prev, now) {
  let changed = false;
  b.dead = b.dead || {}; b.ldead = b.ldead || {}; b.lu = b.lu || {};
  for (const n of Object.values(b.nodes)) {
    const s = sigOf(n);
    if (prev.n[n.id] !== s) {
      n.u = now; prev.n[n.id] = s; delete b.dead[n.id]; changed = true;
      const x = hash(textKey(n)); if (prev.x[n.id] !== x) { n.ut = now; prev.x[n.id] = x; }
    }
  }
  for (const id of Object.keys(prev.n)) if (!b.nodes[id]) { b.dead[id] = now; delete prev.n[id]; delete prev.x[id]; changed = true; }
  const cur = {};
  for (const [x, y] of b.links) { const k = lk(x, y); cur[k] = 1; if (!prev.l[k]) { b.lu[k] = now; delete b.ldead[k]; changed = true; } }
  for (const k of Object.keys(prev.l)) if (!cur[k]) { b.ldead[k] = now; delete b.lu[k]; changed = true; }
  prev.l = cur;
  if (prev.t !== b.title) { b.tu = now; prev.t = b.title; changed = true; }
  return changed;
};
/* One short string that is the same for two boards exactly when they hold the same cards, links and deletions. */
BB.digest = b => {
  const p = [b.title, b.tu || 0];
  for (const id of Object.keys(b.nodes).sort()) p.push('n' + id + ':' + (b.nodes[id].u || 0) + ':' + (b.nodes[id].ut || 0) + ':' + sigOf(b.nodes[id]));
  p.push('l' + linkKeys(b).sort().join(','));
  for (const m of ['dead', 'ldead', 'lu']) p.push(m + Object.keys(b[m] || {}).sort().map(k => k + ':' + b[m][k]).join(','));
  return hash(p.join('\n'));
};
function conflictCopy(n, now) {
  const c = { ...n, id: rid(), u: now, x: (+n.x || 0) + 24, y: (+n.y || 0) + 24 };
  if (n.t === 'card') c.title = str('Conflict copy: ' + (n.title || LABEL[n.kind] || 'Note'), 200);
  else c.text = str('[Conflict copy] ' + n.text, n.t === 'q' ? 4000 : 8000);
  return c;
}
/* Merge two copies of one board, card by card.
   L is this device, R is what Drive holds, `base` is the board's `updated` as of the last time they agreed.
   - A card on both sides: the newer change wins. If BOTH sides changed its words since `base`, the newer
     stays and the older is kept next to it as a "Conflict copy".
   - A card on one side only: kept, unless the other side deleted it after that card last changed.
   - Dotted links work the same way (added or removed, newest action wins).
   Returns {board, conflicts, localAhead (Drive is missing something), localChanged (this device is missing something)}. */
BB.merge = function (L, R, base, now) {
  now = now || Date.now(); base = +base || 0;
  const Ld = L.dead || {}, Rd = R.dead || {}, nodes = {}, dead = {}; let conflicts = 0;
  const keep = t => now - t < 90 * DAY;
  const ids = new Set([...Object.keys(L.nodes), ...Object.keys(R.nodes), ...Object.keys(Ld), ...Object.keys(Rd)]);
  for (const id of ids) {
    const a = L.nodes[id], c = R.nodes[id], da = Ld[id] || 0, dc = Rd[id] || 0;
    if (a && c) {
      // Position and settings: the newer change wins. Words: the newer wording wins, tracked separately,
      // so one device moving a card never undoes the other device's edit of its text.
      const au = a.u || 0, cu = c.u || 0, aWins = au > cu || (au === cu && sigOf(a) >= sigOf(c)), win = aWins ? a : c;
      const at = a.ut || au, ct = c.ut || cu, aWords = at > ct || (at === ct && aWins), wWin = aWords ? a : c, wLose = aWords ? c : a;
      let node = win;
      if (textKey(a) !== textKey(c)) {
        if (wWin !== win) { node = { ...win }; for (const f of TEXTF[win.t] || []) node[f] = wWin[f]; }
        if (at > base && ct > base) { const cp = conflictCopy(wLose, now); nodes[cp.id] = cp; conflicts++; }
      }
      if (node === win) node = { ...win };
      node.ut = Math.max(at, ct);
      nodes[id] = node;
    } else if (a || c) {
      const n = a || c, t = a ? dc : da;
      if (t > (n.u || 0)) { if (keep(t)) dead[id] = t; } else nodes[id] = n;
    } else { const t = Math.max(da, dc); if (t && keep(t)) dead[id] = t; }
  }
  // A card whose parent is gone (deleted on the other device) becomes a top-level card instead of vanishing.
  for (const n of Object.values(nodes)) if (n.p && !nodes[n.p]) n.p = null;
  for (const n of Object.values(nodes)) { let x = n, g = 0; while (x && x.p && g++ < 600) x = nodes[x.p]; if (g >= 600) n.p = null; }
  // Links
  const Ll = new Set(linkKeys(L)), Rl = new Set(linkKeys(R)), Llu = L.lu || {}, Rlu = R.lu || {}, Lld = L.ldead || {}, Rld = R.ldead || {}, pair = {};
  for (const [x, y] of [...(R.links || []), ...(L.links || [])]) pair[lk(x, y)] = [x, y];
  const links = [], lu = {}, ldead = {};
  for (const k of new Set([...Ll, ...Rl, ...Object.keys(Lld), ...Object.keys(Rld)])) {
    const exp = Math.max(Ll.has(k) ? (Llu[k] || 0) : 0, Rl.has(k) ? (Rlu[k] || 0) : 0);   // stamps that really exist
    const addT = Math.max(exp, Ll.has(k) && !Llu[k] ? (L.updated || 1) : 0, Rl.has(k) && !Rlu[k] ? (R.updated || 1) : 0), remT = Math.max(Lld[k] || 0, Rld[k] || 0);
    if (addT > remT) { const [x, y] = pair[k] || k.split('|'); if (nodes[x] && nodes[y]) { links.push([x, y]); if (exp) lu[k] = exp; } }
    else if (remT && keep(remT)) ldead[k] = remT;
  }
  const assets = {};
  for (const id of new Set([...Object.keys(L.assets || {}), ...Object.keys(R.assets || {})])) {
    const a = (L.assets || {})[id], c = (R.assets || {})[id], d = (a && a.drive) || (c && c.drive);
    assets[id] = { ...(c || {}), ...(a || {}) }; if (d) assets[id].drive = d;
  }
  const ta = L.tu || 0, tc = R.tu || 0, out = BB.newBoard(tc > ta ? R.title : L.title);
  Object.assign(out, { id: L.id, nodes, links, assets, dead, ldead, lu, tu: Math.max(ta, tc), view: L.view, updated: Math.max(L.updated || 0, R.updated || 0, conflicts ? now : 0) });
  const dm = BB.digest(out);
  return { board: out, conflicts, localAhead: dm !== BB.digest(R), localChanged: dm !== BB.digest(L) };
};

/* ---------- tree helpers ---------- */
BB.children = (b, id) => Object.values(b.nodes).filter(n => n.p === id).sort((a, c) => a.y - c.y);
BB.pathOf = (b, id) => { const out = []; let n = b.nodes[id], g = 0; while (n && g++ < 500) { out.unshift(n); n = b.nodes[n.p]; } return out; };
BB.descendants = (b, id) => { const out = [id], all = Object.values(b.nodes); for (let i = 0; i < out.length; i++) for (const n of all) if (n.p === out[i] && !out.includes(n.id)) out.push(n.id); return out; };
BB.linkedOf = (b, ids) => { const s = new Set(ids), out = new Set(); for (const [a, c] of b.links) { if (s.has(a) && !s.has(c)) out.add(c); else if (s.has(c) && !s.has(a)) out.add(a); } return [...out].map(i => b.nodes[i]).filter(Boolean); };

/* ---------- layout (heights come from the shell) ---------- */
BB.place = function (b, pid, ids, h, o) {
  const { W, GX, GY } = o, others = Object.values(b.nodes).filter(n => !ids.includes(n.id));
  let x, y;
  if (pid && b.nodes[pid]) {
    const p = b.nodes[pid], sib = others.filter(n => n.p === pid); x = p.x + W + GX;
    y = sib.length ? Math.max(...sib.map(n => n.y + h(n.id))) + GY * 2 : p.y;
  } else if (!others.length) { x = 0; y = 0; }
  else { const roots = others.filter(n => !n.p || !b.nodes[n.p]); x = roots.length ? Math.min(...roots.map(n => n.x)) : 0; y = Math.max(...others.map(n => n.y + h(n.id))) + 80; }
  let cy = y; for (const id of ids) { const n = b.nodes[id]; n.x = x; n.y = cy; cy += h(id) + GY; }
  for (let g = 0; g < 400; g++) {
    const t0 = b.nodes[ids[0]].y, bot = cy - GY; let hit = null;
    for (const n of others) if (n.x < x + W + 20 && n.x + W + 20 > x && n.y < bot + GY && n.y + h(n.id) + GY > t0) { hit = n; break; }
    if (!hit) break; const s = hit.y + h(hit.id) + GY - t0; for (const id of ids) b.nodes[id].y += s; cy += s;
  }
};
BB.tidy = function (b, h, o) {
  const { W, GX, GY } = o, kids = {}, memo = {};
  for (const n of Object.values(b.nodes)) { const k = n.p && b.nodes[n.p] ? n.p : '_'; (kids[k] = kids[k] || []).push(n); }
  for (const k in kids) kids[k].sort((a, c) => a.y - c.y);
  const sum = ch => ch.reduce((t, c) => t + sub(c), 0) + Math.max(0, ch.length - 1) * GY;
  const sub = n => memo[n.id] != null ? memo[n.id] : (memo[n.id] = Math.max(h(n.id), sum(kids[n.id] || [])));
  const lay = (n, x, y0) => { const S = sub(n), ch = kids[n.id] || []; n.x = x; n.y = y0 + (S - h(n.id)) / 2; let y = y0 + (S - sum(ch)) / 2; for (const c of ch) { lay(c, x + W + GX, y); y += sub(c) + GY; } };
  const all = kids._ || [], free = all.filter(r => r.t === 't'), roots = all.filter(r => r.t !== 't');
  for (const r of free) lay(r, r.x, r.y - (sub(r) - h(r.id)) / 2); // thoughts stay where you put them
  if (!roots.length) return;
  let y = Math.min(...roots.map(r => r.y)); const x0 = Math.min(...roots.map(r => r.x));
  for (const r of roots) { lay(r, x0, y); y += sub(r) + GY * 3; }
};

/* ---------- splitter ---------- */
const plain = s => String(s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`~#>]+/g, '').replace(/\s+/g, ' ').trim();
const titleOf = c => {
  const b = /\*\*([^*\n]{2,80})\*\*/.exec(c) || /__([^_\n]{2,80})__/.exec(c);
  if (b) return plain(b[1]).replace(/[:.]$/, '');
  const w = plain(c).split(' ').filter(Boolean); return w.slice(0, 7).join(' ') + (w.length > 7 ? '…' : '');
};
function parseRow(r, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < r.length; i++) {
    const ch = r[i];
    if (q) { if (ch === '"') { if (r[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}
function csvToMd(t, sep) {
  const rows = String(t).trim().split(/\r?\n/).slice(0, 500).map(r => parseRow(r, sep));
  if (!rows.length || !rows[0].length) return '';
  const w = Math.max(...rows.map(r => r.length)), cell = s => String(s).replace(/\|/g, '\\|').trim();
  const line = r => '| ' + Array.from({ length: w }, (_, i) => cell(r[i] || '')).join(' | ') + ' |';
  return [line(rows[0]), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].join('\n');
}
function codeKind(lang, text) {
  const l = (lang || '').toLowerCase().trim().split(/\s/)[0], t = (text || '').trimStart();
  if (l === 'mermaid' || (!l && /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|journey|gitGraph)\b/.test(t))) return ['diagram', 'mermaid'];
  if (l === 'dot' || l === 'graphviz' || (!l && /^(strict\s+)?(di)?graph\s+[\w"]*\s*\{/.test(t))) return ['diagram', 'dot'];
  if (l === 'plantuml' || l === 'puml' || /^@startuml/.test(t)) return ['diagram', 'plantuml'];
  if (l === 'svg' || (/^(xml|html|)$/.test(l) && /^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(t))) return ['image', 'svg'];
  if (l === 'csv' || l === 'tsv') return ['table', l];
  if (['json', 'yaml', 'yml', 'xml', 'toml'].includes(l)) return ['data', l];
  if (['html', 'jsx', 'tsx', 'vue', 'svelte'].includes(l)) return ['app', l];
  if (['latex', 'tex', 'math', 'katex'].includes(l)) return ['math', 'latex'];
  return ['code', l];
}
const ARROW = /^\s*(?:→|->|=>|➜|➝)\s*(.+)$/;
function noteFormat(md) {
  const lines = md.split('\n');
  if (!lines.some(l => /^#{2,4}\s+\S/.test(l)) || !lines.some(l => ARROW.test(l))) return null;
  const cards = [], pre = []; let cur = null, fence = false;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const h = !fence && /^#{2,4}\s+(.+)$/.exec(l);
    if (h) { if (cur) cards.push(cur); cur = { kind: 'text', title: plain(h[1]), content: '', next: [] }; continue; }
    if (!cur) { pre.push(l); continue; }
    const a = !fence && ARROW.exec(l); if (a) { cur.next.push(plain(a[1])); continue; }
    cur.content += l + '\n';
  }
  if (cur) cards.push(cur);
  const out = cards.map(c => ({ ...c, content: c.content.trim() })).filter(c => c.content || c.title);
  const intro = pre.join('\n').trim(); if (intro) out.unshift({ kind: 'text', title: titleOf(intro), content: intro, next: [] });
  return out;
}
function fallbackLexer(md) { return md.split(/\n{2,}/).map(raw => ({ type: 'paragraph', raw: raw + '\n\n', text: raw })); }
function general(md, lexer) {
  const toks = lexer(md), out = []; let cur = null, ctx = '', used = false;
  const flush = () => { if (cur && cur.content.trim()) { cur.content = cur.content.trim(); if (!cur.title) cur.title = titleOf(cur.content); else if (ctx && cur.title.startsWith(ctx)) used = true; out.push(cur); } cur = null; };
  const add = raw => {
    if (!cur) cur = { kind: 'text', title: ctx ? ctx + (used ? ' (cont.)' : '') : '', content: '' };
    cur.content += raw; if (cur.content.length > (ctx ? 1800 : 650)) flush();
  };
  const atom = (kind, lang, content, title) => { flush(); out.push({ kind, lang, content, title: title || (ctx ? ctx + ' · ' : '') + LABEL[kind] + (kind === 'code' && lang ? ' · ' + lang : '') }); };
  for (const t of toks) {
    switch (t.type) {
      case 'heading': flush(); ctx = plain(t.text); used = false; cur = { kind: 'text', title: ctx, content: '' }; break;
      case 'code': { const [k, l] = codeKind(t.lang, t.text); atom(k, l, k === 'table' ? csvToMd(t.text, l === 'tsv' ? '\t' : ',') : t.text); break; }
      case 'table': atom('table', '', t.raw.trim(), 'Table: ' + (t.header || []).slice(0, 3).map(h => plain(h.text)).join(', ')); break;
      case 'hr': flush(); break;
      case 'space': if (cur) cur.content += '\n'; break;
      case 'list': {
        const items = t.items || [], bold = items.filter(i => /^\s*(\*\*|__)/.test(i.text)).length;
        if (items.length >= 3 && (bold >= items.length - 1 || (t.ordered && items.every(i => i.text.length > 70)))) {
          flush(); for (const i of items) { const tx = i.text.trim(); out.push({ kind: 'text', title: titleOf(tx), content: tx }); }
        } else add(t.raw);
        break;
      }
      case 'paragraph': { const m = /^\s*(?:\$\$([\s\S]+)\$\$|\\\[([\s\S]+)\\\])\s*$/.exec(t.raw); if (m) atom('math', 'latex', (m[1] || m[2]).trim()); else add(t.raw); break; }
      case 'html': if (/<svg[\s>]/i.test(t.raw)) atom('image', 'svg', t.raw.trim()); else add(t.raw); break;
      default: add(t.raw || '');
    }
  }
  flush(); return out;
}
/* Markdown reply → card specs [{kind,title,content,lang,next}] */
BB.split = function (md, opt = {}) {
  md = String(md || '').replace(/\r\n?/g, '\n');
  if (!md.trim()) return [];
  const notes = noteFormat(md);
  const cards = notes || general(md, opt.lexer || fallbackLexer);
  return cards.filter(c => c.content || c.title).slice(0, 60).map(c => ({ kind: c.kind, title: str(c.title, 200), content: c.content || '', lang: c.lang || '', next: c.next || [] }));
};
BB.titleOf = titleOf; BB.csvToMd = csvToMd; BB.plain = plain;
BB.fileKind = (mime, name) => {
  const m = String(mime || '').toLowerCase(), ext = (String(name || '').split('.').pop() || '').toLowerCase();
  if (['md', 'markdown', 'txt', 'csv', 'tsv', 'json', 'yaml', 'yml', 'toml'].includes(ext) || (m.startsWith('text/') && m !== 'text/html')) return 'textfile';
  if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'heic', 'bmp'].includes(ext)) return 'image';
  if (m.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'oga', 'flac', 'aac'].includes(ext)) return 'audio';
  if (m.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'file';
};

/* ---------- context packer ---------- */
BB.FORMAT = 'Answer as 3 to 6 separate notes, in exactly this format:\n\n### Note title (2 to 6 words)\nOne to three plain sentences that make sense on their own. A table, code, an equation or a diagram may follow inside a note when it helps.\n→ A follow-up question that opens a new direction\n→ Another follow-up question\n\nEach note is one distinct idea, angle or direction, not a slice of one paragraph. Write nothing outside the notes.';
const needsAttach = (b, n) => n.t === 'card' && (!!(n.asset && b.assets[n.asset]) || (n.kind === 'image' && !n.asset && (n.content || '').length >= 3000));
function cardText(b, n) {
  const t = n.title ? `"${str(n.title, 80)}"` : '', a = n.asset && b.assets[n.asset], c = n.content || '';
  switch (n.kind) {
    case 'text': return `${n.lang === 'passage' ? 'Passage' : 'Note'} ${t}: ${trimS(c, 1500)}`;
    case 'link': return `Link to a chat in ${n.lang || 'an AI app'}${t ? ' titled ' + t : ''}`;
    case 'table': return `Table ${t}:\n${c.split('\n').slice(0, 52).join('\n')}`;
    case 'code': case 'data': case 'app': return `${LABEL[n.kind]} ${t}:\n\`\`\`${n.lang || ''}\n${trimS(c, n.kind === 'code' ? 3000 : 1500)}\n\`\`\``;
    case 'math': return `Equation ${t}: $$${trimS(c, 600)}$$`;
    case 'diagram': return `Diagram ${t}:\n\`\`\`${n.lang || ''}\n${trimS(c, 1500)}\n\`\`\``;
    case 'image': if (!a && c && c.length < 3000) return `SVG image ${t}:\n\`\`\`svg\n${c}\n\`\`\``;
    // falls through
    default: return `[${LABEL[n.kind] || 'File'}${a ? ': ' + a.name : ''}${t ? ' ' + t : ''}, attached separately]`;
  }
}
BB.cardText = cardText;
/* → {text, attach:[card ids whose files should go with the prompt]} */
BB.buildPrompt = function (b, qid) {
  const q = b.nodes[qid]; if (!q) return { text: '', attach: [] };
  const path = q.p ? BB.pathOf(b, q.p) : [], parent = path[path.length - 1];
  const linked = BB.linkedOf(b, path.map(n => n.id).concat(qid)).slice(0, 8);
  const attach = [...(parent && needsAttach(b, parent) ? [parent.id] : []), ...linked.filter(n => needsAttach(b, n)).map(n => n.id)];
  if (q.mode === 'followup') {
    return { attach, text: [q.quote ? `About this part: "${trimS(q.quote, 1500)}"` : (parent && parent.t === 'card' ? `About your note "${str(parent.title, 80)}":` : ''), q.text, '(Same note format as before, please.)'].filter(Boolean).join('\n\n') };
  }
  let items = path.map(n => n.t === 'q' ? `Q: ${trimS(n.text, 800)}${n.quote ? `\n(about: "${trimS(n.quote, 300)}")` : ''}` : n.t === 't' ? `My own thought: ${trimS(n.text, 1500)}` : cardText(b, n));
  if (items.length > 14) items = [...items.slice(0, 2), '(earlier steps skipped)', ...items.slice(-11)];
  const lk = linked.map(n => n.t === 'q' ? `- A question from another branch: ${trimS(n.text, 300)}` : n.t === 't' ? `- My own thought: ${trimS(n.text, 1500)}` : '- ' + cardText(b, n).replace(/\n/g, '\n  '));
  const near = q.p ? BB.children(b, q.p).filter(n => n.t === 'q' && n.id !== qid).slice(0, 8).map(n => '- ' + trimS(n.text, 160)) : [];
  const text = [
    'I am exploring ideas on a branching canvas, mixing your earlier answers with my own thoughts. Your reply will be split into separate cards that I can branch new questions from, so each note must make sense on its own.',
    items.length ? 'WHERE THIS BRANCH CAME FROM (oldest first):\n' + items.join('\n\n') : '',
    lk.length ? 'CARDS I LINKED IN FROM OTHER BRANCHES:\n' + lk.join('\n') : '',
    near.length ? 'QUESTIONS I ALREADY ASKED FROM THE SAME CARD (do not repeat their ground):\n' + near.join('\n') : '',
    q.quote ? `THE PART I HIGHLIGHTED:\n"${trimS(q.quote, 1500)}"` : '',
    'MY QUESTION:\n' + q.text,
    BB.FORMAT
  ].filter(Boolean).join('\n\n');
  return { text, attach };
};

/* ---------- chat links and shared items ---------- */
/* A usable web address (http or https only), or '' if the text is not one. Adds https:// to a bare domain. */
BB.cleanUrl = s => {
  s = String(s || '').trim(); if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) { if (/^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(s)) s = 'https://' + s; else return ''; }
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.href.slice(0, 2000) : ''; } catch (e) { return ''; }
};
const APP_HOSTS = [[/(^|\.)claude\.ai$/, 'Claude'], [/(^|\.)(chatgpt|openai)\.com$/, 'ChatGPT'], [/^(gemini|bard)\.google\.com$|^g\.co$/, 'Gemini'], [/^notebooklm\.google\.com$/, 'NotebookLM'], [/(^|\.)deepseek\.com$/, 'DeepSeek'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'], [/(^|\.)grok\.com$/, 'Grok'], [/(^|\.)copilot\.microsoft\.com$/, 'Copilot'], [/(^|\.)mistral\.ai$/, 'Mistral'], [/(^|\.)poe\.com$/, 'Poe'], [/(^|\.)meta\.ai$/, 'Meta AI']];
/* Which AI app a chat address belongs to; for an app we don't know, a tidy version of its site name. */
BB.appFromUrl = s => {
  const u = BB.cleanUrl(s); if (!u) return '';
  const h = new URL(u).hostname.replace(/^www\./, '');
  for (const [re, n] of APP_HOSTS) if (re.test(h)) return n;
  const p = h.split('.'), base = p.length > 1 ? p[p.length - 2] : p[0];
  return base ? base[0].toUpperCase() + base.slice(1) : '';
};
/* What Android's Share menu hands over (title, text, url) → {title, text, url}. Many apps put the address inside
   the text, so a web address is pulled out of the text and the rest is the passage. */
BB.parseShare = (o = {}) => {
  const title = String(o.title || '').trim(); let text = String(o.text || '').trim(), raw = String(o.url || '').trim(), url = BB.cleanUrl(raw);
  if (!url) {
    const m = text.match(/https?:\/\/[^\s<>"')\]]+/gi);
    if (m) { raw = m[m.length - 1].replace(/[.,;:!?]+$/, ''); url = BB.cleanUrl(raw); if (!url) raw = ''; }
  }
  if (url && raw && text.includes(raw)) text = text.replace(raw, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return { title: title === text || title === url || title === raw ? '' : title, text, url };
};

/* ---------- recommender ---------- */
BB.DEFAULT_APPS = [
  { name: 'Claude', on: true, models: ['Haiku', 'Sonnet', 'Opus'], images: false },
  { name: 'ChatGPT', on: true, models: ['Instant', 'Thinking', 'Thinking (longer)'], images: true },
  { name: 'Gemini', on: false, models: ['Flash', 'Pro', 'Deep Think'], images: true },
  { name: 'DeepSeek', on: false, models: ['Default', 'Default', 'DeepThink'], images: false },
  { name: 'Perplexity', on: false, models: ['Auto', 'Pro search', 'Deep research'], images: false },
  { name: 'Grok', on: false, models: ['Fast', 'Expert', 'Heavy'], images: true }
];
BB.route = t => {
  t = String(t || ''); const w = t.trim().split(/\s+/).filter(Boolean).length;
  const makeImage = /\b(draw|generate|create|make|design)\b[^.?!]*\b(image|picture|illustration|logo|photo|poster|icon)\b/i.test(t);
  const web = /\b(latest|today|current(ly)?|news|price|prices|this (week|month|year)|right now|20(2[6-9]|3\d))\b/i.test(t);
  const heavy = /\b(in[- ]depth|deeply|thorough|rigorous|step by step|prove|research|comprehensive|literature)\b/i.test(t);
  const deep = /\b(why|how (might|could|should|would|do|does|can)|compare|trade-?offs?|design|strategy|critique|implications?|framework|plan|analy[sz]e|evaluate|argue|pros and cons|what if)\b/i.test(t);
  const level = heavy || (deep && w > 28) ? 'strongest' : deep || w > 16 ? 'strong' : 'fast';
  return { level, effort: level === 'strongest' ? 'high' : level === 'strong' ? 'medium' : 'low', web, makeImage };
};
BB.recommend = (text, apps, ctx = {}) => {
  const r = BB.route(text), list = (apps || []).filter(a => a.on), pool = list.length ? list : (apps || BB.DEFAULT_APPS);
  let app = pool[0]; if (r.makeImage || ctx.hasImages) app = pool.find(a => a.images) || app;
  const why = (r.makeImage ? 'Asks for an image' : r.level === 'fast' ? 'Short, simple question' : r.level === 'strong' ? 'Asks why, how or to compare' : 'Asks for depth or research')
    + (r.web ? '; needs current facts, turn web search on' : '') + (ctx.hasImages ? '; has images to read' : '');
  return { app: app.name, level: r.level, model: (app.models || [])[LEVELS.indexOf(r.level)] || '', effort: r.effort, web: r.web, why };
};
/* ---- Which in-app AI fits a question: one free pick, one paid pick. Rules of thumb from each service's known strengths, not live benchmarks. ---- */
BB.PROFILES = {
  gemini:     { name: 'Gemini',     free: true,  priv: 'shared',  blurb: 'handles very long text and many languages', s: { quick: 2, explain: 3, deep: 2, code: 2, long: 3, creative: 2, multi: 3 } },
  groq:       { name: 'Groq',       free: true,  priv: 'private', blurb: 'answers fastest and suits short questions and code', s: { quick: 3, explain: 2, deep: 2, code: 2, long: 1, creative: 1, multi: 1 } },
  mistral:    { name: 'Mistral',    free: true,  priv: 'check',   blurb: 'is good at writing and many languages', s: { quick: 2, explain: 2, deep: 1, code: 2, long: 1, creative: 2, multi: 3 } },
  openrouter: { name: 'OpenRouter', free: true,  priv: 'shared',  blurb: 'picks a free model for you, so quality varies', s: { quick: 1, explain: 1, deep: 1, code: 1, long: 1, creative: 1, multi: 1 } },
  claude:     { name: 'Claude',     free: false, priv: 'private', blurb: 'is careful with reasoning, writing and code over long material', s: { quick: 1, explain: 3, deep: 3, code: 3, long: 3, creative: 3, multi: 2 } },
  grok:       { name: 'Grok',       free: false, priv: 'private', blurb: 'is strong at general reasoning for a modest price', s: { quick: 2, explain: 2, deep: 3, code: 2, long: 2, creative: 2, multi: 2 } }
};
BB.TRAIT_LABEL = { quick: 'a short, simple question', explain: 'a question that asks why, how or to compare', deep: 'a request for depth', code: 'it involves code', long: 'a long branch of earlier cards', creative: 'creative writing', multi: 'text that is not in English' };
BB.traits = (text, ctx = {}) => {
  text = String(text || ''); const r = BB.route(text), all = text + ' ' + String(ctx.context || '');
  const t = new Set([r.level === 'fast' ? 'quick' : r.level === 'strong' ? 'explain' : 'deep']);
  if (/\b(code|function|script|bug|error|regex|python|javascript|typescript|html|css|sql|api|algorithm|debug|refactor|compile|json)\b|```/i.test(text)) t.add('code');
  if (String(ctx.context || '').length > 6000 || text.length > 1500) t.add('long');
  if (/\b(draft|story|stories|poem|essay|slogan|tagline|rewrite|narrative|lyrics|speech)\b/i.test(text)) t.add('creative');
  const letters = text.match(/[\p{L}\p{M}]/gu) || [], nonLatin = letters.filter(c => c.charCodeAt(0) > 0x24F).length;
  if (letters.length > 8 && nonLatin / letters.length > 0.3) t.add('multi');
  return { set: t, web: r.web, makeImage: r.makeImage, images: !!ctx.hasImages,
    sensitive: /\b(password|passcode|otp|ssn|aadhaar|pan card|salary|diagnos(is|ed)|medical|patient|confidential|lawsuit|contract|bank account|credit card)\b|[\w.+-]+@[\w-]+\.[a-z]{2,}|\b\d{10,}\b/i.test(all) };
};
BB.recommendAI = (text, ctx = {}) => {
  const tr = BB.traits(text, ctx), keys = new Set(ctx.keys || []), pick = free => {
    let best = null;
    for (const [id, P] of Object.entries(BB.PROFILES)) {
      if (P.free !== free || (free && tr.sensitive && P.priv === 'shared')) continue;
      let sc = 0, top = null, topv = -1; for (const k of tr.set) { const v = P.s[k] || 0; sc += v; if (v > topv) { topv = v; top = k; } }
      if (tr.sensitive && P.priv === 'check') sc -= 0.2;
      sc += keys.has(id) ? 0.4 : 0;
      if (!best || sc > best.sc) best = { id, name: P.name, sc, top, hasKey: keys.has(id), why: `${P.name} ${P.blurb}.` };
    }
    return best;
  };
  const notes = [];
  if (tr.web) notes.push('This needs current facts. The in-app AIs can be out of date; for fresh facts, copy the prompt to an app with web search turned on (Perplexity has a free tier).');
  if (tr.images || tr.makeImage) notes.push(tr.makeImage ? 'Images are not made this way. Copy the prompt to an app that draws images.' : 'This branch has images. Answering here sends words only; copy the prompt to an app that reads images.');
  return { free: pick(true), paid: pick(false), traits: [...tr.set], labels: [...tr.set].map(k => BB.TRAIT_LABEL[k]), web: tr.web, sensitive: tr.sensitive, notes };
};
const cap1 = s => s ? s[0].toUpperCase() + s.slice(1) : s;
BB.sentLabel = s => s ? [s.app, s.model, s.effort ? s.effort + ' effort' : ''].filter(Boolean).join(' · ') : '';

root.BB = BB;
})(typeof window !== 'undefined' ? window : globalThis);
