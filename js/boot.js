// 独立引导脚本：先发起应用加载，再维护离线缓存，不等待任一缓存/更新请求。
import './main.js';
import { APP_CACHE } from './boot-sync.js';
window.__appCache = APP_CACHE;
// 先监听再 register：若新 worker 立即接管，通知页面刷新。
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (window.__updateReady) location.reload();
});

// 首屏兜底：无论模块加载卡在哪一步，都不能一直空白。
// 12 秒还没出现可交互界面就显示提示和「重新加载」，同时给一次自动恢复机会。
const bootWatchdog = setTimeout(() => {
  if (window.__appReady) return;
  const box = document.getElementById('bootHint');
  if (!box) return;
  box.hidden = false;
  box.textContent = '加载时间较长，请检查网络后重试。';
}, 12000);
addEventListener('pagehide', () => clearTimeout(bootWatchdog));

async function maintainCache() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
  await reg?.update().catch(() => {});
  // 页面侧不再删除缓存：当前页面可能仍由旧 worker 从旧缓存供资源，删掉就等于中断自己。
  // 旧缓存统一由新 worker 的 activate 在无人占用时清理。
  await recoverStaleShell(reg);
}

/**
 * 恢复“旧外壳 + 新文件”的混合状态：
 * 当前 HTML 的版本不在缓存里、但存在别的本应用缓存，说明页面已经过期。
 * 这时请求一次更新并让等待中的 worker 立刻接管，controllerchange 会刷新到新外壳。
 * 用 sessionStorage 防止在更新无法完成时反复刷新。
 */
async function recoverStaleShell(reg) {
  if (!reg || !('caches' in window)) return;
  const KEY = 'music-pwa-stale-recover';
  try {
    const keys = await caches.keys();
    const mine = keys.filter(k => k.startsWith('local-music-pwa-'));
    if (!mine.length || mine.includes(APP_CACHE)) return;
    if (sessionStorage.getItem(KEY)) return;
    sessionStorage.setItem(KEY, '1');
    const box = document.getElementById('bootHint');
    if (box) { box.hidden = false; box.textContent = '正在切换到新版本…'; }
    window.__updateReady = true;
    setTimeout(() => { window.__updateReady = false; }, 30000);
    await reg.update().catch(() => {});
    if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  } catch (e) { console.warn('检查缓存版本失败', e); }
}
maintainCache().catch(e => console.warn('后台维护离线缓存失败', e));
