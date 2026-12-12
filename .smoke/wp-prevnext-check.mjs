import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：壁纸手动切换（上一张 / 下一张）与设置页入口
// 用法：node .smoke/wp-prevnext-check.mjs
import { spawn } from 'node:child_process';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9349;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-wpnav-${Date.now()}`,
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
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

await send('Page.navigate', { url: URL_ }, sid);
await sleep(2500);
console.log('1) 建 4 张纯色壁纸并载入');
console.log('   →', await evaluate(`
(async () => {
  const root = await navigator.storage.getDirectory();
  const wdir = await root.getDirectoryHandle('wp', { create: true });
  for (const [i, color] of ['#e11d48', '#2563eb', '#16a34a', '#f59e0b'].entries()) {
    const c = new OffscreenCanvas(64, 64); const g = c.getContext('2d');
    g.fillStyle = color; g.fillRect(0, 0, 64, 64);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const fh = await wdir.getFileHandle('pic' + i + '.png', { create: true });
    const w = await fh.createWritable(); await w.write(blob); await w.close();
  }
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction('handles', 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  await new Promise(r => tx.oncomplete = r);

  const W = await import('/js/wallpaper.js');
  const P = await import('/js/prefs.js');
  const n = await W.loadFrom(wdir);
  P.setPref('wallpaperOn', true);
  P.setPref('wallpaperSwitch', 'timer');
  P.setPref('wallpaperMode', 'sequence');
  P.setPref('theme', 'glass'); P.applyTheme('glass');
  W.syncTheme();
  return JSON.stringify({ loaded: n, snap: W.snapshot() });
})()`));

const probe = `(async () => {
  const s = (await import('/js/wallpaper.js')).snapshot();
  const slide = document.querySelector('#wallpaperLayer .wp-slide.on');
  const img = slide && slide.querySelector('img.wp-media');
  return JSON.stringify({ index: s.index, count: s.count, shows: img ? img.src.slice(-22) : null,
    label: document.getElementById('wpNow')?.textContent.trim() || null,
    prevBtn: !!document.getElementById('btnWpPrev'), nextBtn: !!document.getElementById('btnWpNext') });
})()`;

await evaluate(`document.querySelector('#nav button[data-tab="settings"]').click()`);
await sleep(900);
console.log('2) 设置页入口:', await evaluate(probe));

const clickNext = `document.getElementById('btnWpNext').click()`;
const clickPrev = `document.getElementById('btnWpPrev').click()`;

await evaluate(clickNext); await sleep(900);
console.log('   点下一张 →', await evaluate(probe));
await evaluate(clickNext); await sleep(900);
console.log('   点下一张 →', await evaluate(probe));
await evaluate(clickPrev); await sleep(900);
console.log('   点上一张 →', await evaluate(probe));
await evaluate(clickPrev); await sleep(900);
console.log('   点上一张（回绕）→', await evaluate(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);