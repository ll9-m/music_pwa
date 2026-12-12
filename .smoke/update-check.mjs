// 检查「检查更新」：版本一致报最新；服务器版本变了就报有新版本
// 做法：临时把 sw.js 的 CACHE 改成 v999，点检查，再还原文件。
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9370;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const SW = 'sw.js';
const original = readFileSync(SW, 'utf8');

const server = spawn('node', ['server.js'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-upd2-${Date.now()}`,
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
const waitToast = async (ms = 4000) => {
  for (let i = 0; i < ms / 200; i++) {
    const t = await ev(`(() => { const a = [...document.querySelectorAll('#toasts .toast')]; return (a[a.length - 1]?.textContent || '').trim(); })()`);
    if (t) return t;
    await sleep(200);
  }
  return '';
};

try {
  await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
  await sleep(3000);
  await ev(`document.querySelector('#nav button[data-tab="settings"]').click()`);
  await sleep(800);

  await ev(`document.querySelectorAll('#toasts .toast').forEach(t => t.remove())`);
  await ev(`document.getElementById('btnUpdate').click()`);
  console.log('1) 版本一致:', (await waitToast()) || '（没有 toast）');

  // 临时把服务器上的版本改掉
  writeFileSync(SW, original.replace(/const CACHE = '[^']+';/, "const CACHE = 'local-music-pwa-v999';"));
  await ev(`document.querySelectorAll('#toasts .toast').forEach(t => t.remove())`);
  await ev(`document.getElementById('btnUpdate').click()`);
  console.log('2) 服务器是 v999:', (await waitToast()) || '（没有 toast）');
} finally {
  writeFileSync(SW, original);   // 无论成败都还原
  console.log('（sw.js 已还原）');
}

console.log('\n=== 控制台错误 / 异常 ===');
console.log(errors.length ? errors.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);