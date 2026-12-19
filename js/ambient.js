// ============================================================
// 液态玻璃主题 · 程序化背景「函数之海」
// 无贴图 / 无外部库 / 全函数生成：
//   1. 高度场 —— 三维单纯形噪声 f(x, z, t)，逐帧求值
//   2. 线框海面 —— 透视投影后按高度分色带绘制，带指数雾
//   3. 辉光 —— 加色混合叠一层宽描边 + 地平线光晕
//   4. 星尘 —— 种子化伪随机函数布置的上升光点
//   5. 节奏 —— 低频能量抬高浪高、触发涟漪扩散与整体提亮
// ============================================================
import { getAnalyser, getBeatAnalyser, ensureGraph } from './eq.js';
import { prefs } from './prefs.js';
import { heightField, MODES } from './ambient-noise.js';
import { BAND_COUNT, FOG_COUNT, STYLE_CRISP, STYLE_HALO, SKY_STOPS, SEA_STOPS, BODY_STROKE, GLOW_RGB, DUST_RGB, startTint, advanceTint, tintInfo } from './ambient-style.js';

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

const QUALITY = [
  { nx: 84, nz: 62 },
  { nx: 112, nz: 82 },
  { nx: 142, nz: 104 },
];

// 省电模式：锁最低画质档 + DPR 1 + 帧率压到 30fps。
// 软件光栅化下海面整帧要几十毫秒，弱显卡/核显上自动降档也未必够用，所以给一个手动开关。
const LOW_POWER_FRAME_MS = 1000 / 30;
let lowPower = false;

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
  rad: null,              // 顶点到中心的距离（涟漪用，静态不变）
  h0: null,               // 未乘振幅的高度（色带分档用，不随音乐起伏漂移）
  hBase: null,            // 噪声高度场（降频更新，涟漪每帧另加）
  hy: null,               // 顶点高度
  band: null,             // 顶点色带索引
  fog: null,              // 顶点雾级
  vis: null,              // 顶点是否落在视口内（用于跳过屏幕外的线段）
  sx: null, sy: null, ok: null, // 投影结果
  time: 0,
  last: 0,
  modeA: 0, modeB: 0, morph: 1, modeClock: 0,
  theta: -0.4, radius: BASE_RADIUS,
  beat: 0,
  ripples: [],
  dust: null,
  sky: null, skyCtx: null, glow: null,   // 静态天空与地平线光晕的预渲染
  fps: { avg: 16, acc: 0, frames: 0, calm: 0 },
  lastDraw: 0,
  jsMs: 0,           // JS 侧每帧耗时（用来判断瓶颈在计算还是光栅化）
};

const A = { bass: 0, mid: 0, high: 0, energy: 0, pulse: 0 };
let freqData = null;
let lastBeatAt = 0;
let bassAvg = 0.1;
let bassSlow = 0.1;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------------- 4. 几何与星尘 ---------------- */

function buildGrid() {
  const q = QUALITY[S.qIndex];
  S.nx = q.nx;
  S.nz = q.nz;
  const n = S.nx * S.nz;
  S.gx = new Float32Array(n);
  S.gz = new Float32Array(n);
  S.rad = new Float32Array(n);
  S.h0 = new Float32Array(n);
  S.hBase = new Float32Array(n);
  S.hy = new Float32Array(n);
  S.band = new Uint8Array(n);
  S.fog = new Uint8Array(n);
  S.vis = new Uint8Array(n);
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
      S.rad[i] = Math.sqrt(S.gx[i] * S.gx[i] + z * z);   // 静态量，涟漪每帧要用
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
  // 静态天空的离屏画布：避免每帧重建全屏渐变
  S.sky = document.createElement('canvas');
  S.skyCtx = S.sky.getContext('2d', { alpha: false });
  buildGrid();
  buildDust();
  resize();
  addEventListener('resize', resize, { passive: true });
}

function resize() {
  if (!S.canvas) return;
  // 背景是柔和的线框海面：DPR 1.5 在硬件加速下几乎不花钱（实测整帧 6ms），
  // 而无头软件光栅化下才是瓶颈 —— 那里会自动降到最低画质档
  S.dpr = lowPower ? 1 : Math.min(1.5, devicePixelRatio || 1);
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
  buildSkyLayer();   // 尺寸变了要重画静态天空
  if (S.enabled) drawOnce(performance.now());
}

/* ---------------- 6. 音频 ---------------- */

function avg(data, a, b) {
  let sum = 0;
  for (let i = a; i < b; i++) sum += data[i] || 0;
  return sum / Math.max(1, b - a) / 255;
}

function sampleAudio(now) {
  // 优先用低平滑的节奏分析器：0.82 平滑下低频电平几乎是一条直线，鼓点推不动海面
  const an = getBeatAnalyser() || getAnalyser();
  if (!an) {
    A.bass *= 0.94; A.mid *= 0.94; A.high *= 0.94; A.energy *= 0.94; A.pulse *= 0.9;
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

  // 起音（onset）：低频电平相对慢速基线的正向突增，快起慢落。
  // 用「相对突增」而不是「电平」驱动，恒定的大音量才不会把响应钉死在最大值。
  bassSlow += (tb - bassSlow) * 0.08;
  const rise = Math.max(0, tb - bassSlow);
  A.pulse = Math.max(A.pulse * 0.86, Math.min(1, rise * 3.4));

  A.bass += (tb - A.bass) * 0.34;
  A.mid += (tm - A.mid) * 0.22;
  A.high += (th - A.high) * 0.18;
  A.energy += (A.bass * 0.58 + A.mid * 0.28 + A.high * 0.14 - A.energy) * 0.2;

  // 自适应节拍检测：低频显著高于近期均值 → 一次鼓点
  // 基线要跟得上节奏（0.02 太慢，密集鼓点会被当成持续高电平而漏检）
  bassAvg += (tb - bassAvg) * 0.05;
  if (tb > bassAvg * 1.18 && tb > 0.15 && now - lastBeatAt > 180) {
    const strength = Math.min(1, (tb - bassAvg) * 3.2);
    S.beat = Math.max(S.beat, 0.55 + strength * 0.45);
    S.ripples.push({ r: 4, amp: 1.4 + tb * 4.2 });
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

// 天空与海面底色是静态的（只有地平线辉光的亮度随音乐变化），
// 每帧重建两个全屏渐变并 fillRect 两次是除几何外最大的单项开销 —— 预渲染到离屏画布
function buildSkyLayer() {
  const W = S.W, H = S.H;
  if (!S.sky || !S.ctx) return;
  if (S.sky.width !== W || S.sky.height !== H) {
    S.sky.width = W;
    S.sky.height = H;
  }
  const c = S.skyCtx;
  c.clearRect(0, 0, W, H);

  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, SKY_STOPS[0]);
  g.addColorStop(0.46, SKY_STOPS[1]);
  g.addColorStop(0.72, SKY_STOPS[2]);
  g.addColorStop(1, SKY_STOPS[3]);
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);

  // 海面主体：地平线以下压暗，线框才像浮在水面上而不是飘在空中
  const top = H * 0.5;
  const sea = c.createLinearGradient(0, top, 0, H);
  sea.addColorStop(0, SEA_STOPS[0]);
  sea.addColorStop(0.22, SEA_STOPS[1]);
  sea.addColorStop(0.62, SEA_STOPS[2]);
  sea.addColorStop(1, SEA_STOPS[3]);
  c.fillStyle = sea;
  c.fillRect(0, top, W, H - top);

  // 地平线光晕：形状固定，亮度每帧用 globalAlpha 调
  const span = Math.max(W, H);
  const hy = H * 0.52 - H * 0.06;
  const glow = S.ctx.createRadialGradient(W * 0.5, hy, 0, W * 0.5, hy, span * 0.72);
  const g1 = GLOW_RGB[0];
  const g2 = GLOW_RGB[1];
  glow.addColorStop(0, `rgba(${g1[0]},${g1[1]},${g1[2]},1)`);
  glow.addColorStop(0.42, `rgba(${g2[0]},${g2[1]},${g2[2]},0.42)`);
  glow.addColorStop(1, 'rgba(3,8,6,0)');
  S.glow = glow;
}

function drawSky(ctx) {
  const W = S.W, H = S.H;
  if (!S.sky) buildSkyLayer();
  if (S.sky) ctx.drawImage(S.sky, 0, 0);
  else { ctx.fillStyle = SKY_STOPS[0]; ctx.fillRect(0, 0, W, H); }

  // 地平线光晕：能量越强越亮，作为线框的「环境光」
  const a = Math.min(1, 0.1 + A.energy * 0.2 + A.pulse * 0.2 + S.beat * 0.14);
  if (S.glow) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a;
    ctx.fillStyle = S.glow;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}

function drawSea(ctx, dt) {
  const { nx, nz } = S;
  // 节奏抬高浪高；静音时也保留基础起伏。起音（pulse）负责「鼓点一顿一顿」的推背感
  const amp = 1 + A.energy * 0.7 + A.pulse * 0.95 + S.beat * 0.35;
  S.amp = amp;

  // 涟漪先推进一步
  for (const rp of S.ripples) {
    rp.r += (16 + A.energy * 26) * dt;
    rp.amp *= 0.972;
  }
  while (S.ripples.length && S.ripples[0].amp < 0.05) S.ripples.shift();

  const hasRipple = S.ripples.length > 0;

  // --- 顶点：求高度 + 投影 ---
  const VW = S.W, VH = S.H;
  const MARGIN = 80;   // 视口外留一点余量，边缘的线段才不会被裁掉
  S.hfTick = (S.hfTick || 0) + 1;
  const doHeight = (S.hfTick & 1) === 0;   // 高度场隔帧更新
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      const x = S.gx[i], z = S.gz[i];
      const ddx = x - camX, ddz = z - camZ;

      // 先用上一帧的高度做深度剔除：相机背后的顶点不必再算噪声
      const depthPrev = ddx * fwdX + (S.hy[i] - camY) * fwdY + ddz * fwdZ;
      if (depthPrev < 9) { S.ok[i] = 0; S.vis[i] = 0; S.fog[i] = FOG_COUNT - 1; S.band[i] = 0; continue; }

      // 噪声高度场每两帧更新一次：波浪演化很慢，30Hz 足够，
      // 而逐顶点求噪声是 JS 侧最大的单项开销
      if (doHeight) {
        let hb = heightField(S.modeA, x, z, S.time);
        if (S.morph < 1) {
          const b = heightField(S.modeB, x, z, S.time);
          hb += (b - hb) * S.morph;
        }
        S.hBase[i] = hb;
      }
      let h = S.hBase[i];
      if (hasRipple) {
        const d = S.rad[i];
        for (let k = 0; k < S.ripples.length; k++) {
          const rp = S.ripples[k];
          const w = (d - rp.r) / 8.5;
          if (w < -3.5 || w > 3.5) continue;   // 涟漪作用半径之外早退，省掉 exp/sin
          h += Math.exp(-w * w) * Math.sin(w * 2.2) * rp.amp;
        }
      }
      S.h0[i] = h;                 // 未乘振幅：色带按它分档，音乐起伏不会把层次冲掉
      h *= amp * HSCALE;
      S.hy[i] = h;

      const ddy = h - camY;
      const depth = ddx * fwdX + ddy * fwdY + ddz * fwdZ;
      if (depth < 9) { S.ok[i] = 0; S.vis[i] = 0; S.fog[i] = FOG_COUNT - 1; S.band[i] = 0; continue; }
      const inv = S.focal / depth;
      const px = S.cx + (ddx * rgtX + ddy * rgtY + ddz * rgtZ) * inv;
      const py = S.cy - (ddx * upX + ddy * upY + ddz * upZ) * inv;
      S.sx[i] = px;
      S.sy[i] = py;
      S.ok[i] = 1;
      S.vis[i] = (px < -MARGIN || px > VW + MARGIN || py < -MARGIN || py > VH + MARGIN) ? 0 : 1;

      // 雾：1 - e^(-(density·depth)²)，按阈值分成三档复用同一条路径
      S.fog[i] = depth > FOG_D2 ? 2 : depth > FOG_D1 ? 1 : 0;
    }
  }

  // --- 色带：按未乘振幅的高度分 4 档，低处恒深、浪尖恒白（不随音乐起伏漂移） ---
  const bandScale = BAND_COUNT / 11;
  for (let i = 0, n = nx * nz; i < n; i++) {
    let b = ((S.h0[i] + 5) * bandScale) | 0;
    S.band[i] = b < 0 ? 0 : b >= BAND_COUNT ? BAND_COUNT - 1 : b;
  }

  // --- 收集线段到 12 条路径（4 色带 × 3 雾级） ---
  const paths = new Array(BAND_COUNT * FOG_COUNT);
  for (let k = 0; k < paths.length; k++) paths[k] = new Path2D();
  const sx = S.sx, sy = S.sy, ok = S.ok, band = S.band, fog = S.fog;

  const addSeg = (a, b) => {
    if (!ok[a] || !ok[b]) return;
    // 两端都在视口外：整段跳过（屏幕外的线框既看不见也不必光栅化）
    if (!S.vis[a] && !S.vis[b]) return;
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
  const lightUp = 1 + A.high * 0.4 + A.pulse * 0.75 + S.beat * 0.5;
  S.lightUp = lightUp;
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
    ctx.fillStyle = `rgba(${DUST_RGB[0]},${DUST_RGB[1]},${DUST_RGB[2]},${Math.min(0.7, a).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawOnce(now) {
  const ctx = S.ctx;
  if (!ctx) return;
  stepTint(Infinity);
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

  // 省电模式把帧率压到 30fps：中间帧直接跳过，不推进时间（下一帧的 dt 会把间隔算进去）
  if (lowPower && now - S.lastDraw < LOW_POWER_FRAME_MS - 1) return;
  S.lastDraw = now;

  const raw = (now - S.last) / 1000;
  S.last = now;
  const dt = Math.min(0.05, raw > 0 ? raw : 0.016);

  if (document.visibilityState === 'visible') {
    S.time += dt;
    sampleAudio(now);
    stepTint(dt);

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
    // 记录 JS 侧耗时：与帧间隔对比就能知道瓶颈在计算还是在光栅化
    const t0 = performance.now();
    drawSky(ctx);
    drawSea(ctx, dt);
    drawDust(ctx);
    S.jsMs = S.jsMs ? S.jsMs * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0;

    // 自适应画质：连续掉帧就降细分，流畅时再升回去（省电模式下锁定最低档，不再升降）
    const fps = S.fps;
    fps.acc += raw; fps.frames++;
    if (fps.acc >= 1) {
      fps.avg = (fps.acc / fps.frames) * 1000;
      fps.acc = 0; fps.frames = 0;
      if (lowPower) {
        fps.calm = 0;
      } else if (fps.avg > 26) {
        fps.calm = 0;
        if (S.qIndex > 0) { S.qIndex--; buildGrid(); }
      } else if (fps.avg < 15) {
        fps.calm++;
        if (fps.calm > 6 && S.qIndex < QUALITY.length - 1) { S.qIndex++; buildGrid(); fps.calm = 0; }
      } else fps.calm = 0;
    }
  }
}

// 封面主色 → 海面配色。过渡约 1.4s；关闭画布或用户要求减少动效时直接到位。
function stepTint(dt) {
  if (advanceTint(dt) && S.canvas) buildSkyLayer();
}

export function setTint(rgb) {
  if (!startTint(rgb)) return;
  // 画布没开或用户要求减少动效时直接到位，不跑过渡
  if (!S.enabled || reducedMotion.matches) stepTint(Infinity);
}

export function setEnabled(on) {
  if (S.enabled === on) return;
  S.enabled = on;
  if (on) {
    ensureDom();
    // 配色由 ambient-style.js 始终保持最新（混色过渡结束就会重建），
    // 这里只需要按当前配色重画静态天空，并把还在路上的混色过渡推到位
    buildSkyLayer();
    stepTint(Infinity);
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

/** 偏好变了（省电开关）后调用：立即生效，不用等下一次重开主题 */
export function applyPrefs() {
  const on = !!prefs().ambientLowPower;
  if (on === lowPower) return;
  lowPower = on;
  if (!S.canvas) return;
  if (on && S.qIndex !== 0) { S.qIndex = 0; buildGrid(); }
  resize();   // DPR 跟着变，画布尺寸要重算
}

export function syncTheme() {
  const glass = document.documentElement.dataset.theme === 'glass';
  applyPrefs();
  if (glass && prefs().wallpaperOn && document.body.classList.contains('wp-on')) return;
  // 频谱动画和均衡器都关着时分析器不会建：切到玻璃主题要主动补上，否则海面完全没有音频数据
  if (glass) ensureGraph();
  setEnabled(glass);
}

// 供自动化验证/调试读取
export function debugState() {
  return {
    enabled: S.enabled,
    time: S.time,
    grid: { nx: S.nx, nz: S.nz, quality: S.qIndex },
    audio: { ...A, beat: S.beat },
    amp: S.amp || 1,
    lightUp: S.lightUp || 1,
    ripples: S.ripples.length,
    mode: MODES[S.modeA].zh,
    avgFrameMs: S.fps.avg,
    jsMs: Math.round(S.jsMs * 100) / 100,
    lowPower,
    tint: tintInfo(),
  };
}
