import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：CSS 拆分前后的像素级截图对比
// 关掉动效（prefers-reduced-motion）+ 浅色主题（无程序化背景）+ 不播放，
// 让截图完全确定；拆分前后逐张比对文件哈希。用法：node .smoke/css-split-check.mjs <标签>
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const TAG = process.argv[2] || 'before';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9343;
const OUT = `ROOT + '.smoke'/css-${TAG}`;
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-css-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1600,1000', 'about:blank',
], { stdio: 'ignore' });

async function waitPort() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return r.json(); } catch {}
    await sleep(500);
  }
  throw new Error('CDP 未就绪');
}
const ver = await waitPort();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    errors.push('EXCEPTION: ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text));
  }
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
    errors.push(`CONSOLE.${msg.params.type}: ` + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '));
  }
};
function send(method, params = {}, sessionId) {
  const mid = ++id;
  const payload = { id: mid, method, params };
  if (sessionId) payload.sessionId = sessionId;
  ws.send(JSON.stringify(payload));
  return new Promise((res, rej) => pending.set(mid, { res, rej }));
}

let sessionId = null;
for (let i = 0; i < 40 && !sessionId; i++) {
  const { targetInfos } = await send('Target.getTargets');
  const t = targetInfos.find(x => x.type === 'page');
  if (t) { const r = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true }); sessionId = r.sessionId; }
  else await sleep(300);
}
await send('Runtime.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);
// 关键：关掉动效，截图才确定
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const hashes = {};
async function shot(name) {
  await sleep(900);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  const buf = Buffer.from(data, 'base64');
  writeFileSync(`${OUT}/${name}.png`, buf);
  hashes[name] = createHash('sha1').update(buf).digest('hex').slice(0, 16);
}

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
await evaluate(`
(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'playlists', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sp = tx.objectStore('playlists'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 24; i++) {
    st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: '歌手' + (i % 3), album: '专辑' + (i % 4), albumArtist: '歌手' + (i % 3),
      albumKey: '歌手' + (i % 3) + '::专辑' + (i % 4), trackNo: (i % 12) + 1, duration: 120 + i * 7,
      addedAt: 1700000000000 - i * 1000, liked: i % 9 === 0, playCount: i % 5, lastPlayed: i % 3 ? 1700000000000 - i * 60000 : undefined });
  }
  sp.put({ id: 'pl1', name: '我的列表', rels: ['demo/t0.mp3', 'demo/t1.mp3'], created: 1700000000000, trackIds: [] });
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2200);
await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 24; i++) {
    const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' });
    files.push(f);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(600);

for (const tab of ['songs', 'albums', 'artists', 'folders', 'playlists', 'stats', 'settings']) {
  await evaluate(`document.querySelector('#nav button[data-tab="${tab}"]').click()`);
  await shot(tab);
}
await evaluate(`document.querySelector('#nav button[data-tab="albums"]').click()`);
await sleep(400);
await evaluate(`document.querySelector('.acard')?.click()`);
await shot('album-detail');

// 多选态：覆盖 .sel-check / .sel-bar / body.selecting
await evaluate(`document.querySelector('#nav button[data-tab="songs"]').click()`);
await sleep(400);
await evaluate(`(() => {
  const rows = document.querySelectorAll('.trow');
  const r = rows[1].getBoundingClientRect();
  const opts = { bubbles: true, clientX: r.left + 40, clientY: r.top + 10, pointerId: 1 };
  rows[1].dispatchEvent(new PointerEvent('pointerdown', opts));
})()`);
await sleep(900);
await evaluate(`document.querySelectorAll('.trow')[1].dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`);
await shot('selecting');
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
await sleep(300);

// 菜单与对话框
await evaluate(`(() => { const r = document.querySelector('.trow .t-more').getBoundingClientRect(); document.querySelector('.trow .t-more').click(); })()`);
await shot('menu');
await evaluate(`document.querySelector('.menu')?.remove()`);

// 全屏页与队列抽屉
await evaluate(`window.__musicDebug.np.toggleNP()`);
await shot('np');
await evaluate(`window.__musicDebug.np.toggleQueue(true)`);
await shot('queue');

// 深色主题
await evaluate(`window.__musicDebug.np.toggleQueue(false); window.__musicDebug.np.closeNP();`);
await sleep(300);
await evaluate(`import('/js/prefs.js').then(m => { m.setPref('theme', 'dark'); m.applyTheme('dark'); })`);
await sleep(500);
await evaluate(`document.querySelector('#nav button[data-tab="songs"]').click()`);
await shot('dark-songs');

writeFileSync(`${OUT}/hashes.json`, JSON.stringify(hashes, null, 1));
console.log('截图哈希:');
for (const [k, v] of Object.entries(hashes)) console.log('  ' + k.padEnd(14) + v);

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
