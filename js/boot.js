// 独立引导脚本：先发起应用加载，再维护离线缓存，不等待任一缓存/更新请求。
import './main.js';
import { APP_CACHE } from './boot-sync.js';
window.__appCache = APP_CACHE;
// 先监听再 register：若新 worker 立即接管，通知页面刷新。
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (window.__updateReady) location.reload();
});

async function maintainCache() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
  await reg?.update().catch(() => {});
  if (navigator.onLine && 'caches' in window) {
    // 网络上清理可能被存储锁拖住；只清理旧缓存，不能挡住页面和应用模块。
    try {
      const keys = await caches.keys();
      await Promise.all(keys
        .filter(k => k.startsWith('local-music-pwa-') && k !== APP_CACHE)
        .map(k => caches.delete(k)));
    } catch (e) { console.warn('清理旧缓存失败', e); }
  }
}
maintainCache().catch(e => console.warn('后台维护离线缓存失败', e));
