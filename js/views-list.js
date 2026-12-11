// 列表层：分块渲染、封面懒加载、曲目行与行事件、多选、曲目菜单
//
// 独立成模块的原因：这些是「一行曲目怎么画、点了会怎样」的全部逻辑，
// 六个页面都靠它。它自己持有列表上下文与多选状态（各页面只写 listContext，
// 通过 setListContext 传进来），不反向 import views.js。
import * as player from './player.js';
import * as art from './art.js';
import * as db from './db.js';
import { icon, esc, fmtTime, toast, showMenu, promptDialog, gradFor } from './ui.js';
import { byRel, playlists, nav } from './views-state.js';
import { norm, highlight, restoreSearchFocus } from './views-query.js';
import * as motion from './motion.js';

// 由 views.js 注入：这些动作属于外壳（重渲染、整页渲染、重读播放列表）
let renderContent = () => {};
let render = () => {};
let loadPlaylists = async () => {};

export function initList(hooks) {
  renderContent = hooks.renderContent;
  render = hooks.render;
  loadPlaylists = hooks.loadPlaylists;
}

/* ---------------- 分块列表 ---------------- */

const handles = [];

export function makeChunkList(container, renderRow, size = 60) {
  const sentinel = document.createElement('div');
  sentinel.className = 'chunk-sentinel';
  let items = [], n = 0;
  const io = new IntersectionObserver((es) => {
    if (es[0].isIntersecting) loadMore();
  }, { rootMargin: '600px' });
  function loadMore() {
    if (n >= items.length) return;
    const end = Math.min(items.length, n + size);
    const f = document.createDocumentFragment();
    for (; n < end; n++) f.appendChild(renderRow(items[n], n));
    container.insertBefore(f, sentinel);
    motion.staggerRows(container);
  }
  container.appendChild(sentinel);
  io.observe(sentinel);
  const handle = {
    reset(list) {
      container.querySelectorAll('.trow, .arow, .acard').forEach(x => x.remove());
      items = list; n = 0;
      if (!container.contains(sentinel)) container.appendChild(sentinel);
      loadMore();
    },
    destroy() {
      io.disconnect();
      items = []; n = 0;
    },
  };
  handles.push(handle);
  return handle;
}

/** 切换视图时销毁上一视图的全部观察器（IO 持强引用，不清会泄漏） */
export function destroyChunkLists() {
  for (const h of handles) h.destroy();
  handles.length = 0;
}

/* ---------------- 封面懒加载 ---------------- */

const artIO = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    artIO.unobserve(e.target);
    loadArtInto(e.target);
  }
}, { rootMargin: '260px' });
// 正被观察的占位节点：IO 对 target 持强引用，节点从 DOM 移除后必须显式
// unobserve，否则每次重渲染泄漏一批游离节点
const observedPh = new Set();

async function loadArtInto(node) {
  observedPh.delete(node);
  const { key, rel, size } = node.dataset;
  const r = await art.getArt(key, rel);
  if (!r) return; // 无封面，保留渐变占位
  const img = document.createElement('img');
  img.className = node.className.replace('ph', '').trim() || 'thumb';
  if (size === 'detail') img.classList.add('art');
  img.src = r.url;
  img.alt = '';
  img.loading = 'lazy';
  node.replaceWith(img);
}

/** 重渲染前释放上一视图仍被 IO 观察的占位节点 */
export function releaseArtPlaceholders() {
  for (const n of observedPh) artIO.unobserve(n);
  observedPh.clear();
}

// 兜底：IO 在部分环境（后台标签）不触发，直接按几何位置扫描可见占位
export function loadVisibleArt() {
  for (const n of [...observedPh]) {
    const r = n.getBoundingClientRect();
    if (r.width && r.top < innerHeight + 260 && r.bottom > -260) {
      artIO.unobserve(n);
      loadArtInto(n);
    }
  }
}

export function phNode(key, rel, cls, iconName = 'note', size) {
  const d = document.createElement('div');
  d.className = cls + ' ph';
  d.style.background = gradFor(key || rel || '?');
  d.dataset.key = key || '';
  d.dataset.rel = rel || '';
  if (size) d.dataset.size = size;
  d.innerHTML = icon(iconName);
  artIO.observe(d);
  observedPh.add(d);
  return d;
}

/* ---------------- 列表上下文与多选状态 ---------------- */

// 当前视图的完整曲目顺序（分块渲染后 DOM 里只有一部分，队列必须用这个，而不是读 DOM）
let listContext = [];
let selMode = false;
const selSet = new Set();   // 已选 rel
let selCtx = {};            // 当前列表上下文（播放列表详情里有 playlistId）

export function setListContext(rels) { listContext = rels; }

/* ---------------- 曲目行 ---------------- */

export function renderTrackRow(t, i) {
  const row = document.createElement('div');
  row.className = 'trow';
  row.dataset.rel = t.rel;
  const dur = t.duration ? fmtTime(t.duration) : '--:--';
  // 搜索态下把命中的片段标出来（详情页没有关键词，q 为空即原样输出）
  const q = norm(nav.search);
  row.innerHTML = `
    <div class="t-idx"><span>${i + 1}</span></div>
    <div class="t-main">
      <div class="t-title" title="${esc(t.title)}">${highlight(t.title, q)}</div>
      <div class="t-sub" title="${esc(t.artist)}">${highlight(t.artist, q)}</div>
    </div>
    <div class="t-album" title="${esc(t.album)}">${highlight(t.album, q)}</div>
    <span class="t-dur">${dur}</span>
    <div class="t-act">
      <button class="icon-btn small t-like ${t.liked ? 'liked' : ''}" aria-label="喜欢">${icon('heart')}</button>
      <button class="icon-btn small t-more" aria-label="更多">${icon('more')}</button>
    </div>`;
  if (t.liked) row.querySelector('.t-like svg').style.fill = 'currentColor';
  row.insertBefore(phNode(t.albumKey, t.rel, 'thumb'), row.querySelector('.t-main'));
  if (player.currentRel() === t.rel) markRowPlaying(row);
  if (selMode) {
    row.classList.add('selectable');
    if (selSet.has(t.rel)) row.classList.add('selected');
    const idx = row.querySelector('.t-idx');
    idx.innerHTML = `<span class="sel-check">${selSet.has(t.rel) ? icon('check') : ''}</span>`;
  }
  return row;
}

function markRowPlaying(row) {
  row.classList.add('playing');
  const idx = row.querySelector('.t-idx');
  // 多选态下 .t-idx 显示的是勾选框，不能被律动条覆盖
  if (idx && !selMode) idx.innerHTML = '<span class="eq-anim"><i></i><i></i><i></i></span>';
}

export function updatePlayingRows() {
  const cur = player.currentRel();
  document.querySelectorAll('.trow.playing').forEach(r => {
    if (r.dataset.rel !== cur) {
      r.classList.remove('playing');
      // 序号必须用完整列表的位置：DOM 里只有分块渲染出的那一部分，
      // 按 DOM 兄弟节点算序号会在列表很长时错位
      const idxInList = listContext.indexOf(r.dataset.rel);
      const n = idxInList >= 0 ? idxInList + 1
        : [...r.parentNode.children].filter(x => x.classList.contains('trow')).indexOf(r) + 1;
      const idx = r.querySelector('.t-idx');
      if (idx && !selMode) idx.innerHTML = `<span>${n}</span>`;
    }
  });
  if (cur) {
    const row = document.querySelector(`.trow[data-rel="${CSS.escape(cur)}"]`);
    if (row && !row.classList.contains('playing')) markRowPlaying(row);
  }
}

export function bindListEvents(listEl, ctx = {}) {
  selCtx = ctx;
  listEl.addEventListener('click', (e) => {
    const row = e.target.closest('.trow');
    if (!row) return;
    const rel = row.dataset.rel;
    const t = byRel.get(rel);
    if (!t) return;
    if (selMode) { toggleSel(rel, row); return; }
    if (e.target.closest('.t-more')) {
      const r = e.target.closest('.t-more').getBoundingClientRect();
      showMenu(trackMenu(t, ctx), r.left, r.bottom + 4);
      return;
    }
    if (e.target.closest('.t-like')) { toggleLike(t); return; }
    if (player.currentRel() === rel) { player.toggle(); return; }
    // 播放：以完整列表为队列（分块渲染时 DOM 里只有前几十行，不能读 DOM）
    const rows = listContext.length ? listContext : [...listEl.querySelectorAll('.trow')].map(x => x.dataset.rel);
    player.playRels(rows, rel);
  });
  listEl.addEventListener('contextmenu', (e) => {
    if (selMode) { e.preventDefault(); return; }
    const row = e.target.closest('.trow');
    if (!row) return;
    e.preventDefault();
    const t = byRel.get(row.dataset.rel);
    if (t) showMenu(trackMenu(t, ctx), e.clientX, e.clientY);
  });
  // 长按进入多选（移动端没有右键）
  let pressTimer = 0, pressStart = null;
  listEl.addEventListener('pointerdown', (e) => {
    if (selMode || e.target.closest('button')) return;
    const row = e.target.closest('.trow');
    if (!row || !byRel.get(row.dataset.rel)) return;
    pressStart = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressTimer = 0;
      try { navigator.vibrate && navigator.vibrate(15); } catch { }
      enterSelect(row.dataset.rel);
    }, 480);
  });
  const cancelPress = (e) => {
    clearTimeout(pressTimer);
    pressTimer = 0;
    if (pressStart && e && (Math.abs(e.clientX - pressStart.x) > 10 || Math.abs(e.clientY - pressStart.y) > 10)) pressStart = null;
  };
  listEl.addEventListener('pointermove', cancelPress);
  listEl.addEventListener('pointerup', () => { clearTimeout(pressTimer); pressTimer = 0; });
  listEl.addEventListener('pointercancel', () => { clearTimeout(pressTimer); pressTimer = 0; });
  listEl.addEventListener('scroll', () => { clearTimeout(pressTimer); }, { passive: true });

  // 键盘导航：只有列表自己拿到焦点（Tab 进来）时才接管方向键。
  // 鼠标点行不会聚焦列表，所以鼠标用户按 ↑↓ 仍然是调音量，两边互不干扰。
  if (!listEl.hasAttribute('tabindex')) {
    listEl.tabIndex = 0;
    listEl.addEventListener('keydown', (e) => onListKey(e, listEl, ctx));
    listEl.addEventListener('focus', () => {
      if (listEl.querySelector('.trow.cursor')) return;
      // 聚焦时把光标放在正在播放的那一行，没有就放第一行
      const start = listEl.querySelector('.trow.playing') || listEl.querySelector('.trow');
      if (start) setCursor(listEl, start);
    });
    listEl.addEventListener('blur', () => {
      for (const r of listEl.querySelectorAll('.trow.cursor')) r.classList.remove('cursor');
    });
  }

  // 播放列表详情：拖拽调整顺序。按 rel 定位而不是下标 ——
  // DOM 里只有「还在库里的」那一部分，下标和 p.rels 对不上。
  if (ctx.playlistId) {
    bindPlaylistDrag(listEl, ctx.playlistId);
  } else {
    // 其他列表：点行不把焦点交给列表容器（否则点完歌再按 ↑↓ 就变成选行了，
    // 而这里的方向键本该还是调音量）。要键盘选行请 Tab 聚焦。
    // 播放列表不拦：拖拽排序要 mousedown 的默认行为。
    listEl.addEventListener('mousedown', (e) => e.preventDefault());
  }
}

function bindPlaylistDrag(listEl, playlistId) {
  let dragRel = '';
  listEl.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.trow');
    if (!row) return;
    dragRel = row.dataset.rel;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragRel);
    row.classList.add('dragging');
  });
  const clearMarks = () => {
    dragRel = '';
    for (const r of listEl.querySelectorAll('.trow')) r.classList.remove('dragging', 'drag-over');
  };
  listEl.addEventListener('dragend', clearMarks);
  listEl.addEventListener('dragover', (e) => {
    const row = e.target.closest('.trow');
    if (!row || !dragRel || row.dataset.rel === dragRel) return;
    e.preventDefault();
    row.classList.add('drag-over');
  });
  listEl.addEventListener('dragleave', (e) => { e.target.closest('.trow')?.classList.remove('drag-over'); });
  listEl.addEventListener('drop', async (e) => {
    const row = e.target.closest('.trow');
    if (!row || !dragRel) return;
    e.preventDefault();
    row.classList.remove('drag-over');
    const p = playlists.find(x => x.id === playlistId);
    const from = p ? p.rels.indexOf(dragRel) : -1;
    const to = p ? p.rels.indexOf(row.dataset.rel) : -1;
    if (!p || from < 0 || to < 0 || from === to) return;
    const [moved] = p.rels.splice(from, 1);
    p.rels.splice(to, 0, moved);
    try { await db.putPlaylist(p); } catch { /* 写库失败不阻断当前视图 */ }
    toast('已调整顺序');
    renderContent();
  });
}

function setCursor(listEl, row) {
  for (const r of listEl.querySelectorAll('.trow.cursor')) r.classList.remove('cursor');
  if (!row) return;
  row.classList.add('cursor');
  // 分块渲染只渲染可见的一段：光标走出视口时把它滚回来
  const box = listEl.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  if (r.top < box.top || r.bottom > box.bottom) row.scrollIntoView({ block: 'nearest' });
}

function onListKey(e, listEl, ctx) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
  const rows = [...listEl.querySelectorAll('.trow')];
  if (!rows.length) return;
  // 必须拦住冒泡：main.js 的全局快捷键把 ↑↓ 当音量
  e.preventDefault();
  e.stopPropagation();

  if (e.key === 'Enter') {
    const cur = listEl.querySelector('.trow.cursor') || rows[0];
    if (!cur) return;
    const rel = cur.dataset.rel;
    if (!byRel.get(rel)) return;
    const queue = listContext.length ? listContext : rows.map(x => x.dataset.rel);
    player.playRels(queue, rel);
    return;
  }

  const cur = listEl.querySelector('.trow.cursor');
  const i = cur ? rows.indexOf(cur) : -1;
  const next = e.key === 'ArrowDown'
    ? rows[Math.min(rows.length - 1, i + 1)]
    : rows[Math.max(0, i <= 0 ? 0 : i - 1)];
  setCursor(listEl, next);
}

export function refreshList() {
  // 先记住光标位置：重渲染会换掉输入框，不记的话光标会跳到末尾
  const inp = document.querySelector('.search-wrap input');
  const sel = inp ? { start: inp.selectionStart, end: inp.selectionEnd } : null;
  // 必须走 renderContent()（它会先清空容器）。
  // 之前在歌曲页直接调 renderSongs()，而 renderSongs 只往容器里 append、不清空，
  // 结果每敲一个字符就往页面后面追加一整份视图 —— 出现两个搜索框、两份列表。
  renderContent();
  restoreSearchFocus(sel);
}

export function toggleLike(t) {
  t.liked = !t.liked;
  t.likedAt = t.liked ? Date.now() : undefined;
  db.putTrack({ ...t });
  document.querySelectorAll(`.trow[data-rel="${CSS.escape(t.rel)}"] .t-like`).forEach(b => {
    b.classList.toggle('liked', t.liked);
    const svg = b.querySelector('svg');
    if (svg) svg.style.fill = t.liked ? 'currentColor' : 'none';
  });
  toast(t.liked ? '已加入喜欢的音乐' : '已取消喜欢');
  if (nav.tab === 'playlists' && !nav.detail) renderContent();
}

/* ---------------- 多选模式 ---------------- */

export const isSelecting = () => selMode;

/** 导航位置变了要清掉多选（由 views.js 在切换视图时调用） */
export function resetSelection() {
  selMode = false;
  selSet.clear();
  document.body.classList.remove('selecting');
  removeSelBar();
}

/** 进入多选（firstRel 为初始选中项）；退出后恢复普通列表 */
function enterSelect(firstRel) {
  selMode = true;
  selSet.clear();
  if (firstRel) selSet.add(firstRel);
  document.body.classList.add('selecting');
  renderContent();
  updateSelBar();
}

/** 退出多选并恢复渲染 */
export function exitSelect() {
  selMode = false;
  selSet.clear();
  document.body.classList.remove('selecting');
  removeSelBar();
  renderContent();
}

function toggleSel(rel, row) {
  if (selSet.has(rel)) selSet.delete(rel); else selSet.add(rel);
  if (row) {
    row.classList.toggle('selected', selSet.has(rel));
    const idx = row.querySelector('.t-idx');
    if (idx) idx.innerHTML = `<span class="sel-check">${selSet.has(rel) ? icon('check') : ''}</span>`;
  }
  updateSelBar();
}

export function removeSelBar() {
  document.getElementById('selBar')?.remove();
}

export function updateSelBar() {
  if (!selMode) { removeSelBar(); return; }
  let bar = document.getElementById('selBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'selBar';
    bar.className = 'sel-bar';
    document.body.appendChild(bar);
  }
  const n = selSet.size;
  const dis = n ? '' : 'disabled style="opacity:.5"';
  bar.innerHTML = `
    <button class="icon-btn small" id="selClose" aria-label="退出多选" title="退出多选">${icon('x')}</button>
    <b>已选 ${n} 首</b>
    <button class="btn ghost small" id="selAll" ${listContext.length ? '' : 'disabled style="opacity:.5"'}>全选</button>
    <button class="btn ghost small" id="selPlayNext" ${dis}>下一首播放</button>
    <button class="btn ghost small" id="selQueueAdd" ${dis}>加入队列</button>
    ${selCtx.playlistId ? `<button class="btn ghost-danger small" id="selRemove" ${dis}>从列表移除</button>` : ''}
    <button class="btn small" id="selToPl" ${dis}>添加到播放列表</button>`;

  bar.querySelector('#selClose').addEventListener('click', exitSelect);
  bar.querySelector('#selAll').addEventListener('click', () => {
    for (const r of listContext) selSet.add(r);
    document.querySelectorAll('.trow.selectable').forEach(row => {
      row.classList.add('selected');
      const idx = row.querySelector('.t-idx');
      if (idx) idx.innerHTML = `<span class="sel-check">${icon('check')}</span>`;
    });
    updateSelBar();
  });
  bar.querySelector('#selPlayNext').addEventListener('click', () => { if (n) { player.playNextInQueue([...selSet]); exitSelect(); } });
  bar.querySelector('#selQueueAdd').addEventListener('click', () => { if (n) { player.addToQueueEnd([...selSet]); exitSelect(); } });
  bar.querySelector('#selToPl').addEventListener('click', (e) => {
    if (!n) return;
    const r = e.currentTarget.getBoundingClientRect();
    const items = [
      ...playlists.map(p => ({ label: p.name, icon: 'playlist', onClick: () => addToPlaylistMany(p, [...selSet]) })),
      '-',
      {
        label: '新建播放列表…', icon: 'plus',
        onClick: async () => {
          const name = await promptDialog('新建播放列表', '播放列表名称');
          if (!name) return;
          const p = { id: crypto.randomUUID(), name, rels: [...selSet], created: Date.now() };
          await db.putPlaylist(p);
          await loadPlaylists();
          toast(`已创建并加入 ${selSet.size} 首`);
          exitSelect();
        },
      },
    ];
    showMenu(items, r.left, r.bottom + 6);
  });
  if (selCtx.playlistId) {
    bar.querySelector('#selRemove').addEventListener('click', async () => {
      const p = playlists.find(x => x.id === selCtx.playlistId);
      if (!p) return;
      const before = p.rels.length;
      p.rels = p.rels.filter(r => !selSet.has(r));
      await db.putPlaylist(p);
      toast(`已移除 ${before - p.rels.length} 首`);
      exitSelect();
    });
  }
}

async function addToPlaylistMany(p, rels) {
  const fresh = rels.filter(r => !p.rels.includes(r));
  if (!fresh.length) { toast(`「${p.name}」中已有所选歌曲`); return; }
  p.rels.push(...fresh);
  await db.putPlaylist(p);
  toast(`已把 ${fresh.length} 首加入「${p.name}」`);
}

/* ---------------- 曲目菜单 ---------------- */

function trackMenu(t, ctx) {
  const items = [];
  const playlistsItems = playlists.map(p => ({
    label: p.name, icon: 'playlist',
    onClick: () => addToPlaylist(p, t.rel),
  }));
  items.push(
    { label: '多选', icon: 'check', onClick: () => enterSelect(t.rel) },
    { label: '播放', icon: 'play', onClick: () => player.playRels([t.rel], t.rel) },
    { label: '下一首播放', icon: 'playNext', onClick: () => player.playNextInQueue(t.rel) },
    { label: '加入队列', icon: 'queueAdd', onClick: () => player.addToQueueEnd(t.rel) },
    '-',
    {
      label: '添加到播放列表', icon: 'plus',
      children: [...playlistsItems, '-', { label: '新建播放列表…', icon: 'plus', onClick: async () => { const name = await promptDialog('新建播放列表', '播放列表名称'); if (name) { const p = { id: crypto.randomUUID(), name, rels: [t.rel], created: Date.now() }; await db.putPlaylist(p); await loadPlaylists(); toast('已创建并加入'); if (nav.tab === 'playlists') renderContent(); } } }],
    },
    { label: '查看专辑', icon: 'disc', onClick: () => { nav.detail = { type: 'album', key: t.albumKey, title: t.album }; render(); } },
    { label: '查看歌手', icon: 'mic', onClick: () => { nav.detail = { type: 'artist', key: t.artist, title: t.artist }; render(); } },
    { label: t.liked ? '取消喜欢' : '喜欢', icon: 'heart', onClick: () => toggleLike(t) },
  );
  if (ctx.playlistId) {
    items.push('-',
      {
        label: '从播放列表移除', icon: 'trash', danger: true,
        onClick: async () => {
          const p = playlists.find(x => x.id === ctx.playlistId);
          if (!p) return;
          const idx = p.rels.indexOf(t.rel);
          if (idx >= 0) p.rels.splice(idx, 1);
          await db.putPlaylist(p);
          renderContent();
          toast('已移除');
        },
      });
  }
  return items;
}

async function addToPlaylist(p, rel) {
  if (p.rels.includes(rel)) { toast('已在该播放列表中'); return; }
  p.rels.push(rel);
  await db.putPlaylist(p);
  toast(`已加入「${p.name}」`);
}
