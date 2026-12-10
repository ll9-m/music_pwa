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
  wallpaperSwitch: 'video-end', // video-end（视频播完再换） | timer（到点就换）
  wallpaperFit: 'blur',      // blur（不放大+模糊填充） | contain（完整显示） | cover（铺满裁切）
};

let _prefs = { ...DEFAULTS };

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) _prefs = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { /* 损坏则重置 */ }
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
