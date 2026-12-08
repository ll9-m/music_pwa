// 封面主色 → 全局氛围染色
// 播放时取当前歌曲封面的主色，写成 CSS 变量（--tint-rgb，并按主题钳制后覆盖 --accent），
// 同时让液态玻璃主题的海面配色往主色混。开关关闭、没有封面或取色失败时全部回退到主题默认。
import { prefs } from './prefs.js';
import * as player from './player.js';
import * as art from './art.js';
import * as ambient from './ambient.js';
import { getAnalyser } from './eq.js';

const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// 强调色按主题钳制饱和度/明度：主色再亮再灰，文字对比度也不会塌
const ACCENT = {
  light: { s: [0.30, 0.72], l: [0.24, 0.36], weak: 0.12, on: '#ffffff' },
  dark: { s: [0.38, 0.85], l: [0.62, 0.74], weak: 0.16, on: '#0e1512' },
  glass: { s: [0.45, 0.90], l: [0.64, 0.76], weak: 0.18, on: '#03130d' },
};

let rgb = null;          // 当前生效的主色 [r,g,b]
let layer = null;        // 背景色雾层
let bar = null;          // 播放条（顶边光带要跟着能量呼吸）
let raf = 0;
let freq = null;
let energy = 0;
let appliedEnergy = -1;

function parseRgb(str) {
  const m = /(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(str || '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

function applyVars() {
  const range = ACCENT[root.dataset.theme] || ACCENT.light;
  const [h, s, l] = toHsl(rgb);
  const a = fromHsl(h, Math.min(range.s[1], Math.max(range.s[0], s)), Math.min(range.l[1], Math.max(range.l[0], l)));
  root.style.setProperty('--tint-rgb', rgb.join(' '));
  root.style.setProperty('--accent', `rgb(${a[0]} ${a[1]} ${a[2]})`);
  root.style.setProperty('--accent-weak', `rgb(${a[0]} ${a[1]} ${a[2]} / ${range.weak})`);
  root.style.setProperty('--on-accent', range.on);
  root.classList.add('tint-on');
}

function clearVars() {
  for (const k of ['--tint-rgb', '--accent', '--accent-weak', '--on-accent']) root.style.removeProperty(k);
  root.classList.remove('tint-on');
}

// 能量只写在色雾层和播放条上：挂在根元素会让整棵文档每帧重算样式
function setEnergy(v) {
  const s = v.toFixed(2);
  if (layer) layer.style.setProperty('--tint-energy', s);
  if (bar) bar.style.setProperty('--tint-energy', s);
}

function tick() {
  raf = requestAnimationFrame(tick);
  let target = 0;
  const an = getAnalyser();
  if (an && player.isPlaying()) {
    if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(freq);
    const n = Math.max(4, Math.floor(freq.length * 0.12));
    let sum = 0;
    for (let i = 0; i < n; i++) sum += freq[i];
    target = Math.min(1, (sum / n / 255) * 1.7);
  }
  energy += (target - energy) * 0.16;
  if (Math.abs(energy - appliedEnergy) > 0.02) { appliedEnergy = energy; setEnergy(energy); }
}

function syncLoop() {
  const want = !!rgb && prefs().tintOn && player.isPlaying() && !reducedMotion.matches;
  if (want && !raf) raf = requestAnimationFrame(tick);
  else if (!want && raf) {
    cancelAnimationFrame(raf);
    raf = 0;
    energy = 0;
    appliedEnergy = -1;
    setEnergy(0);
  }
}

function setTint(color) {
  rgb = color;
  refresh();
}

// 主题切换、开关切换、导入备份后都要重算：强调色的钳制区间跟着主题走
export function refresh() {
  const on = !!rgb && prefs().tintOn;
  if (on) applyVars(); else clearVars();
  ambient.setTint(on ? rgb : null);
  syncLoop();
}

function onTrack() {
  const t = player.getCurrent();
  if (!t) { setTint(null); return; }
  art.getArt(t.albumKey, t.rel).then((r) => {
    if (player.getCurrent() !== t) return;
    if (!r) { setTint(null); return; }
    return art.dominantColor(t.albumKey, r.url).then((c) => {
      if (player.getCurrent() !== t) return;
      setTint(parseRgb(c));
    });
  }).catch(() => { /* 取不到封面就保持上一个颜色，不闪 */ });
}

export function init() {
  layer = document.createElement('div');
  layer.id = 'tintLayer';
  layer.setAttribute('aria-hidden', 'true');
  for (const n of ['tb1', 'tb2', 'tb3']) {
    const blob = document.createElement('i');
    blob.className = `tb ${n}`;
    layer.appendChild(blob);
  }
  document.body.appendChild(layer);
  bar = document.getElementById('playbar');

  player.on('track', onTrack);
  player.on('state', syncLoop);
  new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  refresh();
  if (player.getCurrent()) onTrack();
}
