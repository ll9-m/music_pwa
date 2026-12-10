// 海面高度场的数学部分：三维单纯形噪声 + 四种高度函数（随时间缓慢轮换）
//
// 纯函数、零依赖、零 DOM：每帧要算几万次，所以单独成模块，
// 以后换噪声算法或加新高度函数只动这里。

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

export const MODES = [
  { zh: '噪声场', dur: 26000 },
  { zh: '涟漪', dur: 20000 },
  { zh: '山脊', dur: 22000 },
  { zh: '叠加波', dur: 20000 },
];

export function heightField(mode, x, z, t) {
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
