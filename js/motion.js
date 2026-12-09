// 视图转场与列表入场动效
//
// 所有规则都在 css/motion.css 里，并且整体挂在 html.motion-on 下：
// 脚本没跑起来、或用户开了「减少动态效果」时，界面上不会有任何动效，也不会把内容藏起来。
// 这里只负责两件事：导航位置变了才播转场、给列表行写入场序号（--i）。
const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const ROW_SELECTOR = '.trow, .arow, .acard, .plcard';
const MAX_STAGGER = 14;   // 序号封顶：长列表不能拖成慢动作
const ENTER_MS = 900;     // 转场窗口：视图淡入 + 行错峰的总时长

let on = false;
let timer = 0;

export function init() {
  const apply = () => {
    on = !reduced.matches;
    root.classList.toggle('motion-on', on);
    if (!on) root.classList.remove('mv-in');
  };
  apply();
  reduced.addEventListener('change', apply);
}

/**
 * 导航位置变了才播转场。
 * 同一视图内的重渲染（搜索、多选、批量操作、重新扫描）不该再动一次，否则打字时整页一直闪。
 */
export function viewEnter(el, changed) {
  if (!on || !changed || !el) return;
  el.classList.remove('mv-in');
  void el.offsetWidth;   // 强制重排：同一个元素上才能重播动画
  el.classList.add('mv-in');
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove('mv-in'), ENTER_MS);
  staggerRows(el);
}

/** 给还没编号的行补上入场序号，已编号的跳过（分块加载进来的新行从 0 重新排） */
export function staggerRows(el) {
  if (!on || !el) return;
  let i = 0;
  for (const row of el.querySelectorAll(ROW_SELECTOR)) {
    if (row.style.getPropertyValue('--i') !== '') continue;
    row.style.setProperty('--i', String(Math.min(i, MAX_STAGGER)));
    i++;
  }
}
