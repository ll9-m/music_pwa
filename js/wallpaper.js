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
import { chooseMedia, pickAll, pickWeb, sortItems, mediaKind, switchDelayMs } from './wallpaper-lib.js';

const HANDLE_KEY = 'wallpaperDir';
const MAX_ITEMS = 400;   // 再多 blob 引用太多没必要
const MAX_DEPTH = 2;     // 壁纸引擎是「根目录/条目目录」两层，普通目录一层就够

export const state = {
  dir: null,          // FileSystemDirectoryHandle
  dirName: '',
  items: [],          // { title, kind, url } 或 web 条目 { title, kind:'web', rel, entry }
  index: 0,
  timer: 0,
  layer: null,        // #wallpaperLayer
  slides: [],         // 两张用于交叉淡入淡出
  front: 0,           // 当前可见的是哪一张
  token: 0,           // 切换凭据：迟到的回调据此自我作废
  pending: null,      // 已记住但需要重新授权的句柄
  scanning: false,
  skipped: 0,         // 扫到但放不了、已跳过的条目数（场景类壁纸等）
  error: '',
};

/* ---------------- 目录扫描 ---------------- */

async function listDir(dir) {
  const out = [];
  for await (const entry of dir.values()) out.push(entry);
  return out;
}

// web 壁纸要靠 Service Worker 把本地文件按 URL 喂给 iframe：没有安全上下文 / SW 就放不了
function webSupported() {
  return typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator;
}

async function swControlling() {
  if (!webSupported()) return false;
  if (navigator.serviceWorker.controller) return true;
  try { await navigator.serviceWorker.ready; } catch { return false; }
  for (let i = 0; i < 20 && !navigator.serviceWorker.controller; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  return !!navigator.serviceWorker.controller;
}

/** 回收一条壁纸占用的 object URL（原图 + 缩略图） */
function revokeItem(it) {
  for (const u of [it.url, it.thumb]) {
    if (u) { try { URL.revokeObjectURL(u); } catch { /* 忽略 */ } }
  }
}

// 选择器缩略图的宽度：壁纸源常是 4K，让设置页直接解码原图会卡住
const THUMB_W = 160;

/** 把图片缩成选择器用的小图；失败返回 null（退回原图） */
async function makeThumb(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file);
    const scale = Math.min(1, THUMB_W / Math.max(1, bmp.width));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 });
    return blob.type === 'image/webp' ? blob : null;
  } catch {
    return null;
  } finally {
    bmp?.close();   // 失败路径也要释放：位图不 close 会驻留 GPU/堆内存
  }
}

async function addItem(files, fh, kind, title, dirRel) {
  if (state.items.length >= MAX_ITEMS) return;
  try {
    const file = await fh.getFile();
    const id = dirRel ? dirRel + '/' + fh.name : fh.name;   // 稳定的条目标识，播放列表靠它记顺序
    const item = { id, title: title || fh.name, kind, url: URL.createObjectURL(file) };
    if (kind === 'image') {
      const thumb = await makeThumb(file);
      if (thumb) item.thumb = URL.createObjectURL(thumb);
    }
    state.items.push(item);
  } catch { /* 读不到就跳过这一张 */ }
}

async function scanDir(dir) {
  state.items = [];
  state.skipped = 0;
  const walk = async (d, depth, rel) => {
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
      if (!chosen) { state.skipped++; return; }   // 场景类等放不了的条目：跳过，不拿预览图凑数
      if (chosen.kind === 'web') {
        if (webSupported() && prefs().wallpaperWebOn && files.some((e) => e.name === chosen.name)) {
          state.items.push({ id: rel ? rel + '/' + chosen.name : chosen.name, title: chosen.title || rel || '网页壁纸', kind: 'web', rel, entry: chosen.name });
        } else {
          state.skipped++;
        }
        return;
      }
      const fh = files.find((e) => e.name === chosen.name);
      if (fh) await addItem(files, fh, chosen.kind, chosen.title, rel);
      else state.skipped++;
      return;   // 条目目录不再往里挖（否则预览图和主文件会被当成两张）
    }

    // 普通目录：媒体文件各自成项
    const all = pickAll(files.map((e) => e.name));
    for (const it of all) {
      const fh = files.find((e) => e.name === it.name);
      if (fh) await addItem(files, fh, it.kind, it.title, rel);
      if (state.items.length >= MAX_ITEMS) return;
    }
    // 普通目录里的网页也能当壁纸：index.html（或第一个 .html）交给 iframe 播放。
    // 壁纸引擎条目在上面就 return 了，这条只对「自己丢进来的网页」生效。
    const web = pickWeb(files.map((e) => e.name));
    if (web) {
      if (webSupported() && prefs().wallpaperWebOn) {
        const title = web.replace(/\.html?$/i, '') || rel || '网页壁纸';
        state.items.push({ id: rel ? rel + '/' + web : web, title, kind: 'web', rel, entry: web });
      } else {
        state.skipped++;   // 没有安全上下文 / Service Worker 时网页壁纸放不了
      }
    }
    for (const e of entries) {
      if (e.kind === 'directory') await walk(e, depth + 1, rel ? `${rel}/${e.name}` : e.name);
    }
  };
  await walk(dir, 0, '');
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
  const ms = switchDelayMs(item && item.kind, {
    switchMode: prefs().wallpaperSwitch,
    intervalSec: prefs().wallpaperInterval,
  });
  state.timer = setTimeout(() => nextItem(), ms);
}

/** 当前填充方式对应的 class：blur（默认，不放大+模糊填充）/ contain（完整显示）/ cover（铺满裁切） */
function fitClass() {
  const fit = prefs().wallpaperFit;
  return 'fit-' + (fit === 'contain' || fit === 'cover' ? fit : 'blur');
}

/**
 * 取视频的一帧做模糊底图。
 * 直接再开一路 <video> 解码太贵（壁纸常是 4K），抓一帧缩到 64px 足够当底。
 */
function posterOf(v) {
  return new Promise((resolve) => {
    const draw = () => {
      try {
        const w = 64;
        const h = Math.max(1, Math.round(w * (v.videoHeight || 9) / (v.videoWidth || 16)));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(v, 0, 0, w, h);
        resolve(c.toDataURL('image/jpeg', 0.72));
      } catch { resolve(null); }
    };
    if (v.readyState >= 2) draw();
    else {
      v.addEventListener('loadeddata', draw, { once: true });
      setTimeout(() => resolve(null), 2000);
    }
  });
}

/** web 壁纸的入口 URL：交给 Service Worker 按路径回读本地文件 */
function wpUrl(item) {
  const parts = [item.rel, item.entry].filter(Boolean).map(encodeURIComponent);
  return new URL('__wp/' + parts.join('/'), document.baseURI).href;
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
  next.className = 'wp-slide ' + fitClass();
  next.replaceChildren();

  const back = document.createElement('div');
  back.className = 'wp-back';
  const media = document.createElement(item.kind === 'video' ? 'video' : item.kind === 'web' ? 'iframe' : 'img');
  media.className = 'wp-media';
  const fit = fitClass();
  // 留边要不要用同源模糊副本填：只有「不放大」模式要（完整显示留纯色边，铺满裁切没有边）
  const needsBack = fit === 'fit-blur';
  let faded = false;
  const fadeIn = () => {
    if (faded) return;
    faded = true;
    if (token !== state.token) return;
    next.classList.add('on');
    cur.classList.remove('on');
    state.front = nextIdx;   // 直接记成「当前可见的那张」，不做翻转推算
    // 淡出结束后把上一张的媒体停掉：否则视频会在后台继续解码，
    // 网页壁纸里的音频还会一直响（这一张要等它自己被复用才会被清掉）
    setTimeout(() => {
      if (state.token !== token || state.front === frontIdx) return;
      for (const v of cur.querySelectorAll('video')) { try { v.pause(); } catch { /* 忽略 */ } }
      for (const f of cur.querySelectorAll('iframe')) { try { f.src = 'about:blank'; } catch { /* 忽略 */ } }
    }, 1500);
  };
  if (item.kind === 'web') {
    const f = media;
    // 不能用 sandbox：沙箱 iframe 是不透明源，Service Worker 不把它当受控客户端，
    // 它的子资源请求会绕过 SW 直接打到网络上（本地文件路径必然 404）。
    // 隔离改由 SW 响应里的 CSP 承担：只允许同源与 blob:/data:，壁纸无法外发任何数据。
    f.allow = 'autoplay';
    f.title = item.title || '';
    f.addEventListener('load', fadeIn, { once: true });
    next.append(back, f);
    // SW 还没接管时这个 URL 会 404：等它接管再设 src，等不到就跳过这一张
    swControlling().then((ok) => {
      if (token !== state.token) return;
      if (ok) f.src = wpUrl(item);
      else nextItem();
    });
    setTimeout(fadeIn, 4000);   // 加载失败也要能切走
    return;
  }
  if (item.kind === 'video') {
    const v = media;
    v.muted = true;
    v.playsInline = true;
    // 定时切换模式下短视频要循环播到点：否则 10 秒的视频在 30 秒间隔里会冻在最后一帧 20 秒。
    // 「视频播完接着下一个」模式仍然播一遍就切。
    v.loop = prefs().wallpaperSwitch === 'timer';
    v.preload = 'auto';
    v.addEventListener('canplay', fadeIn, { once: true });
    // 只有「视频播完接着下一个」模式下，播完才推进。
    // 定时切换模式下视频播完不能推进——否则两种模式行为一样，用户设的间隔就没意义了。
    v.addEventListener('ended', () => {
      if (prefs().wallpaperSwitch === 'timer') return;
      nextItem();
    }, { once: true });
    v.src = item.url;
    next.append(back, v);
    // 必须先入 DOM 再播：脱离文档的媒体元素 play() 可能被拒
    try { v.play().catch(() => fadeIn()); } catch { fadeIn(); }
    setTimeout(fadeIn, 2500);   // 解码失败也要能切走
    if (needsBack) posterOf(v).then((p) => { if (p && token === state.token) back.style.backgroundImage = `url(${p})`; });
  } else {
    const img = media;
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', fadeIn, { once: true });
    img.src = item.url;
    next.append(back, img);
    setTimeout(fadeIn, 1500);
    if (needsBack) back.style.backgroundImage = `url(${item.url})`;
  }
}

/** 当前轮播顺序（items 下标）：播放列表非空就按它，否则全部壁纸 */
export function playOrder() {
  const ids = prefs().wallpaperPlaylist;
  if (Array.isArray(ids) && ids.length) {
    const list = [];
    for (const id of ids) {
      const i = state.items.findIndex((it) => it.id === id);
      if (i >= 0) list.push(i);
    }
    if (list.length) return list;
  }
  return state.items.map((_, i) => i);
}

export function nextItem() {
  clearTimeout(state.timer);
  state.timer = 0;
  const order = playOrder();
  if (!order.length) return;
  let next;
  if (prefs().wallpaperMode === 'shuffle') {
    do { next = order[Math.floor(Math.random() * order.length)]; }
    while (order.length > 1 && next === state.index);
  } else {
    const pos = order.indexOf(state.index);
    next = order[(pos + 1) % order.length];   // pos 为 -1 时回到第一张
  }
  showItem(next);
}

export function prevItem() {
  clearTimeout(state.timer);
  state.timer = 0;
  const order = playOrder();
  if (!order.length) return;
  let next;
  if (prefs().wallpaperMode === 'shuffle') {
    do { next = order[Math.floor(Math.random() * order.length)]; }
    while (order.length > 1 && next === state.index);
  } else {
    const pos = order.indexOf(state.index);
    next = pos < 0 ? order[order.length - 1] : order[(pos - 1 + order.length) % order.length];
  }
  showItem(next);
}

function hideLayer() {
  clearTimeout(state.timer);
  state.timer = 0;
  state.token++;            // 作废还在路上的淡入回调
  if (!state.layer) return;
  for (const s of state.slides) {
    s.classList.remove('on');
    for (const v of s.querySelectorAll('video')) { try { v.pause(); } catch { /* 忽略 */ } }
    // iframe 里的脚本还在跑：先置空 src 再移除，避免它继续放音频 / 占用 GPU
    for (const f of s.querySelectorAll('iframe')) { try { f.src = 'about:blank'; } catch { /* 忽略 */ } }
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
  if (ambient.enabled === on) { document.body.classList.toggle('wp-on', on); return; }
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

/** 偏好变了（开关 / 间隔 / 顺序 / 填充方式）后调用 */
export function applyPrefs() {
  syncTheme();
  const item = state.items[state.index];
  // 填充方式改了要立刻重画当前这张：否则要等下一次切换才生效
  if (item && state.timer) showItem(state.index);
  // 启动时开关是关的，只恢复了目录；这时打开壁纸要按需扫描，而不是让用户重新选目录。
  if (prefs().wallpaperOn && !state.items.length && !state.scanning && state.dir) {
    loadFrom(state.dir).catch((e) => console.warn('加载壁纸目录失败', e));
  }
}

/* ---------------- 目录句柄 ---------------- */

/** 载入一个壁纸目录（也供自动化验证直接调用） */
export async function loadFrom(dir) {
  state.scanning = true;
  state.dir = dir;
  state.dirName = dir.name || '';
  state.error = '';
  try {
    const old = state.items;
    state.items = [];
    await scanDir(dir);
    for (const it of old) revokeItem(it);
  } catch (e) {
    console.warn('扫描壁纸目录失败', e);
    state.error = String((e && e.message) || e);
  } finally {
    state.scanning = false;
  }
  syncTheme();
  return state.items.length;
}

/** 重新扫描当前壁纸目录（网页壁纸开关变化后要重建条目列表） */
export async function rescan() {
  if (!state.dir) return 0;
  // 先把旧画面收干净：条目列表变了，当前这张可能已经不在里面
  hideLayer();
  state.index = 0;
  return loadFrom(state.dir);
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

/**
 * 启动时恢复壁纸目录。
 * 壁纸开关关着时只记住目录和授权状态，不扫描媒体（大目录扫描不该为没启用的功能付代价）；
 * 用户之后在设置里打开壁纸，applyPrefs 再按需载入。
 */
export async function restoreCandidate({ load = true } = {}) {
  try {
    const recs = await db.getAllHandles();
    const rec = recs.find(r => r && r.key === HANDLE_KEY);
    if (rec?.handle && typeof rec.handle.queryPermission === 'function') {
      const perm = await rec.handle.queryPermission({ mode: 'read' });
      if (perm === 'granted') {
        if (load) return await loadFrom(rec.handle);
        state.dir = rec.handle;
        state.dirName = rec.handle.name || '';
        return 0;
      }
      state.pending = rec.handle;
    }
  } catch (e) { console.warn('恢复壁纸目录失败', e); }
  return 0;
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
  for (const it of state.items) revokeItem(it);
  state.items = [];
  state.skipped = 0;
  state.dir = null;
  state.dirName = '';
  state.index = 0;
  syncTheme();
}

/** 用外部给定的素材列表播放（当前用于自动化验证；将来可接「用封面当壁纸」） */
export function useItems(items) {
  hideLayer();   // 先把旧画面收干净：否则新旧两张 slide 会互相淡入淡出
  for (const it of state.items) revokeItem(it);
  state.items = Array.isArray(items) ? items : [];
  state.index = 0;
  syncTheme();
}

/** 视频壁纸的选择器缩略图：抓第一帧缩到 THUMB_W。失败返回 null */
function videoThumb(item) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    let done = false;
    const finish = (url) => {
      if (done) return;
      done = true;
      try { v.removeAttribute('src'); v.load(); } catch { /* 忽略 */ }
      resolve(url);
    };
    v.addEventListener('loadeddata', () => {
      try {
        const w = THUMB_W;
        const h = Math.max(1, Math.round(w * (v.videoHeight || 9) / (v.videoWidth || 16)));
        const c = new OffscreenCanvas(w, h);
        c.getContext('2d').drawImage(v, 0, 0, w, h);
        c.convertToBlob({ type: 'image/webp', quality: 0.8 })
          .then((b) => finish(URL.createObjectURL(b)))
          .catch(() => finish(null));
      } catch { finish(null); }
    }, { once: true });
    v.addEventListener('error', () => finish(null), { once: true });
    setTimeout(() => finish(null), 4000);
    v.src = item.url;
  });
}

/**
 * 选择器打开时按需补齐缩略图（视频要解码一帧，不能在扫描时做，否则目录大会明显变慢）。
 * 每张好了就回调一次；返回取消函数。
 */
export function requestThumbs(onReady) {
  const queue = [];
  state.items.forEach((it, i) => { if (it.kind === 'video' && !it.thumb) queue.push(i); });
  let cancelled = false;
  let running = 0;
  const pump = () => {
    while (!cancelled && running < 3 && queue.length) {
      const i = queue.shift();
      running++;
      videoThumb(state.items[i]).then((url) => {
        running--;
        if (url && !cancelled) { state.items[i].thumb = url; onReady(i, url); }
        pump();
      });
    }
  };
  pump();
  return () => { cancelled = true; };
}

/** 直接跳到第 i 张（壁纸选择器用） */
export function showIndex(i) {
  if (!state.items.length) return;
  const n = ((i % state.items.length) + state.items.length) % state.items.length;
  clearTimeout(state.timer);
  state.timer = 0;
  showItem(n);
}

/** 设置页要显示的状态快照 */
export function snapshot() {
  return {
    dirName: state.dirName,
    count: state.items.length,
    index: state.items.length ? state.index : -1,
    skipped: state.skipped,
    scanning: state.scanning,
    needPerm: !!state.pending,
    on: !!prefs().wallpaperOn,
    hasDir: !!state.dir || !!state.pending,
    // 选择器要用：每张的标题、类型与缩略图地址（web 条目没有地址）
    items: state.items.map((it) => ({ id: it.id || '', title: it.title || '', kind: it.kind, url: it.url || null, thumb: it.thumb || null })),
    playCount: playOrder().length,
    playlist: (Array.isArray(prefs().wallpaperPlaylist) ? prefs().wallpaperPlaylist : []).slice(),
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
