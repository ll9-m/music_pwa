// 液态玻璃主题的动态背景：全部由函数生成，不依赖图片。
// 低频能量驱动光晕脉动，节奏峰值生成扩散环；没有音频时仍然缓慢流动。
import { getAnalyser } from './eq.js';

let canvas = null;
let ctx = null;
let raf = 0;
let enabled = false;
let w = 0, h = 0, dpr = 1;
let t = 0;
let bass = 0, mid = 0, high = 0, energy = 0;
let lastBass = 0, lastPeak = 0;
let freq = null;
const rings = [];

const HUES = [212, 268, 328, 168, 32, 194];

function ensureCanvas() {
  if (canvas) return;
  canvas = document.createElement('canvas');
  canvas.id = 'ambientCanvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d', { alpha: false });
  resize();
  addEventListener('resize', resize, { passive: true });
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(1.5, devicePixelRatio || 1);
  w = innerWidth;
  h = innerHeight;
  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function average(data, a, b) {
  let sum = 0;
  for (let i = a; i < b; i++) sum += data[i] || 0;
  return sum / Math.max(1, b - a) / 255;
}

function sampleAudio(now) {
  const an = getAnalyser();
  if (!an) {
    bass *= 0.94; mid *= 0.94; high *= 0.94; energy *= 0.94;
    return;
  }
  if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
  an.getByteFrequencyData(freq);
  const n = freq.length;
  const targetBass = average(freq, 0, Math.max(3, Math.floor(n * 0.08)));
  const targetMid = average(freq, Math.floor(n * 0.08), Math.floor(n * 0.34));
  const targetHigh = average(freq, Math.floor(n * 0.34), Math.floor(n * 0.75));
  bass += (targetBass - bass) * 0.3;
  mid += (targetMid - mid) * 0.22;
  high += (targetHigh - high) * 0.18;
  energy += ((bass * 0.55 + mid * 0.3 + high * 0.15) - energy) * 0.2;

  // 低频突增视为一次节拍，生成扩散环
  if (bass > 0.42 && bass > lastBass * 1.14 && now - lastPeak > 260) {
    rings.push({ r: Math.min(w, h) * 0.12, alpha: 0.42 + bass * 0.3 });
    lastPeak = now;
  }
  lastBass = bass;
}

function draw(now) {
  if (!enabled) return;
  if (document.visibilityState === 'visible') {
    t = now;
    sampleAudio(now);

    const base = ctx.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, '#dbe5f3');
    base.addColorStop(0.5, '#e8e4f1');
    base.addColorStop(1, '#d8e9e6');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // 函数生成的光斑：位置与半径由时间和节奏共同决定
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < HUES.length; i++) {
      const phase = i * 1.7;
      const px = w * (0.12 + 0.76 * ((i * 0.618) % 1))
        + Math.sin(t * 0.00016 * (i % 2 ? 1 : -1) + phase) * w * 0.1;
      const py = h * (0.14 + 0.72 * ((i * 0.37) % 1))
        + Math.cos(t * 0.00013 * (i % 3 ? 1 : -1) + phase) * h * 0.12;
      const radius = Math.min(w, h) * (0.24 + 0.05 * Math.sin(t * 0.0004 + phase))
        * (1 + bass * 0.42 + (i === 0 ? mid * 0.25 : 0));
      const g = ctx.createRadialGradient(px, py, 0, px, py, radius);
      g.addColorStop(0, `hsla(${HUES[i]}, 78%, 72%, ${0.34 + bass * 0.16})`);
      g.addColorStop(0.55, `hsla(${HUES[i]}, 72%, 76%, ${0.14 + mid * 0.1})`);
      g.addColorStop(1, `hsla(${HUES[i]}, 70%, 80%, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // 节奏波形：低频决定振幅，中频决定细节起伏
    for (let k = 0; k < 4; k++) {
      const yy = h * (0.56 + k * 0.1);
      const amp = 14 + energy * 62 + k * 4;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 14) {
        const y = yy
          + Math.sin(x * 0.0055 + t * 0.0007 + k * 1.1) * amp
          + Math.sin(x * 0.013 - t * 0.0011 + k) * (5 + mid * 18);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `hsla(${(HUES[k] + 180) % 360}, 60%, 60%, ${0.1 + high * 0.16})`;
      ctx.lineWidth = 1.1 + energy * 2.2;
      ctx.stroke();
    }

    // 节拍扩散环
    ctx.lineWidth = 1.4;
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.r += 2.6 + energy * 6;
      r.alpha *= 0.974;
      ctx.strokeStyle = `hsla(202, 72%, 62%, ${r.alpha})`;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.46, r.r, 0, Math.PI * 2);
      ctx.stroke();
      if (r.alpha < 0.02 || r.r > Math.max(w, h)) rings.splice(i, 1);
    }
  }
  raf = requestAnimationFrame(draw);
}

export function setEnabled(on) {
  if (enabled === on) return;
  enabled = on;
  if (on) {
    ensureCanvas();
    canvas.hidden = false;
    if (!raf) raf = requestAnimationFrame(draw);
  } else {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (canvas) canvas.hidden = true;
  }
}

export function syncTheme() {
  setEnabled(document.documentElement.dataset.theme === 'glass');
}
