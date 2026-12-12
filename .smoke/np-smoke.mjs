import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 冒烟：播放条 / 全屏「正在播放」/ 队列抽屉
// 重构 np.js 前后各跑一次做对比。用法：node .smoke/np-smoke.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9342;
const OUT = ROOT + '.smoke';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-np-${Date.now()}`,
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
}

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
console.log('1) 注入曲目 + 封面');
console.log('   →', await evaluate(`
(async () => {
  const c = new OffscreenCanvas(64, 64); const g = c.getContext('2d');
  g.fillStyle = '#3b82f6'; g.fillRect(0, 0, 64, 64);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'art', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sa = tx.objectStore('art'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 5; i++) {
    st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: '歌手' + i, album: '专辑', albumArtist: '歌手' + i, albumKey: '歌手' + i + '::专辑',
      trackNo: i + 1, duration: 8, addedAt: Date.now() - i * 1000, playCount: 0 });
    sa.put({ key: '歌手' + i + '::专辑', blob });
  }
  await new Promise(r => tx.oncomplete = r);
  return 'seeded';
})()`));

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2200);
console.log('2) 挂文件（含 .lrc）并播放');
console.log('   →', await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const rate = 44100, sec = 8, n = rate * sec, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wr(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * 12000), true);
  const files = [];
  for (let i = 0; i < 5; i++) {
    const f = new File([buf], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' });
    files.push(f);
    const lrc = new File(['[00:00.00]第一行\\n[00:02.00]第二行\\n[00:04.00]第三行\\n'], 't' + i + '.lrc', { type: 'text/plain' });
    Object.defineProperty(lrc, 'webkitRelativePath', { value: 'root/demo/t' + i + '.lrc' });
    files.push(lrc);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
  D.player.playRels(['demo/t0.mp3', 'demo/t1.mp3', 'demo/t2.mp3'], 'demo/t0.mp3');
  return 'playing';
})()`));

await sleep(3000);

const probe = `JSON.stringify((() => {
  const bar = document.getElementById('playbar');
  const np = document.getElementById('np');
  const q = document.getElementById('queueDrawer');
  const txt = (sel, root = document) => { const e = root.querySelector(sel); return e ? e.textContent.trim() : null; };
  return {
    barHidden: bar.classList.contains('hidden'),
    barT1: txt('.t1', bar), barT2: txt('.t2', bar),
    barPlayIcon: !!bar.querySelector('.c-play svg'),
    barShuffleActive: bar.querySelector('.c-shuffle').classList.contains('active'),
    barRepeatActive: bar.querySelector('.c-repeat').classList.contains('active'),
    barSeekVal: bar.querySelector('#pbSeek').value,
    barVolVal: bar.querySelector('#pbVol').value,
    barTCur: txt('.t-cur', bar), barTDur: txt('.t-dur', bar),
    barThumb: !!bar.querySelector('.thumb-slot .thumb'),
    npOpen: np.classList.contains('open'),
    npBodyClass: document.body.classList.contains('np-open'),
    npTitle: txt('.np-title', np), npArtist: txt('.np-artist', np), npAlbum: txt('.np-album', np),
    npLyricsOn: np.classList.contains('lyrics-on'),
    npLrcLines: np.querySelectorAll('.lrc-line').length,
    npLrcActive: !!np.querySelector('.lrc-line.active'),
    npArtShown: !np.querySelector('#npArt').hidden,
    npSeekVal: np.querySelector('#seek').value,
    npTCur: txt('#tCur', np),
    queueOpen: q ? q.classList.contains('open') : null,
    queueRows: q ? q.querySelectorAll('.q-row').length : null,
    queueNow: q ? q.querySelectorAll('.q-now').length : null,
    queueCount: q ? txt('#qCount', q) : null,
    playing: window.__musicDebug.player.isPlaying(),
  };
})())`;

const result = {};
result.initial = JSON.parse(await evaluate(probe));
console.log('3) 播放条初始:', JSON.stringify(result.initial));
await shot('np-1-playbar');

await evaluate(`window.__musicDebug.np.toggleNP()`);
await sleep(1500);
result.npOpen = JSON.parse(await evaluate(probe));
console.log('4) 全屏页:', JSON.stringify(result.npOpen));
await shot('np-2-fullscreen');

await evaluate(`window.__musicDebug.np.toggleQueue(true)`);
await sleep(900);
result.queue = JSON.parse(await evaluate(probe));
console.log('5) 队列抽屉:', JSON.stringify(result.queue));
await shot('np-3-queue');

await evaluate(`window.__musicDebug.np.toggleQueue(false); window.__musicDebug.np.closeNP();`);
await sleep(900);
result.closed = JSON.parse(await evaluate(probe));
console.log('6) 全部关闭:', JSON.stringify(result.closed));

writeFileSync(`${OUT}/np-smoke.json`, JSON.stringify(result, null, 1));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource|无法读取|无法播放|MediaError/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
