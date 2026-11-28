// 壁纸背景：把本地壁纸文件夹里的图片 / 视频当液态玻璃主题的背景
//
// 为什么要有这个模块：玻璃主题的背景原本是 ambient.js 每帧算出来的线框海面。
// 换成真实壁纸后，海面就完全用不上了（每帧几万次噪声求值纯属烧 CPU），
// 所以这里同时负责「让位」：壁纸接管时关掉海面，切回程序化海面时再打开。
//
// 目录结构兼容两种：
//   1) Steam 壁纸引擎的 workshop 目录：每个壁纸一个子目录，内含 project.json
//      与媒体文件；type=video/image 用主文件，type=scene/web 只能退回预览图。
//   2) 普通图片文件夹：目录里的图片 / 视频各自成项，轮播播放。
//
// 全程本地：只读用户自己授权的文件夹，不上传、不联网。

import * as db from './db.js';
import { prefs, setPref } from './prefs.js';
import { toast } from './ui.js';
import * as ambient from './ambient.js';
import { chooseMedia, pickAll, sortItems, mediaKind } from './wallpaper-lib.js';

const HANDLE_KEY = 'wallpaperDir';
const MAX_ITEMS = 400;   // 再多 blob 引用太多没必要
const MAX_DEPTH = 2;     // 壁纸引擎是「根目录/条目目录」两层，普通目录一层就够

export const state = {
  dir: null,          // FileSystemDirectoryHandle
  dirName: '',
  items: [],          // { title, kind, url }
  index: 0,
  timer: 0,
  layer: null,        // #wallpaperLayer
  slides: [],         // 两张用于交叉淡入淡出
  front: 0,           // 当前可见的是哪一张
  token: 0,           // 切换凭据：迟到的回调据此自我作废
  pending: null,      // 已记住但需要重新授权的句柄
  scanning: false,
  error: '',
};

/* ---------------- 目录扫描 ---------------- */

async function listDir(dir) {
  const out = [];
  for await (const entry of dir.values()) out.push(entry);
  return out;
}

async function addItem(files, fh, kind, title) {
  if (state.items.length >= MAX_ITEMS) return;
  try {
    const file = await fh.getFile();
    state.items.push({ title: title || fh.name, kind, url: URL.createObjectURL(file) });
  } catch { /* 读不到就跳过这一张 */ }
}

async function scanDir(dir) {
  state.items = [];
  const walk = async (d, depth) => {
    if (depth > MAX_DEPTH || state.items.length >= MAX_ITEMS) return;
    let entries;
    try { entries = await listDir(d); } catch { return; }
    const files = entries.filter((e) => e.kind === 'file');

    // 壁纸引擎条目：project.json 决定用哪个文件
    let project = null;
    const pj = files.find((e) => e.name === 'project.json');
    if (pj) {
      try { project = JSON.parse(await (await pj.getFile()).text()); } catch { project = null; }
    }
    if (project) {
      const chosen = chooseMedia(files.map((e) => e.name), project);
      if (chosen) {
        const fh = files.find((e) => e.name === chosen.name);
        if (fh) await addItem(files, fh, chosen.kind, chosen.title);
      }
      return;   // 条目目录不再往里挖（否则预览图和主文件会被当成两张）
    }

    // 普通目录：媒体文件各自成项
    const all = pickAll(files.map((e) => e.name));
    for (const it of all) {
      const fh = files.find((e) => e.name === it.name);
      if (fh) await addItem(files, fh, it.kind, it.title);
      if (state.items.length >= MAX_ITEMS) return;
    }
    for (const e of entries) {
      if (e.kind === 'directory') await walk(e, depth + 1);
    }
  };
  await walk(dir, 0);
  state.items = sortItems(state.items);
  return state.items.length;
}

/* ---------------- 播放 ---------------- */

function ensureDom() {
  if (state.layer) return;
  const layer = document.createElement('div');
  layer.id = 'wallpaperLayer';
  layer.setAttribute('aria-hidden', 'true');
  const a = document.createElement('div'); a.className = 'wp-slide';
  const b = document.createElement('div'); b.className = 'wp-slide';
  const scrim = document.createElement('div'); scrim.className = 'wp-scrim';
  layer.append(a, b, scrim);
  document.body.insertBefore(layer, document.body.firstChild);
  state.layer = layer;
  state.slides = [a, b];
}

function scheduleNext(item) {
  clearTimeout(state.timer);
  const sec = Math.max(5, Number(prefs().wallpaperInterval) || 30);
  // 视频按自身长度自然结束（ended 事件里会换下一张），定时器只是兜底
  const ms = item && item.kind === 'video' ? Math.max(sec * 1000, 60000) : sec * 1000;
  state.timer = setTimeout(() => nextItem(), ms);
}

function showItem(i) {
  const item = state.items[i];
  if (!item) return;
  ensureDom();
  // 一次切换一个凭据：旧的加载回调 / 兜底定时器回来时发现凭据变了就作废，
  // 否则两次切换的淡入回调会互相踩（谁后到谁把 front 翻回去，画面停在旧图上）
  const token = ++state.token;
  const frontIdx = state.front;
  const nextIdx = 1 - frontIdx;
  const next = state.slides[nextIdx];
  const cur = state.slides[frontIdx];
  state.index = i;
  // 先安排下一次切换：这样即使下面建媒体元素的代码抛错，
  // 也不会留下一个属于上一张的旧定时器（它会以过期的 index 把我们切回去）
  scheduleNext(item);
  next.replaceChildren();
  let faded = false;
  const fadeIn = () => {
    if (faded) return;
    faded = true;
    if (token !== state.token) return;
    next.classList.add('on');
    cur.classList.remove('on');
    state.front = nextIdx;   // 直接记成「当前可见的那张」，不做翻转推算
  };
  if (item.kind === 'video') {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.loop = false;
    v.preload = 'auto';
    v.addEventListener('canplay', fadeIn, { once: true });
    v.addEventListener('ended', () => nextItem(), { once: true });
    v.src = item.url;
    next.appendChild(v);
    // 必须先入 DOM 再播：脱离文档的媒体元素 play() 可能被拒
    try { v.play().catch(() => fadeIn()); } catch { fadeIn(); }
    setTimeout(fadeIn, 2500);   // 解码失败也要能切走
  } else {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', fadeIn, { once: true });
    img.src = item.url;
    next.appendChild(img);
    setTimeout(fadeIn, 1500);
  }
}

export function nextItem() {
  clearTimeout(state.timer);
  state.timer = 0;
  if (!state.items.length) return;
  let i;
  if (prefs().wallpaperMode === 'shuffle') {
    do { i = Math.floor(Math.random() * state.items.length); }
    while (state.items.length > 1 && i === state.index);
  } else {
    i = (state.index + 1) % state.items.length;
  }
  showItem(i);
}

function hideLayer() {
  clearTimeout(state.timer);
  state.timer = 0;
  state.token++;            // 作废还在路上的淡入回调
  if (!state.layer) return;
  for (const s of state.slides) {
    s.classList.remove('on');
    for (const v of s.querySelectorAll('video')) { try { v.pause(); } catch { /* 忽略 */ } }
    s.replaceChildren();
  }
}

/* ---------------- 与主题 / 偏好的联动 ---------------- */

/**
 * 壁纸背景只在液态玻璃主题生效（浅色/深色是纯色底，放照片反而不协调）。
 * 壁纸接管时把程序化海面关掉——它每帧要算几万次噪声，纯属浪费。
 */
export function syncTheme() {
  const glass = document.documentElement.dataset.theme === 'glass';
  const on = glass && prefs().wallpaperOn && state.items.length > 0;
  document.body.classList.toggle('wp-on', on);
  if (on) {
    ambient.setEnabled(false);
    ensureDom();
    // 已经有内容在放就别再切一次：重复触发切换会让两份淡入回调互相踩
    const busy = state.slides.some((s) => s.childElementCount);
    if (!busy) showItem(state.index);
  } else {
    hideLayer();
    ambient.syncTheme();
  }
}

/** 偏好变了（开关 / 间隔 / 顺序）后调用 */
export function applyPrefs() {
  syncTheme();
  const item = state.items[state.index];
  if (item && state.timer) scheduleNext(item);
}

/* ---------------- 目录句柄 ---------------- */

async function loadFrom(dir) {
  state.scanning = true;
  state.dir = dir;
  state.dirName = dir.name || '';
  state.error = '';
  try {
    const old = state.items;
    state.items = [];
    await scanDir(dir);
    for (const it of old) { try { URL.revokeObjectURL(it.url); } catch { /* 忽略 */ } }
  } catch (e) {
    console.warn('扫描壁纸目录失败', e);
    state.error = String((e && e.message) || e);
  } finally {
    state.scanning = false;
  }
  syncTheme();
  return state.items.length;
}

/** 让用户挑一个壁纸文件夹（需要用户手势） */
export async function pickDir() {
  if (typeof window === 'undefined' || !window.showDirectoryPicker) {
    toast('当前浏览器不支持选择文件夹，请用 Chrome / Edge');
    return 0;
  }
  let dir;
  try {
    dir = await window.showDirectoryPicker({ mode: 'read' });
  } catch {
    return 0;   // 用户取消
  }
  await db.putHandle(HANDLE_KEY, dir);
  const n = await loadFrom(dir);
  toast(n ? `已载入 ${n} 张壁纸` : '这个目录里没找到图片或视频');
  return n;
}

/** 启动时恢复上次的壁纸目录（已授权就直接载入） */
export async function restore() {
  try {
    const recs = await db.getAllHandles();
    const rec = recs.find((r) => r && r.key === HANDLE_KEY);
    if (!rec || !rec.handle) return 0;
    const perm = await rec.handle.queryPermission({ mode: 'read' });
    if (perm === 'granted') return await loadFrom(rec.handle);
    state.pending = rec.handle;   // 需要用户手势重新授权
    return 0;
  } catch (e) {
    console.warn('恢复壁纸目录失败', e);
    return 0;
  }
}

/** 重新授权已记住的壁纸目录（必须在用户手势里调用） */
export async function authorize() {
  if (!state.pending) return 0;
  let perm = 'denied';
  try { perm = await state.pending.requestPermission({ mode: 'read' }); } catch { /* 忽略 */ }
  if (perm !== 'granted') return 0;
  const h = state.pending;
  state.pending = null;
  const n = await loadFrom(h);
  if (n) toast(`已载入 ${n} 张壁纸`);
  return n;
}

export async function clear() {
  state.pending = null;
  try { await db.deleteHandle(HANDLE_KEY); } catch { /* 忽略 */ }
  for (const it of state.items) { try { URL.revokeObjectURL(it.url); } catch { /* 忽略 */ } }
  state.items = [];
  state.dir = null;
  state.dirName = '';
  state.index = 0;
  syncTheme();
}

/** 用外部给定的素材列表播放（当前用于自动化验证；将来可接「用封面当壁纸」） */
export function useItems(items) {
  hideLayer();   // 先把旧画面收干净：否则新旧两张 slide 会互相淡入淡出
  for (const it of state.items) { try { URL.revokeObjectURL(it.url); } catch { /* 忽略 */ } }
  state.items = Array.isArray(items) ? items : [];
  state.index = 0;
  syncTheme();
}

/** 设置页要显示的状态快照 */
export function snapshot() {
  return {
    dirName: state.dirName,
    count: state.items.length,
    scanning: state.scanning,
    needPerm: !!state.pending,
    on: !!prefs().wallpaperOn,
    hasDir: !!state.dir || !!state.pending,
  };
}

/** 切到后台时暂停视频，回来再播（省电，也避免后台空放） */
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    const hidden = document.hidden;
    for (const s of state.slides) {
      for (const v of s.querySelectorAll('video')) {
        if (hidden) v.pause();
        else v.play().catch(() => { /* 自动播放被拦截就算了 */ });
      }
    }
  });
}
