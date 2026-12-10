// 海面配色：高度色带、天空与海面渐变、星尘与地平线光晕，以及封面主色混色
//
// 独立成模块的原因：配色规则与「怎么画」是两件事。
// 这里只产出颜色字符串与混色过渡状态，绘制在 ambient.js。
// 导出的是读绑定（rebuildStyles 在本模块内重写），导入方只读。

export const BAND_RGB = [
  [12, 66, 54],
  [26, 122, 100],
  [66, 214, 166],
  [196, 246, 255],
];
export const FOG_STEPS = [1, 0.44, 0.17];
export const BAND_COUNT = BAND_RGB.length;
export const FOG_COUNT = FOG_STEPS.length;

export let STYLE_CRISP = [];
export let STYLE_HALO = [];

export let SKY_STOPS = [];
export let SEA_STOPS = [];
export let BODY_STROKE = 'rgba(2, 11, 9, .6)';
export let GLOW_RGB = [];
export let DUST_RGB = [160, 240, 220];

// 封面主色混色：各图层按不同比例往主色靠，保留「深谷暗、浪尖亮」的层次
const BASE_SKY_RGB = [[3, 8, 6], [4, 18, 15], [5, 25, 20], [2, 10, 8]];
const BASE_SEA_RGB = [[4, 18, 15], [4, 22, 18], [2, 12, 10], [1, 6, 5]];
const BASE_GLOW_RGB = [[70, 230, 176], [46, 150, 170]];
const BASE_DUST_RGB = [160, 240, 220];
const BAND_MIX = [0.34, 0.55, 0.82, 0.46];
const SKY_MIX = 0.2;
const SEA_MIX = 0.18;
const GLOW_MIX = 0.85;
const DUST_MIX = 0.7;

let tintCur = { rgb: [66, 214, 166], k: 0 };   // k=0 即主题默认配色
let tintFrom = null;
let tintTo = null;
let tintT = 1;
let tintStep = 0;

const mixRgb = (base, w) => {
  const k = tintCur.k * w;
  return [
    Math.round(base[0] + (tintCur.rgb[0] - base[0]) * k),
    Math.round(base[1] + (tintCur.rgb[1] - base[1]) * k),
    Math.round(base[2] + (tintCur.rgb[2] - base[2]) * k),
  ];
};

const css = (rgb, a) => (a === undefined
  ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
  : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);

function rebuildStyles() {
  SKY_STOPS = BASE_SKY_RGB.map(c => css(mixRgb(c, SKY_MIX)));
  SEA_STOPS = [
    css(mixRgb(BASE_SEA_RGB[0], SEA_MIX), 0),
    css(mixRgb(BASE_SEA_RGB[1], SEA_MIX), 0.55),
    css(mixRgb(BASE_SEA_RGB[2], SEA_MIX), 0.8),
    css(mixRgb(BASE_SEA_RGB[3], SEA_MIX), 0.92),
  ];
  BODY_STROKE = css([2, 11, 9], 0.6);
  GLOW_RGB = BASE_GLOW_RGB.map(c => mixRgb(c, GLOW_MIX));
  DUST_RGB = mixRgb(BASE_DUST_RGB, DUST_MIX);

  STYLE_CRISP = [];
  STYLE_HALO = [];
  for (let b = 0; b < BAND_COUNT; b++) {
    const [r, g, bl] = mixRgb(BAND_RGB[b], BAND_MIX[b]);
    for (let f = 0; f < FOG_COUNT; f++) {
      const k = FOG_STEPS[f];
      STYLE_CRISP.push(`rgba(${r},${g},${bl},${(0.8 * k).toFixed(3)})`);
      STYLE_HALO.push(`rgba(${r},${g},${bl},${(0.22 * k).toFixed(3)})`);
    }
  }
}
rebuildStyles();

/** 设置混色目标；目标没变返回 false（调用方据此决定要不要立刻到位） */
export function startTint(rgb) {
  const to = rgb ? { rgb: [...rgb], k: 1 } : { rgb: [...tintCur.rgb], k: 0 };
  if (tintTo && tintTo.k === to.k && tintTo.rgb.every((v, i) => v === to.rgb[i])) return false;
  tintFrom = { rgb: [...tintCur.rgb], k: tintCur.k };
  tintTo = to;
  tintT = 0;
  tintStep = 0;
  return true;
}

/**
 * 推进混色过渡（约 1.4s）。
 * @returns {boolean} 静态天空是否需要重画 —— 它是整屏重画，过渡期间每三帧一次足够，最后一帧必须落到终值
 */
export function advanceTint(dt) {
  if (tintT >= 1 || !tintTo) return false;
  tintT = Math.min(1, tintT + dt / 1.4);
  const e = tintT * tintT * (3 - 2 * tintT);
  tintCur = {
    rgb: tintFrom.rgb.map((v, i) => v + (tintTo.rgb[i] - v) * e),
    k: tintFrom.k + (tintTo.k - tintFrom.k) * e,
  };
  rebuildStyles();
  return tintT >= 1 || (tintStep++ % 3) === 0;
}

export function tintInfo() {
  return { k: Math.round(tintCur.k * 100) / 100, rgb: tintCur.rgb.map(Math.round) };
}
