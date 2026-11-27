// ============================================================
// 液态玻璃主题 · 程序化背景「函数之海」
// 无贴图 / 无外部库 / 全函数生成：
//   1. 高度场 —— 三维单纯形噪声 f(x, z, t)，逐帧求值
//   2. 线框海面 —— 透视投影后按高度分色带绘制，带指数雾
//   3. 辉光 —— 加色混合叠一层宽描边 + 地平线光晕
//   4. 星尘 —— 种子化伪随机函数布置的上升光点
//   5. 节奏 —— 低频能量抬高浪高、触发涟漪扩散与整体提亮
// ============================================================
import { getAnalyser } from './eq.js';

/* ---------------- 1. 三维单纯形噪声 ---------------- */

const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);
const PERM = new Uint8Array(512);
const PERM12 = new Uint8Array(512);

(function seedTables() {
  // 置换表用固定种子打乱：随机数也来自函数，每次启动画面一致
  let s = 1123581321;
  const rnd = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = p[i]; p[i] = p[j]; p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
    PERM12[i] = PERM[i] % 12;
  }
})();

const F3 = 1 / 3;
const G3 = 1 / 6;

function snoise3(xin, yin, zin) {
  const s = (xin + yin + zin) * F3;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const k = Math.floor(zin + s);
  const t = (i + j + k) * G3;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  const z0 = zin - (k - t);

  let i1, j1, k1, i2, j2, k2;
  if (x0 >= y0) {
    if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
    else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
  } else {
    if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
    else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
    else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
  }

  const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
  const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
  const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;

  const ii = i & 255, jj = j & 255, kk = k & 255;
  const gi0 = PERM12[ii + PERM[jj + PERM[kk]]] * 3;
  const gi1 = PERM12[ii + i1 + PERM[jj + j1 + PERM[kk + k1]]] * 3;
  const gi2 = PERM12[ii + i2 + PERM[jj + j2 + PERM[kk + k2]]] * 3;
  const gi3 = PERM12[ii + 1 + PERM[jj + 1 + PERM[kk + 1]]] * 3;

  let n = 0;
  let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
  if (t0 > 0) { t0 *= t0; n += t0 * t0 * (GRAD3[gi0] * x0 + GRAD3[gi0 + 1] * y0 + GRAD3[gi0 + 2] * z0); }
  let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
  if (t1 > 0) { t1 *= t1; n += t1 * t1 * (GRAD3[gi1] * x1 + GRAD3[gi1 + 1] * y1 + GRAD3[gi1 + 2] * z1); }
  let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
  if (t2 > 0) { t2 *= t2; n += t2 * t2 * (GRAD3[gi2] * x2 + GRAD3[gi2 + 1] * y2 + GRAD3[gi2 + 2] * z2); }
  let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
  if (t3 > 0) { t3 *= t3; n += t3 * t3 * (GRAD3[gi3] * x3 + GRAD3[gi3 + 1] * y3 + GRAD3[gi3 + 2] * z3); }

  return 32 * n;
}

/* ---------------- 2. 高度场：四种函数，随时间缓慢轮换 ---------------- */

const MODES = [
  { zh: '噪声场', dur: 26000 },
  { zh: '涟漪', dur: 20000 },
  { zh: '山脊', dur: 22000 },
  { zh: '叠加波', dur: 20000 },
];

function heightField(mode, x, z, t) {
  if (mode === 1) {
    const r = Math.sqrt(x * x + z * z);
    return 4.2 * Math.exp(-r / 26) * Math.sin(0.62 * r - 2 * t)
      + snoise3(x / 9, z / 9, t / 5) * 0.5;
  }
  if (mode === 2) {
    // 山脊模式线最密，抬高会糊成一张网，振幅压一点给歌词留空间
    const n = 1 - Math.abs(snoise3(x / 20, z / 20, t / 10));
    return n * n * 6.4 - 2;
  }
  if (mode === 3) {
    return 1.6 * Math.sin(x * 0.22 + t * 1.1)
      + 1.4 * Math.sin(z * 0.17 - t * 0.9 + x * 0.08)
      + 1.1 * Math.sin((x + z) * 0.11 + t * 0.6)
      + 0.8 * Math.sin(x * 0.05 - z * 0.13 + t * 1.7)
      + snoise3(x / 7, z / 7, t / 4) * 0.6;
  }
  return (snoise3(x / 12, z / 12, t / 6) + snoise3(x / 4.5, z / 4.5, t / 3.5) * 0.35) * 6;
}

/* ---------------- 3. 场景常量与状态 ---------------- */

const PLANE = 220;            // 海面边长（配合渐变网格，远端化进雾里）
const TARGET_Y = 7;           // 注视点高度
const BASE_RADIUS = 62;       // 相机轨道半径
const PHI = 0.86;             // 相机俯角（越大越贴地平线）
const HSCALE = 0.62;          // 高度场整体振幅
const FOV = (55 * Math.PI) / 180;
const FOG = 0.0165;           // 指数雾密度（远端彻底化开，看不到海面边界）
// 雾只分三档：把 exp 反解成两个距离阈值，省掉每顶点一次 Math.exp
const FOG_D1 = Math.sqrt(-Math.log(1 - 0.28)) / FOG;
const FOG_D2 = Math.sqrt(-Math.log(1 - 0.62)) / FOG;

// 高度分色带：深谷 → 浅滩 → 能量线 → 浪尖
const BAND_RGB = [
  [12, 66, 54],
  [26, 122, 100],
  [66, 214, 166],
  [196, 246, 255],
];
const FOG_STEPS = [1, 0.44, 0.17];
const BAND_COUNT = BAND_RGB.length;
const FOG_COUNT = FOG_STEPS.length;

// 正在播放页会把封面主色注入，让海面跟着封面偏色（整页染色才统一）
let accentRgb = null;
const ACCENT_MIX = [0.16, 0.28, 0.4, 0.48];   // 越亮的色带吸收越多封面色
let STYLE_CRISP = [];
let STYLE_HALO = [];

let SKY_STOPS = [];
let SEA_STOPS = [];
let BODY_STROKE = 'rgba(2, 11, 9, .6)';

// 把固定的暗色按比例拉向当前主色：整页才不会一半暖一半绿
function tinted(rgb, w) {
  if (!accentRgb) return rgb;
  return [
    Math.round(rgb[0] + (accentRgb[0] - rgb[0]) * w),
    Math.round(rgb[1] + (accentRgb[1] - rgb[1]) * w),
    Math.round(rgb[2] + (accentRgb[2] - rgb[2]) * w),
  ];
}
const css = (rgb, a) => (a === undefined
  ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
  : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);

function rebuildStyles() {
  SKY_STOPS = [
    css(tinted([3, 8, 6], 0.12)),
    css(tinted([4, 18, 15], 0.15)),
    css(tinted([5, 25, 20], 0.16)),
    css(tinted([2, 10, 8], 0.12)),
  ];
  SEA_STOPS = [
    css(tinted([4, 18, 15], 0.15), 0),
    css(tinted([4, 22, 18], 0.15), 0.55),
    css(tinted([2, 12, 10], 0.14), 0.8),
    css(tinted([1, 6, 5], 0.12), 0.92),
  ];
  BODY_STROKE = css(tinted([2, 11, 9], 0.15), 0.6);

  STYLE_CRISP = [];
  STYLE_HALO = [];
  for (let b = 0; b < BAND_COUNT; b++) {
    let [r, g, bl] = BAND_RGB[b];
    if (accentRgb) {
      const w = ACCENT_MIX[b];
      r = Math.round(r + (accentRgb[0] - r) * w);
      g = Math.round(g + (accentRgb[1] - g) * w);
      bl = Math.round(bl + (accentRgb[2] - bl) * w);
    }
    for (let f = 0; f < FOG_COUNT; f++) {
      const k = FOG_STEPS[f];
      STYLE_CRISP.push(`rgba(${r},${g},${bl},${(0.8 * k).toFixed(3)})`);
      STYLE_HALO.push(`rgba(${r},${g},${bl},${(0.22 * k).toFixed(3)})`);
    }
  }
}
rebuildStyles();

const QUALITY = [
  { nx: 84, nz: 62 },
  { nx: 112, nz: 82 },
  { nx: 142, nz: 104 },
];

const S = {
  canvas: null,
  veil: null,
  ctx: null,
  raf: 0,
  enabled: false,
  W: 0, H: 0, dpr: 1, focal: 1, cx: 0, cy: 0,
  qIndex: 1,
  nx: 0, nz: 0,
  gx: null, gz: null,     // 顶点平面坐标
  hy: null,               // 顶点高度
  band: null,             // 顶点色带索引
  fog: null,              // 顶点雾级
  sx: null, sy: null, ok: null, // 投影结果
  time: 0,
  last: 0,
  modeA: 0, modeB: 0, morph: 1, modeClock: 0,
  theta: -0.4, radius: BASE_RADIUS,
  beat: 0,
  ripples: [],
  dust: null,
  fps: { avg: 16, acc: 0, frames: 0, calm: 0 },
};

const A = { bass: 0, mid: 0, high: 0, energy: 0 };
let freqData = null;
let lastBeatAt = 0;
let bassAvg = 0.1;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------------- 4. 几何与星尘 ---------------- */

function buildGrid() {
  const q = QUALITY[S.qIndex];
  S.nx = q.nx;
  S.nz = q.nz;
  const n = S.nx * S.nz;
  S.gx = new Float32Array(n);
  S.gz = new Float32Array(n);
  S.hy = new Float32Array(n);
  S.band = new Uint8Array(n);
  S.fog = new Uint8Array(n);
  S.sx = new Float32Array(n);
  S.sy = new Float32Array(n);
  S.ok = new Uint8Array(n);
  // 渐变网格：视点附近顶点密集（看得清波峰细节），越远越稀疏（反正会被雾吃掉）。
  // c(u) = half·(a·u + (1−a)·u^p·sign) —— 线性项保证中心不至于无限密，幂项把远处拉伸。
  const A = 0.55, P = 1.85, HALF = PLANE / 2;
  const grad = (u) => {
    const sgn = u < 0 ? -1 : 1;
    const a = Math.abs(u);
    return sgn * HALF * (A * a + (1 - A) * Math.pow(a, P));
  };
  for (let iz = 0; iz < S.nz; iz++) {
    const z = grad(iz / (S.nz - 1) * 2 - 1);
    for (let ix = 0; ix < S.nx; ix++) {
      const i = iz * S.nx + ix;
      S.gx[i] = grad(ix / (S.nx - 1) * 2 - 1);
      S.gz[i] = z;
    }
  }
}

function buildDust() {
  let s = 1123581321;
  const rnd = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const N = 170;
  const d = [];
  for (let i = 0; i < N; i++) {
    d.push({
      x: (rnd() - 0.5) * 190,
      y: rnd() * 46,
      z: (rnd() - 0.5) * 190,
      seed: rnd(),
    });
  }
  S.dust = d;
}

/* ---------------- 5. DOM ---------------- */

function ensureDom() {
  if (S.canvas) return;
  S.canvas = document.createElement('canvas');
  S.canvas.id = 'ambientCanvas';
  S.canvas.setAttribute('aria-hidden', 'true');
  S.veil = document.createElement('div');
  S.veil.id = 'ambientVeil';
  S.veil.setAttribute('aria-hidden', 'true');
  document.body.append(S.canvas, S.veil);
  S.ctx = S.canvas.getContext('2d', { alpha: false, desynchronized: true });
  buildGrid();
  buildDust();
  resize();
  addEventListener('resize', resize, { passive: true });
}

function resize() {
  if (!S.canvas) return;
  S.dpr = Math.min(1.5, devicePixelRatio || 1);
  S.W = Math.max(1, innerWidth);
  S.H = Math.max(1, innerHeight);
  S.canvas.width = Math.floor(S.W * S.dpr);
  S.canvas.height = Math.floor(S.H * S.dpr);
  S.canvas.style.width = `${S.W}px`;
  S.canvas.style.height = `${S.H}px`;
  S.ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  S.focal = (S.H / 2) / Math.tan(FOV / 2);
  S.cx = S.W / 2;
  S.cy = S.H * 0.54;
  if (S.enabled) drawOnce(performance.now());
}

/* ---------------- 6. 音频 ---------------- */

function avg(data, a, b) {
  let sum = 0;
  for (let i = a; i < b; i++) sum += data[i] || 0;
  return sum / Math.max(1, b - a) / 255;
}

function sampleAudio(now) {
  const an = getAnalyser();
  if (!an) {
    A.bass *= 0.94; A.mid *= 0.94; A.high *= 0.94; A.energy *= 0.94;
    S.beat *= 0.9;
    return;
  }
  if (!freqData || freqData.length !== an.frequencyBinCount) {
    freqData = new Uint8Array(an.frequencyBinCount);
  }
  an.getByteFrequencyData(freqData);
  const n = freqData.length;
  const b0 = Math.max(4, Math.floor(n * 0.026));
  const b1 = Math.floor(n * 0.22);
  const b2 = Math.floor(n * 0.7);
  const tb = avg(freqData, 0, b0);
  const tm = avg(freqData, b0, b1);
  const th = avg(freqData, b1, b2);

  A.bass += (tb - A.bass) * 0.34;
  A.mid += (tm - A.mid) * 0.22;
  A.high += (th - A.high) * 0.18;
  A.energy += (A.bass * 0.58 + A.mid * 0.28 + A.high * 0.14 - A.energy) * 0.2;

  // 自适应节拍检测：低频显著高于近期均值 → 一次鼓点
  bassAvg += (A.bass - bassAvg) * 0.02;
  if (A.bass > bassAvg * 1.32 && A.bass > 0.2 && now - lastBeatAt > 200) {
    const strength = Math.min(1, (A.bass - bassAvg) * 3.2);
    S.beat = Math.max(S.beat, 0.55 + strength * 0.45);
    S.ripples.push({ r: 4, amp: 1.4 + A.bass * 4.2 });
    if (S.ripples.length > 4) S.ripples.shift();
    lastBeatAt = now;
  }
  S.beat *= 0.94;
}

/* ---------------- 7. 投影 ---------------- */

let camX = 0, camY = 0, camZ = 0;
let fwdX = 0, fwdY = 0, fwdZ = 0;
let rgtX = 0, rgtY = 0, rgtZ = 0;
let upX = 0, upY = 0, upZ = 0;

function updateCamera(dt) {
  S.theta += dt * (0.052 + A.energy * 0.11);
  const targetR = BASE_RADIUS * (1 - A.energy * 0.055 - S.beat * 0.03);
  S.radius += (targetR - S.radius) * Math.min(1, dt * 2.2);

  const sp = Math.sin(PHI);
  const cp = Math.cos(PHI);
  camX = S.radius * sp * Math.sin(S.theta);
  camY = S.radius * cp;
  camZ = S.radius * sp * Math.cos(S.theta);

  let fx = -camX, fy = TARGET_Y - camY, fz = -camZ;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fwdX = fx / fl; fwdY = fy / fl; fwdZ = fz / fl;

  // right = normalize(cross(fwd, up))
  let rx = -fwdZ, ry = 0, rz = fwdX;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rgtX = rx / rl; rgtY = ry / rl; rgtZ = rz / rl;

  // up = cross(right, fwd)
  upX = rgtY * fwdZ - rgtZ * fwdY;
  upY = rgtZ * fwdX - rgtX * fwdZ;
  upZ = rgtX * fwdY - rgtY * fwdX;
}

/* ---------------- 8. 绘制 ---------------- */

function drawSky(ctx) {
  const W = S.W, H = S.H;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, SKY_STOPS[0]);
  g.addColorStop(0.46, SKY_STOPS[1]);
  g.addColorStop(0.72, SKY_STOPS[2]);
  g.addColorStop(1, SKY_STOPS[3]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 地平线光晕：能量越强越亮，作为线框的“环境光”；有色注入时跟着封面走
  const span = Math.max(W, H);
  const hy = H * 0.52 - H * 0.06;
  const glow = ctx.createRadialGradient(W * 0.5, hy, 0, W * 0.5, hy, span * 0.72);
  const a = 0.1 + A.energy * 0.2 + S.beat * 0.12;
  const mix = (c, ref, w) => Math.round(c + (ref - c) * w);
  const g1 = accentRgb
    ? accentRgb
    : [70, 230, 176];
  const g2 = accentRgb
    ? [mix(46, accentRgb[0], 0.55), mix(150, accentRgb[1], 0.45), mix(170, accentRgb[2], 0.55)]
    : [46, 150, 170];
  glow.addColorStop(0, `rgba(${g1[0]},${g1[1]},${g1[2]},${a.toFixed(3)})`);
  glow.addColorStop(0.42, `rgba(${g2[0]},${g2[1]},${g2[2]},${(a * 0.42).toFixed(3)})`);
  glow.addColorStop(1, 'rgba(3,8,6,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';

  // 海面主体：地平线以下压暗，线框才像浮在水面上而不是飘在空中
  const top = H * 0.5;
  const sea = ctx.createLinearGradient(0, top, 0, H);
  sea.addColorStop(0, SEA_STOPS[0]);
  sea.addColorStop(0.22, SEA_STOPS[1]);
  sea.addColorStop(0.62, SEA_STOPS[2]);
  sea.addColorStop(1, SEA_STOPS[3]);
  ctx.fillStyle = sea;
  ctx.fillRect(0, top, W, H - top);
}

function drawSea(ctx, dt) {
  const { nx, nz } = S;
  // 节奏抬高浪高；静音时也保留基础起伏
  const amp = 1 + A.energy * 1.15 + S.beat * 0.28;

  // 涟漪先推进一步
  for (const rp of S.ripples) {
    rp.r += (16 + A.energy * 26) * dt;
    rp.amp *= 0.972;
  }
  while (S.ripples.length && S.ripples[0].amp < 0.05) S.ripples.shift();

  const hasRipple = S.ripples.length > 0;

  // --- 顶点：求高度 + 投影 ---
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      const x = S.gx[i], z = S.gz[i];
      let h = heightField(S.modeA, x, z, S.time);
      if (S.morph < 1) {
        const b = heightField(S.modeB, x, z, S.time);
        h += (b - h) * S.morph;
      }
      if (hasRipple) {
        const d = Math.sqrt(x * x + z * z);
        for (let k = 0; k < S.ripples.length; k++) {
          const rp = S.ripples[k];
          const w = (d - rp.r) / 8.5;
          h += Math.exp(-w * w) * Math.sin(w * 2.2) * rp.amp;
        }
      }
      h *= amp * HSCALE;
      S.hy[i] = h;

      const ddx = x - camX, ddy = h - camY, ddz = z - camZ;
      const depth = ddx * fwdX + ddy * fwdY + ddz * fwdZ;
      if (depth < 9) { S.ok[i] = 0; S.fog[i] = FOG_COUNT - 1; S.band[i] = 0; continue; }
      const inv = S.focal / depth;
      S.sx[i] = S.cx + (ddx * rgtX + ddy * rgtY + ddz * rgtZ) * inv;
      S.sy[i] = S.cy - (ddx * upX + ddy * upY + ddz * upZ) * inv;
      S.ok[i] = 1;

      // 雾：1 - e^(-(density·depth)²)，按阈值分成三档复用同一条路径
      S.fog[i] = depth > FOG_D2 ? 2 : depth > FOG_D1 ? 1 : 0;
    }
  }

  // --- 色带：固定高度区间 [-5, 6] 分 4 档，低处恒深、浪尖恒白（不随帧跳动） ---
  const bandScale = BAND_COUNT / 11;
  for (let i = 0, n = nx * nz; i < n; i++) {
    let b = ((S.hy[i] + 5) * bandScale) | 0;
    S.band[i] = b < 0 ? 0 : b >= BAND_COUNT ? BAND_COUNT - 1 : b;
  }

  // --- 收集线段到 12 条路径（4 色带 × 3 雾级） ---
  const paths = new Array(BAND_COUNT * FOG_COUNT);
  for (let k = 0; k < paths.length; k++) paths[k] = new Path2D();
  const sx = S.sx, sy = S.sy, ok = S.ok, band = S.band, fog = S.fog;

  const addSeg = (a, b) => {
    if (!ok[a] || !ok[b]) return;
    const ba = band[a], bb = band[b];
    const idx = (ba > bb ? ba : bb) * FOG_COUNT + (fog[a] > fog[b] ? fog[a] : fog[b]);
    const p = paths[idx];
    p.moveTo(sx[a], sy[a]);
    p.lineTo(sx[b], sy[b]);
  };

  for (let iz = 0; iz < nz; iz++) {
    const row = iz * nx;
    for (let ix = 0; ix < nx; ix++) {
      const i = row + ix;
      if (ix + 1 < nx) addSeg(i, i + 1);
      if (iz + 1 < nz) addSeg(i, i + nx);
    }
  }

  // --- 实体层：近处用近黑粗描边压一层，遮住背后的线，海面才有体积；
  //     只作用于最近的雾级，否则远处密集的行会被叠成一条黑带 ---
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = BODY_STROKE;
  ctx.lineWidth = 5;
  for (let k = 0; k < paths.length; k++) {
    if (k % FOG_COUNT === 0) ctx.stroke(paths[k]);
  }

  // --- 辉光层（加色、宽描边）+ 清晰层；线宽随雾级变细，形成透视 ---
  const HGW = [6.5, 4.6, 3];
  const CGW = [1.3, 1, 0.75];
  const lightUp = 1 + A.high * 0.5 + S.beat * 0.4;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = Math.min(1.4, lightUp);
  for (let k = 0; k < paths.length; k++) {
    ctx.strokeStyle = STYLE_HALO[k];
    ctx.lineWidth = HGW[k % FOG_COUNT];
    ctx.stroke(paths[k]);
  }
  ctx.globalAlpha = 1;
  for (let k = 0; k < paths.length; k++) {
    ctx.strokeStyle = STYLE_CRISP[k];
    ctx.lineWidth = CGW[k % FOG_COUNT];
    ctx.stroke(paths[k]);
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawDust(ctx) {
  const t = S.time;
  ctx.globalCompositeOperation = 'lighter';
  for (const d of S.dust) {
    const rise = (d.y + t * (0.5 + d.seed * 1.2)) % 46;
    const x = d.x + Math.sin(t * 0.2 + d.seed * 20) * 1.5;
    const y = rise + 1;
    const z = d.z;
    const ddx = x - camX, ddy = y - camY, ddz = z - camZ;
    const depth = ddx * fwdX + ddy * fwdY + ddz * fwdZ;
    if (depth < 12 || depth > 170) continue;
    const inv = S.focal / depth;
    const px = S.cx + (ddx * rgtX + ddy * rgtY + ddz * rgtZ) * inv;
    const py = S.cy - (ddx * upX + ddy * upY + ddz * upZ) * inv;
    if (px < -20 || px > S.W + 20 || py < -20 || py > S.H + 20) continue;
    const twinkle = 0.45 + 0.55 * Math.sin(t * 2.1 + d.seed * 40);
    const a = (1 - depth / 170) * (0.22 + d.seed * 0.34) * twinkle * (1 + A.high * 1.2);
    const r = (0.7 + d.seed * 1.5) * (1 + S.beat * 0.3);
    ctx.fillStyle = `rgba(160,240,220,${Math.min(0.7, a).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawOnce(now) {
  const ctx = S.ctx;
  if (!ctx) return;
  updateCamera(1 / 60);
  drawSky(ctx);
  drawSea(ctx, 1 / 60);
  drawDust(ctx);
  S.last = now;
}

/* ---------------- 9. 主循环 ---------------- */

function frame(now) {
  if (!S.enabled) { S.raf = 0; return; }
  S.raf = requestAnimationFrame(frame);

  const raw = (now - S.last) / 1000;
  S.last = now;
  const dt = Math.min(0.05, raw > 0 ? raw : 0.016);

  if (document.visibilityState === 'visible') {
    S.time += dt;
    sampleAudio(now);

    // 模式轮换：到点后 1.2s 交叉过渡
    S.modeClock += dt * 1000;
    const cur = MODES[S.modeA];
    if (S.morph >= 1 && S.modeClock > cur.dur) {
      S.modeB = (S.modeA + 1) % MODES.length;
      S.morph = 0;
      S.modeClock = 0;
    }
    if (S.morph < 1) {
      S.morph = Math.min(1, S.morph + dt / 1.2);
      if (S.morph >= 1) S.modeA = S.modeB;
    }

    updateCamera(dt);
    const ctx = S.ctx;
    drawSky(ctx);
    drawSea(ctx, dt);
    drawDust(ctx);

    // 自适应画质：连续掉帧就降细分，流畅时再升回去
    const fps = S.fps;
    fps.acc += raw; fps.frames++;
    if (fps.acc >= 1) {
      fps.avg = (fps.acc / fps.frames) * 1000;
      fps.acc = 0; fps.frames = 0;
      if (fps.avg > 26) {
        fps.calm = 0;
        if (S.qIndex > 0) { S.qIndex--; buildGrid(); }
      } else if (fps.avg < 15) {
        fps.calm++;
        if (fps.calm > 6 && S.qIndex < QUALITY.length - 1) { S.qIndex++; buildGrid(); fps.calm = 0; }
      } else fps.calm = 0;
    }
  }
}

export function setEnabled(on) {
  if (S.enabled === on) return;
  S.enabled = on;
  if (on) {
    ensureDom();
    S.canvas.hidden = false;
    S.veil.hidden = false;
    S.last = performance.now();
    if (reducedMotion.matches) {
      // 尊重“减少动态效果”：只渲染一帧静态画面，不跑动画循环
      S.raf = 0;
      drawOnce(S.last);
      return;
    }
    if (!S.raf) S.raf = requestAnimationFrame(frame);
  } else {
    if (S.raf) cancelAnimationFrame(S.raf);
    S.raf = 0;
    if (S.canvas) S.canvas.hidden = true;
    if (S.veil) S.veil.hidden = true;
  }
}

function parseRgb(v) {
  if (!v) return null;
  const m = String(v).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** 正在播放页用：把封面主色注进海面配色；传 null 复原 */
export function setTint(rgb) {
  accentRgb = parseRgb(rgb);
  rebuildStyles();
}

export function syncTheme() {
  setEnabled(document.documentElement.dataset.theme === 'glass');
}

// 供自动化验证/调试读取
export function debugState() {
  return {
    enabled: S.enabled,
    time: S.time,
    grid: { nx: S.nx, nz: S.nz, quality: S.qIndex },
    audio: { ...A, beat: S.beat },
    ripples: S.ripples.length,
    mode: MODES[S.modeA].zh,
    avgFrameMs: S.fps.avg,
  };
}
