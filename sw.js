// Service Worker：预缓存应用外壳，离线可用（音乐文件本身通过 File System Access 读取，不走网络）
// 缓存版本号：改动任何被缓存的资源后必须 +1，否则用户会继续用旧缓存
// （v2 用在了首次引入 lyrics.js 时，v3 是番剧库，v4 是移除番剧库，v5 是自适应布局修复，
// v6 是扫描/播放/视图的多项修复与优化，v7 是多文件夹/统计/文件夹视图/备份等新功能，
// v8 是多选添加歌曲，v9 是启动重连体验与检查更新修复，v10/v11 是正在播放页布局改版，
// v12 是修复旧缓存导致线上首屏空白：静态资源改为网络优先，单个资源失败不再让安装整体失败，
// v13 是修复失效文件夹句柄的 queryPermission 挂起导致启动卡死，
// v14 是手机端布局判定与多文件选择修复，
// v15 是安卓 PWA 独立窗口文件选择器修复（不再用 display:none / webkitdirectory），
// v16 是安卓分多次选文件时自动累加，不再互相覆盖，
// v17 引入跨设备统一备份 schema v2 与稳定 trackId，
// v18 加入 Capacitor 原生桥接与 SAF 目录选择器脚手架，
// v19 SAF 支持递归列文件与读取文件，原生环境直接导入目录歌曲）。
const CACHE = 'local-music-pwa-v19';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/main.js',
  './js/layout.js',
  './js/native.js',
  './js/backup.js',
  './js/db.js',
  './js/prefs.js',
  './js/ui.js',
  './js/metadata.js',
  './js/scanner.js',
  './js/art.js',
  './js/player.js',
  './js/eq.js',
  './js/lyrics.js',
  './js/views.js',
  './js/np.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS).catch(async () => {
        // 单个资源 404 不应让整个安装失败；逐个补齐后仍可正常接管
        await Promise.all(ASSETS.map((url) => c.add(url).catch(() => {})));
      }))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  // 导航请求：网络优先，失败回退缓存（保证更新及时 + 离线可用）
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }
  // 静态资源：网络优先，离线回退缓存。
  // 缓存优先会让已删除模块（如 bili.js）的旧引用一直生效，进而卡死整个模块图。
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
