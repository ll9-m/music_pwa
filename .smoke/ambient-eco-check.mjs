import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：海面省电模式的功能正确性（不测性能，只验行为）
// 用法：node .smoke/ambient-eco-check.mjs
import { spawn } from 'node:child_process';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9345;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-ecocheck-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1280,800', 'about:blank',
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

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
await evaluate(`import('/js/prefs.js').then(m => { m.setPref('theme', 'glass'); m.applyTheme('glass'); window.__musicDebug.ambient.syncTheme(); })`);
await sleep(1500);

const probe = `JSON.stringify((() => {
  const s = window.__musicDebug.ambient.debugState();
  const c = document.getElementById('ambientCanvas');
  return { lowPower: s.lowPower, quality: s.grid.quality, nx: s.grid.nx, time: +s.time.toFixed(2), enabled: s.enabled,
    canvasW: c ? c.width : null, cssW: c ? c.clientWidth : null };
})())`;

console.log('1) 默认模式:', await evaluate(probe));
await sleep(1500);
const t1 = JSON.parse(await evaluate(probe));

console.log('2) 打开省电模式');
await evaluate(`import('/js/prefs.js').then(m => { m.setPref('ambientLowPower', true); window.__musicDebug.ambient.applyPrefs(); })`);
await sleep(1500);
const eco1 = JSON.parse(await evaluate(probe));
console.log('   →', JSON.stringify(eco1));
await sleep(1500);
const eco2 = JSON.parse(await evaluate(probe));
console.log('   1.5 秒后:', JSON.stringify(eco2));

console.log('3) 关掉省电模式');
await evaluate(`import('/js/prefs.js').then(m => { m.setPref('ambientLowPower', false); window.__musicDebug.ambient.applyPrefs(); })`);
await sleep(1500);
const back = JSON.parse(await evaluate(probe));
console.log('   →', JSON.stringify(back));

console.log('\n结论:');
console.log('  省电开关生效:', eco1.lowPower === true && back.lowPower === false ? '是' : '否');
console.log('  省电下画质锁定最低档:', eco1.quality === 0 ? '是' : `否（${eco1.quality}）`);
console.log('  省电下画布倍率降到 1:', eco1.canvasW === eco1.cssW ? '是' : `否（${eco1.canvasW} / ${eco1.cssW}）`);
console.log('  省电下动画仍在推进:', eco2.time > eco1.time ? '是' : '否');
console.log('  关闭后恢复:', back.quality === t1.quality && back.canvasW === t1.canvasW ? '是' : '否');

console.log('\n=== 控制台错误 / 异常 ===');
console.log(errors.length ? errors.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
