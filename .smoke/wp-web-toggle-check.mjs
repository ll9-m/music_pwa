import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：网页壁纸开关（关掉后网页不再参与轮播，再打开能回来）
// 用法：node .smoke/wp-web-toggle-check.mjs
import { spawn } from 'node:child_process';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9352;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-wptoggle-${Date.now()}`,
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

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
console.log('1) 建目录：1 张图 + 1 个网页壁纸');
await evaluate(`
(async () => {
  const root = await navigator.storage.getDirectory();
  const wdir = await root.getDirectoryHandle('toggle', { create: true });
  const put = async (dir, name, data) => {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(data); await w.close();
  };
  const c = new OffscreenCanvas(64, 64); const g = c.getContext('2d');
  g.fillStyle = '#2563eb'; g.fillRect(0, 0, 64, 64);
  await put(wdir, 'pic.png', await c.convertToBlob({ type: 'image/png' }));
  const sub = await wdir.getDirectoryHandle('web', { create: true });
  await put(sub, 'index.html', '<!DOCTYPE html><html><body style="background:#0a7d5f"></body></html>');

  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction('handles', 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  await new Promise(r => tx.oncomplete = r);

  const W = await import('/js/wallpaper.js');
  const P = await import('/js/prefs.js');
  P.setPref('wallpaperWebOn', true);
  await W.loadFrom(wdir);
  P.setPref('wallpaperOn', true); P.setPref('wallpaperSwitch', 'timer');
  P.setPref('theme', 'glass'); P.applyTheme('glass');
  W.syncTheme();
})()`);
await sleep(1200);

const probe = `(async () => {
  const s = (await import('/js/wallpaper.js')).snapshot();
  const f = document.querySelector('#wallpaperLayer iframe');
  return JSON.stringify({ count: s.count, skipped: s.skipped, kinds: s.items.map(i => i.kind),
    iframeNow: !!f, sw: document.getElementById('swWpWeb')?.checked ?? null });
})()`;

await evaluate(`document.querySelector('#nav button[data-tab="settings"]').click()`);
await sleep(800);
console.log('2) 开关打开:', await evaluate(probe));

await evaluate(`document.getElementById('swWpWeb').click()`);
await sleep(2500);
console.log('   关掉后:', await evaluate(probe));

await evaluate(`document.getElementById('swWpWeb').click()`);
await sleep(2500);
console.log('   再打开:', await evaluate(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);