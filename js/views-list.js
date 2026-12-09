// 分块列表：长列表只渲染看得见的那一段，滚到哨兵再补下一批
//
// 独立成模块的原因：歌曲 / 专辑 / 歌手 / 文件夹 / 播放列表 / 统计 六个页面都用它，
// 句柄的生命周期（切换视图时要全部销毁）也在这里统一管，调用方不用各自维护数组。
import * as motion from './motion.js';

const handles = [];

export function makeChunkList(container, renderRow, size = 60) {
  const sentinel = document.createElement('div');
  sentinel.className = 'chunk-sentinel';
  let items = [], n = 0;
  const io = new IntersectionObserver((es) => {
    if (es[0].isIntersecting) loadMore();
  }, { rootMargin: '600px' });
  function loadMore() {
    if (n >= items.length) return;
    const end = Math.min(items.length, n + size);
    const f = document.createDocumentFragment();
    for (; n < end; n++) f.appendChild(renderRow(items[n], n));
    container.insertBefore(f, sentinel);
    motion.staggerRows(container);
  }
  container.appendChild(sentinel);
  io.observe(sentinel);
  const handle = {
    reset(list) {
      container.querySelectorAll('.trow, .arow, .acard').forEach(x => x.remove());
      items = list; n = 0;
      if (!container.contains(sentinel)) container.appendChild(sentinel);
      loadMore();
    },
    destroy() {
      io.disconnect();
      items = []; n = 0;
    },
  };
  handles.push(handle);
  return handle;
}

/** 切换视图时销毁上一视图的全部观察器（IO 持强引用，不清会泄漏） */
export function destroyChunkLists() {
  for (const h of handles) h.destroy();
  handles.length = 0;
}
