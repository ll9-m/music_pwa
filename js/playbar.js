// 底部播放条：封面 / 标题 / 播控 / 进度 / 音量
//
// 独立成模块的原因：播放条和全屏「正在播放」页是两套并列的界面，
// 原来共用一套 update* 函数（各写一半），改其中一边很容易动到另一边。
// 现在各自更新自己那一半，由 np.js 的事件分发同时调用两边。
import { icon, fmtTime, toast, paintRange, gradFor } from './ui.js';
import * as player from './player.js';
import * as art from './art.js';
import * as views from './views.js';
import { els, R, seekDragging, bindSeek, bindVol } from './np-shared.js';
import { toggleQueue } from './np-queue.js';
import * as wallpaper from './wallpaper.js';
import { openWallpaperPicker } from './wallpaper-picker.js';

// 由 np.js 注入：这两个动作属于全屏页（打开全屏、切换歌词显示）
let openNP = () => {};
let toggleLyrics = () => {};

export function initPlaybar(hooks) {
  openNP = hooks.openNP;
  toggleLyrics = hooks.toggleLyrics;
  buildPlaybar();
  cacheBarRefs();
}

function cacheBarRefs() {
  const bar = els.bar;
  R.barProgress = bar.querySelector('.progress');
  R.barThumbSlot = bar.querySelector('.thumb-slot');
  R.barT1 = bar.querySelector('.t1');
  R.barT2 = bar.querySelector('.t2');
  R.barLike = bar.querySelector('.m-like');
  R.barShuffle = bar.querySelector('.c-shuffle');
  R.barRepeat = bar.querySelector('.c-repeat');
  R.barMute = bar.querySelector('.c-mute');
  R.barSeek = bar.querySelector('#pbSeek');
  R.barVol = bar.querySelector('#pbVol');
  R.barTCur = bar.querySelector('.t-cur');
  R.barTDur = bar.querySelector('.t-dur');
}

function buildPlaybar() {
  const m = document.getElementById('playbar');
  m.innerHTML = `
    <div class="progress"></div>
    <div class="pb-left">
      <div class="thumb-slot"></div>
      <div class="meta"><div class="t1">未在播放</div><div class="t2">选择一首歌曲开始</div></div>
      <button class="icon-btn small m-like" aria-label="喜欢">${icon('heart')}</button>
    </div>
    <div class="pb-center">
      <div class="pb-buttons">
        <button class="icon-btn small c-shuffle" aria-label="随机播放" title="随机播放 (S)">${icon('shuffle')}</button>
        <button class="icon-btn c-prev" aria-label="上一首">${icon('prev')}</button>
        <button class="icon-btn play-btn c-play" aria-label="播放/暂停">${icon('play')}</button>
        <button class="icon-btn c-next" aria-label="下一首">${icon('next')}</button>
        <span style="position:relative;display:inline-grid">
          <button class="icon-btn small c-repeat" aria-label="循环模式" title="循环模式 (R)">${icon('repeat')}</button>
          <span class="repeat-badge" hidden>1</span>
        </span>
        <button class="icon-btn small c-wallpaper-list" aria-label="选择壁纸" title="从列表里挑一张">${icon('image')}</button>
        <button class="icon-btn small c-wallpaper" aria-label="下一张壁纸" title="切换到下一张壁纸">${icon('refresh')}</button>
      </div>
      <div class="pb-seek">
        <time class="t-cur">0:00</time>
        <input type="range" class="seek" id="pbSeek" aria-label="播放进度" min="0" max="1000" value="0" step="1">
        <time class="t-dur">0:00</time>
      </div>
    </div>
    <div class="pb-right">
      <button class="icon-btn small c-lyrics" aria-label="歌词">${icon('lyrics')}</button>
      <button class="icon-btn small c-queue" aria-label="播放队列">${icon('queue')}</button>
      <div class="vol">
        <button class="icon-btn small c-mute" aria-label="静音">${icon('volume')}</button>
        <input type="range" id="pbVol" aria-label="音量" min="0" max="100" value="90">
      </div>
      <button class="icon-btn small c-expand" aria-label="正在播放">${icon('expand')}</button>
    </div>
    <div class="pb-mobile-ctl">
      <button class="icon-btn c-play" aria-label="播放/暂停">${icon('play')}</button>
      <button class="icon-btn c-next" aria-label="下一首">${icon('next')}</button>
    </div>`;

  const on = (sel, fn) => m.querySelectorAll(sel).forEach(b => b.addEventListener('click', fn));
  m.querySelector('.meta').addEventListener('click', () => openNP());
  m.querySelector('.thumb-slot').addEventListener('click', () => openNP());
  on('.c-play', () => player.toggle());
  on('.c-next', () => player.next());
  on('.c-expand', () => openNP());
  m.querySelector('.c-prev').addEventListener('click', () => player.prev());
  m.querySelector('.m-like').addEventListener('click', () => { const t = player.getCurrent(); if (t) views.toggleLike(t); });
  m.querySelector('.c-shuffle').addEventListener('click', () => {
    const on2 = player.toggleShuffle();
    toast(on2 ? '随机播放：开' : '随机播放：关');
  });
  m.querySelector('.c-repeat').addEventListener('click', () => {
    const m2 = player.cycleRepeat();
    toast(m2 === 'all' ? '列表循环' : m2 === 'one' ? '单曲循环' : '不循环');
  });
  m.querySelector('.c-mute').addEventListener('click', () => player.toggleMute());
  m.querySelector('.c-queue').addEventListener('click', () => toggleQueue());
  m.querySelector('.c-lyrics').addEventListener('click', () => toggleLyrics());
  // 壁纸：一个打开列表挑，一个直接切下一张；壁纸没开时给提示而不是静默无反应
  m.querySelector('.c-wallpaper-list').addEventListener('click', () => openWallpaperPicker());
  m.querySelector('.c-wallpaper').addEventListener('click', () => {
    const s = wallpaper.snapshot();
    if (!s.count) { toast('还没有壁纸：设置 → 壁纸背景里选一个文件夹'); return; }
    if (!s.on) { toast('壁纸背景没开：设置 → 壁纸背景 → 用壁纸当背景'); return; }
    wallpaper.nextItem();
    const after = wallpaper.snapshot();
    toast(`壁纸 ${after.index + 1} / ${after.count}`);
  });

  bindSeek(m.querySelector('#pbSeek'));
  bindVol(m.querySelector('#pbVol'));
  els.bar = m;
}

/** 换曲：标题、歌手、喜欢状态与封面 */
export function updatePlaybar() {
  const t = player.getCurrent();
  const slot = R.barThumbSlot;
  if (t) {
    R.barT1.textContent = t.title || t.name;
    R.barT2.textContent = t.artist || '';
    R.barLike.classList.toggle('liked', !!t.liked);
    const svg = R.barLike.querySelector('svg');
    if (svg) svg.style.fill = t.liked ? 'currentColor' : 'none';
    if (!slot.firstChild || slot.firstChild.dataset?.key !== t.albumKey) {
      const ph = document.createElement('div');
      ph.className = 'thumb ph';
      ph.style.background = gradFor(t.albumKey);
      ph.dataset.key = t.albumKey;
      ph.innerHTML = icon('note');
      slot.replaceChildren(ph);
      art.getArt(t.albumKey, t.rel).then(r => {
        if (r && slot.contains(ph)) {
          const img = document.createElement('img');
          img.className = 'thumb';
          img.dataset.key = t.albumKey;
          img.src = r.url;
          img.alt = '';
          ph.replaceWith(img);
        }
      });
    }
  } else {
    R.barT1.textContent = '未在播放';
    R.barT2.textContent = '选择一首歌曲开始';
    slot.replaceChildren();
  }
}

/** 播放 / 暂停、随机、循环三态 */
export function updateBarState() {
  const playing = player.isPlaying();
  const playIcon = icon(playing ? 'pause' : 'play');
  const rm = player.repeatMode();

  els.bar.classList.toggle('hidden', !player.getCurrent() && !player.getQueue().length);
  for (const b of els.bar.querySelectorAll('.c-play')) b.innerHTML = playIcon;
  R.barShuffle.classList.toggle('active', player.isShuffleOn());
  R.barRepeat.classList.toggle('active', rm !== 'off');
  const badge = els.bar.querySelector('.repeat-badge');
  if (badge) { badge.hidden = rm !== 'one'; badge.textContent = '1'; }
}

export function updateBarVolume(p) {
  R.barVol.value = Math.round(p.volume * 100);
  paintRange(R.barVol);
  R.barMute.innerHTML = icon(p.muted || p.volume === 0 ? 'mute' : 'volume');
}

/** @param {boolean} throttle 时间文本是否到了该刷新的时刻（由 np.js 统一节流） */
export function updateBarTime(cur, dur, throttle) {
  const drag = seekDragging.has(R.barSeek);
  if (dur > 0) {
    const v = Math.round((cur / dur) * 1000);
    if (!drag && R.barSeek.value !== String(v)) {
      R.barSeek.value = v;
      paintRange(R.barSeek);
    }
  }
  if (!drag) R.barProgress.style.width = dur > 0 ? `${(cur / dur) * 100}%` : '0%';
  if (throttle) {
    R.barTCur.textContent = fmtTime(cur);
    R.barTDur.textContent = fmtTime(dur);
  }
}
