import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 冒烟：列表交互（多选 / 曲目菜单 / 喜欢 / 搜索 / 点击播放）
// 重构 views.js 前后各跑一次做对比。用法：node .smoke/views-interact-smoke.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9341;
const OUT = ROOT + '.smoke';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-interact-${Date.now()}`,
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
async function mouse(type, x, y, button = 'left') {
  await send('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sessionId);
}
async function center(sel, nth = 0) {
  return JSON.parse(await evaluate(`JSON.stringify((() => {
    const el = document.querySelectorAll(${JSON.stringify(sel)})[${nth}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })())`));
}

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
await evaluate(`
(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 30; i++) {
    st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: '歌手' + (i % 3), album: '专辑' + (i % 4), albumArtist: '歌手' + (i % 3),
      albumKey: '歌手' + (i % 3) + '::专辑' + (i % 4), trackNo: i + 1, duration: 120 + i,
      addedAt: Date.now() - i * 1000, playCount: 0 });
  }
  await new Promise(r => tx.oncomplete = r);
})()`);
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
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
await sleep(500);

const result = {};

// 1) 点击行 → 播放
const rowC = await center('.trow', 0);
await mouse('mousePressed', rowC.x, rowC.y);
await mouse('mouseReleased', rowC.x, rowC.y);
await sleep(700);
result.clickPlays = await evaluate(`JSON.stringify({ cur: !!window.__musicDebug.player.getCurrent(), playingRow: !!document.querySelector('.trow.playing') })`);
console.log('1) 点击播放:', result.clickPlays);

// 2) 喜欢按钮
const likeC = await center('.trow .t-like', 1);
await mouse('mousePressed', likeC.x, likeC.y);
await mouse('mouseReleased', likeC.x, likeC.y);
await sleep(400);
result.like = await evaluate(`JSON.stringify({ liked: document.querySelectorAll('.trow')[1].querySelector('.t-like').classList.contains('liked'), toast: !!document.querySelector('#toasts .toast') })`);
console.log('2) 喜欢:', result.like);

// 3) 右键曲目菜单
const row2 = await center('.trow .t-title', 2);
await mouse('mousePressed', row2.x, row2.y, 'right');
await mouse('mouseReleased', row2.x, row2.y, 'right');
await sleep(400);
result.menu = await evaluate(`JSON.stringify({ open: !!document.querySelector('.menu'), items: [...document.querySelectorAll('.menu .mi, .menu button, .menu [role=menuitem]')].map(e => e.textContent.trim().slice(0, 8)).slice(0, 8) })`);
console.log('3) 曲目菜单:', result.menu);
await evaluate(`window.__musicDebug && document.querySelector('.menu')?.remove()`);
await evaluate(`(() => { const m = document.querySelector('.menu'); if (m) m.remove(); })()`);
await sleep(200);

// 4) 长按进入多选
const row3 = await center('.trow .t-title', 3);
await mouse('mousePressed', row3.x, row3.y);
await sleep(700);
await mouse('mouseReleased', row3.x, row3.y);
await sleep(500);
result.selectEnter = await evaluate(`JSON.stringify({
  selecting: document.body.classList.contains('selecting'),
  selectable: document.querySelectorAll('.trow.selectable').length,
  selected: document.querySelectorAll('.trow.selected').length,
  bar: document.getElementById('selBar')?.querySelector('b')?.textContent || null,
})`);
console.log('4) 长按进入多选:', result.selectEnter);

// 5) 多选态下再点一行
const row4 = await center('.trow .t-title', 4);
await mouse('mousePressed', row4.x, row4.y);
await mouse('mouseReleased', row4.x, row4.y);
await sleep(400);
result.selectAdd = await evaluate(`JSON.stringify({
  selected: document.querySelectorAll('.trow.selected').length,
  bar: document.getElementById('selBar')?.querySelector('b')?.textContent || null,
})`);
console.log('5) 多选再加一首:', result.selectAdd);

// 6) Esc 退出多选
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
await sleep(400);
result.selectExit = await evaluate(`JSON.stringify({ selecting: document.body.classList.contains('selecting'), bar: !!document.getElementById('selBar'), selectable: document.querySelectorAll('.trow.selectable').length })`);
console.log('6) Esc 退出多选:', result.selectExit);

// 7) 搜索过滤
await evaluate(`(() => { const i = document.querySelector('.search-wrap input'); i.value = '第 1'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await sleep(600);
result.search = await evaluate(`JSON.stringify({ rows: document.querySelectorAll('.trow').length, first: document.querySelector('.trow .t-title')?.textContent || null })`);
console.log('7) 搜索过滤:', result.search);

writeFileSync(`${OUT}/views-interact.json`, JSON.stringify(result, null, 1));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource|无法读取|无法播放|MediaError/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
