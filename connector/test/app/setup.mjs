import { boot, sleep } from './boot.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); };
const { w } = await boot({ fetchImpl: async () => { throw 0; }, patch: s => s.replace(/\}\s*$/, 'window.__t = { Drive, Conn, connSetupSync, tick: f => { connTick = f; } };\n}') });
await sleep(300);
// fake Drive: one shared "folder" holding at most one connector file
const drive = { file: null, uploads: 0 };
w.__d = drive; const { Drive, Conn } = w.__t; Drive.conf.folder = 'F1'; Drive.token = 't'; Drive.exp = Date.now() + 3600000;
Drive.json = async () => ({ files: drive.file ? [{ id: 'cf1' }] : [] });
Drive.blob = async () => ({ text: async () => drive.file });
Drive.upload = async (fid, meta, blob) => { drive.file = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blob); }); drive.uploads++; return { id: 'cf1', version: '1' }; };
let ct = 0; w.__t.tick(async () => { ct++; });
const sync = () => w.__t.connSetupSync();
const S = 'abcdefghijklmnopqrstuvwxyz012345';
// device A: connector on, Drive empty -> uploads
Object.assign(Conn.conf, { url: 'https://x.example.workers.dev', secret: S, on: true });
await sync();
ok(drive.uploads === 1 && JSON.parse(drive.file).secret === S, 'device with connector on uploads it to Drive');
await sync(); ok(drive.uploads === 1, 'no re-upload when nothing changed');
// device B: nothing set, Drive has file -> turns on
Conn.conf = { url: '', secret: '', on: false }; Drive.conf.connSent = ''; ct = 0;
await sync();
ok(Conn.conf.on && Conn.conf.secret === S && Conn.conf.url === 'https://x.example.workers.dev', 'fresh device switches the connector on from Drive');
ok(ct === 1, 'and starts collecting');
// device C: pressed Off (secret kept) -> stays off
Conn.conf.on = false; Drive.conf.connSent = '';
await sync(); ok(Conn.conf.on === false, 'a device where you pressed Off stays off');
// junk file ignored
drive.file = '{"url":"http://bad","secret":"x"}'; Conn.conf = { url: '', secret: '', on: false };
await sync(); ok(Conn.conf.on === false, 'a bad file is ignored');
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
