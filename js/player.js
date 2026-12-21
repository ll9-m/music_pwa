// 播放内核：队列、随机、循环、MediaSession、播放状态持久化
// 队列模型：queue 即实际播放顺序（随机时直接重排），baseQueue 保留原始上下文顺序
import { prefs, setPref } from './prefs.js';
import { kvGet, kvSet, putTrack } from './db.js';
import { getFile } from './scanner.js';
import { getArt, dominantColor } from './art.js';
import { toast } from './ui.js';

let audio = null;
let resolveTrack = null;   // rel -> track record
let _eqHook = null;        // (audio) => void  首次播放时接入 WebAudio

const listeners = new Map();
export function on(evt, cb) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(cb);
  return () => listeners.get(evt).delete(cb);
}
function emit(evt, data) {
  const s = listeners.get(evt);
  if (s) for (const cb of [...s]) { try { cb(data); } catch (e) { console.error(e); } }
}

const state = {
  queue: [],
  baseQueue: [],
  queueVer: 0,     // 队列内容版本号（变了才需要重新落盘）
  pos: -1,
  currentTrack: null,
  currentUrl: null,
  playing: false,
  ready: false,
  repeat: 'all',       // off | all | one
  errorStreak: 0,
  suppressErrorToast: false,   // load() 已提示过时，不再重复弹「无法播放」
  counted: false,
  pendingSeek: undefined,
  saveTimer: null,
  listenMs: 0,         // 累计听歌时长（成就卡用）
  lastListenTick: 0,
};

export function init(audioEl, trackResolver, eqHook) {
  audio = audioEl;
  resolveTrack = trackResolver;
  _eqHook = eqHook;
  state.repeat = prefs().repeat || 'all';
  audio.volume = prefs().muted ? 0 : prefs().volume;
  audio.loop = state.repeat === 'one';

  audio.addEventListener('play', () => { state.playing = true; emit('state'); emit('track'); startRaf(); });
  audio.addEventListener('pause', () => { state.playing = false; emit('state'); scheduleSave(); });
  audio.addEventListener('ended', () => { next(true); });
  audio.addEventListener('loadedmetadata', () => {
    state.ready = true;
    if (state.pendingSeek != null && isFinite(audio.duration)) {
      try { audio.currentTime = state.pendingSeek; } catch { }
      state.pendingSeek = undefined;
    }
    // 补充缺失时长
    if (state.currentTrack && (state.currentTrack.duration == null) && isFinite(audio.duration)) {
      state.currentTrack.duration = audio.duration;
      putTrack({ ...state.currentTrack });
      emit('trackmeta');
    }
    updatePositionState();
  });
  audio.addEventListener('error', () => {
    const rel = state.queue[state.pos];
    console.error('播放失败', rel, audio.error);
    // load() 里已经提示过「无法读取」时不再弹第二条
    if (state.suppressErrorToast) { state.suppressErrorToast = false; return; }
    toast(`无法播放：${state.currentTrack ? state.currentTrack.title : rel || '未知曲目'}`);
    state.errorStreak++;
    if (state.errorStreak <= 3 && state.queue.length > 1) setTimeout(() => next(true), 400);
  });
  audio.addEventListener('playing', () => { state.errorStreak = 0; });
  // timeupdate 在后台标签也会触发：播放计数与媒体位置上报放这里，保证可靠
  audio.addEventListener('timeupdate', () => {
    const now = Date.now();
    if (now - lastPosUpdate > 1000) {
      lastPosUpdate = now;
      updatePositionState();
      if (state.currentTrack && !state.counted && audio.currentTime > 4) {
        state.counted = true;
        state.currentTrack.playCount = (state.currentTrack.playCount || 0) + 1;
        state.currentTrack.lastPlayed = Date.now();
        putTrack({ ...state.currentTrack });
        emit('trackmeta');
      }
      // 听歌时长：只在播放中按真实时间累积，单次增量钳到 10s（防止暂停后恢复把间隙算进去）
      const dt = state.lastListenTick ? now - state.lastListenTick : 0;
      if (state.playing && dt > 0 && dt < 10000) state.listenMs += dt;
      state.lastListenTick = now;
      if (state.listenMs >= (state.lastListenSave || 0) + 10000) {
        state.lastListenSave = state.listenMs;
        kvSet('listenMs', Math.round(state.listenMs)).catch(() => { });
      }
      scheduleSave();
    }
  });

  setupMediaSession();

  // 播放中 timeupdate 会不断重置 800ms 保存定时器，持续播放期间进度不会落盘；
  // 页面隐藏/关闭时显式保存一次，避免直接关页丢进度
  const saveNow = () => {
    clearTimeout(state.saveTimer);
    saveState();
    kvSet('listenMs', Math.round(state.listenMs)).catch(() => { });
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  addEventListener('pagehide', saveNow);

  // 听歌时长是跨会话累计值，异步恢复（不阻塞启动）
  kvGet('listenMs').then(v => {
    if (typeof v === 'number' && v > state.listenMs) state.listenMs = v;
  }).catch(() => { });
}

// ---------- 时间推进（rAF 驱动 UI；页面隐藏时由 timeupdate 兜底） ----------
// 节流到 ~10fps：进度条带 CSS 过渡，肉眼依然平滑，但 DOM 写入量降到 1/6
let rafId = 0, lastPosUpdate = 0, lastTimeEmit = 0;
const TIME_EMIT_MS = 100;
function startRaf() {
  if (rafId) return;
  const loop = () => {
    const now = performance.now();
    if (now - lastTimeEmit >= TIME_EMIT_MS) {
      lastTimeEmit = now;
      emit('time');
    }
    if (state.playing) rafId = requestAnimationFrame(loop);
    else { rafId = 0; emit('time'); }
  };
  rafId = requestAnimationFrame(loop);
}

// ---------- 加载与播放 ----------
async function load(rel, { autoplay = true, time } = {}) {
  const track = resolveTrack(rel);
  if (!track) {
    // 队列里包含已被移除的曲目：跳过
    state.queue.splice(state.pos, 1);
    if (state.pos >= state.queue.length) state.pos = state.queue.length - 1;
    if (state.pos >= 0) return load(state.queue[state.pos], { autoplay, time });
    return;
  }
  // 读取失败要回滚：currentTrack 已换成新歌但 audio.src 还是旧文件，
  // 不回滚就会出现「界面显示新歌、实际还在播旧歌」
  const prevTrack = state.currentTrack;
  const prevUrl = state.currentUrl;
  state.currentTrack = track;
  // 从较晚进度恢复时视为已计数，避免重复累计；正常起播则会在播放 4 秒后计数
  state.counted = time != null && time > 4;
  if (time != null) state.pendingSeek = time;

  try {
    const file = await getFile(rel);
    if (!file) throw new Error('文件不可读');
    state.currentUrl = URL.createObjectURL(file);
    audio.src = state.currentUrl;
    audio.load();
    // 上一个 blob 已与 audio.src 解绑，可安全回收（避免大文件长期驻留内存）
    if (prevUrl) URL.revokeObjectURL(prevUrl);
  } catch (e) {
    console.error(e);
    state.currentTrack = prevTrack;
    state.currentUrl = prevUrl;
    try { audio.pause(); } catch { /* 忽略 */ }
    state.suppressErrorToast = true;   // 别再弹第二条「无法播放」
    emit('track');
    emit('state');
    toast(`无法读取：${track.title}`);
    return;
  }

  if (_eqHook) _eqHook(audio);

  if (autoplay) {
    try { await audio.play(); } catch { /* 需要手势等情况 */ }
  }
  emit('track');
  updateMediaMetadata();
  scheduleSave();
}

export async function playRels(rels, startRel, { shuffle } = {}) {
  const useShuffle = shuffle != null ? !!shuffle : isShuffleOn();
  state.baseQueue = [...rels];
  bumpQueue();
  if (state.repeat === 'one') { state.repeat = 'all'; setPref('repeat', 'all'); emit('state'); }
  audio.loop = false;
  if (useShuffle) {
    const rest = rels.filter(r => r !== startRel);
    state.queue = [startRel, ...shuffleArr(rest)];
    bumpQueue();
  } else {
    state.queue = [...rels];
    bumpQueue();
  }
  state.pos = Math.max(0, state.queue.indexOf(startRel));
  await load(state.queue[state.pos], { autoplay: true });
}

/** 以随机顺序播放给定列表，并同步打开「随机播放」状态 */
export function playShuffled(rels) {
  if (!rels || !rels.length) return false;
  const startRel = rels[Math.floor(Math.random() * rels.length)];
  setPref('shuffleOn', true);
  emit('state');
  return playRels(rels, startRel, { shuffle: true });
}

export function isShuffleOn() {
  // 由 prefs 中的 shuffleOn 控制
  return !!prefs().shuffleOn;
}

export function toggleShuffle() {
  const on = !isShuffleOn();
  setPref('shuffleOn', on);
  const cur = state.queue[state.pos];
  if (state.queue.length) {
    if (on) {
      const rest = state.queue.filter((_, i) => i !== state.pos);
      if (cur != null) { state.queue = [cur, ...shuffleArr(rest)]; bumpQueue(); }
    } else {
      // 还原为原始上下文顺序（用 Set 去重查找，避免大队列下的 O(n²)）
      const have = new Set(state.queue);
      const ordered = state.baseQueue.filter(r => have.has(r));
      const inOrdered = new Set(ordered);
      for (const r of state.queue) if (!inOrdered.has(r)) { ordered.push(r); inOrdered.add(r); }
      state.queue = ordered;
      bumpQueue();
    }
    if (cur != null) state.pos = Math.max(0, state.queue.indexOf(cur));
  }
  // 关键：必须派发 state，UI 的随机/循环按钮高亮依赖它
  emit('state');
  emit('queue');
  scheduleSave();
  return on;
}
function shuffleArr(a) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

export function cycleRepeat() {
  state.repeat = state.repeat === 'all' ? 'one' : state.repeat === 'one' ? 'off' : 'all';
  setPref('repeat', state.repeat);
  audio.loop = state.repeat === 'one';
  emit('state');
  return state.repeat;
}

// Auto-DJ：队列播完且不循环时，由 provider（main.js 接线）返回一批相似曲目自动续上
let radioProvider = null;
export function setRadioProvider(fn) { radioProvider = fn; }

export async function next(auto = false) {
  if (!state.queue.length) return;
  if (state.pos < state.queue.length - 1) state.pos++;
  else if (state.repeat === 'all' || !auto) state.pos = 0;
  else if (prefs().autoDJ && radioProvider) {
    const rels = radioProvider(state.queue[state.pos]) || [];
    if (rels.length) {
      state.queue.push(...rels);
      bumpQueue();
      for (const r of rels) if (!state.baseQueue.includes(r)) state.baseQueue.push(r);
      state.pos++;
      emit('queue');
    } else {
      state.playing = false;
      emit('state');
      return;
    }
  } else { // 结尾停止
    state.playing = false;
    emit('state');
    return;
  }
  await load(state.queue[state.pos], { autoplay: true });
}

export async function prev() {
  if (!state.queue.length) return;
  if (isFinite(audio.currentTime) && audio.currentTime > 3 && audio.currentTime < (audio.duration || Infinity)) {
    audio.currentTime = 0;
    return;
  }
  if (state.pos > 0) state.pos--;
  else if (state.repeat === 'all') state.pos = state.queue.length - 1;
  else state.pos = 0;
  await load(state.queue[state.pos], { autoplay: true });
}

export async function toggle() {
  if (!state.queue.length) return;
  if (audio.paused) {
    // 队列里有歌但还没起播（pos<0 或没有 src）：从当前位置（没有就第一首）加载。
    // 不能对空 src 调 play()——那样播放键会没反应（先「下一首播放」再按播放就踩到）
    if (!audio.src || state.pos < 0) {
      if (state.pos < 0) state.pos = 0;
      return load(state.queue[state.pos], { autoplay: true });
    }
    try { await audio.play(); } catch { }
  } else {
    audio.pause();
  }
}

export function jumpTo(pos) {
  if (pos < 0 || pos >= state.queue.length) return;
  state.pos = pos;
  return load(state.queue[pos], { autoplay: true });
}

export function seek(t) {
  if (!isFinite(audio.duration)) return;
  audio.currentTime = Math.max(0, Math.min(t, audio.duration));
  emit('time');
}

export function seekBy(delta) { seek((audio.currentTime || 0) + delta); }

export function setVolume(v, { mute } = {}) {
  v = Math.max(0, Math.min(1, v));
  setPref('volume', v);
  if (mute === false || (mute == null && v > 0 && prefs().muted)) setPref('muted', false);
  audio.volume = prefs().muted ? 0 : v;
  emit('volume');
}
export function toggleMute() {
  setPref('muted', !prefs().muted);
  audio.volume = prefs().muted ? 0 : prefs().volume;
  emit('volume');
}

// ---------- 队列操作 ----------
// rel 可传单个字符串或数组（多选批量加入）
export function playNextInQueue(rel) {
  const rels = Array.isArray(rel) ? rel : [rel];
  if (state.pos < 0) { state.queue.unshift(...rels); state.baseQueue.unshift(...rels); bumpQueue(); }
  else {
    state.queue.splice(state.pos + 1, 0, ...rels);
    bumpQueue();
    let bi = state.baseQueue.indexOf(state.queue[state.pos]);
    for (const r of rels) {
      if (!state.baseQueue.includes(r)) { state.baseQueue.splice(bi + 1, 0, r); bi++; }
    }
  }
  emit('queue');
  toast(rels.length > 1 ? `将在下一首播放 ${rels.length} 首` : '将在下一首播放');
}
export function addToQueueEnd(rel) {
  const rels = Array.isArray(rel) ? rel : [rel];
  for (const r of rels) {
    state.queue.push(r);
    bumpQueue();
    if (!state.baseQueue.includes(r)) state.baseQueue.push(r);
  }
  emit('queue');
  toast(rels.length > 1 ? `已加入 ${rels.length} 首到播放队列` : '已加入播放队列');
}
export function removeFromQueue(pos) {
  if (pos === state.pos || pos < 0 || pos >= state.queue.length) return;
  state.queue.splice(pos, 1);
  bumpQueue();
  if (pos < state.pos) state.pos--;
  if (!isShuffleOn()) state.baseQueue = [...state.queue];
  emit('queue');
}
export function moveInQueue(from, to) {
  if (from === to || from < 0 || from >= state.queue.length || to < 0 || to >= state.queue.length) return;
  const [r] = state.queue.splice(from, 1);
  bumpQueue();
  state.queue.splice(to, 0, r);
  if (from === state.pos) state.pos = to;
  else if (from < state.pos && to >= state.pos) state.pos--;
  else if (from > state.pos && to <= state.pos) state.pos++;
  if (!isShuffleOn()) state.baseQueue = [...state.queue];
  emit('queue');
}
export function clearUpcoming() {
  state.queue = state.queue.slice(0, state.pos + 1);
  bumpQueue();
  if (!isShuffleOn()) state.baseQueue = [...state.queue];
  emit('queue');
}

// ---------- 状态读取 ----------
export const getQueue = () => state.queue;
export const getPos = () => state.pos;
export const getCurrent = () => state.currentTrack;
export const currentRel = () => state.queue[state.pos];
export const isPlaying = () => state.playing && audio && !audio.paused;
export const currentTime = () => (audio ? audio.currentTime : 0);
export const duration = () => (audio && isFinite(audio.duration) ? audio.duration : (state.currentTrack?.duration || 0));
export const repeatMode = () => state.repeat;
export const getAudio = () => audio;
export function setAudio(el, resolver) { audio=el; resolveTrack=resolver; }
export const getListenMs = () => Math.round(state.listenMs);
/** 备份合并：取较大值，防止旧备份把累计时长拉回去 */
export function mergeListenMs(ms) {
  if (typeof ms === 'number' && ms > state.listenMs) {
    state.listenMs = ms;
    kvSet('listenMs', Math.round(ms)).catch(() => { });
  }
  return getListenMs();
}

// ---------- 持久化 ----------
// 队列与播放位置分开存：队列只在变化时写，位置每 800ms 写一次。
// 以前每次都把整条队列（可能上千首）写进 IndexedDB，是持续写放大。
let queueSig = '';
// 队列版本号：任何会改动队列内容的操作都要 bump，
// 否则「删一首再加一首」这种长度不变的情况会漏存
function bumpQueue() { state.queueVer++; }
function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveState, 800);
}
function saveState() {
  const sig = `${state.queueVer}|${state.repeat}`;
  if (sig !== queueSig) {
    queueSig = sig;
    kvSet('playstate', {
      queue: state.queue,
      baseQueue: state.baseQueue,
      pos: state.pos,
      repeat: state.repeat,
    }).catch(() => { });
  }
  kvSet('playpos', { pos: state.pos, time: audio ? audio.currentTime || 0 : 0 }).catch(() => { });
  kvSet('listenMs', Math.round(state.listenMs)).catch(() => { });
}
export async function restoreState() {
  try {
    const ps = await kvGet('playstate');
    if (!ps || !prefs().restoreOn) return false;
    state.queue = (ps.queue || []).filter(r => resolveTrack(r));
    state.baseQueue = (ps.baseQueue || []).filter(r => resolveTrack(r));
    state.repeat = ps.repeat || 'all';
    state.pos = -1;
    if (state.queue.length) {
      const pp = await kvGet('playpos');
      const pos = Number.isInteger(pp?.pos) ? pp.pos : ps.pos;
      const time = Number.isFinite(pp?.time) ? pp.time : ps.time;
      state.pos = Math.min(Math.max(0, pos || 0), state.queue.length - 1);
      await load(state.queue[state.pos], { autoplay: false, time: time || 0 });
      return true;
    }
  } catch (e) {
    console.warn('恢复播放状态失败', e);
  }
  return false;
}

// ---------- MediaSession ----------
function updatePositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (isFinite(audio.duration) && audio.duration > 0) {
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate,
        position: Math.min(audio.currentTime, audio.duration),
      });
    } catch { }
  }
}
async function updateMediaMetadata() {
  if (!('mediaSession' in navigator) || !state.currentTrack) return;
  const t = state.currentTrack;
  let artwork;
  try {
    const art = await getArt(t.albumKey, t.rel, (t.name || '').split('.').pop());
    if (art) artwork = [{ src: art.url, sizes: '256x256', type: 'image/webp' }];
  } catch { }
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title || t.name,
    artist: t.artist || '',
    album: t.album || '',
    artwork: artwork || [],
  });
  dominantColor(t.albumKey, artwork && artwork[0] && artwork[0].src).then(c => { if (c) emit('tint', c); });
}
function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => toggle());
  ms.setActionHandler('pause', () => toggle());
  ms.setActionHandler('previoustrack', () => prev());
  ms.setActionHandler('nexttrack', () => next());
  ms.setActionHandler('seekto', (d) => { if (d.seekTime != null) seek(d.seekTime); });
  ms.setActionHandler('seekbackward', (d) => seekBy(-(d.seekOffset || 10)));
  ms.setActionHandler('seekforward', (d) => seekBy(d.seekOffset || 10));
  try { ms.setActionHandler('stop', () => { audio.pause(); }); } catch { }
}
