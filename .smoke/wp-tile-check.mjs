import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：壁纸选择器里三种类型的格子渲染是否正确
// 用 wallpaper.useItems 造假条目（不需要真实文件）。用法：node .smoke/wp-tile-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9355;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-tile-${Date.now()}`,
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

await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `
(async () => {
  const W = await import('/js/wallpaper.js');
  const P = await import('/js/prefs.js');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  W.useItems([
    { title: '图片壁纸', kind: 'image', url: png },
    { title: '视频壁纸', kind: 'video', url: 'blob:fake-video' },
    { title: '网页壁纸', kind: 'web', rel: 'x', entry: 'index.html' },
  ]);
  P.setPref('wallpaperOn', true);
  P.setPref('theme', 'glass'); P.applyTheme('glass');
  W.syncTheme();
  document.querySelector('#nav button[data-tab="settings"]').click();
})()` }, sid);
await sleep(1500);
await send('Runtime.evaluate', { returnByValue: true, expression: `document.getElementById('btnWpGrid').click()` }, sid);
await sleep(1200);

const r = await send('Runtime.evaluate', { returnByValue: true, expression: `JSON.stringify([...document.querySelectorAll('#wpPicker .wp-tile')].map(t => ({
  n: t.querySelector('.wp-n').textContent,
  img: !!t.querySelector('img'),
  kindText: t.querySelector('.wp-kind')?.textContent.trim() || null,
  kindIcon: !!t.querySelector('.wp-kind svg'),
  title: t.title,
})))` }, sid);
const tiles = JSON.parse(r.result.value);
console.log('选择器格子:');
for (const t of tiles) console.log('  ' + JSON.stringify(t));

const ok = tiles.length === 3
  && tiles[0].img === true && tiles[0].kindText === null
  && tiles[1].img === false && tiles[1].kindIcon === true
  && tiles[2].img === false && tiles[2].kindText === '网页';
console.log(ok ? '\n类型渲染正确：图片用缩略图、视频用播放图标、网页用文字' : '\n类型渲染有问题');
console.log('控制台错误:', errors.length ? errors.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill(); process.exit(0);