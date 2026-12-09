// 播放条频谱：贴着播放条底边的一条实时频谱
//
// 独立成模块：它只在播放条里放一块画布 + 跑自己的帧循环，不改播放条的任何既有结构。
// 绘制复用 eq.drawSpectrum（和全屏「正在播放」页同一套取样），只是柱数更多、画得更矮。
import * as player from './player.js';
import * as eq from './eq.js';
import { prefs } from './prefs.js';

const BARS = 64;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let canvas = null;
let raf = 0;
let accent = '#2e6b5e';
let frames = 0;

function ensureCanvas() {
  if (canvas) return canvas;
  const bar = document.getElementById('playbar');
  if (!bar) return null;
  canvas = document.createElement('canvas');
  canvas.id = 'pbSpectrum';
  canvas.setAttribute('aria-hidden', 'true');
  bar.appendChild(canvas);
  return canvas;
}

function readAccent() {
  accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2e6b5e';
}

function clear() {
  if (!canvas) return;
  const g = canvas.getContext('2d');
  if (g && canvas.width) g.clearRect(0, 0, canvas.width, canvas.height);
}

function shouldRun() {
  return !!canvas
    && prefs().barSpectrumOn
    && !reduced.matches
    && player.isPlaying()
    // 全屏「正在播放」页自己有频谱：两边同时画纯属浪费
    && !document.body.classList.contains('np-open');
}

function loop() {
  if (!shouldRun()) { raf = 0; clear(); return; }
  // 强调色会跟着封面染色变：每 60 帧读一次计算样式足够，没必要每帧取
  if (frames++ % 60 === 0) readAccent();
  eq.drawSpectrum(canvas, accent, BARS);
  raf = requestAnimationFrame(loop);
}

/** 开关、播放状态、主题、进出全屏页之后都要重新判断该不该跑 */
export function sync() {
  if (!ensureCanvas()) return;
  canvas.hidden = !prefs().barSpectrumOn;
  if (shouldRun()) {
    if (!raf) { frames = 0; readAccent(); raf = requestAnimationFrame(loop); }
  } else if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
    clear();
  }
}

export function init() {
  ensureCanvas();
  player.on('state', sync);
  player.on('track', sync);
  reduced.addEventListener('change', sync);
  // 全屏页开关只改 body 的 class，没有事件可听：盯着 class 变化即可
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  sync();
}
