// 布局判定：只按窗口宽度，不读 UA。
// CSS 用同一断点（760px）切换侧栏/底部标签栏，这里让 JS 行为与视觉保持一致。
export const MOBILE_MAX = 760;

const mq = typeof window.matchMedia === 'function'
  ? window.matchMedia(`(max-width: ${MOBILE_MAX}px)`)
  : null;

export function isMobile() {
  return mq ? mq.matches : window.innerWidth <= MOBILE_MAX;
}

/** 是否已“添加到主屏幕 / 安装应用”运行。安卓 PWA 独立窗口里没有 FSA 目录选择器。 */
export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

/** 在 html 上写 data-layout，并在断点变化时通知调用方。 */
export function initLayout(onChange) {
  const apply = () => {
    document.documentElement.dataset.layout = isMobile() ? 'mobile' : 'desktop';
    onChange?.(isMobile());
  };
  apply();
  if (mq?.addEventListener) mq.addEventListener('change', apply);
  else if (mq?.addListener) mq.addListener(apply);
  else window.addEventListener('resize', apply);
  return apply;
}
