// 截图检查：壁纸选择器在「图片 + 视频 + 网页」混合条目下的实际观感
// 用法：node .smoke/wp-picker-shot.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9366;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-pickshot-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
let ver;
for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {} await sleep(500); }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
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

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`(async () => {
  const W = await import('/js/wallpaper.js');
  const P = await import('/js/prefs.js');
  // 用 4 张不同颜色的图 + 4 个视频 + 2 个网页，模拟真实壁纸目录的构成
  const items = [];
  for (let i = 0; i < 4; i++) {
    const c = new OffscreenCanvas(320, 180); const g = c.getContext('2d');
    g.fillStyle = 'hsl(' + (i * 80) + ',65%,45%)'; g.fillRect(0, 0, 320, 180);
    g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('图 ' + i, 20, 100);
    const blob = await c.convertToBlob({ type: 'image/png' });
    items.push({ title: '图片壁纸 ' + i, kind: 'image', url: URL.createObjectURL(blob) });
  }
  for (let i = 0; i < 4; i++) items.push({ title: '视频壁纸 ' + i, kind: 'video', url: 'blob:fake-video-' + i });
  for (let i = 0; i < 2; i++) items.push({ title: '网页壁纸 ' + i, kind: 'web', rel: 'w' + i, entry: 'index.html' });
  W.useItems(items);
  P.setPref('wallpaperOn', true);
  P.setPref('theme', 'glass'); P.applyTheme('glass');
  W.syncTheme();
  document.querySelector('#nav button[data-tab="settings"]').click();
})()`);
await sleep(1500);
await ev(`document.getElementById('btnWpGrid').click()`);
await sleep(1500);

const info = await ev(`JSON.stringify({
  tiles: document.querySelectorAll('#wpPicker .wp-tile').length,
  tileSize: (() => { const t = document.querySelector('#wpPicker .wp-tile'); const r = t.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })(),
  pickerSize: (() => { const p = document.getElementById('wpPicker'); const r = p.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })(),
  imgs: document.querySelectorAll('#wpPicker .wp-tile img').length,
  icons: document.querySelectorAll('#wpPicker .wp-tile .wp-kind svg').length,
  texts: [...document.querySelectorAll('#wpPicker .wp-tile .wp-kind')].map(e => e.textContent.trim()).slice(0, 8),
})`);
console.log('结构:', info);

// 滚到壁纸分区再截图
await ev(`document.getElementById('wpPicker').scrollIntoView({ block: 'center' })`);
await sleep(800);
const { data } = await send('Page.captureScreenshot', { format: 'png' }, sid);
writeFileSync('D:/env/projects/music_pwa/.smoke/wp-picker-shot.png', Buffer.from(data, 'base64'));
console.log('截图: .smoke/wp-picker-shot.png');

ws.close(); edge.kill(); server.kill(); process.exit(0);
