// 搜索 / 排序 / 专辑聚合：给各列表页共用的纯函数与搜索框挂载
//
// 独立成模块的原因：这三个列表页的搜索、排序、聚合规则会一起变，
// 放在 views.js 里等于把「数据处理」和「DOM 渲染」混在一个文件。
// 这里不持有任何视图状态：搜索关键词存在调用方传进来的 nav 上，
// 焦点标记是本模块自己的（只有搜索框需要它）。
import { prefs } from './prefs.js';
import { icon, esc, debounce, collator } from './ui.js';

export function norm(s) { return (s || '').toLowerCase(); }

// 检索索引：每首曲目只做一次小写化，搜索时只做 includes
let searchIndex = new Map();

export function buildSearchIndex(tracks) {
  searchIndex = new Map();
  for (const t of tracks) {
    searchIndex.set(t.rel, `${t.title || ''}\n${t.artist || ''}\n${t.album || ''}`.toLowerCase());
  }
}

export function matchSearch(t, q) {
  if (!q) return true;
  const hay = searchIndex.get(t.rel);
  if (hay != null) return hay.includes(q);
  return norm(t.title).includes(q) || norm(t.artist).includes(q) || norm(t.album).includes(q);
}

/**
 * 把文本里命中关键词的片段包成 <mark>（搜索结果高亮）。
 * @param {string} text 原始文本
 * @param {string} q 已经 norm 过（小写）的关键词；为空时原样转义返回
 */
export function highlight(text, q) {
  const s = String(text ?? '');
  if (!q) return esc(s);
  const lower = s.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const hit = lower.indexOf(q, i);
    if (hit < 0) break;
    out += esc(s.slice(i, hit)) + '<mark>' + esc(s.slice(hit, hit + q.length)) + '</mark>';
    i = hit + q.length;
  }
  return out + esc(s.slice(i));
}

const numSort = (k) => (a, b) => ((a[k] ?? -1) - (b[k] ?? -1));

export function sortTracks(list, key = prefs().sortKey, dir = prefs().sortDir) {
  const cmp = {
    title: (a, b) => collator.compare(a.title || '', b.title || ''),
    artist: (a, b) => collator.compare(a.artist || '', b.artist || '') || collator.compare(a.title || '', b.title || ''),
    album: (a, b) => collator.compare(a.album || '', b.album || '') || collator.compare(a.trackNo ?? 0, b.trackNo ?? 0) || collator.compare(a.title || '', b.title || ''),
    addedAt: numSort('addedAt'),
    playCount: numSort('playCount'),
    lastPlayed: numSort('lastPlayed'),
    duration: numSort('duration'),
  }[key] || ((a, b) => collator.compare(a.title || '', b.title || ''));
  const mul = dir === 'desc' ? -1 : 1;
  return [...list].sort((a, b) => mul * cmp(a, b));
}

export function albumsOf(list) {
  const map = new Map();
  for (const t of list) {
    let a = map.get(t.albumKey);
    if (!a) {
      a = { key: t.albumKey, album: t.album, artist: t.albumArtist || t.artist, year: t.year, tracks: [], dur: 0 };
      map.set(t.albumKey, a);
    }
    if (a.year == null && t.year != null) a.year = t.year;
    a.tracks.push(t);
    a.dur += t.duration || 0;
  }
  return [...map.values()];
}

/* ---------------- 搜索框 ---------------- */

let searchFocus = false;

/** 切换导航时调用：离开搜索态，别再抢焦点 */
export function clearSearchFocus() { searchFocus = false; }

// IME 组合期间（打拼音未选字）绝不能触发过滤/重渲染：重渲染会替换输入框或抢焦点，
// 直接掐断输入法，表现为「只能打出拼音字母、中文打不出来」。
// 组合结束后（compositionend）再统一读取最终文本执行一次过滤。
// 非组合输入防抖 140ms：全量过滤+排序+重建视图很重，逐键执行会卡顿。
function bindSearch(input, onQuery) {
  let composing = false;
  const debounced = debounce((v) => {
    // 输入框已被替换（重渲染）时丢弃这次结果，避免旧关键词写回
    if (input.isConnected) onQuery(v);
  }, 140);
  input.addEventListener('compositionstart', () => { composing = true; debounced.cancel(); });
  input.addEventListener('compositionend', () => { composing = false; onQuery(input.value); });
  input.addEventListener('input', () => { if (!composing) debounced(input.value); });
  return debounced;
}

// 重渲染后把焦点与光标还给搜索框（只在搜索态下需要）。
// 光标位置要按重渲染前的选区还原：直接设成末尾的话，
// 在中间编辑时每次按键光标都会跳到末尾
export function restoreSearchFocus(sel) {
  setTimeout(() => {
    const input = document.querySelector('.search-wrap input');
    if (searchFocus && input && document.activeElement !== input) {
      input.focus();
      const p = sel && sel.start != null ? sel : { start: input.value.length, end: input.value.length };
      try { input.setSelectionRange(p.start, p.end); } catch { /* 某些输入类型不支持 */ }
    }
  }, 0);
}

/**
 * 三页共用的搜索框：清除按钮、Esc 清空、IME 组合保护
 * @param {object} opts { nav, style, before } —— nav 用来读写搜索关键词（调用方的导航状态）
 */
export function mountSearch(head, placeholder, onChange, opts = {}) {
  const nav = opts.nav;
  const wrap = document.createElement('div');
  wrap.className = 'search-wrap';
  if (opts.style) wrap.style.cssText = opts.style;
  wrap.innerHTML = `${icon('search')}<input placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" value="${esc(nav.search)}"><button class="clear" ${nav.search ? '' : 'hidden'}>${icon('x')}</button>`;
  if (opts.before) head.insertBefore(wrap, opts.before);
  else head.appendChild(wrap);
  const input = wrap.querySelector('input');
  const clearBtn = wrap.querySelector('.clear');
  const apply = (v) => {
    nav.search = v;
    searchFocus = true;
    clearBtn.hidden = !v;
    const cur = document.querySelector('.search-wrap input');
    const sel = cur ? { start: cur.selectionStart, end: cur.selectionEnd } : null;
    onChange();
    restoreSearchFocus(sel);
  };
  const cancel = bindSearch(input, apply);
  const clear = () => {
    cancel();
    nav.search = '';
    searchFocus = false;
    input.value = '';
    clearBtn.hidden = true;
    onChange();
    restoreSearchFocus();
  };
  clearBtn.addEventListener('click', clear);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.search) { e.preventDefault(); clear(); }
  });
  return { input, cancel };
}
