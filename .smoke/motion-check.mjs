import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：动效模块行为
// 用法：node .smoke/motion-check.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9338;
const OUT = ROOT + '.smoke';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-motion-${Date.now()}`,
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

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function shot(name) {
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(600);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  console.log(`  · 截图 ${name}.png`);
}

console.log('1) 注入曲目');
await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
console.log('   →', await evaluate(`
(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 30; i++) {
    st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: '歌手' + (i % 3), album: '专辑' + (i % 4), albumArtist: '歌手' + (i % 3),
      albumKey: '歌手' + (i % 3) + '::专辑' + (i % 4), trackNo: i + 1, duration: 120 + i, addedAt: Date.now() - i * 1000, playCount: 0 });
  }
  await new Promise(r => tx.oncomplete = r);
  return 'seeded';
})()`));

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2200);
await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 30; i++) {
    const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' });
    files.push(f);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(600);

const probe = `JSON.stringify((() => {
  const rows = [...document.querySelectorAll('.trow, .arow, .acard, .plcard')];
  const first = rows[0];
  return {
    motionOn: document.documentElement.classList.contains('motion-on'),
    viewIn: document.getElementById('view').classList.contains('mv-in'),
    rows: rows.length,
    withIndex: rows.filter(r => r.style.getPropertyValue('--i') !== '').length,
    firstIdx: rows.slice(0, 4).map(r => r.style.getPropertyValue('--i')),
    maxIdx: rows.length ? Math.max(...rows.map(r => Number(r.style.getPropertyValue('--i') || 0))) : 0,
    rowOpacity: first ? getComputedStyle(first).opacity : null,
    rowAnim: first ? getComputedStyle(first).animationName : null,
  };
})())`;

console.log('2) 导航切换应播转场');
await evaluate(`document.querySelector('#nav button[data-tab="artists"]').click()`);
await sleep(120);
console.log('   →', await evaluate(probe));
await sleep(1200);
console.log('   动画结束后：', await evaluate(probe));

console.log('3) 同视图内重渲染（搜索）不应重播');
await evaluate(`document.querySelector('#nav button[data-tab="songs"]').click()`);
await sleep(1200);
await evaluate(`(() => { const i = document.querySelector('.search-wrap input'); if (i) { i.value = '第 1'; i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
await sleep(200);
console.log('   →', await evaluate(probe));

console.log('4) 减少动态效果时应完全没有动效');
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
await sleep(300);
await evaluate(`document.querySelector('#nav button[data-tab="albums"]').click()`);
await sleep(500);
console.log('   →', await evaluate(probe));
await shot('motion-reduced');

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
