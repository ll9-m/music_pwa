// 零依赖 CDP 检查：播放条上的「切换壁纸」按钮
// 用法：node .smoke/pb-wallpaper-btn-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9364;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-pbwp-${Date.now()}`,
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
  const root = await navigator.storage.getDirectory();
  const wdir = await root.getDirectoryHandle('pbwp', { create: true });
  for (let i = 0; i < 4; i++) {
    const c = new OffscreenCanvas(64, 40); const g = c.getContext('2d');
    g.fillStyle = 'hsl(' + (i * 90) + ',70%,50%)'; g.fillRect(0, 0, 64, 40);
    const fh = await wdir.getFileHandle('w' + i + '.png', { create: true });
    const w = await fh.createWritable(); await w.write(await c.convertToBlob({ type: 'image/png' })); await w.close();
  }
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['handles', 'tracks'], 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  const st = tx.objectStore('tracks');
  st.put({ rel: 'demo/t0.mp3', name: 't0.mp3', title: '测试', artist: 'a', album: 'b', albumArtist: 'a', albumKey: 'a::b', trackNo: 1, duration: 100, addedAt: Date.now(), playCount: 0 });
  await new Promise(r => tx.oncomplete = r);
  const W = await import('/js/wallpaper.js');
  await W.loadFrom(wdir);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`(async () => {
  const D = window.__musicDebug;
  const f = new File([new Uint8Array(8)], 't0.mp3', { type: 'audio/mpeg' });
  Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t0.mp3' });
  D.scanner.setFiles([f]);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(600);

const probe = `(async () => {
  const b = document.querySelector('#playbar .c-wallpaper');
  const s = (await import('/js/wallpaper.js')).snapshot();
  const toast = [...document.querySelectorAll('#toasts .toast')].pop()?.textContent || null;
  return JSON.stringify({ btn: !!b, label: b?.getAttribute('aria-label'), inButtons: !!b?.closest('.pb-buttons'),
    afterPlay: !!document.querySelector('#playbar .c-next') && b?.compareDocumentPosition(document.querySelector('#playbar .c-repeat')) & 4,
    index: s.index, count: s.count, on: s.on, toast });
})()`;

console.log('1) 按钮位置:', await ev(probe));

console.log('2) 壁纸没开时点击');
await ev(`document.querySelector('#playbar .c-wallpaper').click()`);
await sleep(400);
console.log('   →', await ev(probe));

console.log('3) 打开壁纸后点击');
await ev(`(async () => { const P = await import('/js/prefs.js'); P.setPref('wallpaperOn', true); P.setPref('theme', 'glass'); P.applyTheme('glass'); (await import('/js/wallpaper.js')).syncTheme(); })()`);
await sleep(1500);
await ev(`document.querySelector('#playbar .c-wallpaper').click()`);
await sleep(1200);
console.log('   →', await ev(probe));
await ev(`document.querySelector('#playbar .c-wallpaper').click()`);
await sleep(1200);
console.log('   再点一次 →', await ev(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);
