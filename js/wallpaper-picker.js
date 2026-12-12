// 壁纸选择器弹窗：播放条、全屏「正在播放」、设置页共用同一个实现
//
// 两个页签：
//   全部     —— 点格子切到那张；右上角 ＋ 加入 / ✓ 移出播放列表
//   播放列表 —— 只播这些壁纸、按这里的顺序；空列表时按目录顺序播全部
// 缩略图：图片用扫描时生成的 160px 小图；视频在打开时才抓第一帧
// （扫描时就解码会让大目录明显变慢），并发 3 路，失败保留图标。
import { icon, esc, toast } from './ui.js';
import { prefs, setPref } from './prefs.js';
import * as wallpaper from './wallpaper.js';

let dlg = null;
let cancelThumbs = null;
let tab = 'all';   // all | play

const playlistIds = () => {
  const p = prefs().wallpaperPlaylist;
  return Array.isArray(p) ? p.slice() : [];
};
const savePlaylist = (ids) => setPref('wallpaperPlaylist', ids);

function close() {
  if (cancelThumbs) { cancelThumbs(); cancelThumbs = null; }
  if (dlg && dlg.open) dlg.close();
}

function toggleInPlaylist(id) {
  const ids = playlistIds();
  const i = ids.indexOf(id);
  if (i >= 0) ids.splice(i, 1);
  else ids.push(id);
  savePlaylist(ids);
  render();
}

function moveInPlaylist(id, dir) {
  const ids = playlistIds();
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  savePlaylist(ids);
  render();
}

function buildDialog() {
  const d = document.createElement('dialog');
  d.className = 'wp-dialog';
  d.innerHTML = `
    <div class="wp-dlg-body">
      <div class="wp-dlg-head">
        <b>壁纸</b>
        <div class="seg wp-tabs" id="wpTabs">
          <button data-tab="all">全部</button>
          <button data-tab="play">播放列表</button>
        </div>
        <span class="wp-dlg-now"></span>
        <button class="icon-btn small wp-dlg-close" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="wp-picker" id="wpPicker"></div>
      <div class="wp-plist" id="wpPlaylist" hidden></div>
    </div>`;
  d.querySelector('.wp-dlg-close').addEventListener('click', close);
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });   // Esc
  d.addEventListener('click', (e) => { if (e.target === d) close(); });     // 点遮罩

  d.querySelector('#wpTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    render();
  });

  d.querySelector('#wpPicker').addEventListener('click', (e) => {
    const add = e.target.closest('.wp-add');
    if (add) { toggleInPlaylist(add.dataset.id); return; }
    const tile = e.target.closest('.wp-tile');
    if (!tile) return;
    wallpaper.showIndex(Number(tile.dataset.i));
    close();
  });

  d.querySelector('#wpPlaylist').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('.wp-prow').dataset.id;
    if (b.dataset.act === 'rm') { toggleInPlaylist(id); return; }
    moveInPlaylist(id, b.dataset.act === 'up' ? -1 : 1);
  });

  document.body.appendChild(d);
  return d;
}

function thumbOf(it) {
  if (it.kind === 'image' && (it.thumb || it.url)) return `<img src="${esc(it.thumb || it.url)}" alt="" loading="lazy" decoding="async">`;
  return `<span class="wp-kind">${it.kind === 'video' ? icon('play') : '网页'}</span>`;
}

function renderGrid(s) {
  const inPlay = new Set(s.playlist);
  const grid = dlg.querySelector('#wpPicker');
  grid.innerHTML = s.items.map((it, i) => `
    <div class="wp-cell ${inPlay.has(it.id) ? 'in' : ''}">
      <button class="wp-tile ${i === s.index ? 'on' : ''}" data-i="${i}" title="${esc(it.title || ('第 ' + (i + 1) + ' 张'))}">
        ${thumbOf(it)}
        <span class="wp-n">${i + 1}</span>
      </button>
      <button class="wp-add" data-id="${esc(it.id)}" aria-label="${inPlay.has(it.id) ? '移出播放列表' : '加入播放列表'}" title="${inPlay.has(it.id) ? '移出播放列表' : '加入播放列表'}">${inPlay.has(it.id) ? '✓' : '＋'}</button>
    </div>`).join('');

  cancelThumbs?.();
  cancelThumbs = wallpaper.requestThumbs((i, url) => {
    const tile = dlg.querySelector(`#wpPicker .wp-tile[data-i="${i}"]`);
    if (!tile) return;
    tile.querySelector('.wp-kind')?.remove();
    let img = tile.querySelector('img');
    if (!img) {
      img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      tile.insertBefore(img, tile.firstChild);
    }
    img.src = url;
  });
}

function renderPlaylist(s) {
  if (cancelThumbs) { cancelThumbs(); cancelThumbs = null; }
  const box = dlg.querySelector('#wpPlaylist');
  if (!s.playlist.length) {
    box.innerHTML = `<div class="wp-plist-hint">播放列表为空：按目录顺序播放全部 ${s.count} 张。到「全部」里点格子右上角的 ＋ 加进来。</div>`;
    return;
  }
  const byId = new Map(s.items.map((it) => [it.id, it]));
  box.innerHTML = `<div class="wp-plist-hint">按下面的顺序轮播（共 ${s.playlist.length} 张）。空列表时播放全部。</div>` + s.playlist.map((id, i) => {
    const it = byId.get(id);
    return `<div class="wp-prow" data-id="${esc(id)}">
      <span class="wp-prow-n">${i + 1}</span>
      <span class="wp-prow-thumb">${it ? thumbOf(it) : ''}</span>
      <span class="wp-prow-title" title="${esc(it ? it.title : id)}">${esc(it ? it.title : id)}</span>
      <button class="icon-btn small" data-act="up" aria-label="上移" ${i === 0 ? 'disabled style="opacity:.35"' : ''}>↑</button>
      <button class="icon-btn small" data-act="down" aria-label="下移" ${i === s.playlist.length - 1 ? 'disabled style="opacity:.35"' : ''}>↓</button>
      <button class="icon-btn small" data-act="rm" aria-label="移出播放列表">✕</button>
    </div>`;
  }).join('');
}

function render() {
  const s = wallpaper.snapshot();
  dlg.querySelectorAll('#wpTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  dlg.querySelector('#wpPicker').hidden = tab !== 'all';
  dlg.querySelector('#wpPlaylist').hidden = tab !== 'play';
  dlg.querySelector('.wp-dlg-now').textContent = s.playlist.length
    ? `播放列表 ${s.playlist.length} / 共 ${s.count} 张`
    : `共 ${s.count} 张`;
  if (tab === 'all') renderGrid(s);
  else renderPlaylist(s);
}

/** 打开壁纸选择器；壁纸没开或没选文件夹时给出提示而不是空弹窗 */
export function openWallpaperPicker() {
  const s = wallpaper.snapshot();
  if (!s.count) { toast('还没有壁纸：设置 → 壁纸背景里选一个文件夹'); return; }
  if (!s.on) { toast('壁纸背景没开：设置 → 壁纸背景 → 用壁纸当背景'); return; }
  if (!dlg) dlg = buildDialog();
  tab = 'all';
  render();
  if (!dlg.open) dlg.showModal();
}