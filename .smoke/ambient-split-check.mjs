import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：海面拆成 噪声 / 配色 / 绘制 三个模块后的行为
// 用法：node .smoke/ambient-split-check.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_ = 'http://localhost:8080';
const PORT = 9346;
const OUT = ROOT + '.smoke';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-ambsplit-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required',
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

await send('Page.navigate', { url: URL_ }, sessionId);
await sleep(2500);
await evaluate(`import('/js/prefs.js').then(m => { m.setPref('theme', 'glass'); m.applyTheme('glass'); window.__musicDebug.ambient.syncTheme(); })`);
await sleep(2500);

const probe = `JSON.stringify((() => {
  const D = window.__musicDebug;
  const s = D.ambient.debugState();
  const c = document.getElementById('ambientCanvas');
  let lit = 0, distinct = new Set();
  if (c && c.width) {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4 * 97) {
      if (d[i] + d[i + 1] + d[i + 2] > 40) lit++;
      distinct.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4));
    }
  }
  return { enabled: s.enabled, mode: s.mode, grid: s.grid, time: +s.time.toFixed(2), tint: s.tint,
    canvas: c ? [c.width, c.height] : null, litSamples: lit, distinctColors: distinct.size };
})())`;

console.log('1) 默认海面:', await evaluate(probe));
const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
writeFileSync(`${OUT}/ambient-split.png`, Buffer.from(data, 'base64'));

console.log('2) 混入封面主色');
await evaluate(`window.__musicDebug.ambient.setTint([255, 77, 109])`);
await sleep(2500);
const tinted = JSON.parse(await evaluate(probe));
console.log('   →', JSON.stringify(tinted));

console.log('3) 取消混色');
await evaluate(`window.__musicDebug.ambient.setTint(null)`);
await sleep(2500);
const back = JSON.parse(await evaluate(probe));
console.log('   →', JSON.stringify(back));

console.log('\n结论:');
const first = JSON.parse(await evaluate(probe));
console.log('  海面在渲染:', first.enabled && first.litSamples > 20 ? '是' : `否（亮像素采样 ${first.litSamples}）`);
console.log('  高度场模式正常:', first.mode ? `是（${first.mode}）` : '否');
console.log('  颜色有层次:', first.distinctColors > 8 ? `是（${first.distinctColors} 种）` : `否（${first.distinctColors} 种）`);
console.log('  混色生效:', tinted.tint.k === 1 && tinted.tint.rgb[0] > 200 ? '是' : `否（${JSON.stringify(tinted.tint)}）`);
console.log('  取消混色后回到默认:', back.tint.k === 0 ? '是' : `否（k=${back.tint.k}）`);

console.log('\n=== 控制台错误 / 异常 ===');
console.log(errors.length ? errors.join('\n') : '（无）');

ws.close(); edge.kill(); server.kill();
console.log('\n完成');
process.exit(0);
