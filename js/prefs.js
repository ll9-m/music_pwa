// 用户偏好（localStorage），含默认值与迁移
const KEY = 'music-pwa-prefs';

export const DEFAULTS = {
  theme: 'light',            // light | dark | glass
  tintOn: true,              // 播放时用封面主色给界面染色
  ambientLowPower: false,    // 海面省电模式：最低画质 + DPR 1 + 30fps
  sortKey: 'title',          // title | artist | album | addedAt | playCount | lastPlayed | duration
  sortDir: 'asc',
  lyricsOn: true,
  visualizerOn: true,
  barSpectrumOn: true,       // 播放条底边的实时频谱
  eqOn: false,
  eqGains: [0, 0, 0, 0, 0],  // dB, 频段 [60, 230, 910, 3600, 14000]
  volume: 0.9,
  muted: false,
  restoreOn: true,
  scanAtBoot: true,
  scanOnFocus: true,     // 切回标签页时自动增量扫描
  autoDJ: false,         // 队列播完自动接歌
  shuffleOn: false,
  wallpaperOn: false,        // 用壁纸文件夹里的图片当液态玻璃主题的背景
  wallpaperMode: 'sequence', // sequence | shuffle
  wallpaperInterval: 30,     // 秒（图片停留时长；定时切换模式下所有壁纸都按它算）
  wallpaperSwitch: 'timer',  // timer（到点就换；视频短于间隔会循环播到点） | video-end（视频播完再换）
  wallpaperPlaylist: [],    // 壁纸播放列表（条目标识数组，按此顺序轮播；空 = 全部）
  wallpaperWebOn: true,        // 把壁纸文件夹里的 .html 当网页壁纸播放（脚本跑在本应用同源里）
  wallpaperFit: 'blur',      // blur（不放大+模糊填充） | contain（完整显示） | cover（铺满裁切）
};

// 偏好结构版本：只在迁移时用，不写进 DEFAULTS（避免备份里带一个会过期的值）
const SCHEMA = 2;

let _prefs = { ...DEFAULTS };

export function loadPrefs() {
  let stored = {};
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) stored = JSON.parse(raw) || {};
  } catch { /* 损坏则重置 */ }
  _prefs = { ...DEFAULTS, ...stored };
  // v1 → v2：旧默认是「视频播完就切」，短视频会冻在最后一帧；
  // 改成「定时切换」，短视频循环播到点再换（用户显式选的 timer 不受影响）
  let migrated = false;
  if ((Number(stored.schema) || 1) < SCHEMA) {
    if (_prefs.wallpaperSwitch === 'video-end') _prefs.wallpaperSwitch = 'timer';
    migrated = true;
  }
  _prefs.schema = SCHEMA;
  // 迁移结果必须落盘：否则每次启动都会把用户后来手动选的「播完再换」再改回定时
  if (migrated) {
    try { localStorage.setItem(KEY, JSON.stringify(_prefs)); } catch { /* 存储满时忽略 */ }
  }
  if (!Array.isArray(_prefs.eqGains) || _prefs.eqGains.length !== 5) _prefs.eqGains = [...DEFAULTS.eqGains];
  return _prefs;
}

export function prefs() { return _prefs; }

export function setPref(key, val) {
  _prefs[key] = val;
  try { localStorage.setItem(KEY, JSON.stringify(_prefs)); } catch { /* 存储满时忽略 */ }
  return _prefs;
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const colors = { light: '#f7f6f3', dark: '#101214', glass: '#030806' };
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = colors[theme] || colors.light;
}
