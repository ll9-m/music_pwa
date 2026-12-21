import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 零依赖 CDP 检查：列出设置页每一行的标题，确认没有重复 / 错位
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9354;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-rows-${Date.now()}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
let ver;
for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {} await sleep(500); }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}, sid) => { const mid = ++id; const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p)); return new Promise((res, rej) => pending.set(mid, { res, rej })); };
let sid = null;
for (let i = 0; i < 40 && !sid; i++) { const { targetInfos } = await send('Target.getTargets'); const t = targetInfos.find(x => x.type === 'page'); if (t) { const r = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true }); sid = r.sessionId; } else await sleep(300); }
await send('Runtime.enable', {}, sid); await send('Page.enable', {}, sid);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(3000);
await send('Runtime.evaluate', { expression: `document.querySelector('#nav button[data-tab="settings"]').click()`, returnByValue: true }, sid);
await sleep(1200);
const r = await send('Runtime.evaluate', { expression: `JSON.stringify([...document.querySelectorAll('#view .set-row')].map((row, i) => (i + 1) + '. ' + (row.querySelector('.lab b')?.textContent || row.querySelector('.lab span')?.textContent || '').slice(0, 26)))`, returnByValue: true }, sid);
const rows = JSON.parse(r.result.value);
console.log('设置页共 ' + rows.length + ' 行：');
for (const row of rows) console.log('  ' + row);
const seen = new Map();
for (const row of rows) { const k = row.replace(/^\d+\. /, ''); seen.set(k, (seen.get(k) || 0) + 1); }
const dup = [...seen].filter(([, n]) => n > 1);
console.log(dup.length ? '重复的行: ' + JSON.stringify(dup) : '没有重复的行');

// 导入 / 导出的图标方向：导出是数据离开应用（upload 箭头朝外），导入是数据进入应用（download 箭头朝里）
const iconRes = await send('Runtime.evaluate', {
  expression: `(async () => {
    const { icon } = await import('/js/ui.js');
    // 两边都过一遍 DOM 序列化再比：innerHTML 会把自闭合标签改写成成对标签，直接比字符串永远不相等
    const inner = (name) => { const t = document.createElement('div'); t.innerHTML = icon(name); return t.querySelector('svg').innerHTML; };
    const want = { btnExport: inner('upload'), btnImport: inner('download'), btnInstall: inner('download') };
    const out = {};
    for (const [id, markup] of Object.entries(want)) {
      const svg = document.querySelector('#' + id + ' svg');
      out[id] = !!svg && svg.innerHTML.trim() === markup.trim();
    }
    return JSON.stringify(out);
  })()`,
  awaitPromise: true, returnByValue: true,
}, sid);
const icons = JSON.parse(iconRes.result.value);
console.log('图标方向: ' + JSON.stringify(icons));
const iconsOk = Object.values(icons).every(Boolean);
if (!iconsOk) console.log('✗ 导入 / 导出图标方向不对');

const ok = !dup.length && iconsOk;
if (ok) console.log('完成');
ws.close(); edge.kill(); server.kill(); process.exit(ok ? 0 : 1);