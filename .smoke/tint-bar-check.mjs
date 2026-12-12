import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：播放条光带 + 侧栏边缘光（浅色 / 深色）
// 用法：node .smoke/tint-bar-check.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9335;
const OUT = ROOT + '.smoke';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-tintbar-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required',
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
if (!sessionId) throw new Error('找不到页面 target');

await send('Runtime.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function navigate(url) {
  await send('Page.navigate', { url }, sessionId);
  await sleep(2500);
}
async function shot(name, w = 1600, h = 1000) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(900);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  console.log(`  · 截图 ${name}.png`);
}

console.log('1) 注入曲目与封面');
await navigate(URL_);
console.log('   →', await evaluate(`
(async () => {
  const covers = [];
  for (const [artist, album, color] of [['夜航西飞', '晚风信笺', '#ff4d6d'], ['林陌', '潮汐记', '#3b82f6']]) {
    const c = new OffscreenCanvas(64, 64);
    const g = c.getContext('2d');
    g.fillStyle = color; g.fillRect(0, 0, 64, 64);
    covers.push({ key: artist + '::' + album, blob: await c.convertToBlob({ type: 'image/png' }) });
  }
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'art', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sa = tx.objectStore('art'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 6; i++) {
    const a = i % 2 ? ['林陌', '潮汐记'] : ['夜航西飞', '晚风信笺'];
    st.put({ rel: 'demo/' + a[0] + '/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: a[0], album: a[1], albumArtist: a[0], albumKey: a[0] + '::' + a[1],
      trackNo: i + 1, duration: 120 + i * 7, addedAt: Date.now() - i * 1000, playCount: 0 });
  }
  for (const c of covers) sa.put(c);
  await new Promise(r => tx.oncomplete = r);
  return 'seeded';
})()`));

console.log('2) 重载并挂上文件来源');
await navigate(URL_);
await sleep(1200);
console.log('   →', await evaluate(`
(async () => {
  const D = window.__musicDebug;
  if (!D) return 'NO_DEBUG';
  const rate = 8000, n = rate * 8, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wr(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * 12000), true);
  const files = [];
  for (let i = 0; i < 6; i++) {
    const a = i % 2 ? '林陌' : '夜航西飞';
    const f = new File([buf], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/' + a + '/t' + i + '.mp3' });
    files.push(f);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
  return 'rendered';
})()`));

console.log('3) 播放（不 await：播放 promise 在无头环境可能一直挂起）');
await evaluate(`(() => { window.__musicDebug.player.playRels(['demo/夜航西飞/t0.mp3'], 'demo/夜航西飞/t0.mp3'); return 1; })()`);
await sleep(3000);

const probe = `JSON.stringify({
  tintOn: document.documentElement.classList.contains('tint-on'),
  accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
  barHidden: document.getElementById('playbar').classList.contains('hidden'),
  playing: window.__musicDebug.player.isPlaying(),
  energy: getComputedStyle(document.getElementById('playbar')).getPropertyValue('--tint-energy').trim(),
})`;
console.log('   →', await evaluate(probe));
await shot('tint-bar-light');

console.log('4) 深色主题');
await evaluate(`import('/js/prefs.js').then(m => { m.setPref('theme', 'dark'); m.applyTheme('dark'); })`);
await sleep(1500);
console.log('   →', await evaluate(probe));
await shot('tint-bar-dark');

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource|无法读取|无法播放/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close();
edge.kill();
server.kill();
console.log('\n完成');
process.exit(0);
