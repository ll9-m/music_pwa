import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：列表键盘导航（Tab 聚焦后 ↑↓ 选行、Enter 播放；未聚焦时 ↑↓ 仍是音量）
// 用法：node .smoke/list-keynav-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9358;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-keynav-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--autoplay-policy=no-user-gesture-required',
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
  for (let i = 0; i < 8; i++) {
    st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支单曲',
      artist: '歌手', album: '专辑', albumArtist: '歌手', albumKey: '歌手::专辑',
      trackNo: i + 1, duration: 200, addedAt: Date.now() - i * 1000, playCount: 0 });
  }
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`
(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 8; i++) {
    const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' });
    files.push(f);
  }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(600);

const probe = `(async () => {
  const p = (await import('/js/prefs.js')).prefs();
  return JSON.stringify({
    cursor: document.querySelector('.trow.cursor')?.querySelector('.t-title')?.textContent || null,
    cursorIdx: [...document.querySelectorAll('.trow')].findIndex(r => r.classList.contains('cursor')),
    focused: document.activeElement?.className || null,
    playing: window.__musicDebug.player.getCurrent()?.title || null,
    volume: p.volume,
  });
})()`;

console.log('1) 未聚焦列表时按 ↓（应改音量，不动光标）');
await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
await sleep(300);
console.log('   →', await ev(probe));

console.log('2) 聚焦列表（光标落在第一行）');
// 无头浏览器的文档本身没有焦点：element.focus() 只改 activeElement，不派发 focus 事件，
// 所以这里用合成事件触发监听（真实浏览器里 Tab / focus() 会正常派发）
await ev(`document.querySelector('#view .track-list').dispatchEvent(new FocusEvent('focus'))`);
await sleep(300);
console.log('   →', await ev(probe));

console.log('3) ↓ ↓');
await ev(`document.querySelector('.track-list').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
await ev(`document.querySelector('.track-list').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
await sleep(300);
console.log('   →', await ev(probe));

console.log('4) ↑');
await ev(`document.querySelector('.track-list').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))`);
await sleep(300);
console.log('   →', await ev(probe));

console.log('5) Enter 播放选中行');
await ev(`document.querySelector('#view .track-list').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
// 立刻读：假 mp3 会触发媒体错误并自动跳下一首，延后读就看不到「播的是光标那一行」
console.log('   →', await ev(probe));

console.log('6) 失焦后光标清除');
await ev(`document.querySelector('#view .track-list').dispatchEvent(new FocusEvent('blur'))`);
await sleep(300);
console.log('   →', await ev(probe));

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource|无法读取|无法播放|MediaError/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);