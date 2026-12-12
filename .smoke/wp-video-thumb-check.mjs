// 检查视频壁纸的选择器预览帧是否真的生成（用本机一个真实的小 mp4）
// 用法：node .smoke/wp-video-thumb-check.mjs [mp4 路径]
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MP4 = process.argv[2] || 'D:/steam/steamapps/workshop/content/431960/3655439937/ffmpeg_260128185855_d2db3e_60.mp4';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9367;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-vthumb-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
let ver;
for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {} await sleep(500); }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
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

const b64 = readFileSync(MP4).toString('base64');
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`(async () => {
  const bin = atob(${JSON.stringify(b64)});
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const file = new File([buf], 'clip.mp4', { type: 'video/mp4' });
  const W = await import('/js/wallpaper.js');
  const P = await import('/js/prefs.js');
  W.useItems([{ title: '真实视频', kind: 'video', url: URL.createObjectURL(file) }]);
  P.setPref('wallpaperOn', true);
  P.setPref('theme', 'glass'); P.applyTheme('glass');
  W.syncTheme();
  document.querySelector('#nav button[data-tab="settings"]').click();
})()`);
await sleep(1500);
await ev(`document.getElementById('btnWpGrid').click()`);
await sleep(1000);

console.log('展开后立刻:', await ev(`JSON.stringify({
  tiles: document.querySelectorAll('#wpPicker .wp-tile').length,
  img: !!document.querySelector('#wpPicker .wp-tile img'),
  icon: !!document.querySelector('#wpPicker .wp-tile .wp-kind svg'),
})`));

// 等预览帧生成
let got = null;
for (let i = 0; i < 20 && !got; i++) {
  await sleep(1000);
  got = await ev(`(() => {
    const img = document.querySelector('#wpPicker .wp-tile img');
    if (!img || !img.naturalWidth) return null;
    return JSON.stringify({ natural: [img.naturalWidth, img.naturalHeight], icon: !!document.querySelector('#wpPicker .wp-tile .wp-kind') });
  })()`);
}
console.log('预览帧:', got || '（超时没生成）');

console.log('\n=== 控制台错误 / 异常 ===');
console.log(errors.length ? errors.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);
