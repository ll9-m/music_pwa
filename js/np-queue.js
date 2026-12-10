// 队列抽屉：当前队列的窗口化渲染、点选跳转、拖拽排序、移除
//
// 独立成模块的原因：它只跟 player 的队列打交道，和播放条、全屏页没有耦合，
// 放在 np.js 里会让「抽屉」和「全屏播放器」挤在同一个文件。
import { prefs, setPref } from './prefs.js';
import { icon, esc, toast } from './ui.js';
import * as player from './player.js';
import * as views from './views.js';
import { els } from './np-shared.js';

// 队列面板最多渲染的行数（避免上千首时一次性建 DOM）
const QUEUE_WINDOW = 120;

let queueOpen = false;

export function buildQueue() {
  const q = document.createElement('div');
  q.className = 'queue-drawer';
  q.id = 'queueDrawer';
  q.innerHTML = `
    <div class="q-head">
      <b>播放队列 <span id="qCount"></span></b>
      <button class="icon-btn small q-dj ${prefs().autoDJ ? 'active' : ''}" aria-label="播完自动接歌" title="播完自动接歌">${icon('infinity')}</button>
      <button class="icon-btn small q-clear" aria-label="清空待播" title="清空待播">${icon('trash')}</button>
      <button class="icon-btn small q-close" aria-label="关闭">${icon('x')}</button>
    </div>
    <div class="q-list"></div>`;
  document.body.appendChild(q);
  els.queue = q;
  q.querySelector('.q-close').addEventListener('click', () => toggleQueue(false));
  q.querySelector('.q-clear').addEventListener('click', () => { player.clearUpcoming(); toast('已清空待播'); });
  q.querySelector('.q-dj').addEventListener('click', (e) => {
    const on = !prefs().autoDJ;
    setPref('autoDJ', on);
    e.currentTarget.classList.toggle('active', on);
    toast(on ? '队列播完自动接歌：开' : '队列播完自动接歌：关');
  });
}

// 只渲染当前位置附近的窗口，避免长队列（随机播放全部）把内存与 DOM 撑爆
export function updateQueue() {
  if (!els.queue) return;
  if (!queueOpen) return;
  const q = player.getQueue();
  const pos = player.getPos();
  els.queue.querySelector('#qCount').textContent = `${q.length ? pos + 1 : 0} / ${q.length}`;
  const list = els.queue.querySelector('.q-list');
  list.replaceChildren();

  const start = Math.max(0, Math.min(pos - 10, Math.max(0, q.length - QUEUE_WINDOW)));
  const end = Math.min(q.length, start + QUEUE_WINDOW);
  const frag = document.createDocumentFragment();
  for (let i = start; i < end; i++) {
    frag.appendChild(queueRow(q[i], i, pos));
  }
  if (end < q.length) {
    const more = document.createElement('div');
    more.className = 'q-skipped';
    more.textContent = `… 还有 ${q.length - end} 首未显示`;
    frag.appendChild(more);
  }
  list.appendChild(frag);
  const cur = list.querySelector('.q-now');
  if (cur) {
    // 不用 scrollIntoView：它会连带滚动所有可滚动祖先（主页面也一起跳）
    list.scrollTop = Math.max(0, cur.offsetTop - (list.clientHeight - cur.offsetHeight) / 2);
  }
}

function queueRow(rel, i, pos) {
  const t = views.trackByRel(rel);
  const row = document.createElement('div');
  if (i === pos) {
    row.className = 'q-now';
    row.innerHTML = `<span class="eq-anim"><i></i><i></i><i></i></span>
      <div class="main" style="flex:1;min-width:0"><div class="t1">${esc(t ? t.title || t.name : rel)}</div><div class="t2" style="font-size:11.5px;color:var(--text3)">${esc(t ? t.artist || '' : '')} · 正在播放</div></div>`;
    return row;
  }
  row.className = 'q-row';
  row.draggable = true;
  row.innerHTML = `<span class="idx">${i + 1}</span>
    <div class="main"><div class="t1">${esc(t ? t.title || t.name : rel)}</div><div class="t2">${esc(t ? t.artist || '' : '')}</div></div>
    <span class="q-grab">${icon('grab')}</span>
    <button class="icon-btn small q-rm" aria-label="移除">${icon('x')}</button>`;
  row.addEventListener('click', (e) => {
    if (e.target.closest('.q-rm')) { player.removeFromQueue(i); return; }
    player.jumpTo(i);
  });
  row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(i)); row.classList.add('dragging'); });
  row.addEventListener('dragend', () => { row.classList.remove('dragging'); });
  row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drag-over'); });
  row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    row.classList.remove('drag-over');
    const from = Number(e.dataTransfer.getData('text/plain'));
    if (!isNaN(from)) player.moveInQueue(from, i);
  });
  return row;
}

export function toggleQueue(force) {
  queueOpen = force != null ? force : !queueOpen;
  els.queue.classList.toggle('open', queueOpen);
  if (queueOpen) updateQueue();
}

export function isQueueOpen() { return queueOpen; }
