/* Branch Board bug reporter.
   A small tab at the top centre of every screen. Tap it: the screen is captured with the app's performance and state,
   you draw on it and double-tap to leave numbered notes, then it goes to a "Bug reports" folder inside your Branch Board
   folder on Google Drive (or is shared / saved when Drive is not connected). Ask Claude to "check my latest bug report".
   This file loads first so it can also note errors and slow moments from the very start of the page. */
(function () {
  'use strict';
  const LOG = [], NET = [], PERF = { longTasks: [], longTaskCount: 0, longTaskMs: 0, cls: 0, slowEvents: [], paint: {} };
  const keep = (a, x, n) => { a.push(x); if (a.length > n) a.shift(); };
  const now = () => Math.round(performance.now());
  const fmt = v => { try { if (v instanceof Error) return v.name + ': ' + v.message; return typeof v === 'string' ? v : JSON.stringify(v); } catch (e) { return String(v); } };
  const short = u => { try { const x = new URL(u, location.href); return x.pathname.split('/').pop() || x.host; } catch (e) { return ''; } };

  /* ---- quiet recording from the first moment ---- */
  ['error', 'warn'].forEach(k => { const o = console[k]; console[k] = function () { try { keep(LOG, { t: now(), level: k, msg: Array.prototype.map.call(arguments, fmt).join(' ').slice(0, 400) }, 60); } catch (e) {} return o.apply(this, arguments); }; });
  addEventListener('error', e => keep(LOG, { t: now(), level: 'uncaught', msg: (e.message || '') + ' @' + short(e.filename) + ':' + e.lineno + ':' + e.colno, stack: e.error && e.error.stack ? String(e.error.stack).split('\n').slice(0, 4).join(' | ').slice(0, 400) : undefined }, 60));
  addEventListener('unhandledrejection', e => keep(LOG, { t: now(), level: 'rejection', msg: fmt(e.reason).slice(0, 400) }, 60));
  const of = window.fetch;
  if (of) window.fetch = function (i, o) {
    const s = performance.now(), u = (typeof i === 'string' ? i : i && i.url) || '', m = (o && o.method) || (i && i.method) || 'GET';
    const rec = st => { try { const x = new URL(u, location.href); keep(NET, { t: now(), method: m, host: x.host, path: x.pathname.slice(0, 70), status: st, ms: Math.round(performance.now() - s) }, 40); } catch (e) {} };
    return of.apply(this, arguments).then(r => { rec(r.status); return r; }, e => { rec('failed: ' + (e && e.name)); throw e; });
  };
  const watch = (type, fn, extra) => { try { new PerformanceObserver(l => l.getEntries().forEach(fn)).observe(Object.assign({ type, buffered: true }, extra || {})); } catch (e) {} };
  watch('longtask', e => { PERF.longTaskCount++; PERF.longTaskMs += e.duration; keep(PERF.longTasks, { at: Math.round(e.startTime), ms: Math.round(e.duration) }, 12); });
  watch('layout-shift', e => { if (!e.hadRecentInput) PERF.cls += e.value; });
  watch('paint', e => { PERF.paint[e.name] = Math.round(e.startTime); });
  watch('event', e => { if (e.duration >= 120) keep(PERF.slowEvents, { type: e.name, ms: e.duration, at: Math.round(e.startTime) }, 10); }, { durationThreshold: 120 });

  /* ---- what the page looks like and how it is doing ---- */
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const box = r => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  const label = el => { const t = (el.getAttribute('aria-label') || el.textContent || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 40); return (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '')) + (t ? ' "' + t + '"' : ''); };
  function layout() {
    const sel = ['.bar', '#boardsB', '#title', '#pasteB', '#tidyB', '#fitB', '#moreB', '#bugB', '.fabs', '#newQ', '#newT', '#newL', '.zoom', '#zOut', '#zl', '#zIn', '#notice', '#banner.open', '#toast.open', '#moreP.open', '.sheet.open', '#home:not([hidden])'];
    const found = [];
    for (const s of sel) document.querySelectorAll(s).forEach(el => { if (vis(el)) found.push({ el, s }); });
    const rects = found.map(f => ({ name: label(f.el), ...box(f.el.getBoundingClientRect()), el: f.el }));
    const parts = ['.bar', '.fabs', '.zoom'];
    const overlaps = [];
    const btns = rects.filter(r => r.el.tagName === 'BUTTON' || r.el.id === 'title' || ['notice', 'banner', 'toast', 'moreP'].includes(r.el.id) || r.el.classList.contains('zoom') || r.el.classList.contains('fabs'));
    for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) {
      const a = btns[i], b = btns[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (w > 2 && h > 2) overlaps.push({ a: a.name, b: b.name, w, h });
    }
    const small = [];
    document.querySelectorAll('button, [role=button], input, select').forEach(el => { if (!vis(el) || el.closest('#bug')) return; const r = el.getBoundingClientRect(); if (r.width < 36 || r.height < 36) small.push({ name: label(el), w: Math.round(r.width), h: Math.round(r.height) }); });
    const clipped = [];
    document.querySelectorAll('button, .row, .hcard, #title').forEach(el => { if (!vis(el) || el.closest('#bug')) return; const t = el.tagName === 'INPUT' ? el.scrollWidth > el.clientWidth + 1 : (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible'); if (t) clipped.push(label(el)); });
    return { fixedUi: rects.map(r => { const { el, ...o } = r; return o; }), overlaps: overlaps.slice(0, 20), smallTapTargets: small.slice(0, 25), clippedText: clipped.slice(0, 15), pageScrolls: document.documentElement.scrollWidth > innerWidth + 1 || document.documentElement.scrollHeight > innerHeight + 1 };
  }
  function cards() {
    const out = [];
    document.querySelectorAll('#nodes > .node').forEach(el => { if (!vis(el)) return; const r = el.getBoundingClientRect(); out.push({ id: el.dataset.id, kind: el.className.replace(/\b(node|sel|ctx|long|open)\b/g, '').trim(), ...box(r), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) }); });
    return out.slice(0, 60);
  }
  const frames = () => new Promise(res => {
    const ts = []; let go = true; setTimeout(() => { go = false; res(done()); }, 600);
    const done = () => { const d = ts.slice(1).map((t, i) => t - ts[i]); if (!d.length) return { sampled: 0 }; return { sampled: d.length, avgMs: +(d.reduce((a, b) => a + b, 0) / d.length).toFixed(1), worstMs: +Math.max.apply(null, d).toFixed(1), fps: +(1000 / (d.reduce((a, b) => a + b, 0) / d.length)).toFixed(0) }; };
    const tick = t => { if (!go) return; ts.push(t); if (ts.length >= 20) { go = false; res(done()); } else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const quick = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);
  async function diagnostics() {
    const nav = (performance.getEntriesByType('navigation') || [])[0], c = navigator.connection, m = performance.memory;
    const mq = q => { try { return matchMedia(q).matches; } catch (e) { return null; } };
    const est = await quick(navigator.storage && navigator.storage.estimate && navigator.storage.estimate(), 800);
    const persisted = await quick(navigator.storage && navigator.storage.persisted && navigator.storage.persisted(), 500);
    const bat = await quick(navigator.getBattery && navigator.getBattery(), 400);
    const sw = await quick(navigator.serviceWorker && navigator.serviceWorker.getRegistration && navigator.serviceWorker.getRegistration(), 500);
    const caches_ = await quick(window.caches && caches.keys(), 500);
    const fr = await frames();
    let app = null; try { app = window.BBApp ? window.BBApp.state() : null; } catch (e) { app = { error: String(e) }; }
    return {
      capturedAt: new Date().toISOString(), appVersion: window.BBApp ? window.BBApp.version : null, page: location.origin + location.pathname,
      device: { userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language, cores: navigator.hardwareConcurrency, memoryGB: navigator.deviceMemory, touchPoints: navigator.maxTouchPoints, online: navigator.onLine,
        connection: c ? { type: c.effectiveType, downlinkMbps: c.downlink, rttMs: c.rtt, saveData: c.saveData } : null, battery: bat ? { level: bat.level, charging: bat.charging } : null },
      screen: { viewport: innerWidth + 'x' + innerHeight, visualViewport: window.visualViewport ? Math.round(visualViewport.width) + 'x' + Math.round(visualViewport.height) + ' scale ' + visualViewport.scale.toFixed(2) : null, dpr: devicePixelRatio, screen: screen.width + 'x' + screen.height,
        orientation: (screen.orientation && screen.orientation.type) || null, installedApp: mq('(display-mode: standalone)'), dark: mq('(prefers-color-scheme: dark)'), reducedMotion: mq('(prefers-reduced-motion: reduce)'), fontScale: parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 },
      performance: {
        loadMs: nav ? { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), loaded: Math.round(nav.loadEventEnd), responseEnd: Math.round(nav.responseEnd), type: nav.type } : null,
        paint: PERF.paint, framesNow: fr, longTasks: { count: PERF.longTaskCount, totalMs: Math.round(PERF.longTaskMs), recent: PERF.longTasks }, layoutShift: +PERF.cls.toFixed(3), slowTaps: PERF.slowEvents,
        jsHeapMB: m ? { used: +(m.usedJSHeapSize / 1048576).toFixed(1), total: +(m.totalJSHeapSize / 1048576).toFixed(1), limit: +(m.jsHeapSizeLimit / 1048576).toFixed(0) } : null,
        storage: est ? { usedMB: +(est.usage / 1048576).toFixed(1), quotaMB: +(est.quota / 1048576).toFixed(0), persistent: persisted } : null,
      },
      serviceWorker: { supported: 'serviceWorker' in navigator, controlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller), state: sw && (sw.active ? sw.active.state : sw.installing ? 'installing' : sw.waiting ? 'waiting' : 'none'), caches: caches_ },
      app, layout: layout(), visibleCards: cards(), recentRequests: NET.slice(), recentErrors: LOG.slice(),
    };
  }

  /* ---- the capture and annotation screen ---- */
  const INK = ['#e8492a', '#1f6feb', '#18a058', '#f2b01e', '#111111'];
  const css = `
#bugB{position:fixed;z-index:30;top:env(safe-area-inset-top);left:50%;transform:translateX(-50%);width:64px;height:28px;padding:0;border:1.5px solid var(--line);border-top:0;border-radius:0 0 16px 16px;background:var(--card);color:var(--ink);display:flex;align-items:center;justify-content:center;box-shadow:0 8px 18px -12px var(--shadow);cursor:pointer}
#bugB::after{content:'';position:absolute;left:-14px;right:-14px;top:0;bottom:-6px}
#bugB svg{width:18px;height:18px}
#bugB:active{background:var(--acc);color:#fff}
#bug{position:fixed;left:0;right:0;top:0;height:100%;z-index:40;background:#0f0f10;color:#fff;display:flex;flex-direction:column;font:15px Figtree,system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none}
#bug[hidden]{display:none}
#bug button{font:inherit;color:inherit;background:rgba(255,255,255,.12);border:0;border-radius:999px;height:42px;min-width:44px;padding:0 12px;font-weight:600;white-space:nowrap}
#bug button.on{background:#fff;color:#111}
#bug button.go{background:#e8492a;color:#fff}
#bug .tb{display:flex;gap:6px;align-items:center;padding:calc(8px + env(safe-area-inset-top)) 8px 6px;flex:none}
#bug .sp{flex:1}
#bug .sw{width:42px;padding:0;position:relative}
#bug .sw i{position:absolute;inset:11px;border-radius:50%;border:2px solid #fff}
#bug .hint{flex:none;font-size:13px;color:#c9c9cc;text-align:center;padding:0 12px 6px;min-height:20px}
#bugStage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 8px 8px;overflow:hidden}
#bugWrap{position:relative;box-shadow:0 0 0 1px rgba(255,255,255,.25),0 12px 40px rgba(0,0,0,.6);background:#fff}
#bugWrap canvas{display:block;width:100%;height:100%}
#bugInk{position:absolute;inset:0;touch-action:none}
#bug .bpin{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;background:#e8492a;color:#fff;border:2px solid #fff;font-weight:700;font-size:14px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.5);padding:0;min-width:0}
#bug .bpin.cur{outline:3px solid #f2b01e}
#bugSheet{position:absolute;left:0;right:0;bottom:0;background:#1c1c1e;border-radius:18px 18px 0 0;padding:14px 14px calc(14px + env(safe-area-inset-bottom));box-shadow:0 -10px 30px rgba(0,0,0,.5);max-height:88%;overflow:auto;touch-action:pan-y;user-select:text;-webkit-user-select:text}
#bugSheet[hidden]{display:none}
#bugSheet h3{margin:0 0 8px;font-size:16px}
#bugSheet textarea{width:100%;min-height:84px;border-radius:12px;border:1.5px solid #444;background:#0f0f10;color:#fff;font:16px/1.4 Figtree,system-ui,sans-serif;padding:10px;resize:vertical;box-sizing:border-box}
#bugSheet .brow{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center}
#bugSheet p{margin:8px 0 0;font-size:13.5px;color:#c9c9cc;line-height:1.4}
#bugSheet label{display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px}
#bugSheet label input{width:20px;height:20px}
#bugSheet .ok{color:#7ee2a8}#bugSheet .bad{color:#ff9d8a}
#bugBusy{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);font-weight:600}
`;
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7a4 4 0 0 1 8 0v1H8z"/><path d="M6 11h12v3a6 6 0 0 1-12 0z"/><path d="M12 11v9M3 12h3M18 12h3M4 19l3-2M20 19l-3-2M5 7l3 2M19 7l-3 2"/></svg>';
  const $ = s => document.querySelector(s);
  let bugB, ov, shot = null, W = 0, H = 0, vw = 0, vh = 0, strokes = [], pins = [], acts = [], mode = 'draw', ink = 0, diag = null, general = '', lastTap = null, cur = null, drawing = null, busy = false, ready = null, files = null, vvh = null;

  function startUi() {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    bugB = document.createElement('button'); bugB.id = 'bugB'; bugB.type = 'button'; bugB.setAttribute('aria-label', 'Report a problem'); bugB.title = 'Report a problem'; bugB.innerHTML = ICON;
    document.body.appendChild(bugB); bugB.addEventListener('click', open);
    ov = document.createElement('section'); ov.id = 'bug'; ov.hidden = true; ov.setAttribute('aria-label', 'Report a problem');
    ov.innerHTML = `<div class="tb"><button type="button" id="bgX">Cancel</button><span class="sp"></span><button type="button" id="bgDraw" class="on">Draw</button><button type="button" id="bgNote">Note</button><button type="button" id="bgUndo">Undo</button><button type="button" id="bgCol" class="sw" aria-label="Pen colour"><i></i></button><span class="sp"></span><button type="button" id="bgDone" class="go">Done</button></div>
      <div class="hint" id="bgHint"></div><div id="bugStage"><div id="bugWrap"><canvas id="bugImg"></canvas><canvas id="bugInk"></canvas></div></div>
      <div id="bugSheet" hidden></div><div id="bugBusy" hidden>Capturing the screen…</div>`;
    document.body.appendChild(ov);
    $('#bgX').addEventListener('click', close); $('#bgDraw').addEventListener('click', () => setMode('draw')); $('#bgNote').addEventListener('click', () => setMode('note'));
    $('#bgUndo').addEventListener('click', undo); $('#bgCol').addEventListener('click', () => { ink = (ink + 1) % INK.length; tint(); });
    $('#bgDone').addEventListener('click', review);
    const inkEl = $('#bugInk');
    inkEl.addEventListener('pointerdown', down); inkEl.addEventListener('pointermove', move); inkEl.addEventListener('pointerup', up); inkEl.addEventListener('pointercancel', up);
    inkEl.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ov.hidden) { e.stopImmediatePropagation(); e.preventDefault(); if (!$('#bugSheet').hidden && cur === null && $('#bugSheet').dataset.k === 'review') showSheet(null); else if (cur !== null) closeNote(); else close(); } }, true);
    addEventListener('resize', fitStage); addEventListener('orientationchange', () => setTimeout(fitStage, 200));
    if (window.visualViewport) { const f = () => { if (ov.hidden) return; ov.style.height = visualViewport.height + 'px'; ov.style.top = visualViewport.offsetTop + 'px'; fitStage(); }; visualViewport.addEventListener('resize', f); visualViewport.addEventListener('scroll', f); }
    tint(); setMode('draw');
  }
  const tint = () => { $('#bgCol i').style.background = INK[ink]; };
  function setMode(m) { mode = m; $('#bgDraw').classList.toggle('on', m === 'draw'); $('#bgNote').classList.toggle('on', m === 'note'); hint(); }
  function hint(t) { $('#bgHint').textContent = t || (mode === 'draw' ? 'Draw on the screenshot. Double-tap anywhere to leave a note.' : 'Tap anywhere to leave a note. Tap a number to edit it.'); }

  function fitStage() {
    if (ov.hidden || !W) return;
    const st = $('#bugStage'), sheetOpen = !$('#bugSheet').hidden && $('#bugSheet').dataset.k === 'note';
    const aw = st.clientWidth - 16, ah = st.clientHeight - 8; if (aw <= 0 || ah <= 0) return;
    const k = Math.min(aw / W, ah / H), wrap = $('#bugWrap');
    wrap.style.width = Math.floor(W * k) + 'px'; wrap.style.height = Math.floor(H * k) + 'px';
    placePins();
  }
  const wrapRect = () => $('#bugWrap').getBoundingClientRect();
  const norm = e => { const r = wrapRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };

  /* drawing */
  function paintInk() {
    const c = $('#bugInk'), r = wrapRect(); c.width = Math.max(1, Math.round(r.width * 2)); c.height = Math.max(1, Math.round(r.height * 2));
    const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); g.lineCap = g.lineJoin = 'round';
    for (const s of strokes.concat(drawing ? [drawing] : [])) { if (s.p.length < 1) continue; g.strokeStyle = s.c; g.lineWidth = 6; g.beginPath(); s.p.forEach((q, i) => { const x = q.x * c.width, y = q.y * c.height; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); }
  }
  function down(e) { if (busy) return; e.preventDefault(); e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); drawing = { c: INK[ink], p: [norm(e)], x0: e.clientX, y0: e.clientY, moved: false, t: Date.now(), id: e.pointerId }; }
  function move(e) { if (!drawing || e.pointerId !== drawing.id) return; if (Math.hypot(e.clientX - drawing.x0, e.clientY - drawing.y0) > 9) drawing.moved = true; if (mode === 'draw' && drawing.moved) { drawing.p.push(norm(e)); paintInk(); } }
  function up(e) {
    if (!drawing || e.pointerId !== drawing.id) return; const d = drawing; drawing = null;
    if (d.moved && mode === 'draw') { strokes.push({ c: d.c, p: d.p }); acts.push({ k: 's' }); paintInk(); lastTap = null; return; }
    paintInk();
    const at = norm(e), t = Date.now();
    if (mode === 'note') { addPin(at); lastTap = null; return; }
    if (lastTap && t - lastTap.t < 380 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 36) { lastTap = null; addPin(at); } else lastTap = { t, x: e.clientX, y: e.clientY };
  }
  function undo() { const a = acts.pop(); if (!a) return; if (a.k === 's') strokes.pop(); else { pins.splice(pins.indexOf(a.pin), 1); renumber(); if (cur !== null) closeNote(); } paintInk(); placePins(); }

  /* numbered notes */
  const renumber = () => pins.forEach((p, i) => { p.n = i + 1; });
  function addPin(at) { const p = { n: pins.length + 1, x: at.x, y: at.y, text: '' }; pins.push(p); acts.push({ k: 'p', pin: p }); placePins(); openNote(p); }
  function placePins() {
    const w = $('#bugWrap'); w.querySelectorAll('.bpin').forEach(n => n.remove());
    for (const p of pins) { const b = document.createElement('button'); b.type = 'button'; b.className = 'bpin' + (cur === p ? ' cur' : ''); b.textContent = p.n; b.style.left = p.x * 100 + '%'; b.style.top = p.y * 100 + '%'; b.setAttribute('aria-label', 'Note ' + p.n);
      b.addEventListener('pointerdown', e => e.stopPropagation()); b.addEventListener('click', e => { e.stopPropagation(); openNote(p); }); w.appendChild(b); }
  }
  function showSheet(html, kind) { const s = $('#bugSheet'); if (html == null) { s.hidden = true; s.innerHTML = ''; s.dataset.k = ''; } else { s.innerHTML = html; s.hidden = false; s.dataset.k = kind || ''; } requestAnimationFrame(fitStage); }
  function openNote(p) {
    cur = p; placePins();
    showSheet(`<h3>Note ${p.n}</h3><textarea id="bgT" placeholder="What is wrong here, or what should change?" maxlength="1000"></textarea><div class="brow"><button type="button" class="go" id="bgSave">Save note</button><button type="button" id="bgDel">Delete</button></div>`, 'note');
    const t = $('#bgT'); t.value = p.text; setTimeout(() => t.focus(), 60);
    $('#bgSave').addEventListener('click', () => { p.text = t.value.trim(); closeNote(); });
    $('#bgDel').addEventListener('click', () => { const i = pins.indexOf(p); if (i >= 0) pins.splice(i, 1); acts = acts.filter(a => a.pin !== p); renumber(); closeNote(); });
  }
  function closeNote() { cur = null; showSheet(null); placePins(); }

  /* open, capture, close */
  async function open() {
    if (busy || (ov && !ov.hidden)) return; busy = true;
    try {
      if (window.BBApp && window.BBApp.toast) { /* keep the app's own toast out of the picture */ const t = $('#toast'); if (t) t.classList.remove('open'); }
      const sel = getSelection && getSelection(); sel && sel.removeAllRanges && sel.removeAllRanges();
      bugB.style.visibility = 'hidden';
      vw = innerWidth; vh = innerHeight;
      diag = await diagnostics();
      shot = null; let why = '';
      try {
        await lib();
        const scale = Math.min(2, devicePixelRatio || 1);
        shot = await window.html2canvas(document.documentElement, { scale, useCORS: true, logging: false, backgroundColor: getComputedStyle(document.body).backgroundColor || '#f3f3ef', width: vw, height: vh, windowWidth: vw, windowHeight: vh, x: 0, y: 0, scrollX: 0, scrollY: 0, imageTimeout: 4000, ignoreElements: el => el.id === 'bugB' || el.id === 'bug' });
      } catch (e) { why = fmt(e); keep(LOG, { t: now(), level: 'bugreport', msg: 'screenshot failed: ' + why }, 60); }
      if (!shot) { shot = document.createElement('canvas'); shot.width = vw; shot.height = vh; const g = shot.getContext('2d'); g.fillStyle = '#e9e9e4'; g.fillRect(0, 0, vw, vh); g.fillStyle = '#555'; g.font = '16px sans-serif'; g.fillText('The screenshot could not be taken here.', 20, 40); g.fillText('Your notes and the app data are still sent.', 20, 64); diag.screenshotProblem = why || 'unknown'; }
      W = shot.width; H = shot.height; strokes = []; pins = []; acts = []; cur = null; general = ''; files = null; lastTap = null; drawing = null; mode = 'draw'; setMode('draw');
      const ib = $('#bugImg'); ib.width = W; ib.height = H; ib.getContext('2d').drawImage(shot, 0, 0);
      showSheet(null); ov.hidden = false; $('#bugBusy').hidden = true;
      if (window.visualViewport) { ov.style.height = visualViewport.height + 'px'; ov.style.top = visualViewport.offsetTop + 'px'; } else { ov.style.height = '100%'; }
      fitStage(); paintInk(); document.documentElement.style.overscrollBehavior = 'none';
    } finally { busy = false; bugB.style.visibility = ''; }
  }
  function close() { ov.hidden = true; showSheet(null); shot = null; diag = null; files = null; document.documentElement.style.overscrollBehavior = ''; }
  const lib = () => ready || (ready = new Promise((res, rej) => { if (window.html2canvas) return res(); const s = document.createElement('script'); s.src = 'html2canvas.min.js'; s.onload = res; s.onerror = () => { ready = null; rej(new Error('html2canvas did not load')); }; document.head.appendChild(s); }));

  /* what is under each note, so the words can be matched to the app without reading pixels */
  function under(p) {
    const x = Math.round(p.x * vw), y = Math.round(p.y * vh), was = ov.style.display; ov.style.display = 'none';
    let list = []; try { list = document.elementsFromPoint(x, y); } catch (e) {} ov.style.display = was;
    const els = list.filter(el => el !== document.documentElement && el !== document.body && el.id !== 'bugB').slice(0, 4);
    const card = els.map(el => el.closest && el.closest('#nodes > .node')).find(Boolean);
    let cardInfo = null; if (card && window.BBApp) { try { cardInfo = Object.assign({ id: card.dataset.id }, window.BBApp.node(card.dataset.id)); } catch (e) {} }
    return { x, y, elements: els.map(el => label(el) + ' ' + JSON.stringify(box(el.getBoundingClientRect()))), card: cardInfo };
  }
  const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return 'bug-' + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds()); };
  const toBlob = (c, type) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('image failed')), type || 'image/png'));

  function annotated() {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(shot, 0, 0);
    g.lineCap = g.lineJoin = 'round'; const lw = Math.max(3, W * 0.0075);
    for (const s of strokes) { g.strokeStyle = s.c; g.lineWidth = lw; g.beginPath(); s.p.forEach((q, i) => { if (i) g.lineTo(q.x * W, q.y * H); else g.moveTo(q.x * W, q.y * H); }); g.stroke(); }
    const r = Math.max(13, W * 0.034);
    for (const p of pins) { const x = p.x * W, y = p.y * H; g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = '#e8492a'; g.fill(); g.lineWidth = Math.max(2, r * 0.14); g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = '#fff'; g.font = '700 ' + Math.round(r * 1.1) + 'px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(p.n), x, y + r * 0.04); }
    return c;
  }
  const bbox = s => { const xs = s.p.map(q => q.x * vw), ys = s.p.map(q => q.y * vh), x = Math.min.apply(null, xs), y = Math.min.apply(null, ys); return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.max.apply(null, xs) - x), h: Math.round(Math.max.apply(null, ys) - y) }; };

  /* the last step: general note, then send */
  function review() {
    if (cur !== null) closeNote();
    const n = pins.length, drive = window.BBApp && window.BBApp.driveReady && window.BBApp.driveReady();
    const canShare = !!navigator.share && !!navigator.canShare;
    showSheet(`<h3>Send this to Claude</h3>
      <textarea id="bgG" placeholder="Anything else? For example what you expected to happen, or what you were trying to do." maxlength="2000"></textarea>
      <p>${n ? n + (n === 1 ? ' note' : ' notes') : 'No numbered notes'}, ${strokes.length ? strokes.length + ' marks, ' : ''}the screenshot and the app's performance details will be included.</p>
      <label><input type="checkbox" id="bgB"> Also include this board's cards (leave off if it is private)</label>
      <div class="brow">${drive ? '<button type="button" class="go" id="bgSend">Send to my Drive</button>' : ''}${canShare ? '<button type="button" id="bgShare">Share…</button>' : ''}<button type="button" id="bgCopy">Copy as text</button><button type="button" id="bgSave2">Save files</button><button type="button" id="bgBack">Back</button></div>
      <p id="bgMsg" aria-live="polite">${drive ? 'Goes to the Bug reports folder inside your Branch Board folder on Drive. Then tell Claude: “check my latest bug report”.' : 'Google Drive is not connected, so send it with Share, or connect Drive in More to send reports straight to Claude.'}</p>`, 'review');
    $('#bgG').value = general; $('#bgG').addEventListener('input', e => { general = e.target.value; });
    $('#bgBack').addEventListener('click', () => showSheet(null));
    const msg = (t, c) => { const m = $('#bgMsg'); m.textContent = t; m.className = c || ''; };
    const build = async () => {
      if (files && files.sig === n + ':' + general + ':' + $('#bgB').checked + ':' + strokes.length) return files;
      const base = stamp(), a = await toBlob(annotated()), raw = await toBlob(shot);
      const report = {
        kind: 'branch-board-bug-report', id: base, forClaude: 'Open the annotated screenshot first. Numbered red circles match the notes below; coloured lines are the user\'s drawing. Each note lists the page element under it. "diagnostics" holds performance, state, layout checks and recent errors.',
        createdAt: diag.capturedAt, appVersion: diag.appVersion, generalNote: general.trim(), notes: pins.map(p => ({ n: p.n, text: p.text, ...under(p) })),
        drawing: strokes.map(s => ({ colour: s.c, area: bbox(s) })), viewport: { w: vw, h: vh, dpr: devicePixelRatio }, files: { annotated: base + '-annotated.png', screenshot: base + '-screenshot.png' }, diagnostics: diag,
      };
      const out = [{ name: base + '-report.json', blob: new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }) }, { name: base + '-annotated.png', blob: a }, { name: base + '-screenshot.png', blob: raw }];
      if ($('#bgB').checked && window.BBApp) out.push({ name: base + '-board.json', blob: new Blob([JSON.stringify(window.BBApp.boardJSON())], { type: 'application/json' }) });
      out.sig = n + ':' + general + ':' + $('#bgB').checked + ':' + strokes.length; out.report = report; files = out; return out;
    };
    const busyBtn = (id, on) => { const b = $(id); if (b) b.disabled = on; };
    const text = r => `Bug report ${r.id} (app v${r.appVersion})\n${r.generalNote ? r.generalNote + '\n' : ''}\n` + r.notes.map(x => `${x.n}. ${x.text || '(no text)'}  [${x.elements[0] || ''}]`).join('\n') + '\n\n' + JSON.stringify(r.diagnostics, null, 1);
    const send = $('#bgSend');
    if (send) send.addEventListener('click', async () => {
      busyBtn('#bgSend', true); msg('Sending…');
      try { const f = await build(); const done = await window.BBApp.sendToDrive(f); msg('Sent ' + done.length + ' files to Bug reports. Tell Claude: “check my latest bug report”.', 'ok'); $('#bgSend').textContent = 'Sent'; }
      catch (e) { busyBtn('#bgSend', false); msg(e && e.auth ? 'Google needs you to sign in again. Tap Send once more.' : e && (e.error === 'popup_closed' || e.type === 'popup_closed') ? 'The Google sign-in window was closed. Tap Send to try again.' : 'Could not send to Drive' + (e && e.status ? ' (error ' + e.status + ')' : '') + '. Try Share or Copy as text instead.', 'bad'); }
    });
    const sh = $('#bgShare');
    if (sh) sh.addEventListener('click', async () => {
      try { const f = await build(); const fl = f.map(x => new File([x.blob], x.name, { type: x.blob.type })); if (!navigator.canShare({ files: fl })) { msg('This device cannot share these files. Use Copy as text or Save files.', 'bad'); return; } await navigator.share({ files: fl, title: 'Branch Board bug report' }); msg('Shared.', 'ok'); }
      catch (e) { if (!e || e.name !== 'AbortError') msg('Sharing did not work here. Use Copy as text or Save files.', 'bad'); }
    });
    $('#bgCopy').addEventListener('click', async () => { try { const f = await build(); await navigator.clipboard.writeText(text(f.report)); msg('Copied. Paste it to Claude together with a screenshot.', 'ok'); } catch (e) { msg('Copying was blocked here.', 'bad'); } });
    $('#bgSave2').addEventListener('click', async () => { try { const f = await build(); f.forEach((x, i) => setTimeout(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(x.blob); a.download = x.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, i * 350)); msg('Saving ' + f.length + ' files to this device…', 'ok'); } catch (e) { msg('Could not save the files.', 'bad'); } });
  }

  window.BBDebug = { diagnostics, layout, log: LOG, net: NET, open, close };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startUi); else startUi();
})();
