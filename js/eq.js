// WebAudio：5 段均衡器 + 频谱分析（惰性接入，避免 autoplay 限制问题）
import { prefs, setPref } from './prefs.js';

export const BANDS = [60, 230, 910, 3600, 14000];

let ctx = null;
let source = null;
let audioEl = null;
let filters = [];
let analyser = null;
let beatAnalyser = null;
let hooked = false;
let freqBuf = null;   // 频谱数据缓冲，复用避免每帧分配
let failedAt = 0;      // 初始化失败时间（用于退避，避免反复新建 AudioContext）
const RETRY_DELAY = 10000;

/** 只登记 audio 元素、不建图：之后 ensureGraph() 无参调用时才知道该接谁 */
export function registerAudio(audio) { audioEl = audio; }

/** 惰性接入 WebAudio：只有均衡器或频谱真正需要时才建图 */
export function ensureGraph(audio) {
  if (audio) audioEl = audio;
  if (hooked) { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => { }); return; }
  // 失败后短暂退避：否则每次播放/每次打开正在播放页都会新建一个 AudioContext
  if (failedAt && Date.now() - failedAt < RETRY_DELAY) return;
  if (!audioEl) { audioEl = audio || null; }
  if (!audioEl) return;
  // 液态玻璃主题的动态背景也需要频谱数据来检测节奏起伏
  const wantsAmbient = document.documentElement.dataset.theme === 'glass';
  if (!prefs().eqOn && !prefs().visualizerOn && !wantsAmbient) return;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    source = ctx.createMediaElementSource(audioEl);
    filters = BANDS.map((f, i) => {
      const q = ctx.createBiquadFilter();
      q.type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking';
      q.frequency.value = f;
      q.Q.value = 1.0;
      q.gain.value = 0;
      return q;
    });
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;   // 频率分辨率 ~86Hz，低频节拍检测更准
    analyser.smoothingTimeConstant = 0.82;
    // 节奏检测专用：平滑系数压低，鼓点这类瞬态才不会被抹平
    // （0.82 的平滑下低频电平几乎是一条直线，海面自然推不动）
    beatAnalyser = ctx.createAnalyser();
    beatAnalyser.fftSize = 512;
    beatAnalyser.smoothingTimeConstant = 0.25;
    // 分析器不接输出也能工作，但接一个静音增益更稳：保证各浏览器都会处理它
    const silent = ctx.createGain();
    silent.gain.value = 0;
    let node = source;
    for (const f of filters) { node.connect(f); node = f; }
    node.connect(analyser);
    analyser.connect(ctx.destination);
    node.connect(beatAnalyser);
    beatAnalyser.connect(silent);
    silent.connect(ctx.destination);
    applyGains(prefs().eqGains, prefs().eqOn);
    hooked = true;
  } catch (e) {
    console.warn('WebAudio 初始化失败，将直接播放', e);
    // 必须复位：ctx 残留会让下次重试再建一个新 Context（旧的不 close → 泄漏，
    // 且很快触到浏览器上限）；而第二次 createMediaElementSource 必然抛错 → 永久失效
    try { if (ctx) ctx.close(); } catch { /* 忽略 */ }
    ctx = null; source = null; filters = []; analyser = null; beatAnalyser = null; hooked = false;
    failedAt = Date.now();
  }
}

export function applyGains(gains, enabled) {
  filters.forEach((f, i) => {
    f.gain.value = enabled ? (gains[i] || 0) : 0;
  });
}

export function setEqOn(on) {
  setPref('eqOn', on);
  if (on) ensureGraph();
  else if (hooked) applyGains(prefs().eqGains, false);
}
export function setGain(i, db) {
  const g = [...prefs().eqGains];
  g[i] = db;
  setPref('eqGains', g);
  if (hooked) applyGains(g, prefs().eqOn);
}

export function getAnalyser() { return hooked ? analyser : null; }
/** 节奏检测用的低平滑分析器（海面背景用） */
export function getBeatAnalyser() { return hooked ? beatAnalyser : null; }
export function resumeCtx() { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => { }); }

// ---------- 频谱绘制 ----------
export function drawSpectrum(canvas, accent, bars = 28) {
  const an = getAnalyser();
  if (!an) return false;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  // 画布不可见时没有尺寸可言：直接跳过，别把画布压成 1×1 再逐帧画
  if (!w || !h) return false;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = Math.max(1, w * dpr);
    canvas.height = Math.max(1, h * dpr);
  }
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  const n = bars;
  if (!freqBuf || freqBuf.length !== an.frequencyBinCount) freqBuf = new Uint8Array(an.frequencyBinCount);
  const data = freqBuf;
  an.getByteFrequencyData(data);
  const bw = canvas.width / n;
  g.fillStyle = accent;
  for (let i = 0; i < n; i++) {
    // 对数取样，低频占比过高时更均衡
    const idx = Math.floor(Math.pow(i / n, 1.6) * data.length * 0.9);
    const v = data[idx] / 255;
    if (v < 0.02) continue;                 // 没有能量就不画，避免留下一排小点像故障
    const bh = Math.max(2 * dpr, v * canvas.height * 0.92);
    g.globalAlpha = 0.35 + v * 0.65;
    const x = i * bw + bw * 0.18;
    const bwi = bw * 0.64;
    const r = Math.min(bwi / 2, 2 * dpr);
    g.beginPath();
    g.roundRect(x, canvas.height - bh, bwi, bh, [r, r, 0, 0]);
    g.fill();
  }
  g.globalAlpha = 1;
  return true;
}
