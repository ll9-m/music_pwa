// 全屏「正在播放」页：封面与氛围光、逐行卡拉 OK 歌词、频谱
//
// 播放条在 playbar.js、队列抽屉在 np-queue.js、共享的 DOM 引用在 np-shared.js。
// 这个文件只管全屏页本身，并把三块的更新函数接到 player 的事件上。
import { prefs, setPref } from './prefs.js';
import { icon, fmtTime, toast, paintRange, gradFor } from './ui.js';
import * as player from './player.js';
import * as scanner from './scanner.js';
import * as art from './art.js';
import * as eq from './eq.js';
import { parseLyrics, activeLine } from './lyrics.js';
import * as views from './views.js';
import { els, R, seekDragging, bindSeek, bindVol } from './np-shared.js';
import { initPlaybar, updatePlaybar, updateBarState, updateBarVolume, updateBarTime } from './playbar.js';
import { buildQueue, updateQueue, toggleQueue, isQueueOpen } from './np-queue.js';
import * as wallpaper from './wallpaper.js';
import { openWallpaperPicker } from './wallpaper-picker.js';

export { toggleQueue, isQueueOpen };

let lrc = [], lrcActive = -1, lrcLines = [];
let lrcRel = '';                 // 当前已渲染歌词对应的曲目
const lrcCache = new Map();      // rel -> 解析好的歌词行（同一首歌不重复读文件）
let lrcRaf = 0;        // 歌词逐行填充的驱动帧
let scrollRaf = 0;     // 歌词自定义缓动滚动
let vizRaf = 0;
let vizAccent = '';
let tint = null;

export function init() {
  initPlaybar({ openNP, toggleLyrics });
  buildNP();
  cacheNPRefs();
  buildQueue();

  player.on('track', () => { updateTrack(); updateQueue(); loadLyrics(); });
  player.on('state', () => { updateState(); updateVizLoop(); });
  player.on('time', () => updateTime());
  player.on('queue', () => updateQueue());
  player.on('volume', () => updateVolume());
  player.on('tint', (c) => { tint = c; applyTint(); });

  updateTrack();
  updateState();
  updateVolume();
  updateTime();
}

function cacheNPRefs() {
  const np = els.np;
  R.npTitle = np.querySelector('.np-title');
  R.npArtist = np.querySelector('.np-artist');
  R.npAlbum = np.querySelector('.np-album');
  R.npPlay = np.querySelector('.c-play');
  R.npShuffle = np.querySelector('.c-shuffle');
  R.npRepeat = np.querySelector('.c-repeat');
  R.npMute = np.querySelector('.c-mute');
  R.npSeek = np.querySelector('#seek');
  R.npVol = np.querySelector('#vol');
  R.npTCur = np.querySelector('#tCur');
  R.npTDur = np.querySelector('#tDur');
  R.npLyrics = np.querySelector('.np-lyrics');
}

// ---------- 正在播放 ----------
function buildNP() {
  const np = document.getElementById('np');
  np.innerHTML = `
    <div class="np-bg"></div>
    <div class="np-sheet">
      <div class="np-top">
        <button class="icon-btn np-close" aria-label="收起">${icon('chevronDown')}</button>
        <div class="cap">正在播放</div>
        <button class="icon-btn np-queue-btn" aria-label="播放队列">${icon('queue')}</button>
      </div>
      <div class="np-body">
        <div class="np-left">
          <div class="np-art-wrap">
            <div id="npArtGlow"></div>
            <div id="npArtPh" style="background:${gradFor('x')}">${icon('note')}</div>
            <img id="npArt" alt="" hidden>
          </div>
          <canvas id="viz" hidden></canvas>
          <div class="np-title">未在播放</div>
          <div class="np-artist"></div>
          <div class="np-album"></div>
          <div class="np-seek">
            <time id="tCur">0:00</time>
            <input type="range" class="seek" id="seek" aria-label="播放进度" min="0" max="1000" value="0" step="1">
            <time id="tDur">0:00</time>
          </div>
          <div class="np-controls">
            <button class="icon-btn small c-shuffle" aria-label="随机播放">${icon('shuffle')}</button>
            <button class="icon-btn c-prev" aria-label="上一首">${icon('prev')}</button>
            <button class="icon-btn play-btn c-play" aria-label="播放/暂停">${icon('play')}</button>
            <button class="icon-btn c-next" aria-label="下一首">${icon('next')}</button>
            <span style="position:relative;display:inline-grid">
              <button class="icon-btn small c-repeat" aria-label="循环模式">${icon('repeat')}</button>
              <span class="repeat-badge" hidden>1</span>
            </span>
                      <button class="icon-btn small c-wallpaper-list" aria-label="选择壁纸" title="从列表里挑一张">${icon('image')}</button>
            <button class="icon-btn small c-wallpaper-next" aria-label="下一张壁纸" title="切换到下一张壁纸">${icon('refresh')}</button>
</div>
          <div class="np-extra">
            <button class="icon-btn small c-lyrics" aria-label="歌词">${icon('lyrics')}</button>
            <div class="vol"><button class="icon-btn small c-mute" aria-label="静音">${icon('volume')}</button><input type="range" id="vol" aria-label="音量" min="0" max="100" value="90"></div>
          </div>
        </div>
        <div class="np-lyrics"><div class="lrc-empty">暂无歌词</div></div>
      </div>
    </div>`;
  els.np = np;

  np.querySelector('.np-close').addEventListener('click', closeNP);
  np.querySelector('.np-queue-btn').addEventListener('click', () => toggleQueue());
  np.querySelector('.c-play').addEventListener('click', () => player.toggle());
  np.querySelector('.c-next').addEventListener('click', () => player.next());
  np.querySelector('.c-prev').addEventListener('click', () => player.prev());
  np.querySelector('.c-shuffle').addEventListener('click', () => {
    const on = player.toggleShuffle();
    toast(on ? '随机播放：开' : '随机播放：关');
  });
  np.querySelector('.c-repeat').addEventListener('click', () => {
    const m = player.cycleRepeat();
    toast(m === 'all' ? '列表循环' : m === 'one' ? '单曲循环' : '不循环');
  });
  np.querySelector('.c-mute').addEventListener('click', () => player.toggleMute());
  np.querySelector('.c-wallpaper-list').addEventListener('click', () => openWallpaperPicker());
  np.querySelector('.c-wallpaper-next').addEventListener('click', () => {
    const s = wallpaper.snapshot();
    if (!s.count) { toast('还没有壁纸：设置 → 壁纸背景里选一个文件夹'); return; }
    if (!s.on) { toast('壁纸背景没开：设置 → 壁纸背景 → 用壁纸当背景'); return; }
    wallpaper.nextItem();
    toast(`壁纸 ${wallpaper.snapshot().index + 1} / ${s.count}`);
  });
  np.querySelector('.c-lyrics').addEventListener('click', () => toggleLyrics());
  bindSeek(np.querySelector('#seek'));
  bindVol(np.querySelector('#vol'));

  // 手动滚歌词时立刻停掉自动缓动，不然会跟用户抢
  const lyrBox = np.querySelector('.np-lyrics');
  lyrBox.addEventListener('wheel', cancelScroll, { passive: true });
  lyrBox.addEventListener('touchstart', cancelScroll, { passive: true });
  // 窗口尺寸变了要重算歌词上下留白，否则首尾行又贴边
  addEventListener('resize', () => { if (isNPOpen()) fitLyricPadding(); }, { passive: true });

  // 下滑关闭
  let sy = 0, dy = 0, tracking = false;
  const sheet = np.querySelector('.np-sheet');
  sheet.addEventListener('pointerdown', (e) => {
    if (e.target.closest('input, button, .np-lyrics')) return;
    tracking = true; sy = e.clientY; dy = 0;
    sheet.style.transition = 'none';
  });
  sheet.addEventListener('pointermove', (e) => {
    if (!tracking) return;
    dy = Math.max(0, e.clientY - sy);
    sheet.style.transform = `translateY(${dy * 0.6}px)`;
  });
  const endDrag = () => {
    if (!tracking) return;
    tracking = false;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (dy > 110) closeNP();
  };
  sheet.addEventListener('pointerup', endDrag);
  sheet.addEventListener('pointercancel', endDrag);
}

export function openNP() {
  els.np.classList.add('open');
  // 全屏页要透出背景画布：先把主界面藏起来，否则会连侧栏/列表一起透出来
  document.body.classList.add('np-open');
  document.body.style.overflow = 'hidden';
  const on = prefs().lyricsOn;
  els.np.classList.toggle('lyrics-on', on);
  document.querySelectorAll('.c-lyrics').forEach(b => b.classList.toggle('active', on));
  updateTime(true);
  updateVizLoop();
  fitLyricPadding();
  ensureLrcLoop();
}
export function closeNP() {
  els.np.classList.remove('open');
  document.body.classList.remove('np-open');
  document.body.style.overflow = '';
  if (isQueueOpen()) toggleQueue(false);
  updateVizLoop();
  if (lrcRaf) { cancelAnimationFrame(lrcRaf); lrcRaf = 0; }
  cancelScroll();
}
export function toggleNP() {
  if (els.np.classList.contains('open')) closeNP();
  else openNP();
}
export const isNPOpen = () => els.np.classList.contains('open');

function applyTint() {
  document.getElementById('npArtGlow').style.background = tint || 'var(--accent-weak)';
  els.np.querySelector('.np-bg').style.setProperty('--np-tint', tint || 'transparent');
}

function toggleLyrics() {
  const on = !els.np.classList.contains('lyrics-on');
  setPref('lyricsOn', on);
  els.np.classList.toggle('lyrics-on', on);
  document.querySelectorAll('.c-lyrics').forEach(b => b.classList.toggle('active', on));
  updateVizLoop();
  if (on) loadLyrics();
}

function updateTrack() {
  const t = player.getCurrent();
  updatePlaybar();
  if (!t) {
    R.npTitle.textContent = '未在播放';
    R.npArtist.textContent = '';
    R.npAlbum.textContent = '';
    return;
  }
  R.npTitle.textContent = t.title || t.name;
  R.npArtist.textContent = t.artist || '';
  R.npAlbum.textContent = t.album || '';
  tint = null;
  applyTint();
  const ph = els.np.querySelector('#npArtPh');
  const img = els.np.querySelector('#npArt');
  ph.style.background = gradFor(t.albumKey);
  img.hidden = true; ph.hidden = false;
  art.getArt(t.albumKey, t.rel).then(r => {
    if (player.getCurrent() !== t) return;
    if (r) {
      img.src = r.url;
      img.hidden = false;
      ph.hidden = true;
      art.dominantColor(t.albumKey, r.url).then(c => { if (player.getCurrent() === t) { tint = c; applyTint(); } });
    }
  });
  views.updatePlayingRows();
}

function updateState() {
  const rm = player.repeatMode();
  updateBarState();
  R.npPlay.innerHTML = icon(player.isPlaying() ? 'pause' : 'play');
  R.npShuffle.classList.toggle('active', player.isShuffleOn());
  R.npRepeat.classList.toggle('active', rm !== 'off');
  const badge = els.np.querySelector('.repeat-badge');
  if (badge) { badge.hidden = rm !== 'one'; badge.textContent = '1'; }
  updateVizLoop();
}

function updateVolume() {
  const p = prefs();
  updateBarVolume(p);
  R.npVol.value = Math.round(p.volume * 100);
  paintRange(R.npVol);
  R.npMute.innerHTML = icon(p.muted || p.volume === 0 ? 'mute' : 'volume');
}

let lastSeekUpdate = 0;
function updateTime(force = false) {
  const cur = player.currentTime();
  const dur = player.duration();
  const now = performance.now();
  const npOpen = isNPOpen();

  // 时间文本与歌词按 250ms 节流；进度条本身每帧都要跟上
  const throttle = force || now - lastSeekUpdate > 250;
  if (throttle) lastSeekUpdate = now;
  updateBarTime(cur, dur, throttle);

  if (npOpen) {
    const npDrag = seekDragging.has(R.npSeek);
    if (dur > 0) {
      const v = Math.round((cur / dur) * 1000);
      if (!npDrag && R.npSeek.value !== String(v)) {
        R.npSeek.value = v;
        paintRange(R.npSeek);
      }
    }
    if (throttle) {
      R.npTCur.textContent = fmtTime(cur);
      R.npTDur.textContent = fmtTime(dur);
    }
  }
  if (throttle) {
    syncLyrics(cur);
    ensureLrcLoop();
  }
}

// ---------- 歌词 ----------
async function loadLyrics() {
  const t = player.getCurrent();
  const box = R.npLyrics;
  if (!t) { lrc = []; lrcRel = ''; box.innerHTML = '<div class="lrc-empty"></div>'; return; }
  if (!prefs().lyricsOn) { lrc = []; lrcRel = ''; box.innerHTML = '<div class="lrc-empty"></div>'; return; }
  // 同一首歌：既不重读文件也不重建 DOM（否则每次 play 事件都把卡拉OK 进度清零）
  if (t.rel === lrcRel && lrc.length) { ensureLrcLoop(); return; }
  box.innerHTML = '<div class="lrc-empty">加载歌词…</div>';
  let lines = lrcCache.get(t.rel);
  if (!lines) {
    const text = await scanner.getLrcText(t.rel);
    if (player.getCurrent() !== t) return;
    lines = parseLyrics(text);
    if (lrcCache.size > 50) lrcCache.delete(lrcCache.keys().next().value);
    lrcCache.set(t.rel, lines);
  } else if (player.getCurrent() !== t) {
    return;
  }
  lrc = lines;
  lrcRel = t.rel;
  lrcActive = -1;
  lrcLines = [];
  if (!lrc.length) {
    box.innerHTML = '<div class="lrc-empty">暂无歌词<br><span style="font-size:12px">将同名 .lrc / .krc 文件放在音乐同目录即可显示</span></div>';
    return;
  }
  box.replaceChildren();
  const frag = document.createDocumentFragment();
  lrcLines = lrc.map((line) => {
    const d = document.createElement('div');
    d.className = 'lrc-line';
    d.textContent = line.text || '· · ·';
    d.addEventListener('click', () => player.seek(line.t + 0.05));
    frag.appendChild(d);
    return d;
  });
  box.appendChild(frag);
  fitLyricPadding();
  syncLyrics(player.currentTime(), true);
  ensureLrcLoop();
}

function cancelScroll() {
  if (scrollRaf) cancelAnimationFrame(scrollRaf);
  scrollRaf = 0;
}

// 自己缓动滚动：浏览器原生 smooth 的时长是固定的，跨几十行时会显得又慢又飘
function scrollLyricsTo(top) {
  const box = R.npLyrics;
  cancelScroll();
  const from = box.scrollTop;
  const dist = top - from;
  if (Math.abs(dist) < 1) return;
  const dur = Math.min(560, 200 + Math.abs(dist) * 0.45);
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);       // easeOutCubic
    box.scrollTop = from + dist * e;
    scrollRaf = k < 1 ? requestAnimationFrame(step) : 0;
  };
  scrollRaf = requestAnimationFrame(step);
}

// 首句/末句也要能滚到中间：内容超出可视高度时补上下留白（短歌词则保持居中，不产生滚动）
function fitLyricPadding() {
  const box = R.npLyrics;
  if (!box) return;
  box.style.paddingTop = '';
  box.style.paddingBottom = '';
  box.classList.remove('long');
  if (box.scrollHeight > box.clientHeight + 4) {
    box.classList.add('long');
    const pad = Math.round(box.clientHeight * 0.47);
    box.style.paddingTop = `${pad}px`;
    box.style.paddingBottom = `${pad}px`;
  }
}

function syncLyrics(t, force = false) {
  if (!lrc.length || !lrcLines.length) return;
  const i = activeLine(lrc, t);
  if (i === lrcActive && !force) return;

  if (lrcActive >= 0 && lrcLines[lrcActive]) {
    lrcLines[lrcActive].classList.remove('active');
    lrcLines[lrcActive].style.setProperty('--lp', '0%');
    lrcLines[lrcActive].__lp = 0;   // 同步复位缓存值，否则回到该行时填充会卡在 0%
  }
  lrcActive = i;

  // 相邻两行稍亮，视线有落脚点；更远的行复原
  for (const n of R.npLyrics.querySelectorAll('.lrc-line.near')) n.classList.remove('near');

  if (i >= 0 && lrcLines[i]) {
    const el = lrcLines[i];
    el.classList.add('active');
    el.style.setProperty('--lp', '0%');
    for (const d of [-1, 1]) {
      const n = lrcLines[i + d];
      if (n) n.classList.add('near');
    }
    const box = R.npLyrics;
    // 用矩形差值算目标位置：offsetTop 依赖 offsetParent，换布局就会偏
    const er = el.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    const delta = (er.top - br.top) - (br.height - er.height) / 2;
    const target = Math.max(0, box.scrollTop + delta);
    if (force) { cancelScroll(); box.scrollTop = target; }
    else scrollLyricsTo(target);
  }
}

// 逐行卡拉 OK 填充：把当前行的时间进度写进 --lp（CSS 用它推进文字渐变）
function paintLrcProgress(t) {
  const i = lrcActive;
  const el = i >= 0 ? lrcLines[i] : null;
  if (!el) return;
  const start = lrc[i].t;
  const next = lrc[i + 1];
  // KRC 带真实行时长时用它；否则按「下一行起始 - 当前行起始」推算
  // 句与句之间常有几秒空白：跨度上限压到 6s，避免填充慢到看不出来
  const span = lrc[i].dur
    ? Math.min(6, Math.max(0.35, lrc[i].dur))
    : (next ? Math.min(6, Math.max(0.35, next.t - start)) : 4);
  const p = Math.min(1, Math.max(0, (t - start) / span));
  const pct = Math.round(p * 1000) / 10;
  if (el.__lp === pct) return;            // 变化太小就不写样式，省重排
  el.__lp = pct;
  el.style.setProperty('--lp', `${pct}%`);
}

function lrcLoop() {
  lrcRaf = 0;
  if (!isNPOpen() || !lrc.length || !lrcLines.length) return;
  const t = player.currentTime();
  syncLyrics(t);
  paintLrcProgress(t);
  if (player.isPlaying()) lrcRaf = requestAnimationFrame(lrcLoop);
}

function ensureLrcLoop() {
  if (!lrcRaf && isNPOpen() && lrc.length) lrcRaf = requestAnimationFrame(lrcLoop);
}

// ---------- 频谱 ----------
function updateVizLoop() {
  const canvas = document.getElementById('viz');
  if (!canvas) return;
  const shouldDraw = isNPOpen() && player.isPlaying() && prefs().visualizerOn;
  canvas.hidden = !prefs().visualizerOn;
  if (!shouldDraw) {
    if (vizRaf) cancelAnimationFrame(vizRaf);
    vizRaf = 0;
    if (!prefs().visualizerOn) {
      const g = canvas.getContext('2d');
      if (g && canvas.width) g.clearRect(0, 0, canvas.width, canvas.height);
    }
    return;
  }
  if (vizRaf) return;
  // 频谱需要 WebAudio 图；若之前没建过（EQ 与频谱都关过），这里补建
  if (!eq.getAnalyser()) eq.ensureGraph(player.getAudio());
  vizAccent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2e6b5e';
  const loop = () => {
    eq.drawSpectrum(canvas, vizAccent);
    // 画布不可见时停帧：窄屏下 canvas 是 display:none，
    // 继续以 60fps 画 1×1 的画布纯属浪费
    if (isNPOpen() && player.isPlaying() && prefs().visualizerOn
      && canvas.offsetParent !== null && canvas.clientWidth > 0) {
      vizRaf = requestAnimationFrame(loop);
    } else {
      vizRaf = 0;
    }
  };
  vizRaf = requestAnimationFrame(loop);
}
