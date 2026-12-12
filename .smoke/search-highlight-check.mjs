import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：搜索结果高亮（命中片段包 <mark>，且不引入 HTML 注入）
// 用法：node .smoke/search-highlight-check.mjs
import { spawn } from 'node:child_process';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9353;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-hl-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });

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
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sid);
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
// 故意放一条带 HTML 标签的标题，验证高亮不会把它当标签渲染
await evaluate(`
(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sk = tx.objectStore('kv');
  sk.clear();
  const rows = [
    ['晴天', '周杰伦', '叶惠美'],
    ['<b>危险</b>标题', '歌手A', '专辑A'],
    ['夜曲', '周杰伦', '十一月的萧邦'],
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
await evaluate(`
(async () => {
  const D = window.__musicDebug;
  if (!D) return;
  const files = [];
  for (let i = 0; i < 3; i++) {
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
  const rows = [...document.querySelectorAll('.trow')];
  return rows.map(r => ({
    title: r.querySelector('.t-title')?.textContent,
    marks: [...r.querySelectorAll('mark')].map(m => m.textContent),
    injected: r.querySelector('.t-title')?.querySelector('b') ? true : false,
    html: r.querySelector('.t-title')?.innerHTML,
  }));
})())`;

console.log('1) 无关键词:', await evaluate(probe));

const type = async (q) => {
  await evaluate(`(() => { const i = document.querySelector('.search-wrap input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(700);
};

await type('周杰伦');
console.log('2) 搜「周杰伦」:', await evaluate(probe));

await type('危险');
console.log('3) 搜「危险」（标题里带 <b> 标签）:', await evaluate(probe));

await type('');
await sleep(500);
console.log('4) 清空后:', await evaluate(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);