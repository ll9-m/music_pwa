// 播放条 / 全屏「正在播放」/ 队列抽屉共用的 DOM 引用与滑块绑定
//
// 这三块在 np.js 里原本共享同一份 els / R 缓存和同一套滑块绑定，
// 拆开后放在这里，谁要读写都从这里拿，不需要互相 import。
import { paintRange } from './ui.js';
import * as player from './player.js';

export const els = {};   // 容器元素（bar / np / queue）
export const R = {};     // 缓存的 DOM 引用（避免每帧 querySelector）

// 正在拖动的进度条：每条滑块独立跟踪。
// 以前是一个共享标志且只在 change 里复位 —— 指针在元素外松开或被取消时
// 标志会永远为 true，进度条与时间显示就再也不动了。
export const seekDragging = new WeakSet();

export function bindSeek(input) {
  const end = () => seekDragging.delete(input);
  input.addEventListener('input', () => { seekDragging.add(input); paintRange(input); });
  input.addEventListener('change', () => {
    player.seek((Number(input.value) / 1000) * player.duration());
    end();
  });
  input.addEventListener('pointerdown', () => { seekDragging.add(input); });
  input.addEventListener('pointerup', end);
  input.addEventListener('pointercancel', end);
  input.addEventListener('blur', end);
}

export function bindVol(input) {
  input.addEventListener('input', () => { player.setVolume(Number(input.value) / 100); paintRange(input); });
}
