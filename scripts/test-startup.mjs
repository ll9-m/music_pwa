// 浏览器启动回归：真 IDB、真缓存，但在测试页沿用未成功的首屏读取回调。
// 该测试不测播放能力，不改写存储内容；只验证用户等待时能浏览、音频/壁纸不挡首屏。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.env.MUSIC_EDGE || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p));
if (!exe) { console.log('SKIP 启动浏览器回归：未找到 Edge（MUSIC_EDGE 可指定）'); process.exit(0); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'music-startup-test-'));
const port = 8271, cdpPort = 9271, origin = `http://localhost:${port}`;
const targetPage = `${origin}/?hydration-test`;
const server = spawn(process.execPath, ['server.js', String(port)], { cwd: root, stdio: 'ignore' });
let edge, ws;
const pending = new Map(); let serial = 0, sid = '';
const errors = [];
const send = (method, params = {}, sessionId = sid) => new Promise((resolve, reject) => {
  const id = ++serial; pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
async function evalInPage(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function until(expression, label, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if (await evalInPage(expression)) return; } catch { /* 文档导航期间执行上下文不在 */ }
    await sleep(40);
  }
  throw new Error('等待超时：' + label);
}
function check(ok, msg) { if (!ok) throw new Error('FAIL ' + msg); console.log('PASS ' + msg); }
// 通过重新进入的导航接收“正在读取”；真实 IDB 中的数据和连接不修改。
// 将查询放到不执行成功的异步回调，关系不变：供首个界面推进的 Promise 不解决。
const initScript = `(() => {
  if (location.href !== ${JSON.stringify(targetPage)}) return;
  const nativeOpen = window.__realDbOpen || indexedDB.open.bind(indexedDB);
  window.__realDbOpen = nativeOpen;
  indexedDB.open = (...args) => {
    if (args[0] !== 'local-music-pwa') return nativeOpen(...args);
    return { onsuccess:null, onerror:null, onblocked:null, onupgradeneeded:null };
  };
})();`;
try {
  let up = false;
  for (let i = 0; i < 70; i++) { try { if ((await fetch(origin)).ok) { up = true; break; } } catch {} await sleep(80); }
  if (!up) throw new Error('静态服务器未就绪');
  edge = spawn(exe, ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let version;
  for (let i = 0; i < 120; i++) { try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json/version`); if (r.ok) { version = await r.json(); break; } } catch {} await sleep(80); }
  check(!!version, '隔离浏览器可连接');
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    if (m.sessionId === sid && m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.sessionId === sid && m.method === 'Runtime.consoleAPICalled' && ['warning','error'].includes(m.params.type)) console.log('LOG',m.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const target = (await send('Target.getTargets', {})).targetInfos.find(x => x.type === 'page');
  ({ sessionId: sid } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }));
  await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map(m => send(m)));
  const hook = await send('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
  await send('Page.navigate', { url: origin + '/' });
  await until(`!!window.__musicDebug && !!navigator.serviceWorker.controller && !window.__musicDebug.views.isLibraryLoading()`, '首次真实数据库初始化完成且 SW 接管', 20000);
  await until(`!!window.__musicDebug.player.getAudio() && !!document.getElementById('playbar')?.querySelector('.c-play')`, '真实数据库恢复后播放器控件已挂载', 10000);
  await send('Page.navigate', { url: targetPage });
  await until(`Boolean(document.querySelector('#btnSort')) && !window.__musicDebug`, '未成功的首份数据库读取不再阻止完整浏览壳'); console.log('PASS 未成功的首份数据库读取不再阻止完整浏览壳');
  check(await evalInPage(`document.querySelectorAll('#nav [data-tab]').length === 8 && document.querySelector('#nav [data-tab="songs"]').textContent.includes('歌曲')`), '完整导航、图标和歌曲入口已呈现');
  check(await evalInPage(`(() => { const s=document.querySelector('.search-wrap input'); s.focus(); s.value='测试'; s.dispatchEvent(new Event('input',{bubbles:true})); return document.activeElement===s && s.value==='测试'; })()`), '搜索输入可用，不等待已挂起的媒体读取');
  await evalInPage(`document.querySelector('#nav [data-tab="albums"]').click()`);
  const viewCheck = await evalInPage(`({title:document.querySelector('#view h2')?.textContent, search:!!document.querySelector('#view .search-wrap'), cards:document.querySelector('#view .grid')?.childElementCount || 0})`);
  check(viewCheck.title?.includes('专辑') && viewCheck.search && viewCheck.cards === 0, '加载时切页显示专辑标题和搜索，不渲染未就绪的专辑卡片');
  // 验证缓存刷新中首份存储读取不解决仍可浏览，然后通过新导航在正常 IDB 下恢复初始化。
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: hook.identifier });
  await send('Page.navigate', { url: origin + '/' });
  await until(`!!window.__musicDebug && !!window.__musicDebug.player.getAudio() && window.__musicDebug.views.allTracks().length === 0 && !window.__musicDebug.views.isLibraryLoading()`, 'DB 恢复成功后播放器可初始化').catch(async e => {
    console.error('recovery', await evalInPage(`({debug:!!window.__musicDebug, audio:!!window.__musicDebug?.player.getAudio(), tracks:window.__musicDebug?.views.allTracks().length, loading:window.__musicDebug?.views.isLibraryLoading()})`));
    throw e;
  });
  await evalInPage(`document.querySelector('#nav [data-tab="songs"]').click()`);
  await until(`document.querySelector('#view .empty')?.textContent.includes('选择你的音乐文件夹')`, '恢复成功的空库显示预期的选择目录入口');
  // 启动补读被后一读取越过：必须仍由最后一次读取解除加载状态，且播放器已挂上。
  const superseded = await evalInPage(`(async () => {
    const D = window.__musicDebug;
    const first = D.views.hydrateLibrary();
    const second = D.views.loadFromDB();
    await Promise.allSettled([first, second]);
    const ready = await D.views.whenReady(3000);
    return { ready, loading: D.views.isLibraryLoading(), player: !!D.player.getAudio() };
  })()`);
  check(superseded.ready && !superseded.loading && superseded.player, '后发读取越过启动补读时仍能解除加载并保留播放器');
  check(await evalInPage(`window.__musicDebug.player.getAudio()?.tagName === 'AUDIO'`), '真实数据库恢复后播放器已挂载');
  check(errors.length === 0, '浏览器未产生启动异常：' + errors.join('; '));
} catch (e) {
  console.error(e.message);
  try { console.error('诊断', await evalInPage(`({view:document.getElementById('view')?.textContent.slice(0,160), debug:!!window.__musicDebug, controller:!!navigator.serviceWorker.controller, cache:window.__appCache, errors:${JSON.stringify(errors)}})`)); } catch {}
  process.exitCode = 1;
} finally {
  if (ws) ws.close();
  edge?.kill('SIGKILL'); server.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
