import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 快速启动检查：页面能加载、模块都能解析、没有控制台报错
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9347;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-boot-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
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
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(4000);
const r = await send('Runtime.evaluate', { expression: `JSON.stringify({ debug: !!window.__musicDebug, nav: document.querySelectorAll('#nav button').length, title: document.title, view: document.getElementById('view')?.childElementCount })`, returnByValue: true }, sid);
console.log('页面状态:', r.result.value);
console.log('控制台错误:', errors.length ? errors.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);