import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：全局搜索（歌曲 / 专辑 / 歌手同页命中，点结果能进详情）
// 用法：node .smoke/global-search-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9357;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-gs-${Date.now()}`,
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
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
};
const send = (method, params = {}, sid) => { const mid = ++id; const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p)); return new Promise((res, rej) => pending.set(mid, { res, rej })); };
let sid = null;
for (let i = 0; i < 40 && !sid; i++) { const { targetInfos } = await send('Target.getTargets'); const t = targetInfos.find(x => x.type === 'page'); if (t) { const r = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true }); sid = r.sessionId; } else await sleep(300); }
await send('Runtime.enable', {}, sid); await send('Page.enable', {}, sid);
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`
(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sk = tx.objectStore('kv');
  sk.clear();
  const rows = [
    ['晴天', '周杰伦', '叶惠美'],
    ['夜曲', '周杰伦', '十一月的萧邦'],
    ['泡沫', '邓紫棋', 'Xposed'],
    ['光年之外', '邓紫棋', '光年之外'],
  ];
  rows.forEach(([title, artist, album], i) => {
    st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title, artist, album,
      albumArtist: artist, albumKey: artist + '::' + album, trackNo: i + 1, duration: 200,
      addedAt: Date.now() - i * 1000, playCount: 0 });
  });
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`
(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 4; i++) {
    const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' });
    files.push(f);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(600);

console.log('1) 导航里有没有搜索页:', await ev(`JSON.stringify([...document.querySelectorAll('#nav button')].map(b => b.dataset.tab))`));

await ev(`document.querySelector('#nav button[data-tab="search"]').click()`);
await sleep(700);

const probe = `JSON.stringify({
  navTabs: [...document.querySelectorAll('#nav button')].map(b => b.dataset.tab),
  searchBox: !!document.querySelector('.search-wrap input'),
  tip: document.querySelector('#view .empty b')?.textContent || null,
  secs: [...document.querySelectorAll('.search-sec-head')].map(h => h.querySelector('b').textContent + ':' + h.querySelector('span').textContent),
  rows: document.querySelectorAll('#view .trow').length,
  acards: document.querySelectorAll('#view .acard').length,
  arows: document.querySelectorAll('#view .arow').length,
  marks: document.querySelectorAll('#view mark').length,
})`;

console.log('2) 空关键词:', await ev(probe));

const type = async (q) => {
  await ev(`(() => { const i = document.querySelector('.search-wrap input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(800);
};

await type('邓紫棋');
console.log('3) 搜「邓紫棋」:', await ev(probe));

await type('周');
console.log('4) 搜「周」:', await ev(probe));

await type('不存在的词');
console.log('5) 无结果:', await ev(probe));

await type('demo');
console.log('5b) 搜「demo」（应出现文件夹分区）:', await ev(probe));

// 点专辑卡片能进详情
await type('叶惠美');
await ev(`document.querySelector('#view .acard')?.click()`);
await sleep(800);
console.log('6) 点专辑卡片后标题:', await ev(`document.querySelector('#appHeader h1')?.textContent.trim() || document.querySelector('.detail-head h2')?.textContent || null`));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);