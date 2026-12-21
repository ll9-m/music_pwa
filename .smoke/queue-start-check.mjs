// 检查：空队列时先「下一首播放」加入曲目，再按播放键应能开始播放
// 回归点：player.toggle() 在 pos<0 且无 audio.src 时不能只去 play() 空 src
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9374;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-qstart2-${Date.now()}`,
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
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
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
// 造两首曲目入库（tracks 表 + 会话文件映射，和 wp-playlist-check 一致）
await ev(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks'], 'readwrite');
  for (const n of ['a', 'b']) {
    tx.objectStore('tracks').put({ rel: 'demo/' + n + '.mp3', name: n + '.mp3', title: n, artist: 'x', album: 'y', albumArtist: 'x', albumKey: 'x::y', trackNo: 1, duration: 100, addedAt: Date.now(), playCount: 0 });
  }
  await new Promise(r => tx.oncomplete = r);
  const D = window.__musicDebug;
  const mk = (n) => { const f = new File([new Uint8Array(8)], n + '.mp3', { type: 'audio/mpeg' }); Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/' + n + '.mp3' }); return f; };
  D.scanner.setFiles([mk('a'), mk('b')]);
  await D.views.loadFromDB(); D.views.render();
})()`);
await sleep(800);

console.log('1) 空队列先「下一首播放」加入 a、b');
const before = await ev(`(async () => {
  const P = window.__musicDebug.player;
  P.playNextInQueue('demo/a.mp3');
  P.playNextInQueue('demo/b.mp3');
  return JSON.stringify({ queue: P.getQueue(), pos: P.getPos(), current: P.getCurrent()?.rel || null });
})()`);
console.log('   →', before);

console.log('2) 按播放键（player.toggle）');
// 不 await toggle 的 promise：buggy 版本对空 src 调 play() 会永不 settle，
// 这里只触发它，随后探测状态即可判断有没有真的起播
await ev(`(() => { const p = window.__musicDebug.player.toggle(); if (p && p.catch) p.catch(() => {}); return true; })()`);
await sleep(1200);
const after = JSON.parse(await ev(`(async () => {
  const P = window.__musicDebug.player;
  const a = P.getAudio();
  return JSON.stringify({ pos: P.getPos(), current: P.getCurrent()?.rel || null, hasSrc: !!(a && a.src), playing: P.isPlaying() });
})()`));
console.log('   →', JSON.stringify(after));
const ok = after.current != null && after.hasSrc;
console.log(ok ? '   OK：播放键触发了加载（队列里有曲目就能起播）' : '   ✗ 播放键无反应（pos<0 未处理）');

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource|无法播放|播放失败/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
if (ok) console.log('完成');
ws.close(); edge.kill(); server.kill();
process.exit(ok ? 0 : 1);
