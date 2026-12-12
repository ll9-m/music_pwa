// 壁纸选择器弹窗：播放条、全屏「正在播放」、设置页共用同一个实现
//
// 缩略图：图片用扫描时生成的 160px 小图；视频在打开时才抓第一帧
// （扫描时就解码会让大目录明显变慢），并发 3 路，失败保留图标。
import { icon, esc, toast } from './ui.js';
import * as wallpaper from './wallpaper.js';

let dlg = null;
let cancelThumbs = null;

function close() {
  if (cancelThumbs) { cancelThumbs(); cancelThumbs = null; }
  if (dlg && dlg.open) dlg.close();
}

function buildDialog() {
  const d = document.createElement('dialog');
  d.className = 'wp-dialog';
  d.innerHTML = `
    <div class="wp-dlg-body">
      <div class="wp-dlg-head">
        <b>选择壁纸</b>
        <span class="wp-dlg-now"></span>
        <button class="icon-btn small wp-dlg-close" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="wp-picker" id="wpPicker"></div>
    </div>`;
  d.querySelector('.wp-dlg-close').addEventListener('click', close);
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });   // Esc
  d.addEventListener('click', (e) => { if (e.target === d) close(); });     // 点遮罩
  d.querySelector('#wpPicker').addEventListener('click', (e) => {
    const tile = e.target.closest('.wp-tile');
    if (!tile) return;
    const i = Number(tile.dataset.i);
    wallpaper.showIndex(i);
    const s = wallpaper.snapshot();
    d.querySelector('.wp-dlg-now').textContent = `第 ${s.index + 1} / ${s.count} 张`;
    // 选完就关：弹窗带遮罩，留着也看不到壁纸换没换
    close();
  });
  document.body.appendChild(d);
  return d;
}

function renderGrid() {
  const s = wallpaper.snapshot();
  const grid = dlg.querySelector('#wpPicker');
  grid.innerHTML = s.items.map((it, i) => `
    <button class="wp-tile ${i === s.index ? 'on' : ''}" data-i="${i}" title="${esc(it.title || ('第 ' + (i + 1) + ' 张'))}">
      ${it.kind === 'image' && (it.thumb || it.url)
        ? `<img src="${esc(it.thumb || it.url)}" alt="" loading="lazy" decoding="async">`
        : `<span class="wp-kind">${it.kind === 'video' ? icon('play') : '网页'}</span>`}
      <span class="wp-n">${i + 1}</span>
    </button>`).join('');
  dlg.querySelector('.wp-dlg-now').textContent = `第 ${s.index + 1} / ${s.count} 张`;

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

/** 打开壁纸选择器；壁纸没开或没选文件夹时给出提示而不是空弹窗 */
export function openWallpaperPicker() {
  const s = wallpaper.snapshot();
  if (!s.count) { toast('还没有壁纸：设置 → 壁纸背景里选一个文件夹'); return; }
  if (!s.on) { toast('壁纸背景没开：设置 → 壁纸背景 → 用壁纸当背景'); return; }
  if (!dlg) dlg = buildDialog();
  renderGrid();
  if (!dlg.open) dlg.showModal();
}