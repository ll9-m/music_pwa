// 检查文件夹页的渲染结构（多层目录 + 根目录散装歌）
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9365;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-folders-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
let ver;
for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {} await sleep(500); }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
};
const send = (method, params = {}, sid) => { const mid = ++id; const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p)); return new Promise((res, rej) => pending.set(mid, { res, rej })); };
let sid = null;
for (let i = 0; i < 40 && !sid; i++) { const { targetInfos } = await send('Target.getTargets'); const t = targetInfos.find(x => x.type === 'page'); if (t) { const r = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true }); sid = r.sessionId; } else await sleep(300); }
await send('Runtime.enable', {}, sid); await send('Page.enable', {}, sid);
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};

const RELS = [
  '歌手A/专辑1/a1.mp3', '歌手A/专辑1/a2.mp3', '歌手A/专辑2/a3.mp3',
  '歌手B/专辑1/b1.mp3', '歌手B/专辑1/b2.mp3',
  '根目录散装.mp3',
];
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`(async () => {
  const rels = ${JSON.stringify(RELS)};
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sk = tx.objectStore('kv');
  sk.clear();
  rels.forEach((rel, i) => st.put({ rel, name: rel.split('/').pop(), title: 'T' + i,
    artist: rel.startsWith('歌手A') ? '歌手A' : rel.startsWith('歌手B') ? '歌手B' : '散装',
    album: '专辑', albumArtist: 'x', albumKey: 'x::y', trackNo: i + 1, duration: 100, addedAt: Date.now() - i, playCount: 0 }));
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`(async () => {
  const D = window.__musicDebug;
  const files = ${JSON.stringify(RELS)}.map(rel => { const f = new File([new Uint8Array(8)], rel.split('/').pop(), { type: 'audio/mpeg' }); Object.defineProperty(f, 'webkitRelativePath', { value: 'root/' + rel }); return f; });
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(600);
await ev(`document.querySelector('#nav button[data-tab="folders"]').click()`);
await sleep(700);

console.log('1) 根层级:', await ev(`JSON.stringify({
  title: document.querySelector('#view h2')?.textContent,
  folders: [...document.querySelectorAll('#view .arow .name')].map(e => e.textContent),
  folderCounts: [...document.querySelectorAll('#view .arow .sub')].map(e => e.textContent),
  songs: [...document.querySelectorAll('#view .trow .t-title')].map(e => e.textContent),
})`));

await ev(`(() => {
  const rows = [...document.querySelectorAll('#view .arow')];
  const r = rows.find(x => x.querySelector('.name')?.textContent === '根目录');
  if (r) r.click();
})()`);
await sleep(800);
console.log('2) 点开「根目录」:', await ev(`JSON.stringify({
  header: document.querySelector('#appHeader h1')?.textContent.trim(),
  meta: document.querySelector('#view .detail-head .meta')?.textContent,
  folders: [...document.querySelectorAll('#view .arow .name')].map(e => e.textContent),
  songs: [...document.querySelectorAll('#view .trow .t-title')].map(e => e.textContent),
})`));

await ev(`document.querySelector('#btnBack')?.click()`);
await sleep(600);
await ev(`document.querySelector('#view .arow').click()`);
await sleep(800);
console.log('3) 点开第一个文件夹:', await ev(`JSON.stringify({
  header: document.querySelector('#appHeader h1')?.textContent.trim(),
  meta: document.querySelector('#view .detail-head .meta')?.textContent,
  folders: [...document.querySelectorAll('#view .arow .name')].map(e => e.textContent),
  songs: [...document.querySelectorAll('#view .trow .t-title')].map(e => e.textContent),
})`));

console.log('\n=== 控制台错误 / 异常 ===');
console.log(errors.length ? errors.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);
