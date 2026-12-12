import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：播放列表详情拖拽排序（且歌曲列表不拖）
// 用法：node .smoke/playlist-drag-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9361;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-pldrag-${Date.now()}`,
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
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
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

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'playlists', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sp = tx.objectStore('playlists'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 6; i++) st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支',
    artist: '歌手', album: '专辑', albumArtist: '歌手', albumKey: '歌手::专辑', trackNo: i + 1, duration: 100, addedAt: Date.now() - i, playCount: 0 });
  sp.put({ id: 'pl1', name: '测试列表', rels: ['demo/t0.mp3', 'demo/t1.mp3', 'demo/t2.mp3', 'demo/t3.mp3'], created: Date.now() });
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 6; i++) { const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' }); Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' }); files.push(f); }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(700);

console.log('1) 歌曲列表的行不该可拖:', await ev(`JSON.stringify({ draggable: document.querySelector('#view .trow')?.draggable })`));

await ev(`document.querySelector('#nav button[data-tab="playlists"]').click()`);
await sleep(700);
await ev(`document.querySelector('#view .plcard[data-smart], #view .plcard')?.click()`);
await sleep(800);
// 上面的点击可能落在「喜欢的音乐」上；直接用 nav 进详情更稳
await ev(`(async () => { const v = window.__musicDebug.views; v.nav.detail = { type: 'playlist', key: 'pl1', title: '测试列表' }; v.render(); })()`);
await sleep(800);

const state = `(async () => {
  const db = await import('/js/db.js');
  const pls = await db.getPlaylists();
  const p = pls.find(x => x.id === 'pl1');
  return JSON.stringify({ rows: [...document.querySelectorAll('#view .trow')].map(r => r.dataset.rel), rels: p.rels });
})()`;
console.log('2) 进详情后:', await ev(state));

console.log('3) 把第 1 行拖到第 3 行');
console.log('   →', await ev(`(async () => {
  const rows = [...document.querySelectorAll('#view .trow')];
  const from = rows[0], to = rows[2];
  const dt = new DataTransfer();
  from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  return 'dragged';
})()`));
await sleep(1200);
console.log('   事件后:', await ev(state));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);