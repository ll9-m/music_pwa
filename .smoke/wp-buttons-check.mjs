// 检查：播放条 / 大屏页的壁纸按钮（列表弹窗 + 下一张）与设置页共用同一弹窗
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9368;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-wpbtn2-${Date.now()}`,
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
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sid);
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};
const shot = async (name) => {
  await sleep(700);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sid);
  (await import('node:fs')).writeFileSync('D:/env/projects/music_pwa/.smoke/' + name + '.png', Buffer.from(data, 'base64'));
};

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`(async () => {
  const root = await navigator.storage.getDirectory();
  const wdir = await root.getDirectoryHandle('wp', { create: true });
  for (let i = 0; i < 6; i++) {
    const c = new OffscreenCanvas(320, 180); const g = c.getContext('2d');
    g.fillStyle = 'hsl(' + (i * 60) + ',65%,45%)'; g.fillRect(0, 0, 320, 180);
    g.fillStyle = '#fff'; g.font = '48px sans-serif'; g.fillText('壁纸 ' + (i + 1), 20, 105);
    const fh = await wdir.getFileHandle('w' + i + '.png', { create: true });
    const w = await fh.createWritable(); await w.write(await c.convertToBlob({ type: 'image/png' })); await w.close();
  }
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['handles', 'tracks'], 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  tx.objectStore('tracks').put({ rel: 'demo/t0.mp3', name: 't0.mp3', title: '测试', artist: 'a', album: 'b', albumArtist: 'a', albumKey: 'a::b', trackNo: 1, duration: 100, addedAt: Date.now(), playCount: 0 });
  await new Promise(r => tx.oncomplete = r);
  const W = await import('/js/wallpaper.js');
  // 模拟目录已通过设置页被用户选择、壁纸开关已开启；目录句柄和偏好都应由此持久保存。
  localStorage.setItem('music-pwa-prefs', JSON.stringify({ wallpaperOn:true, theme:'glass' }));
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
  const P = await import('/js/prefs.js');
  P.setPref('wallpaperOn', true); P.setPref('theme', 'glass'); P.applyTheme('glass');
  (await import('/js/wallpaper.js')).syncTheme();
})()`);
await sleep(1500);

console.log('1) 播放条按钮:', await ev(`JSON.stringify({
  list: !!document.querySelector('#playbar .c-wallpaper-list'),
  next: !!document.querySelector('#playbar .c-wallpaper'),
  listLabel: document.querySelector('#playbar .c-wallpaper-list')?.getAttribute('aria-label'),
  nextLabel: document.querySelector('#playbar .c-wallpaper')?.getAttribute('aria-label'),
})`));

await ev(`document.querySelector('#playbar .c-wallpaper-list').click()`);
await sleep(1200);
console.log('2) 点「选择壁纸」:', await ev(`JSON.stringify({
  dialogOpen: !!document.querySelector('dialog.wp-dialog')?.open,
  tiles: document.querySelectorAll('.wp-dialog .wp-tile').length,
  now: document.querySelector('.wp-dlg-now')?.textContent,
})`));
await shot('wp-dialog-from-playbar');

await ev(`document.querySelectorAll('.wp-dialog .wp-tile')[3].click()`);
await sleep(1200);
console.log('3) 选了第 4 张:', await ev(`(async () => {
  const s = (await import('/js/wallpaper.js')).snapshot();
  return JSON.stringify({ dialogOpen: !!document.querySelector('dialog.wp-dialog')?.open, index: s.index });
})()`));

console.log('4) 播放条「下一张」:');
await ev(`document.querySelector('#playbar .c-wallpaper').click()`);
await sleep(1000);
console.log('   →', await ev(`(async () => JSON.stringify({ index: (await import('/js/wallpaper.js')).snapshot().index }))()`));

console.log('5) 大屏页按钮:');
await ev(`window.__musicDebug.np.toggleNP()`);
await sleep(1200);
console.log('   →', await ev(`JSON.stringify({
  list: !!document.querySelector('#np .c-wallpaper-list'),
  next: !!document.querySelector('#np .c-wallpaper-next'),
})`));
await ev(`document.querySelector('#np .c-wallpaper-list').click()`);
await sleep(1000);
console.log('   弹窗:', await ev(`JSON.stringify({ open: !!document.querySelector('dialog.wp-dialog')?.open })`));
await ev(`document.querySelector('.wp-dlg-close').click()`);
await sleep(400);

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);