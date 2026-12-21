// Service Worker：预缓存应用外壳，离线可用（音乐文件本身通过 File System Access 读取，不走网络）
// 缓存版本号：改动任何被缓存的资源后必须 +1，否则用户会继续用旧缓存
// 版本历史（只留最近几条，完整记录见 git log）：
//   v64 修复空队列「下一首播放」后按播放键无反应；应用版本号显示 1.5.4
//   v63 设置页导入 / 导出图标对调；应用版本号显示 1.5.3
//   v62 壁纸与海面的交接不再读未导出的 ambient.enabled；应用版本号显示 1.5.2
//   v61 修复启动并发读覆盖、壁纸恢复；应用版本号显示 1.5.1
//   v60 启动白屏：导航命中缓存立即渲染，弱网后台更新；首屏不再等待曲库与装饰初始化
//   v59 壁纸播放列表（自定义顺序 / 加入移出）
//   v58 「检查更新」改为比对版本号；sw.js 自身不再进缓存
//   v57 壁纸选择器改为弹窗，播放条/大屏页都能打开
//   v56 壁纸选择器：视频预览帧 + 格子放大
//   v55 文件夹页根层级只列文件夹
//   v54 播放条加「切换壁纸」按钮
//   v53 无障碍：控件可访问名称 + 辅助文字对比度
//   v52 npm run smoke：浏览器检查一条命令跑完
//   v51 全局搜索补文件夹分区
//   v50 点行不再抢焦点（↑↓ 保持调音量）
//   v49 列表键盘导航 + 播放列表详情拖拽排序
//   v48 文件夹页搜索框
//   v47 全局搜索页
//   v46 壁纸选择器改用 160px 缩略图
//   v45 视图查询层与壁纸挑选的单测
//   v44 选择器：视频 / 网页条目不再渲染成破图
//   v43 搜索结果高亮
//   v42 网页壁纸显式开关
//   v41 壁纸选择器：缩略图列表直接跳到某一张
//   v40 壁纸：普通文件夹里的 图片 / 视频 / 网页 都能当壁纸
//   v39 壁纸：定时模式下短视频循环到点再换 + 手动上一张/下一张
//   v38 海面的噪声与配色拆成独立模块
//   v37 样式表按 基础/布局/视图/播放器/浮层/响应式 拆成六个文件
//   v36 播放条 / 队列抽屉 / 全屏页拆成独立模块
//   v35 视图层拆成外壳 / 状态 / 列表 / 页面四个模块
//   v34 搜索/排序/聚合与分块列表拆成独立模块
//   v33 设置页拆成独立模块 js/views-settings.js
//   v32 播放条频谱（css/pb-spectrum.css + js/pb-spectrum.js）
//   v31 动效模块：视图转场 / 列表错峰入场 / 卡片悬停（css/motion.css + js/motion.js）
//   v30 壁纸：跳过场景类壁纸，web 类（本地 HTML）由 SW 按路径回读本地文件
//   v29 封面氛围染色：播放时用封面主色给界面与海面配色染色
//   v28 壁纸播放：切换方式（播完/定时）与填充方式（不放大/完整/铺满）
//   v27 壁纸背景：液态玻璃主题可改用本地壁纸文件夹的图片/视频当背景
//   v26 质量整改：元数据解析修正、扫描授权超时、状态一致性、渲染性能与代码精简
const CACHE = 'local-music-pwa-v64';
const PREFIX = 'local-music-pwa-';   // 只清理本应用的缓存：同域可能还有别的站点
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/base.css',
  './css/layout.css',
  './css/views.css',
  './css/player.css',
  './css/overlays.css',
  './css/responsive.css',
  './css/motion.css',
  './css/pb-spectrum.css',
  './js/main.js',
  './js/ambient.js',
  './js/ambient-noise.js',
  './js/ambient-style.js',
  './js/backup.js',
  './js/boot-sync.js',
  './js/boot.js',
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
  './js/views-load.js',
  './js/np.js',
  './js/np-shared.js',
  './js/np-queue.js',
  './js/playbar.js',
  './js/wallpaper.js',
  './js/wallpaper-lib.js',
  './js/wallpaper-picker.js',
  './js/tint.js',
  './js/motion.js',
  './js/pb-spectrum.js',
  './js/views-settings.js',
  './js/views-query.js',
  './js/views-list.js',
  './js/views-state.js',
  './js/views-pages.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
];

// 页面发现新旧版本不一致时，可以让还在等待的 worker 立刻接管
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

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

/* ---------------- web 壁纸资源路由 ----------------
   壁纸引擎的 web 类壁纸是一个自带 JS/贴图的本地 HTML 目录。iframe 需要一个真实 URL 才能
   正确解析相对路径，所以这里把 `__wp/<相对路径>` 映射回壁纸目录句柄里的文件。
   文件只在本机读取，不进应用缓存；句柄存在与音乐共用的 handles 表里（key=wallpaperDir）。 */
const WP_PREFIX = new URL('__wp/', self.registration.scope).pathname;
const WP_DB = 'local-music-pwa';
const WP_HANDLE_KEY = 'wallpaperDir';
// 壁纸是第三方 JS，跑在本应用同源的 iframe 里：能读到本应用的本地存储，
// 所以用 CSP 掐掉它的外发通道——只允许同源与 blob:/data:，它没法把数据传出去。
const WP_CSP = "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; "
  + "style-src 'self' 'unsafe-inline' blob: data:; img-src 'self' blob: data:; media-src 'self' blob: data:; "
  + "font-src 'self' blob: data:; connect-src 'self' blob: data:; frame-src 'self' blob: data:;";
const WP_MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', webm: 'video/webm', m4v: 'video/mp4', mov: 'video/quicktime', ogv: 'video/ogg',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  txt: 'text/plain; charset=utf-8',
};

function wpRoot() {
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(WP_DB); } catch { resolve(null); return; }
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('handles')) { db.close(); resolve(null); return; }
      let q;
      try {
        q = db.transaction('handles', 'readonly').objectStore('handles').get(WP_HANDLE_KEY);
      } catch { db.close(); resolve(null); return; }
      q.onsuccess = () => { const rec = q.result; db.close(); resolve((rec && rec.handle) || null); };
      q.onerror = () => { db.close(); resolve(null); };
    };
  });
}

async function wpFile(root, rel) {
  const parts = rel.split('/').filter(Boolean);
  // 路径来自 URL：必须挡住 . 与 ..，否则能读到壁纸目录之外
  if (!parts.length || parts.some((p) => p === '.' || p === '..')) return null;
  let dir = root;
  for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
  return (await dir.getFileHandle(parts[parts.length - 1])).getFile();
}

async function wpServe(request, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname.slice(WP_PREFIX.length)); }
  catch { return new Response('bad path', { status: 400 }); }
  try {
    const root = await wpRoot();
    if (!root) return new Response('未选择壁纸文件夹', { status: 404 });
    const file = await wpFile(root, rel);
    if (!file) return new Response('not found', { status: 404 });
    const ext = (rel.split('.').pop() || '').toLowerCase();
    const headers = {
      'Content-Type': WP_MIME[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': WP_CSP,
    };
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
      if (start <= end && start < file.size) {
        headers['Content-Range'] = `bytes ${start}-${end}/${file.size}`;
        headers['Content-Length'] = String(end - start + 1);
        return new Response(file.slice(start, end + 1), { status: 206, headers });
      }
    }
    headers['Content-Length'] = String(file.size);
    return new Response(file, { status: 200, headers });
  } catch (e) {
    return new Response('wallpaper error: ' + ((e && e.message) || e), { status: 404 });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  // web 壁纸：走本地文件，不进应用缓存
  if (new URL(req.url).pathname.startsWith(WP_PREFIX)) {
    e.respondWith(wpServe(req, new URL(req.url)));
    return;
  }
  // sw.js 自身绝不能进缓存：页面的「检查更新」要读它的版本号，
  // 一旦走了 stale-while-revalidate，读到的永远是旧版本，就永远报「已是最新」
  if (new URL(req.url).pathname.endsWith('/sw.js')) return;
  // 只响应本应用页面导航。后台刷新导航，先给已安装的缓存，不让断网等待拖住首屏。
  // 不向前端 SW 发导航请求，也不缓存带查询参数/其他页的响应，避免拿错外壳。
  if (req.mode === 'navigate') {
    const url = new URL(req.url);
    if (url.origin !== self.location.origin || !url.pathname.startsWith(self.registration.scope)
      || url.pathname !== self.registration.scope && url.pathname !== self.registration.scope + 'index.html'
      || req.headers.get('range')) return;
    const key = new URL('./index.html', self.registration.scope).href;
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(key);
        const network = fetch(req, { cache: 'no-store' }).then(async (res) => {
          if (!res.ok || res.type === 'opaque') return res;
          if (res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/html') return res;
          const html = await res.clone().text();
          // 托管页的 404 也常返回 HTML 与 200；不能拿它替换可用的外壳。
          if (!/<html[\s>]/i.test(html)) return res;
          await cache.put(key, new Response(html, {
            status: 200, statusText: res.statusText, headers: res.headers,
          }));
          return res;
        }).catch(() => null);
        // 有缓存时，网络结果不依赖当前导航的生命周期；若网络断掉或迟迟不响应，也不白白耗掉离线时间。
        if (cached) { e.waitUntil(network); return cached; }
        const fresh = await network;
        return fresh || new Response('<!doctype html><meta charset="utf-8"><title>本地音乐</title><p>当前离线，页面缓存尚不可用。请联网后重试。</p>', { status: 504, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      })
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
