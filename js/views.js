// 视图外壳：曲库读写、导航 / 头部 / 容器渲染、文件夹选择与扫描、对外 API
//
// 具体的页面与列表逻辑都在各自的模块里，这里只负责把它们串起来：
//   views-state.js  共享状态（曲库、导航位置、挂载点）
//   views-list.js   列表层（分块、封面懒加载、曲目行与事件、多选、曲目菜单）
//   views-pages.js  页面渲染（歌曲 / 专辑 / 歌手 / 文件夹 / 播放列表 / 统计 + 详情页）
//   views-query.js  搜索 / 排序 / 聚合
//   views-settings.js 设置页
import * as db from './db.js';
import { prefs } from './prefs.js';
import { icon, esc } from './ui.js';
import * as scanner from './scanner.js';
import { mergeTracks, invalidateLibraryLoad, createLibraryLoader } from './views-load.js';
import * as motion from './motion.js';
import { tracks, byRel, playlists, nav, contentEl, setTracks, setPlaylists, setContentEl, setReconnectNeeded } from './views-state.js';
import { buildSearchIndex, clearSearchFocus } from './views-query.js';
import { initList, destroyChunkLists, releaseArtPlaceholders, loadVisibleArt, updatePlayingRows, toggleLike, isSelecting, exitSelect, resetSelection, updateSelBar, removeSelBar, setListContext } from './views-list.js';
import { initPages, renderSongs, renderAlbums, renderAlbumDetail, renderArtists, renderArtistDetail, renderFolders, renderFolderDetail, renderStats, renderSmartDetail, renderPlaylists, renderPlaylistDetail, renderSearch } from './views-pages.js';
import { renderSettings as renderSettingsPage } from './views-settings.js';

export const APP_VERSION = '1.5.1';
export { nav };

let deferredPrompt = null;
// 上一次渲染的导航位置签名（多选状态随导航切换自动重置）
let lastNavSig = '';
let viewsLoading = true;
let hydrated = false;

export const trackByRel = (rel) => byRel.get(rel);
export const allTracks = () => tracks;

const library = createLibraryLoader({
  readTracks: db.getAllTracks,
  readPlaylists: db.getPlaylists,
  writeMissing: db.bulkPutTracks,
  applyTracks: async list => {
    const merged = mergeTracks(list, byRel);
    setTracks(merged.tracks);
    buildSearchIndex(tracks);
    return merged;
  },
  applyPlaylists: setPlaylists,
});
// 任何一次“最新快照成功提交”都必须解除加载状态：否则被后续读取越过的启动 hydrate
// 会让界面永久停在加载中，而实际曲目已经可用。旧读取成功不满足 ticket 校验，不能解锁。
export const loadFromDB = async () => {
  const result = await library.load();
  if (result.ok && library.settle(result.ticket)) viewsLoading = false;
  return result;
};
export async function refreshRendered() {
  const result = await library.load();
  if (!result.ok) return false;
  if (library.settle(result.ticket)) viewsLoading = false;
  if (!navEl?.isConnected) return false;
  if (!hydrated || library.loading) { renderShell(); return true; }
  render();
  return true;
}

export async function loadPlaylists() {
  const ticket = library.generation;
  const list = await db.getPlaylists();
  if (ticket === library.generation) setPlaylists(list);
}

// 清库或换源由调用方作废旧读取；列表写入也需先作废在途读取再扫描。
function invalidateLoad() { library.invalidate(); viewsLoading = true; invalidateLibraryLoad(); }

/* ---------------- 容器与导航 ---------------- */

let rootEl, headerEl, navEl, actionsEl, sideCountEl, sideSrcEl;

const TABS = [
  ['songs', '歌曲', 'music'],
  ['albums', '专辑', 'disc'],
  ['artists', '歌手', 'mic'],
  ['folders', '文件夹', 'folder'],
  ['playlists', '播放列表', 'playlist'],
  ['search', '搜索', 'search'],
  ['stats', '统计', 'chart'],
  ['settings', '设置', 'settings'],
];

export function init() {
  rootEl = document.getElementById('view');
  headerEl = document.querySelector('#appHeader h1');
  navEl = document.getElementById('nav');
  actionsEl = document.getElementById('hActions');
  sideCountEl = document.getElementById('sideCount');
  sideSrcEl = document.getElementById('sideSrc');
  const mark = document.getElementById('brandMark');
  if (mark) mark.innerHTML = icon('music');
  hydrated = false;
  setContentEl(rootEl);
  viewsLoading = library.loading;
  // 列表层与页面层需要的外壳动作：只注入，不让它们反向 import 这个文件
  initList({ renderContent, render, loadPlaylists });
  initPages({ renderContent, render, pickFolder, rescanAndRefresh, loadPlaylists, isLibraryLoading });
}

/** 首屏数据尚未返回时仅绘制可用的导航骨架；选择文件夹等操作不等 IndexedDB 返回。 */
export function renderShell() {
  renderNav();
  renderHeader();
  actionsEl?.querySelectorAll('#btnRescanTop').forEach(b => { b.disabled = viewsLoading; });
  renderContent();
  updateSideStats();
}

export function isLibraryLoading() { return viewsLoading; }
export function isViewReady() { return hydrated && !viewsLoading; }

/**
 * 等待“某次成功读取已提交且没有更晚的读取在途”。
 * 启动的 hydrate 可能被后续扫描触发的补读越过，不能只看它自己的结果来恢复播放状态。
 * 只返回 true；数据库一直失败时超时返回 false，避免拿空曲库去过滤并覆盖播放队列。
 */
export function whenReady(timeoutMs = 20000) {
  return new Promise(resolve => {
    const tick = () => {
      if (isViewReady()) { resolve(true); return; }
      if (Date.now() - start >= timeoutMs) { resolve(false); return; }
      setTimeout(tick, 50);
    };
    const start = Date.now();
    tick();
  });
}

export function render() {
  renderNav();
  renderHeader();
  renderContent();
  updateSideStats();
  setTimeout(loadVisibleArt, 60);
  window.scrollTo({ top: 0 });
}

function renderNav() {
  const counts = { songs: tracks.length };
  navEl.innerHTML = TABS.map(([id, label, ic]) =>
    `<button data-tab="${id}" class="${nav.tab === id && !nav.detail ? 'active' : ''}" title="${label}">
      <span class="ni">${icon(ic)}</span><span class="nl">${label}</span>
      ${counts[id] != null ? `<span class="nbadge">${counts[id]}</span>` : ''}
    </button>`).join('');
  navEl.onclick = (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) { nav.tab = b.dataset.tab; nav.detail = null; nav.search = ''; clearSearchFocus(); render(); }
  };
}

function updateSideStats() {
  if (sideCountEl) sideCountEl.textContent = tracks.length ? String(tracks.length) : '0';
  if (sideSrcEl) {
    const name = scanner.hasSource() ? (scanner.state.name || '已连接') : '未选择音乐文件夹';
    sideSrcEl.textContent = name;
    sideSrcEl.title = name;
  }
}

function renderHeader() {
  const back = nav.detail ? `<button class="icon-btn" id="btnBack" aria-label="返回">${icon('back')}</button>` : '';
  const title = nav.detail
    ? esc(nav.detail.title)
    : `<span class="logo">${icon('music')}</span>本地音乐`;
  headerEl.innerHTML = `${back}${title}`;
  headerEl.style.fontSize = nav.detail ? '16.5px' : '';
  const bb = document.getElementById('btnBack');
  if (bb) bb.addEventListener('click', () => { nav.detail = null; render(); });

  actionsEl.innerHTML = scanner.hasSource()
    ? `<button class="icon-btn small" id="btnRescanTop" aria-label="重新扫描" title="重新扫描">${icon('refresh')}</button>`
    : '';
  const rb = document.getElementById('btnRescanTop');
  if (rb) rb.addEventListener('click', () => rescanAndRefresh(true));
}

function renderContent() {
  // 销毁上一视图的分块观察器
  destroyChunkLists();
  // 释放上一视图仍被 IO 观察的占位节点（IO 对其持强引用，不清会泄漏）
  releaseArtPlaceholders();
  // 导航位置变化时重置多选（进入多选本身的重渲染签名不变，不受影响）
  // 文件夹详情只有 path 没有 key，必须一起算进签名，否则不同文件夹共用同一个签名，
  // 多选状态会跨文件夹泄漏（在 A 勾选的曲目到 B 里仍可播放）
  const navSig = `${nav.tab}|${nav.detail ? `${nav.detail.type}:${nav.detail.key ?? nav.detail.path ?? ''}` : ''}`;
  const navChanged = navSig !== lastNavSig;
  if (navChanged) {
    resetSelection();
    lastNavSig = navSig;
  }
  rootEl.innerHTML = '';
  // 多选模式下重渲染（搜索过滤、批量删除后）要同步底部操作条。
  // 必须放在详情分支之前：详情页分支会 return，漏掉就停在旧计数
  if (isSelecting()) updateSelBar();
  renderBody();
  // 只有导航位置变了才播转场：搜索、多选、重新扫描触发的重渲染不该再动一次
  motion.viewEnter(rootEl, navChanged);
}

function renderBody() {
  // 启动时数据的读取与刷新并行。列表可以保留旧快照，但设置页不能用默认空值呈现可切换的外观；
  // 返回只影响显示分支，渲染函数仍保持同步，导航入口和搜索壳始终存在。
  if (viewsLoading && !nav.detail && nav.tab === 'settings') {
    const status = document.createElement('div');
    status.className = 'list-info';
    status.setAttribute('role', 'status');
    status.textContent = '正在读取媒体库…';
    rootEl.appendChild(status);
    return;
  }
  if (nav.detail) {
    if (nav.detail.type === 'album') return renderAlbumDetail();
    if (nav.detail.type === 'artist') return renderArtistDetail();
    if (nav.detail.type === 'playlist') return renderPlaylistDetail();
    if (nav.detail.type === 'folder') return renderFolderDetail();
    if (nav.detail.type === 'smart') return renderSmartDetail();
  }
  // 刻意保持同步：早期版本把这里改成 async，结果 24 个调用点全部拿到未完成的 Promise ——
  // 同步部分照跑、switch 被推到微任务，表现为「页面空白且无报错」，
  // 极难定位。异步数据必须在渲染前 await 完，不该渗进渲染函数。
  switch (nav.tab) {
    case 'songs': renderSongs(); break;
    case 'albums': renderAlbums(); break;
    case 'artists': renderArtists(); break;
    case 'folders': renderFolders(); break;
    case 'playlists': renderPlaylists(); break;
    case 'search': renderSearch(); break;
    case 'stats': renderStats(); break;
    case 'settings': renderSettingsPage(settingsCtx()); break;
  }
}

/* ---------------- 对外 API ---------------- */

export { isSelecting, exitSelect, toggleLike, updatePlayingRows };

export function setInstallPrompt(p) {
  deferredPrompt = p;
  if (nav.tab === 'settings' && !nav.detail) renderContent();
}
export { setReconnectNeeded };

/** 首屏先显示浏览外壳；曲库、播放列表到达后只更新数据区域，保留正在使用的导航。 */
export function hydrateLibrary(load = loadFromDB) {
  const ticket = library.generation + 1;
  const fail = e => {
    console.error('恢复媒体库失败', e);
    if (ticket !== library.generation) return {ok:false};
    hydrated = true;
    viewsLoading = false;
    rootEl?.removeAttribute('aria-busy');
    if (rootEl) {
      rootEl.innerHTML = '';
      const retry = document.createElement('div');
      retry.className = 'empty card';
      retry.innerHTML = '<b>暂时无法读取媒体库</b><button class="btn">刷新重试</button>';
      retry.querySelector('button').onclick = () => hydrateLibrary();
      rootEl.append(retry);
    }
    return {ok:false};
  };
  viewsLoading = true;
  return load().then(ok => {
    if (!ok) return {ok:false};
    if (load === loadFromDB && !library.settle(ticket)) {
      // 迟到的旧请求只不写库、不替换当前列表；屏幕是否仍在加载由最新快照决定。
      return {ok:false};
    }
    hydrated = true;
    if (library.settle(ticket)) viewsLoading = false;
    renderIntoOpenLibrary(ticket);
    return {ok:true};
  }).catch(fail);
}

function renderIntoOpenLibrary(ticket = library.generation) {
  if (!navEl?.isConnected) return;
  // 在已画过的 HTML 上提交列表。让出一次任务，但不把 rAF 当成业务进度条件。
  setTimeout(() => {
    if (ticket !== library.generation || !navEl?.isConnected || !hydrated) return;
    // 在途更新仍可展示最后的完整快照，但不能清除它自己的“仍有任务在更新”保护。
    viewsLoading = library.loading;
    rootEl?.removeAttribute('aria-busy');
    renderNav(); renderContent(); updateSideStats();
    setTimeout(loadVisibleArt, 60);
  }, 0);
}

/** 设置页需要的视图层状态与回调：单独成模块，ctx 显式列出来，不反向 import 成环 */
function settingsCtx() {
  return {
    contentEl,
    tracks,
    byRel,
    playlists,
    appVersion: APP_VERSION,
    libraryLoading: isLibraryLoading,
    renderContent,
    loadFromDB,
    rescanAndRefresh,
    pickFolder,
    installPrompt: () => deferredPrompt,
    clearInstallPrompt: () => { deferredPrompt = null; },
  };
}

/* ---------------- 文件夹选择与扫描 ---------------- */

async function pickFolder() {
  if ('showDirectoryPicker' in window) {
    try {
      const h = await showDirectoryPicker({ mode: 'read', id: 'music' });
      invalidateLoad();
      await scanner.setFsaRoot(h);
      invalidateLibraryLoad();
      await rescanAndRefresh(true);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn('目录选择失败，尝试文件方式', e);
      pickFiles();
    }
  } else {
    pickFiles();
  }
}

function pickFiles() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.multiple = true;
  if ('webkitdirectory' in inp) inp.webkitdirectory = true;
  else inp.accept = 'audio/*,.lrc,.krc';
  inp.style.display = 'none';
  document.body.appendChild(inp);
  const cleanup = () => setTimeout(() => inp.remove(), 0);
  inp.addEventListener('change', async () => {
    if (!inp.files || !inp.files.length) return;
    const files = [...inp.files];
    cleanup();
    invalidateLoad();
    invalidateLibraryLoad();
    scanner.setFiles(files);
    await rescanAndRefresh(true);
  });
  inp.addEventListener('cancel', cleanup);
  inp.click();
}

export async function rescanAndRefresh(showToast = true) {
  const r = await scanner.scan();
  if (r.skipped) {
    if (showToast) toast('扫描正在进行中，请稍候');
    return r;
  }
  if (r.blocked) {
    setReconnectNeeded(true); invalidateLoad();
    if (isViewReady()) render(); else renderShell();
    if (showToast) toast('音乐文件夹需要重新授权');
    return r;
  }
  invalidateLibraryLoad();
  const loaded = await loadFromDB();
  // loadFromDB 已对该次“最新提交”做了 settle；这里只按结果决定重绘。
  if (loaded.ok) { hydrated = true; viewsLoading = library.loading; }
  if (viewsLoading) renderShell();
  else if (loaded.ok) render();
  if (showToast) {
    const parts = [`新增 ${r.added} 首`];
    if (r.updated) parts.push(`更新 ${r.updated} 首`);
    if (r.removed) parts.push(`移除 ${r.removed} 首`);
    if (r.failed) parts.push(`${r.failed} 个文件读取失败`);
    toast(parts.join('，') || '媒体库已是最新');
  }
  return r;
}
