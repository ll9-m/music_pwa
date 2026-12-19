// 检查：壁纸播放列表（加入 / 移出 / 顺序 / 轮播按列表走）
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9371;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-wpplaylist-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--autoplay-policy=no-user-gesture-required',
  '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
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
  const wdir = await root.getDirectoryHandle('pl', { create: true });
  for (let i = 0; i < 5; i++) {
    const c = new OffscreenCanvas(320, 180); const g = c.getContext('2d');
    g.fillStyle = 'hsl(' + (i * 70) + ',65%,45%)'; g.fillRect(0, 0, 320, 180);
    g.fillStyle = '#fff'; g.font = '48px sans-serif'; g.fillText('W' + i, 20, 105);
    const fh = await wdir.getFileHandle('w' + i + '.png', { create: true });
    const w = await fh.createWritable(); await w.write(await c.convertToBlob({ type: 'image/png' })); await w.close();
  }
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['handles', 'tracks'], 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  tx.objectStore('tracks').put({ rel: 'demo/t0.mp3', name: 't0.mp3', title: '测试', artist: 'a', album: 'b', albumArtist: 'a', albumKey: 'a::b', trackNo: 1, duration: 100, addedAt: Date.now(), playCount: 0 });
  await new Promise(r => tx.oncomplete = r);
  const W = await import('/js/wallpaper.js');
  localStorage.setItem('music-pwa-prefs', JSON.stringify({ wallpaperOn:true, theme:'glass' }));
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`(async () => {
  const D = window.__musicDebug;
  const f = new File([new Uint8Array(8)], 't0.mp3', { type: 'audio/mpeg' });
  Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t0.mp3' });
  D.scanner.setFiles([f]);
  await D.views.loadFromDB(); D.views.render();
  const P = await import('/js/prefs.js');
  P.setPref('wallpaperOn', true); P.setPref('theme', 'glass'); P.applyTheme('glass');
  (await import('/js/wallpaper.js')).syncTheme();
})()`);
await sleep(1200);

await ev(`document.querySelector('#playbar .c-wallpaper-list').click()`);
await sleep(1200);

const probe = `(async () => {
  const s = (await import('/js/wallpaper.js')).snapshot();
  return JSON.stringify({ count: s.count, playlist: s.playlist, playCount: s.playCount,
    cells: document.querySelectorAll('.wp-cell').length,
    marked: document.querySelectorAll('.wp-cell.in').length,
    now: document.querySelector('.wp-dlg-now')?.textContent });
})()`;
console.log('1) 初始:', await ev(probe));

console.log('2) 把第 2、4 张加入播放列表');
await ev(`document.querySelectorAll('.wp-cell .wp-add')[1].click()`);
await sleep(300);
await ev(`document.querySelectorAll('.wp-cell .wp-add')[3].click()`);
await sleep(400);
console.log('   →', await ev(probe));

console.log('3) 切到「播放列表」页签');
await ev(`document.querySelector('#wpTabs [data-tab="play"]').click()`);
await sleep(500);
console.log('   →', await ev(`JSON.stringify({
  rows: [...document.querySelectorAll('.wp-prow')].map(r => r.querySelector('.wp-prow-title').textContent),
  now: document.querySelector('.wp-dlg-now')?.textContent,
})`));

console.log('4) 下移第 1 行');
await ev(`document.querySelectorAll('.wp-prow')[0].querySelector('[data-act="down"]').click()`);
await sleep(400);
console.log('   →', await ev(`JSON.stringify([...document.querySelectorAll('.wp-prow')].map(r => r.querySelector('.wp-prow-title').textContent))`));

console.log('5) 轮播应按列表走（下一张只在这两张之间切）');
const cycle = [];
for (let i = 0; i < 4; i++) {
  await ev(`(async () => { (await import('/js/wallpaper.js')).nextItem(); })()`);
  await sleep(900);
  cycle.push(await ev(`(async () => { const s = (await import('/js/wallpaper.js')).snapshot(); return s.items[s.index].title; })()`));
}
console.log('   →', JSON.stringify(cycle));

console.log('6) 移出第 1 行');
await ev(`document.querySelectorAll('.wp-prow')[0].querySelector('[data-act="rm"]').click()`);
await sleep(400);
console.log('   →', await ev(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);