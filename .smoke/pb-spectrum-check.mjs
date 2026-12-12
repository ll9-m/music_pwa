import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：播放条频谱
// 用法：node .smoke/pb-spectrum-check.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9339;
const OUT = ROOT + '.smoke';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-pbspec-${Date.now()}`,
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
await send('Runtime.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function shot(name) {
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(900);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  console.log(`  · 截图 ${name}.png`);
}

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);

console.log('1) 注入曲目与封面 + 真实音频');
console.log('   →', await evaluate(`
(async () => {
  const c = new OffscreenCanvas(64, 64); const g = c.getContext('2d');
  g.fillStyle = '#ff4d6d'; g.fillRect(0, 0, 64, 64);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'art', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sa = tx.objectStore('art'), sk = tx.objectStore('kv');
  sk.clear();
  st.put({ rel: 'demo/t0.mp3', name: 't0.mp3', title: '频谱测试', artist: 'probe', album: 'probe',
    albumArtist: 'probe', albumKey: 'probe::probe', trackNo: 1, duration: 8, addedAt: Date.now(), playCount: 0 });
  sa.put({ key: 'probe::probe', blob });
  await new Promise(r => tx.oncomplete = r);
  return 'seeded';
})()`));

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2000);

console.log('2) 挂文件并播放');
console.log('   →', await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const rate = 44100, sec = 8, n = rate * sec, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wr(36, 'data'); v.setUint32(40, n * 2, true);
  const beat = rate * 0.5;
  for (let i = 0; i < n; i++) {
    const ph = (i % beat) / rate;
    const kick = ph < 0.18 ? Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-ph * 30)) * ph) * Math.exp(-ph * 16) * 0.95 : 0;
    const ph2 = (i % (beat / 2)) / rate;
    const hat = ph2 < 0.03 ? (Math.random() * 2 - 1) * Math.exp(-ph2 * 120) * 0.35 : 0;
    const pad = Math.sin(2 * Math.PI * 220 * (i / rate)) * 0.1 + Math.sin(2 * Math.PI * 1800 * (i / rate)) * 0.05;
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, kick + hat + pad)) * 30000, true);
  }
  const f = new File([buf], 't0.mp3', { type: 'audio/mpeg' });
  Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t0.mp3' });
  D.scanner.setFiles([f]);
  await D.views.loadFromDB();
  D.views.render();
  D.player.playRels(['demo/t0.mp3'], 'demo/t0.mp3');
  return 'playing';
})()`));

await sleep(3000);

const probe = `JSON.stringify((() => {
  const c = document.getElementById('pbSpectrum');
  if (!c) return { canvas: false };
  const g = c.getContext('2d');
  let painted = 0;
  if (c.width && c.height) {
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) painted++;
  }
  const r = c.getBoundingClientRect();
  return {
    canvas: true,
    inPlaybar: c.parentElement.id === 'playbar',
    hidden: c.hidden,
    cssSize: [Math.round(r.width), Math.round(r.height)],
    pixelSize: [c.width, c.height],
    paintedPixels: painted,
    playing: window.__musicDebug.player.isPlaying(),
    npOpen: document.body.classList.contains('np-open'),
  };
})())`;

console.log('3) 播放中应正在绘制');
console.log('   →', await evaluate(probe));
await shot('pb-spectrum');

console.log('4) 打开全屏「正在播放」应停画');
await evaluate(`window.__musicDebug.np.toggleNP()`);
await sleep(1200);
console.log('   →', await evaluate(probe));
await evaluate(`window.__musicDebug.np.toggleNP()`);
await sleep(1500);

console.log('5) 关掉开关应停止并清空');
await evaluate(`document.querySelector('#nav button[data-tab="settings"]').click()`);
await sleep(600);
await evaluate(`document.querySelector('#swBarSpec').click()`);
await sleep(1200);
console.log('   →', await evaluate(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
