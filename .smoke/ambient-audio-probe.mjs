import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 探针：量化「海面对音乐节奏的响应」
// 合成一段 120BPM 的鼓点（底鼓 + 镲），在液态玻璃主题下播放，
// 高频采样 ambient 的 bass/energy/beat 与涟漪数量，看动态范围到底有多大。
// 用法：node .smoke/ambient-audio-probe.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9336;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-probe-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required',
  '--window-size=1280,800', 'about:blank',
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
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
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

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);

// 注入一首曲目 + 封面 + 一段 8 秒的 120BPM 鼓点
console.log('注入数据…');
console.log('   →', await evaluate(`
(async () => {
  const c = new OffscreenCanvas(64, 64); const g = c.getContext('2d');
  g.fillStyle = '#22c55e'; g.fillRect(0, 0, 64, 64);
  const blob = await c.convertToBlob({ type: 'image/png' });   // 事务外先备好：事务里 await 会让事务提前结束
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'art', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sa = tx.objectStore('art'), sk = tx.objectStore('kv');
  sk.clear();
  st.put({ rel: 'demo/t0.mp3', name: 't0.mp3', title: '鼓点测试', artist: 'probe', album: 'probe', albumArtist: 'probe',
    albumKey: 'probe::probe', trackNo: 1, duration: 8, addedAt: Date.now(), playCount: 0 });
  sa.put({ key: 'probe::probe', blob });
  await new Promise(r => tx.oncomplete = r);
  return 'seeded';
})()`));

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2000);

console.log('挂文件 + 切玻璃主题 + 播放…');
console.log('   →', await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const rate = 44100, sec = 8, n = rate * sec, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wr(36, 'data'); v.setUint32(40, n * 2, true);
  const beat = rate * 0.5;   // 120 BPM
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const ph = (i % beat) / rate;                       // 距上一个底鼓的时间
    const kick = ph < 0.18 ? Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-ph * 30)) * ph) * Math.exp(-ph * 16) * 0.95 : 0;
    const ph2 = (i % (beat / 2)) / rate;                // 八分音符的镲
    const hat = ph2 < 0.03 ? (Math.random() * 2 - 1) * Math.exp(-ph2 * 120) * 0.35 : 0;
    const pad = Math.sin(2 * Math.PI * 220 * t) * 0.08;
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, kick + hat + pad)) * 30000, true);
  }
  const f = new File([buf], 't0.mp3', { type: 'audio/mpeg' });
  Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t0.mp3' });
  D.scanner.setFiles([f]);
  await D.views.loadFromDB();
  D.views.render();
  const prefs = await import('/js/prefs.js');
  prefs.setPref('theme', 'glass'); prefs.applyTheme('glass');
  D.ambient.syncTheme();
  D.player.playRels(['demo/t0.mp3'], 'demo/t0.mp3');
  return 'playing';
})()`));

await sleep(1500);

// 高频采样 6 秒
const samples = await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const out = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 6000) {
    const s = D.ambient.debugState();
    out.push({ t: Math.round(performance.now() - t0), bass: +s.audio.bass.toFixed(3), mid: +s.audio.mid.toFixed(3),
      high: +s.audio.high.toFixed(3), energy: +s.audio.energy.toFixed(3), pulse: +s.audio.pulse.toFixed(3),
      beat: +s.audio.beat.toFixed(3), ripples: s.ripples, amp: +s.amp.toFixed(3), lightUp: +s.lightUp.toFixed(3) });
    await new Promise(r => requestAnimationFrame(r));
  }
  return JSON.stringify(out);
})()`);

const rows = JSON.parse(samples);
const stat = (k) => {
  const v = rows.map(r => r[k]);
  const min = Math.min(...v), max = Math.max(...v);
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  return `${k}: min ${min.toFixed(3)} / avg ${avg.toFixed(3)} / max ${max.toFixed(3)} / 摆幅 ${(max - min).toFixed(3)}`;
};
console.log(`\n采样 ${rows.length} 帧（6 秒，120BPM = 12 次底鼓）`);
for (const k of ['bass', 'mid', 'high', 'energy', 'pulse', 'beat']) console.log('  ' + stat(k));
const maxRipples = Math.max(...rows.map(r => r.ripples));
const framesWithRipple = rows.filter(r => r.ripples > 0).length;
console.log(`  涟漪：峰值 ${maxRipples} 个，有涟漪的帧 ${framesWithRipple}/${rows.length}`);
console.log(`  浪高系数 amp（应用内真实值）：${stat('amp').replace('amp: ', '')}`);
console.log(`  线框亮度 lightUp（应用内真实值）：${stat('lightUp').replace('lightUp: ', '')}`);

writeFileSync(ROOT + '.smoke/ambient-audio-probe.json', JSON.stringify(rows));
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
