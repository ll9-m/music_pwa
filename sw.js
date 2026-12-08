// Service Worker：预缓存应用外壳，离线可用（音乐文件本身通过 File System Access 读取，不走网络）
// 缓存版本号：改动任何被缓存的资源后必须 +1，否则用户会继续用旧缓存
// 版本历史（只留最近几条，完整记录见 git log）：
//   v29 封面氛围染色：播放时用封面主色给界面与海面配色染色
//   v28 壁纸播放：切换方式（播完/定时）与填充方式（不放大/完整/铺满）
//   v27 壁纸背景：液态玻璃主题可改用本地壁纸文件夹的图片/视频当背景
//   v26 质量整改：元数据解析修正、扫描授权超时、状态一致性、渲染性能与代码精简
const CACHE = 'local-music-pwa-v29';
const PREFIX = 'local-music-pwa-';   // 只清理本应用的缓存：同域可能还有别的站点
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/main.js',
  './js/ambient.js',
  './js/backup.js',
  './js/db.js',
  './js/prefs.js',
  './js/ui.js',
  './js/util.js',
  './js/metadata.js',
  './js/scanner.js',
  './js/art.js',
  './js/player.js',
  './js/eq.js',
  './js/lyrics.js',
  './js/views.js',
  './js/np.js',
  './js/wallpaper.js',
  './js/wallpaper-lib.js',
  './js/tint.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then(async (c) => {
        try {
          await c.addAll(ASSETS);
        } catch {
          // 单个资源 404 不应让整个安装失败；逐个补齐后仍可正常接管
          await Promise.all(ASSETS.map((url) => c.add(url).catch(() => {})));
        }
        // 关键资源几乎一个都没缓存上时必须让安装失败：
        // 空缓存接管后，离线打开就是白屏（比安装失败严重得多）
        const keys = await c.keys();
        const hit = ASSETS.filter((u) => {
          const tail = u.replace('./', '');
          return keys.some((k) => k.url.endsWith(tail));
        }).length;
        if (hit < Math.ceil(ASSETS.length / 2)) throw new Error('资源缓存失败：' + hit + '/' + ASSETS.length);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // 只删本应用的旧版本缓存：GitHub Pages 等同域站点可能还有别的应用缓存，
      // 之前「删掉同源下所有缓存」会误伤别人的站点
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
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
  // 静态资源：先给缓存、后台再更新（stale-while-revalidate）。
  // 网络优先会让每次启动都要等网络往返；离线时更是先失败再回落缓存，首屏明显变慢。
  // 注意：缓存的旧版本会在下一次加载被后台更新覆盖，SW 安装时也会把最新资源写进缓存。
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          // 用 waitUntil 保住这次写入：否则 SW 在 put 完成前被终止，缓存就白更新了
          e.waitUntil(cache.put(req, copy));
        }
        return res;
      }).catch(() => null);
      if (cached) { e.waitUntil(network); return cached; }
      const res = await network;
      return res || new Response('离线且没有缓存', { status: 504, statusText: 'Offline' });
    })
  );
});
