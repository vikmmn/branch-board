import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import FDBFactory from 'fake-indexeddb/lib/FDBFactory';
import FDBKeyRange from 'fake-indexeddb/lib/FDBKeyRange';
import { fileURLToPath } from 'node:url';
const REPO = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function boot({ fetchImpl, seed, idb: given, pre, patch }) {
  let html = fs.readFileSync(REPO + '/index.html', 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
  const idb = given || new FDBFactory();
  const dom = new JSDOM(html, { url: 'https://vikmmn.github.io/branch-board/', pretendToBeVisual: true, runScripts: 'outside-only', beforeParse(w) {
    w.indexedDB = idb; w.IDBKeyRange = FDBKeyRange;
    w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    w.Element.prototype.scrollIntoView = function () {}; w.Element.prototype.setPointerCapture = function () {}; w.Element.prototype.releasePointerCapture = function () {};
    w.fetch = fetchImpl; w.scrollTo = () => {};
    w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => null;
    if (pre) pre(w);
  } });
  const w = dom.window;
  w.eval(fs.readFileSync(REPO + '/core.js', 'utf8'));
  if (seed) await seed(w, idb);
  const errs = []; w.addEventListener('error', e => errs.push(String(e.message)));
  w.eval(patch ? patch(fs.readFileSync(REPO + '/app.js', 'utf8')) : fs.readFileSync(REPO + '/app.js', 'utf8'));
  await sleep(300);
  return { w, idb, errs, dom };
}
export const readBoards = idb => new Promise((res, rej) => { const r = idb.open('branchboard2', 1); r.onsuccess = () => { const t = r.result.transaction('boards').objectStore('boards').getAll(); t.onsuccess = () => res(t.result); t.onerror = rej; }; r.onerror = rej; });
export const putBoard = (idb, b) => new Promise((res, rej) => { const r = idb.open('branchboard2', 1); r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('boards')) d.createObjectStore('boards', { keyPath: 'id' }); if (!d.objectStoreNames.contains('assets')) d.createObjectStore('assets', { keyPath: 'id' }); }; r.onsuccess = () => { const t = r.result.transaction('boards', 'readwrite'); t.objectStore('boards').put(b); t.oncomplete = () => { r.result.close(); res(); }; t.onerror = rej; }; r.onerror = rej; });
