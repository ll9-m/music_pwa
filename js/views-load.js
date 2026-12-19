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

// IndexedDB 读取和歌曲、列表的更新是临界区。每次读取产生递增序号；完成时只提交最新结果。
// 失败回调必须走同一个“最新快照”判断，否则前面的延迟查询不能更新 DOM，也不能释放加载状态。
export function createLibraryLoader({ readTracks, readPlaylists, writeMissing, applyTracks, applyPlaylists }) {
  let generation = 0, loading = true;
  return {
    get loading() { return loading; },
    get generation() { return generation; },
    // 用户明确换源/清库前先作废旧读取；新源随后自己的 loadFromDB 再占新一代。
    invalidate() { generation++; loading = true; },
    async load() {
      const ticket = ++generation;
      loading = true;
      try {
        const list = await readTracks();
        if (ticket !== generation) return false;
        const merged = await applyTracks(list, ticket);
        const lists = await readPlaylists();
        if (ticket !== generation) return false;
        applyPlaylists(lists);
        if (merged.missing?.length && ticket === generation) {
          // 只在结果仍是最新快照时补齐缺失 ID；旧读取不能覆盖清库后的状态。
          if (ticket === generation) await writeMissing(merged.missing);
        }
        return { ok: true, ticket };
      } catch (e) {
        if (ticket === generation) loading = false;
        throw e;
      }
    },
    // 数据已提交且没有更晚的同代读取时，才允许解除 UI 的加载占位。
    settle(ticket) {
      if (ticket !== generation) return false;
      loading = false;
      return true;
    },
  };
}
