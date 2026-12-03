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
const KINDS = ['text', 'table', 'code', 'math', 'diagram', 'data', 'app', 'image', 'audio', 'video', 'pdf', 'file'];
const LEVELS = ['fast', 'strong', 'strongest'], EFFORTS = ['low', 'medium', 'high'];
const LABEL = { text: 'Note', table: 'Table', code: 'Code', math: 'Equation', diagram: 'Diagram', data: 'Data', app: 'App', image: 'Image', audio: 'Audio', video: 'Video', pdf: 'PDF', file: 'File' };
Object.assign(BB, { rid, okId, KINDS, LEVELS, EFFORTS, LABEL, trimS });

/* ---------- board model ---------- */
BB.newBoard = title => ({ id: rid(), title: title || 'Untitled board', nodes: {}, links: [], assets: {}, view: { x: 40, y: 120, k: 1 }, updated: 0 });

/* Accepts v2 boards, v1 Branch Board JSON and stored copies; returns a safe board.
   opt: {id, title, updated, newId, remapAssets}. Old→new asset ids land on b._amap. */
BB.clean = function (raw, opt = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const b = BB.newBoard(str(opt.title || src.title || 'Untitled board', 80));
  if (okId(opt.id)) b.id = opt.id; else if (okId(src.id) && !opt.newId) b.id = src.id;
  b.updated = +opt.updated || +src.updated || 0;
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
    const id = map[n.id], base = { id, p: map[n.p] || null, x: +n.x || 0, y: +n.y || 0 };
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
  links: b.links, assets: Object.values(b.assets), view: b.view
});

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
    case 'text': return `Note ${t}: ${trimS(c, 1500)}`;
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

/* ---------- recommender ---------- */
BB.DEFAULT_APPS = [
  { name: 'Claude', on: true, models: ['Haiku', 'Sonnet', 'Opus'], images: false },
  { name: 'ChatGPT', on: true, models: ['Instant', 'Thinking', 'Thinking (longer)'], images: true },
  { name: 'Gemini', on: false, models: ['Flash', 'Pro', 'Deep Think'], images: true }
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
BB.sentLabel = s => s ? [s.app, s.model, s.effort ? s.effort + ' effort' : ''].filter(Boolean).join(' · ') : '';

root.BB = BB;
})(typeof window !== 'undefined' ? window : globalThis);
