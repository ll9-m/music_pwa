import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 无障碍体检（headless）：可访问名称、焦点可达、关键文本对比度（三个主题）
// 用法：node .smoke/a11y-check.mjs
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9363;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=C:/Users/lxc/AppData/Local/Temp/edge-a11y-${Date.now()}`,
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

await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2500);
await ev(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('local-music-pwa'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction(['tracks', 'kv'], 'readwrite');
  const st = tx.objectStore('tracks'), sk = tx.objectStore('kv');
  sk.clear();
  for (let i = 0; i < 5; i++) st.put({ rel: 'demo/t' + i + '.mp3', name: 't' + i + '.mp3', title: '第 ' + (i + 1) + ' 支', artist: '歌手', album: '专辑', albumArtist: '歌手', albumKey: '歌手::专辑', trackNo: i + 1, duration: 100, addedAt: Date.now() - i, playCount: 0 });
  await new Promise(r => tx.oncomplete = r);
})()`);
await send('Page.navigate', { url: 'http://localhost:8080' }, sid);
await sleep(2200);
await ev(`(async () => {
  const D = window.__musicDebug;
  const files = [];
  for (let i = 0; i < 5; i++) { const f = new File([new Uint8Array(8)], 't' + i + '.mp3', { type: 'audio/mpeg' }); Object.defineProperty(f, 'webkitRelativePath', { value: 'root/demo/t' + i + '.mp3' }); files.push(f); }
  D.scanner.setFiles(files);
  await D.views.loadFromDB();
  D.views.render();
})()`);
await sleep(700);

// ---- 1. 可访问名称 ----
console.log('1) 没有可访问名称的控件');
for (const tab of ['songs', 'playlists', 'settings']) {
  await ev(`document.querySelector('#nav button[data-tab="${tab}"]').click()`);
  await sleep(600);
  const bad = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('button, input, select, a[href], [tabindex]')]
    .filter(el => el.offsetParent !== null)
    .map(el => ({ tag: el.tagName.toLowerCase(), cls: el.className.toString().slice(0, 40),
      name: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 30) }))
    .filter(x => !x.name))`));
  console.log(`   ${tab}: ${bad.length ? JSON.stringify(bad) : '无'}`);
}

// ---- 2. 关键文本对比度（三个主题）----
const contrast = `(() => {
  const cs = getComputedStyle(document.documentElement);
  const v = (k) => cs.getPropertyValue(k).trim();
  const parse = (s) => {
    if (/^#/.test(s)) {
      const h = s.length === 4 ? s.slice(1).split('').map(c => c + c).join('') : s.slice(1);
      return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    }
    const m = s.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number);
    const a = p[3] === undefined ? 1 : p[3];
    return [p[0], p[1], p[2], a];
  };
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const bg = parse(v('--bg'));
  const out = {};
  for (const k of ['--text', '--text2', '--text3', '--accent']) {
    let c = parse(v(k));
    if (!c || !bg) { out[k] = null; continue; }
    // 半透明文字要按实际叠在背景上的颜色算
    const a = c[3] === undefined ? 1 : c[3];
    if (a < 1) c = [0, 1, 2].map(i => Math.round(c[i] * a + bg[i] * (1 - a)));
    out[k] = Math.round(ratio(c, bg) * 100) / 100;
  }
  return JSON.stringify(out);
})()`;

console.log('\n2) 文本对背景的对比度（正文需 ≥4.5，辅助文字 ≥3）');
for (const theme of ['light', 'dark', 'glass']) {
  await ev(`(async () => { const m = await import('/js/prefs.js'); m.setPref('theme', '${theme}'); m.applyTheme('${theme}'); })()`);
  await sleep(500);
  console.log(`   ${theme}: ${await ev(contrast)}`);
}

console.log('\n=== 控制台错误 / 异常 ===');
console.log(errors.length ? errors.join('\n') : '（无）');
console.log('\n完成');
ws.close(); edge.kill(); server.kill(); process.exit(0);
