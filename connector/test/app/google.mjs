import { boot, sleep } from './boot.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); };
const W = 'https://branch-board-connector.vikrammaan-s-trehan.workers.dev';
const calls = []; let ready = true, refreshOk = true;
const fetchImpl = async (url, init) => {
  const u = String(url); calls.push(u.replace(W, ''));
  const R = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
  if (u === W + '/google/ready') return R({ ready });
  if (u === W + '/google/refresh') return refreshOk ? R({ access_token: 'AT-REFRESHED', expires_in: 3599 }) : R({ error: 'invalid_grant' }, 400);
  throw new Error('offline');
};
const patch = s => s.replace(/\}\s*$/, 'window.__t = { Drive, driveRenew, askedGoogle: () => askedGoogle };\n}');
const driveConf = JSON.stringify({ client: 'x.apps.googleusercontent.com', folder: 'F', folderName: 'Branch Board', files: {}, sync: {}, signed: true });
// 1) device that already did the one-time sign-in: renews with a plain request, no window
let opened = 0;
let { w } = await boot({ fetchImpl, patch, pre: w => { w.localStorage.setItem('bb2:drive', driveConf); w.localStorage.setItem('bb2:drt', JSON.stringify('RT-long-lived-key')); w.open = () => { opened++; return null; }; } });
await sleep(1200);
ok(w.__t.Drive.live() && w.__t.Drive.token === 'AT-REFRESHED', 'start renews quietly from the long-lived key');
ok(opened === 0, 'no window opened');
w.__t.Drive.exp = Date.now() + 120000; await sleep(20500); // pretend ~2 minutes left
for (let i = 0; i < 3; i++) { w.document.body.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true })); await sleep(150); }
ok(w.__t.Drive.exp > Date.now() + 3000000, 'renewed again before it ran out');
ok(opened === 0, 'still no window');
// 2) key revoked: forgotten, asks for one sign-in (banner), no flashing
refreshOk = false; w.__t.Drive.token = null; w.__t.Drive.exp = 0; await w.__t.driveRenew(); await sleep(100);
ok(w.__t.Drive.refresh === '' && w.localStorage.getItem('bb2:drt') === 'null', 'revoked key is dropped');
// 3) device that has not signed in with the new way: no flash, one banner, one tap does the sign-in
({ w } = await boot({ fetchImpl, patch, pre: w => { w.localStorage.setItem('bb2:drive', driveConf); w.open = (u) => { opened++; const st = new URL(u).searchParams.get('s'); setTimeout(() => w.dispatchEvent(new w.MessageEvent('message', { origin: W, data: { bb: 'google', state: st, access_token: 'AT-FIRST', expires_in: 3600, refresh_token: 'RT-NEW-LONG-LIVED' } })), 30); return { closed: false }; }; } }));
await sleep(1500);
const d = w.document;
ok(opened === 0, 'no window without a tap');
ok(d.querySelector('#banner').classList.contains('open') && d.querySelector('#bannerB').textContent === 'Sign in', 'asks once, with a button');
d.querySelector('#bannerB').click(); await sleep(400);
ok(opened === 1 && w.__t.Drive.refresh === 'RT-NEW-LONG-LIVED' && w.__t.Drive.live(), 'one tap signs in and stores the long-lived key');
ok(JSON.parse(w.localStorage.getItem('bb2:drt')) === 'RT-NEW-LONG-LIVED', 'key kept on the device');
// 4) a message from the wrong place is ignored
({ w } = await boot({ fetchImpl, patch, pre: w => { w.localStorage.setItem('bb2:drive', driveConf); w.open = () => ({ closed: false }); } }));
await sleep(800); const p = w.__t.Drive.codeSignIn(); let settled = false; p.then(() => settled = true, () => settled = true);
w.dispatchEvent(new w.MessageEvent('message', { origin: 'https://evil.example', data: { bb: 'google', state: 'x', access_token: 'BAD', refresh_token: 'BAD' } })); await sleep(100);
ok(!settled && w.__t.Drive.token !== 'BAD', 'sign-in result from another site is ignored');
// 5) Worker not set up: old behaviour, nothing new shown
ready = false;
({ w } = await boot({ fetchImpl, patch, pre: w => { w.localStorage.setItem('bb2:drive', driveConf); } }));
await sleep(1200); ok(!w.document.querySelector('#bannerB').textContent.includes('Sign in') || !w.document.querySelector('#banner').classList.contains('open'), 'no new prompt when the Worker is not set up');
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
