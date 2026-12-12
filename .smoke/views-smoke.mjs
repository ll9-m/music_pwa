import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 冒烟：把每个视图都渲染一遍，收集报错与关键计数
// 重构 views.js 前后各跑一次做对比。用法：node .smoke/views-smoke.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9340;
const OUT = ROOT + '.smoke';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-views-${Date.now()}`,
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
  await sleep(700);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
}

console.log('1) 注入曲目与播放列表');
await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
console.log('   →', await evaluate(`
(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'playlists', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sp = tx.objectStore('playlists'), sk = tx.objectStore('kv');
  sk.clear();
  const A = ['夜航西飞', '林陌', '陈屿'], AL = ['晚风信笺', '潮汐记', '无人书店'];
  for (let i = 0; i < 40; i++) {
    const a = A[i % 3], al = AL[i % 3];
    st.put({ rel: 'demo/' + a + '/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: a, album: al, albumArtist: a, albumKey: a + '::' + al, trackNo: (i % 12) + 1,
      duration: 120 + i * 7, addedAt: Date.now() - i * 1000, liked: i % 9 === 0, playCount: i % 5, lastPlayed: i % 3 ? Date.now() - i * 60000 : undefined });
  }
  sp.put({ id: 'pl1', name: '我的列表', rels: ['demo/夜航西飞/t0.mp3', 'demo/林陌/t1.mp3'], created: Date.now(), trackIds: [] });
  await new Promise(r => tx.oncomplete = r);
  return 'seeded';
})()`));

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2200);
console.log('   →', await evaluate(`
(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 40; i++) {
    const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/' + ['夜航西飞', '林陌', '陈屿'][i % 3] + '/t' + i + '.mp3' });
    files.push(f);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
  return 'rendered';
})()`));

const snap = `JSON.stringify((() => {
  const v = document.getElementById('view');
  return {
    title: document.querySelector('#appHeader h1')?.textContent.trim().slice(0, 20),
    nodes: v.querySelectorAll('*').length,
    rows: v.querySelectorAll('.trow').length,
    arows: v.querySelectorAll('.arow').length,
    acards: v.querySelectorAll('.acard').length,
    plcards: v.querySelectorAll('.plcard').length,
    settingsRows: v.querySelectorAll('.set-row').length,
    switches: v.querySelectorAll('.switch input').length,
    empty: !!v.querySelector('.empty'),
  };
})())`;

const tabs = ['songs', 'albums', 'artists', 'folders', 'playlists', 'stats', 'settings'];
const result = {};
for (const tab of tabs) {
  await evaluate(`document.querySelector('#nav button[data-tab="${tab}"]').click()`);
  await sleep(500);
  result[tab] = JSON.parse(await evaluate(snap));
  await shot(`views-${tab}`);
  console.log(`  ${tab}: ${JSON.stringify(result[tab])}`);
}

console.log('2) 详情页');
await evaluate(`document.querySelector('#nav button[data-tab="albums"]').click()`);
await sleep(400);
await evaluate(`document.querySelector('.acard')?.click()`);
await sleep(600);
result.albumDetail = JSON.parse(await evaluate(snap));
console.log(`  albumDetail: ${JSON.stringify(result.albumDetail)}`);
await shot('views-album-detail');

console.log('3) 设置页交互');
await evaluate(`document.querySelector('#nav button[data-tab="settings"]').click()`);
await sleep(500);
await evaluate(`document.querySelector('#themeSeg [data-t="dark"]').click()`);
await sleep(400);
const afterTheme = await evaluate(`document.documentElement.dataset.theme`);
await evaluate(`document.querySelector('#swTint').click()`);
await sleep(300);
const tintOff = await evaluate(`!document.documentElement.classList.contains('tint-on')`);
await evaluate(`document.querySelector('#swBarSpec').click()`);
await sleep(300);
await evaluate(`document.querySelector('#swTint').click(); document.querySelector('#swBarSpec').click();`);
await sleep(300);
await evaluate(`document.querySelector('#themeSeg [data-t="light"]').click()`);
await sleep(400);
result.settingsInteraction = { afterTheme, tintOff };
console.log(`  ${JSON.stringify(result.settingsInteraction)}`);

writeFileSync(`${OUT}/views-smoke.json`, JSON.stringify(result, null, 1));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
