// IndexedDB → 曲库视图状态的纯数据合并，首屏和在途扫描都走同一条合并规则。
//
// 启动时允许扫描/清空与在途的整表读取并发。版本令牌让过期读取不能写回新状态：
// 清库或换源后，早先开始的大表读取若晚到，不应把已经清空的曲库又填回去。
import { trackIdOf } from './backup.js';

let libraryVersion = 0;
export function invalidateLibraryLoad() { libraryVersion++; }

/** 原地合并曲目，保留播放器/队列已经持有的对象引用。缺失 ID 由调用方批量回写。 */
export function mergeTracks(list, byRel) {
  const missing = [];
  const merged = new Map();
  for (const t of list) {
    if (!t.id) { t.id = trackIdOf(t); missing.push(t); }
    const old = byRel.get(t.rel);
    if (!old) { merged.set(t.rel, t); continue; }
    // 原地合并而不是整体替换：player / np 持有的是 byRel 里的对象引用，
    // 换一批新对象会让这些引用变陈旧 —— 播放计数、喜欢写进去也没人看得到
    const liked = !!(old.liked || t.liked);
    const likedAt = Math.max(old.likedAt || 0, t.likedAt || 0) || undefined;
    const playCount = Math.max(old.playCount || 0, t.playCount || 0);
    const lastPlayed = Math.max(old.lastPlayed || 0, t.lastPlayed || 0) || undefined;
    Object.assign(old, t, { liked, likedAt, playCount, lastPlayed });
    merged.set(t.rel, old);
  }
  byRel.clear();
  for (const [rel, t] of merged) byRel.set(rel, t);
  return { tracks: [...merged.values()], missing };
}
