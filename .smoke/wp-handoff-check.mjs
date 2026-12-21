// 检查：运行中打开 / 关闭壁纸时，海面与壁纸的交接是否正确
//   开壁纸 → 海面必须关掉、壁纸层要真的放上画面
//   关壁纸 → 海面必须回来、壁纸层要清空
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9372;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-wphandoff-${Date.now()}`,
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
// 造一个壁纸目录（OPFS）并写进 handles 表
await ev(`(async () => {
  const root = await navigator.storage.getDirectory();
  const wdir = await root.getDirectoryHandle('handoff', { create: true });
  for (let i = 0; i < 3; i++) {
    const c = new OffscreenCanvas(320, 180); const g = c.getContext('2d');
    g.fillStyle = 'hsl(' + (i * 90) + ',65%,45%)'; g.fillRect(0, 0, 320, 180);
    const fh = await wdir.getFileHandle('h' + i + '.png', { create: true });
    const w = await fh.createWritable(); await w.write(await c.convertToBlob({ type: 'image/png' })); await w.close();
  }
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['handles'], 'readwrite');
  tx.objectStore('handles').put({ key: 'wallpaperDir', handle: wdir });
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);

// 场景：玻璃主题 + 海面开着（壁纸开关关着），然后在设置里打开壁纸
await ev(`(async () => {
  const P = await import('/js/prefs.js');
  P.setPref('theme', 'glass'); P.applyTheme('glass');
  P.setPref('wallpaperOn', false);
  (await import('/js/ambient.js')).syncTheme();
})()`);
await sleep(600);

const probe = `(async () => {
  const A = await import('/js/ambient.js');
  const W = await import('/js/wallpaper.js');
  const s = W.snapshot();
  return JSON.stringify({
    ambientOn: A.debugState().enabled,
    wpClass: document.body.classList.contains('wp-on'),
    slides: W.state.slides.map(x => x.childElementCount),
    count: s.count,
    index: s.index,
    layerDisplay: getComputedStyle(document.getElementById('wallpaperLayer') || document.body).display,
  });
})()`;

// 打开开关后目录是按需扫描的：等它扫完再判断，否则会把「还没扫完」误判成交接失败
const waitScan = async (maxMs = 15000) => {
  for (let t = 0; t < maxMs; t += 300) {
    const s = JSON.parse(await ev(`(async () => { const W = await import('/js/wallpaper.js'); return JSON.stringify({ scanning: W.state.scanning, count: W.state.items.length }); })()`));
    if (!s.scanning && s.count > 0) return s;
    await sleep(300);
  }
  return null;
};

console.log('1) 初始（玻璃 + 海面，壁纸关）:', await ev(probe));

console.log('2) 打开壁纸开关（等价于设置页 #swWallpaper）');
await ev(`(async () => {
  const P = await import('/js/prefs.js');
  P.setPref('wallpaperOn', true);
  (await import('/js/wallpaper.js')).applyPrefs();
})()`);
const scanned = await waitScan();
console.log('   扫描结果:', JSON.stringify(scanned));
await sleep(1500);   // 等淡入
const afterOn = JSON.parse(await ev(probe));
console.log('   →', JSON.stringify(afterOn));
console.log(afterOn.ambientOn === false && afterOn.slides.some(n => n > 0)
  ? '   OK：海面已关、壁纸已上屏' : '   ✗ 交接失败：海面应关闭且壁纸层要有内容');

console.log('3) 关闭壁纸开关');
await ev(`(async () => {
  const P = await import('/js/prefs.js');
  P.setPref('wallpaperOn', false);
  (await import('/js/wallpaper.js')).applyPrefs();
})()`);
await sleep(1200);
const afterOff = JSON.parse(await ev(probe));
console.log('   →', JSON.stringify(afterOff));
console.log(afterOff.ambientOn === true && afterOff.slides.every(n => n === 0)
  ? '   OK：海面已回来、壁纸层已清空' : '   ✗ 交接失败：海面应重新启用且壁纸层应清空');

console.log('\n=== 控制台错误 / 异常 ===');
const real = errors.filter(e => !/favicon|net::ERR_FILE|Failed to load resource/i.test(e));
console.log(real.length ? real.join('\n') : '（无）');
const ok = afterOn.ambientOn === false && afterOn.slides.some(n => n > 0)
  && afterOff.ambientOn === true && afterOff.slides.every(n => n === 0);
console.log('\n' + (ok ? '通过' : '失败'));
if (ok) console.log('完成');   // 总控靠这行判断脚本正常跑完
ws.close(); edge.kill(); server.kill();
process.exit(ok ? 0 : 1);
