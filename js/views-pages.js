// 页面渲染：歌曲 / 专辑 / 歌手 / 文件夹 / 播放列表 / 统计，以及各自的详情页
//
// 独立成模块的原因：每个页面都是「一个视图长什么样」的全部逻辑，
// 放在 views.js 里会让那个文件同时承担外壳、列表层和六个页面。
// 这里只依赖共享状态、静态曲目合并与 views-list.js，不反向 import views.js：
// 需要的外壳动作（重渲染、选文件夹、重新扫描）由 views.js 通过 initPages 注入。
import * as scanner from './scanner.js';
import * as player from './player.js';
import * as db from './db.js';
import { mergeTracks, invalidateLibraryLoad } from './views-load.js';
import { prefs, setPref } from './prefs.js';
import { icon, esc, fmtTime, toast, showMenu, promptDialog, confirmDialog, gradFor, collator } from './ui.js';
import { dirOf } from './util.js';
import { tracks, byRel, playlists, nav, contentEl, reconnectNeeded, setReconnectNeeded } from './views-state.js';
import { norm, matchSearch, highlight, sortTracks, albumsOf, mountSearch, restoreSearchFocus } from './views-query.js';
import { makeChunkList, renderTrackRow, bindListEvents, setListContext, phNode, refreshList } from './views-list.js';

let renderContent = () => {};
let render = () => {};
let pickFolder = () => {};
let rescanAndRefresh = async () => {};
let loadPlaylists = async () => {};
let libraryLoading = () => false;

export function initPages(hooks) {
  renderContent = hooks.renderContent;
  render = hooks.render;
  pickFolder = hooks.pickFolder;
  rescanAndRefresh = hooks.rescanAndRefresh;
  loadPlaylists = hooks.loadPlaylists;
  libraryLoading = hooks.isLibraryLoading;
}

/* ---------------- 页面共用的小工具 ---------------- */

function emptyList(msg) {
  const d = document.createElement('div');
  d.className = 'empty';
  d.innerHTML = `${icon('music')}<b>${esc(msg)}</b>`;
  return d;
}

function loadingLibrary() {
  const el = document.createElement('div');
  el.className = 'list-info';
  el.setAttribute('role', 'status');
  el.textContent = '正在读取媒体库…';
  return el;
}

function reconnectBanner() {
  const d = document.createElement('div');
  const n = scanner.pendingRootCount();
  d.className = 'banner';
  d.innerHTML = `${icon('folder')}<div class="t"><b>需要重新连接音乐文件夹</b>浏览器需要你重新授权后才能访问音乐${n > 1 ? `（共 ${n} 个文件夹待授权）` : ''}。</div><button class="btn small">重新连接</button>`;
  d.querySelector('button').addEventListener('click', async () => {
        const ok = await scanner.authorizeSavedHandle();
        if (ok) { invalidateLibraryLoad(); setReconnectNeeded(false); await rescanAndRefresh(true); }
    else if (scanner.pendingRootCount()) toast('已授权一个文件夹，请继续授权剩余的');
    else toast('未获得授权');
  });
  return d;
}

function emptySource() {
  const supports = 'showDirectoryPicker' in window;
  const d = document.createElement('div');
  d.className = 'empty card';
  d.style.cssText = 'padding:48px 24px;margin-top:18px';
  d.innerHTML = `${icon('folder')}<b>选择你的音乐文件夹</b>
    <p>${supports ? '授权一次即可长期使用，之后自动扫描新增歌曲。所有文件都留在你的电脑上，不会上传。' : '当前浏览器不支持记住文件夹（建议使用 Chrome / Edge），每次访问需重新选择文件夹。'}</p>
    <button class="btn">${icon('folder')}选择音乐文件夹</button>`;
  d.querySelector('button').addEventListener('click', pickFolder);
  return d;
}

// 上次授权的文件夹还在、只是权限过期（浏览器重启后 FSA 授权默认会话级有效）：
// 提供一键重连恢复原句柄，而不是误导性的「重新选择文件夹」
function reconnectSource() {
  const n = scanner.pendingRootCount();
  const d = document.createElement('div');
  d.className = 'empty card';
  d.style.cssText = 'padding:48px 24px;margin-top:18px';
  d.innerHTML = `${icon('folder')}<b>音乐文件夹需要重新授权</b>
    <p>检测到之前添加的文件夹${n > 1 ? `（共 ${n} 个）` : ''}，媒体库里已索引 ${tracks.length} 首。点击确认一次访问权限即可恢复，<b>无需重新选择文件夹</b>。</p>
    <button class="btn">${icon('refresh')}一键重新连接</button>`;
  d.querySelector('button').addEventListener('click', async () => {
      const ok = await scanner.authorizeSavedHandle();
      if (ok) { invalidateLibraryLoad(); setReconnectNeeded(false); await rescanAndRefresh(true); }
    else if (scanner.pendingRootCount()) toast('已授权一个文件夹，请继续授权剩余的');
    else toast('未获得授权，可稍后重试');
  });
  return d;
}

/* ---------------- 歌曲页 ---------------- */

export function renderSongs() {
  const q = norm(nav.search);
  const frag = document.createDocumentFragment();

  if (reconnectNeeded && scanner.hasSource()) frag.appendChild(reconnectBanner());

  const head = document.createElement('div');
  head.className = 'view-head';
  head.innerHTML = `
    <h2>歌曲</h2>
    <button class="icon-btn" id="btnSort" aria-label="排序" title="排序">${icon('sort')}</button>`;
  frag.appendChild(head);
  // 搜索框统一由 mountSearch 挂载（清除按钮、Esc、IME 组合保护都在里面）
  mountSearch(head, '搜索歌曲、歌手、专辑', () => refreshList(), { nav, before: head.querySelector('#btnSort') });
  if (libraryLoading()) {
    setListContext([]);
    const loading = document.createElement('div');
    loading.className = 'list-info';
    loading.setAttribute('role', 'status');
    loading.textContent = '正在读取媒体库…';
    frag.appendChild(loading);
    contentEl.appendChild(frag);
    return;
  }
  head.querySelector('#btnSort').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const item = (k, label) => ({ label, icon: 'sort', checked: prefs().sortKey === k, onClick: () => { setPref('sortKey', k); refreshList(); } });
    showMenu([
      item('title', '按标题'), item('artist', '按歌手'), item('album', '按专辑'),
      item('addedAt', '按添加时间'), item('playCount', '按播放次数'), item('lastPlayed', '按最近播放'), item('duration', '按时长'),
      '-',
      { label: prefs().sortDir === 'asc' ? '当前：升序 → 改为降序' : '当前：降序 → 改为升序', icon: 'swap', onClick: () => { setPref('sortDir', prefs().sortDir === 'asc' ? 'desc' : 'asc'); refreshList(); } },
    ], r.left, r.bottom + 6);
  });

  if (!scanner.hasSource()) {
    setListContext([]);
    frag.appendChild(scanner.pendingRootCount() ? reconnectSource() : emptySource());
    contentEl.appendChild(frag);
    return;
  }

  const list = sortTracks(tracks.filter(t => matchSearch(t, q)));
  if (!list.length) {
    setListContext([]);
    const e = emptyList(tracks.length ? '没有匹配的歌曲' : '没有找到音乐文件');
    if (!tracks.length) e.innerHTML += `<p>确认文件夹里有音频文件后，点击“重新扫描”。</p>`;
    frag.appendChild(e);
    contentEl.appendChild(frag);
    return;
  }
  const info = document.createElement('div');
  info.className = 'list-info';
  info.innerHTML = `<span class="count">共 ${list.length} 首</span>
    <span class="spacer"></span>
    <button class="btn ghost small" id="btnShuffleAll">${icon('shuffle')}随机播放全部</button>`;
  frag.appendChild(info);
  info.querySelector('#btnShuffleAll').addEventListener('click', () => {
    if (!list.length) return toast('没有可播放的歌曲');
    player.playShuffled(list.map(t => t.rel));
  });

  const listEl = document.createElement('div');
  listEl.className = 'track-list';
  frag.appendChild(listEl);
  contentEl.appendChild(frag);

  // 播放队列取完整列表（不是 DOM 里已渲染的那部分）
  setListContext(list.map(t => t.rel));
  const chunk = makeChunkList(listEl, renderTrackRow);
  chunk.reset(list);
  bindListEvents(listEl);
}

/* ---------------- 专辑页 ---------------- */

export function renderAlbums() {
  const q = norm(nav.search);
  const frag = document.createDocumentFragment();
  const head = document.createElement('div');
  head.className = 'view-head';
  head.innerHTML = `<h2>专辑</h2>`;
  mountSearch(head, '搜索专辑', () => { renderContent(); restoreSearchFocus(); }, { nav, style: 'max-width:280px' });
  frag.appendChild(head);
  if (libraryLoading()) { frag.appendChild(loadingLibrary()); contentEl.appendChild(frag); return; }
  if (!scanner.hasSource()) { frag.appendChild(scanner.pendingRootCount() ? reconnectSource() : emptySource()); contentEl.appendChild(frag); return; }

  const albums = albumsOf(tracks.filter(t => !q || norm(t.album).includes(q) || norm(t.artist).includes(q)))
    .sort((a, b) => collator.compare(a.album || '', b.album || ''));
  if (!albums.length) { frag.appendChild(emptyList('没有找到专辑')); contentEl.appendChild(frag); return; }
  const grid = document.createElement('div');
  grid.className = 'grid';
  frag.appendChild(grid);
  contentEl.appendChild(frag);
  setListContext([]);
  const c = makeChunkList(grid, renderAlbumCard, 48);
  c.reset(albums);
}

function renderAlbumCard(a) {
  const card = document.createElement('div');
  card.className = 'acard';
  const q = norm(nav.search);
  card.innerHTML = `<div class="name">${highlight(a.album, q)}</div><div class="sub">${highlight(a.artist, q)} · ${a.tracks.length}首</div>`;
  card.insertBefore(phNode(a.key, a.tracks[0].rel, 'art', 'disc'), card.firstChild);
  card.addEventListener('click', () => { nav.detail = { type: 'album', key: a.key, title: a.album }; render(); });
  return card;
}

// 注意保持同步：无 await 却标 async 会返回被丢弃的 Promise（见 renderContent 注释）
export function renderAlbumDetail() {
  const d = nav.detail;
  const albums = albumsOf(tracks);
  const a = albums.find(x => x.key === d.key);
  if (!a) { contentEl.appendChild(emptyList('专辑不存在')); return; }
  const sorted = [...a.tracks].sort((x, y) => (x.discNo ?? 1) - (y.discNo ?? 1) || (x.trackNo ?? 999) - (y.trackNo ?? 999) || collator.compare(x.title, y.title));

  const head = document.createElement('div');
  head.className = 'detail-head';
  head.innerHTML = `<div class="info">
      <div class="kind">专辑</div>
      <h2>${esc(a.album)}</h2>
      <div class="meta"><span class="link-artist" style="cursor:pointer;text-decoration:underline dotted">${esc(a.artist)}</span>${a.year ? ' · ' + a.year : ''} · ${a.tracks.length}首 · ${fmtTime(a.dur)}</div>
    </div>`;
  head.insertBefore(phNode(a.key, sorted[0].rel, 'art', 'disc', 'detail'), head.firstChild);
  head.querySelector('.link-artist').addEventListener('click', () => { nav.detail = { type: 'artist', key: a.artist, title: a.artist }; render(); });
  contentEl.appendChild(head);

  const rels = sorted.map(t => t.rel);
  setListContext(rels);
  detailActions(rels);

  const listEl = document.createElement('div');
  listEl.className = 'track-list';
  contentEl.appendChild(listEl);
  const c = makeChunkList(listEl, renderTrackRow);
  c.reset(sorted);
  bindListEvents(listEl);
}

/* ---------------- 歌手页 ---------------- */

export function renderArtists() {
  const q = norm(nav.search);
  const frag = document.createDocumentFragment();
  const head = document.createElement('div');
  head.className = 'view-head';
  head.innerHTML = `<h2>歌手</h2>`;
  mountSearch(head, '搜索歌手', () => { renderContent(); restoreSearchFocus(); }, { nav, style: 'max-width:280px' });
  frag.appendChild(head);
  if (libraryLoading()) { frag.appendChild(loadingLibrary()); contentEl.appendChild(frag); return; }
  if (!scanner.hasSource()) { frag.appendChild(scanner.pendingRootCount() ? reconnectSource() : emptySource()); contentEl.appendChild(frag); return; }

  const map = new Map();
  for (const t of tracks) {
    if (q && !norm(t.artist).includes(q)) continue;
    let a = map.get(t.artist);
    if (!a) { a = { name: t.artist, tracks: [], albums: new Set() }; map.set(t.artist, a); }
    a.tracks.push(t);
    a.albums.add(t.albumKey);
  }
  const artists = [...map.values()].sort((x, y) => collator.compare(x.name, y.name));
  if (!artists.length) { frag.appendChild(emptyList('没有找到歌手')); contentEl.appendChild(frag); return; }
  const list = document.createElement('div');
  list.className = 'track-list';
  frag.appendChild(list);
  contentEl.appendChild(frag);
  // 分块渲染：上千位歌手时一次性建全部行会明显掉帧
  const chunk = makeChunkList(list, renderArtistRow);
  chunk.reset(artists);
}

function renderArtistRow(a) {
  const row = document.createElement('div');
  row.className = 'arow';
  const grad = gradFor(a.name);
  const q = norm(nav.search);
  row.innerHTML = `<div class="avatar" style="background:${grad}">${esc(a.name.slice(0, 1).toUpperCase())}</div>
      <div style="flex:1;min-width:0"><div class="name">${highlight(a.name, q)}</div><div class="sub">${a.albums.size} 张专辑 · ${a.tracks.length} 首</div></div>${icon('back')}`;
  row.addEventListener('click', () => { nav.detail = { type: 'artist', key: a.name, title: a.name }; render(); });
  return row;
}

export function renderArtistDetail() {
  const name = nav.detail.key;
  const list = tracks.filter(t => t.artist === name || t.albumArtist === name);
  if (!list.length) { contentEl.appendChild(emptyList('歌手不存在')); return; }
  const sorted = sortTracks(list, 'album', 'asc');

  const head = document.createElement('div');
  head.className = 'detail-head';
  const grad = gradFor(name);
  head.innerHTML = `<div class="ph" style="background:${grad}">${icon('mic')}</div>
    <div class="info"><div class="kind">歌手</div><h2>${esc(name)}</h2>
    <div class="meta">${new Set(list.map(t => t.albumKey)).size} 张专辑 · ${list.length} 首</div></div>`;
  contentEl.appendChild(head);
  const rels = sorted.map(t => t.rel);
  setListContext(rels);
  detailActions(rels);

  const listEl = document.createElement('div');
  listEl.className = 'track-list';
  contentEl.appendChild(listEl);
  const c = makeChunkList(listEl, renderTrackRow);
  c.reset(sorted);
  bindListEvents(listEl);
}

/* ---------------- 文件夹视图 ---------------- */

/** 目录路径的显示名：顶层可能是附加根的 key，映射成文件夹名 */
function folderDisplayName(path) {
  if (!path) return '音乐文件夹';
  if (!path.includes('/')) {
    const r = scanner.state.roots.find(x => x.key === path);
    if (r) return r.name;
  }
  return path.slice(path.lastIndexOf('/') + 1);
}

/** 某目录下的直接曲目与子目录（子目录计数含其全部后代曲目） */
function folderEntries(path) {
  const dirs = new Map();
  const items = [];
  for (const t of tracks) {
    const d = dirOf(t.rel);
    if (d === path) { items.push(t); continue; }
    if (path ? !d.startsWith(path + '/') : !d) continue;
    const rest = path ? d.slice(path.length + 1) : d;
    const child = path ? `${path}/${rest.split('/')[0]}` : rest.split('/')[0];
    dirs.set(child, (dirs.get(child) || 0) + 1);
  }
  return { dirs: [...dirs.entries()], items };
}

function folderRow(childPath, count) {
  const name = folderDisplayName(childPath);
  const row = document.createElement('div');
  row.className = 'arow';
  row.innerHTML = `<div class="avatar" style="background:${gradFor(childPath || '?')}">${icon('folder')}</div>
    <div style="flex:1;min-width:0"><div class="name">${esc(name)}</div><div class="sub">${count} 首</div></div>${icon('back')}`;
  row.addEventListener('click', () => { nav.detail = { type: 'folder', path: childPath, key: childPath, title: name }; render(); });
  return row;
}

function detailHead({ kind, title, icon: ic, grad, meta }) {
  const head = document.createElement('div');
  head.className = 'detail-head';
  head.innerHTML = `<div class="ph" style="background:${grad}">${icon(ic)}</div>
    <div class="info"><div class="kind">${esc(kind)}</div><h2>${esc(title)}</h2><div class="meta">${meta}</div></div>`;
  contentEl.appendChild(head);
  return head;
}

function detailActions(rels) {
  const has = rels.length > 0;
  const actions = document.createElement('div');
  actions.className = 'detail-actions';
  actions.innerHTML = `<button class="btn" id="aPlay" ${has ? '' : 'disabled style="opacity:.5"'}>${icon('play')}播放</button>
    <button class="btn ghost" id="aShuffle" ${has ? '' : 'disabled style="opacity:.5"'}>${icon('shuffle')}随机播放</button>`;
  contentEl.appendChild(actions);
  actions.querySelector('#aPlay').addEventListener('click', () => player.playRels(rels, rels[0]));
  actions.querySelector('#aShuffle').addEventListener('click', () => player.playShuffled(rels));
}

/** 根目录下散装歌曲的合成条目：根层级只列文件夹，散装歌收在这里，点开才看得到 */
function rootRow(count) {
  const row = document.createElement('div');
  row.className = 'arow';
  row.innerHTML = `<div class="avatar" style="background:${gradFor('__root__')}">${icon('folder')}</div>
    <div style="flex:1;min-width:0"><div class="name">根目录</div><div class="sub">${count} 首</div></div>${icon('back')}`;
  row.addEventListener('click', () => { nav.detail = { type: 'folder', path: '', key: '__root__', title: '根目录' }; render(); });
  return row;
}

export function renderFolders() {
  const q = norm(nav.search);
  const frag = document.createDocumentFragment();
  const head = document.createElement('div');
  head.className = 'view-head';
  head.innerHTML = `<h2>文件夹</h2>`;
  mountSearch(head, '搜索文件夹或歌曲', () => { renderContent(); restoreSearchFocus(); }, { nav, style: 'max-width:280px' });
  frag.appendChild(head);
  if (libraryLoading()) { frag.appendChild(loadingLibrary()); contentEl.appendChild(frag); return; }
  if (!scanner.hasSource()) { frag.appendChild(scanner.pendingRootCount() ? reconnectSource() : emptySource()); contentEl.appendChild(frag); return; }

  const { dirs, items } = folderEntries('');
  // 搜索：目录按显示名过滤，根目录下的散装歌按标题 / 歌手 / 专辑过滤
  const shownDirs = q ? dirs.filter(([path]) => norm(folderDisplayName(path)).includes(q)) : dirs;
  const loose = q ? items.filter(t => matchSearch(t, q)) : items;
  setListContext([]);
  if (!shownDirs.length && !loose.length) {
    frag.appendChild(emptyList(q ? '没有匹配的文件或文件夹' : '没有找到音乐文件'));
    contentEl.appendChild(frag);
    return;
  }

  // 根层级只列文件夹：散装歌不直接铺在这里（否则一打开就是一长串歌曲）
  const dirList = document.createElement('div');
  dirList.className = 'track-list';
  shownDirs.sort((a, b) => collator.compare(folderDisplayName(a[0]), folderDisplayName(b[0])));
  for (const [child, count] of shownDirs) dirList.appendChild(folderRow(child, count));
  if (loose.length) dirList.appendChild(rootRow(loose.length));
  frag.appendChild(dirList);
  contentEl.appendChild(frag);
}

export function renderFolderDetail() {
  const d = nav.detail;
  // 根目录合成条目：只列根目录下的散装歌，不再把子文件夹带出来
  if (d.key === '__root__') {
    const items = folderEntries('').items;
    const rels = items.map(t => t.rel);
    setListContext(rels);
    detailHead({ kind: '文件夹', title: '根目录', icon: 'folder', grad: gradFor('__root__'), meta: `${rels.length} 首` });
    detailActions(rels);
    if (!rels.length) { contentEl.appendChild(emptyList('文件夹为空')); return; }
    const listEl = document.createElement('div');
    listEl.className = 'track-list';
    contentEl.appendChild(listEl);
    const chunk = makeChunkList(listEl, renderTrackRow);
    chunk.reset(sortTracks(items));
    bindListEvents(listEl);
    return;
  }
  const { dirs, items } = folderEntries(d.path);
  const relsUnder = tracks
    .filter(t => { const dd = dirOf(t.rel); return dd === d.path || dd.startsWith(d.path + '/'); })
    .sort((a, b) => collator.compare(a.rel, b.rel))
    .map(t => t.rel);
  setListContext(items.map(t => t.rel));

  const meta = `${relsUnder.length} 首${dirs.length ? ` · ${dirs.length} 个子文件夹` : ''}`;
  detailHead({ kind: '文件夹', title: folderDisplayName(d.path), icon: 'folder', grad: gradFor(d.path || '?'), meta });
  detailActions(relsUnder);

  if (dirs.length) {
    const dirList = document.createElement('div');
    dirList.className = 'track-list';
    dirs.sort((a, b) => collator.compare(folderDisplayName(a[0]), folderDisplayName(b[0])));
    for (const [child, count] of dirs) dirList.appendChild(folderRow(child, count));
    contentEl.appendChild(dirList);
  }
  if (!dirs.length && !items.length) { contentEl.appendChild(emptyList('文件夹为空')); return; }
  if (items.length) {
    const listEl = document.createElement('div');
    listEl.className = 'track-list';
    contentEl.appendChild(listEl);
    const chunk = makeChunkList(listEl, renderTrackRow);
    chunk.reset(sortTracks(items));
    bindListEvents(listEl);
  }
}

/* ---------------- 统计页 ---------------- */

const LISTEN_ACH = [
  { h: 1, name: '初听' },
  { h: 10, name: '常客' },
  { h: 50, name: '发烧友' },
  { h: 100, name: '百小时乐迷' },
  { h: 500, name: '骨灰级' },
  { h: 1000, name: '千时传说' },
];

function fmtHours(ms) {
  const m = Math.round(ms / 60000);
  const h = Math.floor(m / 60);
  return h >= 1 ? `${h} 小时 ${m % 60} 分钟` : `${m} 分钟`;
}

export function renderStats() {
  const wrap = document.createElement('div');
  if (libraryLoading()) {
    wrap.className = 'settings';
    wrap.appendChild(loadingLibrary());
    contentEl.appendChild(wrap);
    return;
  }
  wrap.className = 'settings';
  const totalDur = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const artists = new Set(tracks.map(t => t.artist)).size;
  const albums = new Set(tracks.map(t => t.albumKey)).size;
  const listened = player.getListenMs();
  const hourMs = 3600000;
  const nextAch = LISTEN_ACH.find(a => listened < a.h * hourMs);
  const pct = nextAch ? Math.min(100, Math.round((listened / (nextAch.h * hourMs)) * 100)) : 100;
  const top = tracks.filter(t => (t.playCount || 0) > 0).sort((a, b) => b.playCount - a.playCount).slice(0, 10);

  wrap.innerHTML = `
    <h2>听歌成就</h2>
    <div class="card" style="padding:20px">
      <div style="display:flex;align-items:center;gap:14px">
        <span class="icon-btn" style="cursor:default;color:var(--accent)">${icon('trophy')}</span>
        <div class="lab">
          <b>累计听歌 ${esc(fmtHours(listened))}</b>
          <span>${nextAch ? `距「${esc(nextAch.name)}」（${nextAch.h} 小时）还差 ${esc(fmtHours(nextAch.h * hourMs - listened))}` : '已解锁全部成就，无可阻挡'}</span>
        </div>
      </div>
      <div class="ach-bar"><i style="width:${pct}%"></i></div>
      <div class="ach-row">
        ${LISTEN_ACH.map(a => `<span class="ach ${listened >= a.h * hourMs ? 'on' : ''}">${esc(a.name)} · ${a.h}h</span>`).join('')}
      </div>
    </div>

    <h2>媒体库</h2>
    <div class="card set-group">
      <div class="set-row"><div class="lab"><b>${tracks.length} 首歌曲</b><span>${albums} 张专辑 · ${artists} 位歌手 · 总时长 ${fmtTime(totalDur)}</span></div></div>
    </div>

    <h2>智能列表</h2>
    <div class="plcards">
      ${[
        { key: 'top', name: '最常播放', grad: 'linear-gradient(135deg,#f5576c,#ff8fab)', ic: 'chart' },
        { key: 'new', name: '最近添加', grad: 'linear-gradient(135deg,#43e97b,#38f9d7)', ic: 'plus' },
        { key: 'recent', name: '最近播放', grad: 'linear-gradient(135deg,#4facfe,#00f2fe)', ic: 'clock' },
      ].map(c => `
        <div class="plcard" data-smart="${c.key}">
          <div class="cover" style="background:${c.grad}">${icon(c.ic)}</div>
          <div style="flex:1;min-width:0"><div class="name">${esc(c.name)}</div><div class="sub">查看全部</div></div>
        </div>`).join('')}
    </div>

    <h2>最常播放 Top 10</h2>
    <div class="card set-group" id="statsTop">
      ${top.length ? '' : '<div class="set-row"><div class="lab"><span>还没有播放记录，去听几首歌吧。</span></div></div>'}
    </div>
  `;
  contentEl.appendChild(wrap);

  wrap.querySelectorAll('[data-smart]').forEach(card => {
    card.addEventListener('click', () => {
      const key = card.dataset.smart;
      const titles = { top: '最常播放', new: '最近添加', recent: '最近播放' };
      nav.detail = { type: 'smart', key, title: titles[key] };
      render();
    });
  });

  // Top 10 曲目行
  const topBox = wrap.querySelector('#statsTop');
  if (top.length) {
    const listEl = document.createElement('div');
    listEl.className = 'track-list';
    listEl.style.margin = '6px 0';
    topBox.appendChild(listEl);
    setListContext(top.map(t => t.rel));
    const chunk = makeChunkList(listEl, renderTrackRow, 10);
    chunk.reset(top);
    bindListEvents(listEl);
  }
}

export function renderSmartDetail() {
  const d = nav.detail;
  if (libraryLoading()) {
    contentEl.appendChild(loadingLibrary());
    return;
  }
  let list;
  if (d.key === 'top') list = tracks.filter(t => (t.playCount || 0) > 0).sort((a, b) => b.playCount - a.playCount);
  else if (d.key === 'new') list = [...tracks].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 200);
  else list = tracks.filter(t => t.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 200);
  const rels = list.map(t => t.rel);
  setListContext(rels);
  detailHead({ kind: '智能列表', title: d.title, icon: 'chart', grad: gradFor(d.key), meta: `${rels.length} 首` });
  detailActions(rels);
  if (!rels.length) { contentEl.appendChild(emptyList('列表为空')); return; }
  const listEl = document.createElement('div');
  listEl.className = 'track-list';
  contentEl.appendChild(listEl);
  const chunk = makeChunkList(listEl, renderTrackRow);
  chunk.reset(list);
  bindListEvents(listEl);
}

/* ---------------- 播放列表页 ---------------- */

export function renderPlaylists() {
  const frag = document.createDocumentFragment();
  const head = document.createElement('div');
  head.className = 'view-head';
  head.innerHTML = `<h2>播放列表</h2><button class="btn ghost small" id="btnNewPl">${icon('plus')}新建</button>`;
  head.querySelector('#btnNewPl').addEventListener('click', async () => {
    const name = await promptDialog('新建播放列表', '播放列表名称');
    if (!name) return;
    if (libraryLoading()) return;
    await db.putPlaylist({ id: crypto.randomUUID(), name, rels: [], created: Date.now() });
    await loadPlaylists();
    renderContent();
  });
  frag.appendChild(head);

  const grid = document.createElement('div');
  grid.className = 'plcards';
  if (libraryLoading()) { frag.appendChild(loadingLibrary()); contentEl.appendChild(frag); return; }
  const liked = tracks.filter(t => t.liked).sort((a, b) => (b.likedAt || 0) - (a.likedAt || 0));
  const recent = tracks.filter(t => t.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 200);
  const cards = [
    { id: '__liked', name: '喜欢的音乐', sub: `${liked.length} 首`, grad: 'linear-gradient(135deg,#f5576c,#ff8fab)', ic: 'heart', rels: liked },
    { id: '__recent', name: '最近播放', sub: `${recent.length} 首`, grad: 'linear-gradient(135deg,#4facfe,#00f2fe)', ic: 'clock', rels: recent },
    ...playlists.map(p => ({ id: p.id, name: p.name, sub: `${p.rels.filter(r => byRel.has(r)).length} 首`, grad: gradFor(p.id), ic: 'playlist', pl: p })),
  ];
  for (const c of cards) {
    const card = document.createElement('div');
    card.className = 'plcard';
    card.innerHTML = `<div class="cover" style="background:${c.grad}">${icon(c.ic)}</div>
      <div style="flex:1;min-width:0"><div class="name" title="${esc(c.name)}">${esc(c.name)}</div><div class="sub">${esc(c.sub)}</div></div>
      ${c.pl ? `<button class="icon-btn small pl-more" aria-label="更多">${icon('more')}</button>` : ''}`;
    card.addEventListener('click', (e) => {
      if (e.target.closest('.pl-more')) {
        const r = e.target.closest('.pl-more').getBoundingClientRect();
        if (c.pl) {
          showMenu([
            { label: '播放', icon: 'play', onClick: () => { if (c.pl.rels.length) player.playRels(c.pl.rels.filter(r => byRel.has(r)), c.pl.rels[0]); else toast('播放列表为空'); } },
            { label: '重命名', icon: 'edit', onClick: async () => { const name = await promptDialog('重命名播放列表', '', c.pl.name); if (name) { c.pl.name = name; await db.putPlaylist(c.pl); await loadPlaylists(); renderContent(); } } },
            { label: '删除播放列表', icon: 'trash', danger: true, onClick: async () => { if (await confirmDialog('删除播放列表', `确定删除「${c.pl.name}」？歌曲不会从媒体库删除。`, '删除', true)) { await db.deletePlaylist(c.pl.id); await loadPlaylists(); renderContent(); } } },
          ], r.left, r.bottom + 4);
        }
        return;
      }
      if (c.id === '__liked') { if (!liked.length) return toast('还没有喜欢的音乐，点击歌曲行的心形即可'); nav.detail = { type: 'playlist', key: '__liked', title: '喜欢的音乐' }; }
      else if (c.id === '__recent') { if (!recent.length) return toast('还没有播放记录'); nav.detail = { type: 'playlist', key: '__recent', title: '最近播放' }; }
      else nav.detail = { type: 'playlist', key: c.id, title: c.pl.name };
      render();
    });
    grid.appendChild(card);
  }
  frag.appendChild(grid);
  contentEl.appendChild(frag);
}

export function renderPlaylistDetail() {
  const d = nav.detail;
  if (libraryLoading()) {
    contentEl.appendChild(loadingLibrary());
    return;
  }
  let rels;
  let ctx = {};
  if (d.key === '__liked') rels = tracks.filter(t => t.liked).sort((a, b) => (b.likedAt || 0) - (a.likedAt || 0)).map(t => t.rel);
  else if (d.key === '__recent') rels = tracks.filter(t => t.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).map(t => t.rel);
  else {
    const p = playlists.find(x => x.id === d.key);
    if (!p) { contentEl.appendChild(emptyList('播放列表不存在')); return; }
    rels = p.rels.filter(r => byRel.has(r));
    ctx = { playlistId: p.id };
  }
  const items = rels.map(r => byRel.get(r)).filter(Boolean);
  setListContext(rels);

  const head = document.createElement('div');
  head.className = 'detail-head';
  head.innerHTML = `<div class="ph" style="background:${gradFor(d.key)}">${icon('playlist')}</div>
    <div class="info"><div class="kind">播放列表</div><h2>${esc(d.title)}</h2><div class="meta">${items.length} 首</div></div>`;
  contentEl.appendChild(head);
  detailActions(rels);

  if (!items.length) { contentEl.appendChild(emptyList('列表为空')); return; }
  const listEl = document.createElement('div');
  listEl.className = 'track-list';
  contentEl.appendChild(listEl);
  // 播放列表里的行可拖拽排序（歌曲列表不拖：它按排序规则显示，拖了也没意义）
  const c = makeChunkList(listEl, (t, i) => {
    const row = renderTrackRow(t, i);
    row.draggable = true;
    return row;
  });
  c.reset(items);
  bindListEvents(listEl, ctx);
}

/* ---------------- 全局搜索 ----------------
   一个关键词同时搜歌曲 / 专辑 / 歌手，三块结果放在同一页。
   各分区的匹配规则与各自的列表页保持一致，命中片段同样高亮。 */

const SEARCH_CAP = 100;

export function renderSearch() {
  const q = norm(nav.search);
  const frag = document.createDocumentFragment();

  const head = document.createElement('div');
  head.className = 'view-head';
  head.innerHTML = `<h2>搜索</h2>`;
  mountSearch(head, '搜索歌曲、专辑、歌手', () => { renderContent(); restoreSearchFocus(); }, { nav, style: 'max-width:420px' });
  frag.appendChild(head);
  if (libraryLoading()) { frag.appendChild(loadingLibrary()); contentEl.appendChild(frag); return; }

  if (!scanner.hasSource()) {
    frag.appendChild(scanner.pendingRootCount() ? reconnectSource() : emptySource());
    contentEl.appendChild(frag);
    return;
  }
  if (!q) {
    setListContext([]);
    const tip = document.createElement('div');
    tip.className = 'empty';
    tip.innerHTML = `${icon('search')}<b>输入关键词</b><p>歌曲、专辑、歌手会一起搜出来；也可以直接按 / 聚焦搜索框</p>`;
    frag.appendChild(tip);
    contentEl.appendChild(frag);
    return;
  }

  // ---- 歌曲 ----
  const songs = sortTracks(tracks.filter(t => matchSearch(t, q)));
  const shown = songs.slice(0, SEARCH_CAP);

  // ---- 专辑 ----
  const albums = albumsOf(tracks.filter(t => norm(t.album).includes(q) || norm(t.artist).includes(q)))
    .sort((a, b) => collator.compare(a.album || '', b.album || ''));

  // ---- 歌手 ----
  const artistMap = new Map();
  for (const t of tracks) {
    if (!norm(t.artist).includes(q) && !norm(t.albumArtist || '').includes(q)) continue;
    let a = artistMap.get(t.artist);
    if (!a) { a = { name: t.artist, tracks: [], albums: new Set() }; artistMap.set(t.artist, a); }
    a.tracks.push(t);
    a.albums.add(t.albumKey);
  }
  const artists = [...artistMap.values()].sort((x, y) => collator.compare(x.name, y.name));

  // ---- 文件夹 ----
  // 顶层目录按显示名匹配，与文件夹页的搜索规则一致
  const folders = folderEntries('').dirs
    .filter(([path]) => norm(folderDisplayName(path)).includes(q))
    .sort((a, b) => collator.compare(folderDisplayName(a[0]), folderDisplayName(b[0])));

  contentEl.appendChild(frag);

  if (!songs.length && !albums.length && !artists.length && !folders.length) {
    setListContext([]);
    contentEl.appendChild(emptyList('没有匹配的内容'));
    return;
  }

  // 歌曲列表要排在最前面：播放队列只认 listContext，绑定事件前先设好
  setListContext(shown.map(t => t.rel));
  if (shown.length) {
    const songSec = document.createElement('div');
    songSec.className = 'search-sec';
    songSec.innerHTML = `<div class="search-sec-head"><b>歌曲</b><span>${songs.length} 首${songs.length > SEARCH_CAP ? `（只显示前 ${SEARCH_CAP} 首）` : ''}</span></div>`;
    const listEl = document.createElement('div');
    listEl.className = 'track-list';
    songSec.appendChild(listEl);
    for (const [i, t] of shown.entries()) listEl.appendChild(renderTrackRow(t, i));
    bindListEvents(listEl);
    contentEl.appendChild(songSec);
  }

  if (albums.length) {
    const sec = document.createElement('div');
    sec.className = 'search-sec';
    sec.innerHTML = `<div class="search-sec-head"><b>专辑</b><span>${albums.length} 张</span></div>`;
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const a of albums.slice(0, SEARCH_CAP)) grid.appendChild(renderAlbumCard(a));
    sec.appendChild(grid);
    contentEl.appendChild(sec);
  }

  if (artists.length) {
    const sec = document.createElement('div');
    sec.className = 'search-sec';
    sec.innerHTML = `<div class="search-sec-head"><b>歌手</b><span>${artists.length} 位</span></div>`;
    const list = document.createElement('div');
    list.className = 'track-list';
    for (const a of artists.slice(0, SEARCH_CAP)) list.appendChild(renderArtistRow(a));
    sec.appendChild(list);
    contentEl.appendChild(sec);
  }

  if (folders.length) {
    const sec = document.createElement('div');
    sec.className = 'search-sec';
    sec.innerHTML = `<div class="search-sec-head"><b>文件夹</b><span>${folders.length} 个</span></div>`;
    const list = document.createElement('div');
    list.className = 'track-list';
    for (const [path, count] of folders.slice(0, SEARCH_CAP)) list.appendChild(folderRow(path, count));
    sec.appendChild(list);
    contentEl.appendChild(sec);
  }
}
