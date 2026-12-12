import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：选择器缩略图确实是 160px 小图，而不是 4K 原图
// 用法：node .smoke/wp-thumb-size-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9356;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-thumb-${Date.now()}`,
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
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(3000);

const r0 = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `
(async () => {
  const root = await navigator.storage.getDirectory();
  const wdir = await root.getDirectoryHandle('big', { create: true });
  // 一张 3840×2160 的图
  const c = new OffscreenCanvas(3840, 2160); const g = c.getContext('2d');
  g.fillStyle = '#2563eb'; g.fillRect(0, 0, 3840, 2160);
  g.fillStyle = '#fff'; g.font = '200px sans-serif'; g.fillText('4K', 200, 600);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const fh = await wdir.getFileHandle('big.png', { create: true });
  const w = await fh.createWritable(); await w.write(blob); await w.close();

  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction('handles', 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  await new Promise(r => tx.oncomplete = r);

  const W = await import('/js/wallpaper.js');
  const P = await import('/js/prefs.js');
  const t0 = performance.now();
  const n = await W.loadFrom(wdir);
  const ms = Math.round(performance.now() - t0);
  P.setPref('wallpaperOn', true); P.setPref('theme', 'glass'); P.applyTheme('glass');
  W.syncTheme();
  document.querySelector('#nav button[data-tab="settings"]').click();
  return JSON.stringify({ loaded: n, scanMs: ms, snap: W.snapshot() });
})()` }, sid);
console.log('1) 载入 4K 壁纸:', r0.result.value);

await sleep(1200);
await send('Runtime.evaluate', { returnByValue: true, expression: `document.getElementById('btnWpGrid').click()` }, sid);
await sleep(1500);
const r1 = await send('Runtime.evaluate', { returnByValue: true, expression: `JSON.stringify((() => {
  const img = document.querySelector('#wpPicker .wp-tile img');
  return { src: img ? img.src.slice(0, 12) : null, natural: img ? [img.naturalWidth, img.naturalHeight] : null };
})())` }, sid);
console.log('2) 选择器里的缩略图:', r1.result.value);
const info = JSON.parse(r1.result.value);
console.log(info.natural && info.natural[0] <= 160 ? '缩略图是 160px 小图（不是 4K 原图）' : '缩略图不是小图！');
console.log('控制台错误:', errors.length ? errors.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill(); process.exit(0);