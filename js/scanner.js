// 音乐文件夹扫描：FSA 目录句柄 / webkitdirectory 文件列表 两种来源
// 增量扫描：与 IndexedDB 中记录对比，只解析新增/变更文件
import * as db from './db.js';
import { decodeKRC } from './lyrics.js';
import { trackIdOf } from './backup.js';
import { extOf, dirOf, nameOf } from './util.js';

// 元数据解析器按需加载（首次扫描时才拉取），避免拖慢启动
let _parseTrackMeta = null;
async function parseMeta(file, opts) {
  if (!_parseTrackMeta) {
    const mod = await import('./metadata.js');
    _parseTrackMeta = mod.parseTrackMeta;
  }
  return _parseTrackMeta(file, opts);
}

export const AUDIO_EXTS = new Set(['mp3', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'webm']);
const SKIP_DIRS = new Set(['system volume information', '$recycle.bin', 'recycled', 'lost.dir', 'node_modules']);
// 曲目状态的存放前缀：曲库被换源或清空后，喜欢与播放统计从 kv 里恢复
const STATE_PREFIX = 'trkstate:';

export const state = {
  mode: null,        // 'fsa' | 'files'
  roots: [],         // [{key, handle, name}] 多文件夹；key 'musicDir' 为主文件夹，其余为 'root:<uuid>' 附加文件夹
  files: new Map(),  // rel -> File (files 模式)
  name: '',
  scanning: false,
  lastScanAt: 0,     // 上次完成扫描的时间戳（回前台自动扫描的节流用）
  lrcMap: new Map(),     // audioRel -> lyricRel
  lyricFiles: new Map(), // 歌名/文件名 key -> [{rel,dir,ext}] 全局歌词索引
  lyricTitles: new Map(),// 仅歌名 key（忽略歌手前缀）-> [{rel,dir,ext}]
  savedHandles: [],  // 待重新授权的根句柄
};

const dirCache = new Map();
let progressCb = null;
export const onProgress = (cb) => { progressCb = cb; };
const report = (phase, done, total) => { try { progressCb && progressCb({ phase, done, total }); } catch { } };

const baseOf = (name) => {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(0, i) : name;
};
export const isAudio = (name) => AUDIO_EXTS.has(extOf(name));
export const albumKeyOf = (t) => `${(t.albumArtist || t.artist || '').toLowerCase().trim()}::${(t.album || '').toLowerCase().trim()}`;

function updateName() {
  state.name = state.roots.map(r => r.name).join('、');
}

// ---------- 来源设置 ----------
/**
 * handles 表是共用的：壁纸模块也往里存目录句柄（key=wallpaperDir）。
 * 恢复时只认自己的两种 key，否则壁纸目录会被当成音乐根扫进来。
 */
const isMusicKey = (key) => key === 'musicDir' || (typeof key === 'string' && key.startsWith('root:'));

/** 设置/替换主文件夹（rel 无前缀，保持与老库兼容） */
export async function setFsaRoot(handle, { persist = true } = {}) {
  state.mode = 'fsa';
  dirCache.clear();
  const rec = { key: 'musicDir', handle, name: handle.name || '已选择的文件夹' };
  const i = state.roots.findIndex(r => r.key === 'musicDir');
  if (i >= 0) state.roots[i] = rec; else state.roots.unshift(rec);
  updateName();
  if (persist) await db.putHandle('musicDir', handle);
}

/** 追加附加文件夹：rel 以 key（root:<uuid>）为路径前缀，与真实路径永不冲突 */
export async function addFsaRoot(handle) {
  state.mode = 'fsa';
  const key = 'root:' + crypto.randomUUID();
  state.roots.push({ key, handle, name: handle.name || '附加文件夹' });
  dirCache.clear();
  updateName();
  await db.putHandle(key, handle);
  return key;
}

/** 移除一个根（调用方负责触发重扫以清理其曲目） */
export async function removeRoot(key) {
  state.roots = state.roots.filter(r => r.key !== key);
  dirCache.clear();
  updateName();
  await db.deleteHandle(key);
}

export function setFiles(fileList) {
  state.mode = 'files';
  state.roots = [];
  state.files = new Map();
  state.name = '（本次会话的文件夹）';
  for (const f of fileList) {
    const relPath = f.webkitRelativePath || f.name;
    // 去掉第一段（所选文件夹名）
    const parts = relPath.split('/');
    const rel = parts.length > 1 ? parts.slice(1).join('/') : relPath;
    if (isAudio(rel) || extOf(rel) === 'lrc' || extOf(rel) === 'krc') state.files.set(rel, f);
  }
}

// ---------- 歌词匹配 ----------
const isLyric = (name) => extOf(name) === 'lrc' || extOf(name) === 'krc';

// 酷狗 KRC 命名：歌名-<32位hex>-<数字>-<8位hex>.krc，匹配前必须剥掉
const KUGOU_HASH = /-[0-9a-f]{32}-\d+-[0-9a-f]{8}$/;
const KUGOU_HASH2 = /-[0-9a-f]{32}$/;
function normKey(s) {
  let x = String(s || '').trim().toLowerCase();
  x = x.replace(KUGOU_HASH, '').replace(KUGOU_HASH2, '');
  return x.replace(/\s+/g, ' ').trim();
}
// 「歌手 - 歌名」取歌名部分，用于兜底（歌手前缀不一致时仍能配上）
function titleKeyOf(rel) {
  const name = nameOf(rel);
  const i = name.lastIndexOf('.');
  const base = i >= 0 ? name.slice(0, i) : name;
  const p = base.indexOf(' - ');
  return normKey(p >= 0 ? base.slice(p + 3) : base);
}

// 把歌词文件登记进全局索引（支持 Lyric/ 这类独立歌词目录）
function registerLyricFile(rel) {
  const entry = { rel, dir: dirOf(rel), ext: extOf(rel) };
  const name = nameOf(rel);
  const i = name.lastIndexOf('.');
  const base = i >= 0 ? name.slice(0, i) : name;
  const key = normKey(base);
  const list = state.lyricFiles.get(key);
  if (list) list.push(entry); else state.lyricFiles.set(key, [entry]);
  const tk = titleKeyOf(rel);
  if (tk && tk !== key) {
    const tl = state.lyricTitles.get(tk);
    if (tl) tl.push(entry); else state.lyricTitles.set(tk, [entry]);
  }
}

// 从候选里挑最优：同目录优先 → .lrc 优先于 .krc
function pickBest(cands, dir) {
  if (!cands || !cands.length) return null;
  const same = cands.find(c => c.dir === dir);
  if (same) return same.rel;
  const lrc = cands.find(c => c.ext === 'lrc');
  return (lrc || cands[0]).rel;
}

// 为歌曲找歌词：文件名精确匹配（去酷狗哈希后缀）→ 歌名兜底（忽略歌手前缀）
function matchLyricFor(rel) {
  const dir = dirOf(rel);
  const name = nameOf(rel);
  const i = name.lastIndexOf('.');
  const base = i >= 0 ? name.slice(0, i) : name;
  return pickBest(state.lyricFiles.get(normKey(base)), dir)
    || pickBest(state.lyricTitles.get(titleKeyOf(rel)), dir);
}

// ---------- 遍历 ----------
async function* walkFsa(dir, prefix = '', depth = 0) {
  if (depth > 12) return;
  const entries = [];
  try {
    for await (const [name, h] of dir.entries()) {
      // 点开头的隐藏文件默认跳过，但音频/歌词文件例外（酷狗会导出这类名字）
      const media = isAudio(name) || isLyric(name);
      if (name.startsWith('.') && !media) continue;
      if (h.kind === 'directory' && SKIP_DIRS.has(name.toLowerCase())) continue;
      entries.push([name, h]);
    }
  } catch (e) {
    console.warn('目录读取失败', prefix, e);
    return;
  }
  for (const [name, h] of entries) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (h.kind === 'file') {
      if (isLyric(name)) registerLyricFile(rel);
      if (isAudio(name)) yield rel;
    } else if (h.kind === 'directory') {
      yield* walkFsa(h, rel, depth + 1);
    }
  }
}

export async function scan() {
  // 正在扫描时直接返回 skipped：调用方据此提示「扫描进行中」，
  // 而不是拿一份全 0 的结果去提示「新增 0 首」
  if (state.scanning) return { skipped: true, added: 0, updated: 0, removed: 0, failed: 0 };
  if (state.mode === 'fsa' && !state.roots.length) return { added: 0, updated: 0, removed: 0, failed: 0 };
  if (state.mode === 'files' && state.files.size === 0 && !state.roots.length) return { added: 0, updated: 0, removed: 0, failed: 0 };
  // FSA 下要求所有根都已授权：部分授权时扫描会导致未授权根的曲目被当成「已删除」
  if (state.mode === 'fsa') {
    for (const r of state.roots) {
      if (r.handle.queryPermission) {
        // 必须加超时：失效句柄的 queryPermission 可能永不返回，
        // 挂住会让「重新扫描」无响应、启动时的后台扫描也停在这一步。
        const p = await withTimeout(r.handle.queryPermission({ mode: 'read' }), 2000, 'prompt');
        if (p !== 'granted') return { blocked: true, added: 0, updated: 0, removed: 0, failed: 0 };
      }
    }
  }
  state.scanning = true;
  report('collect', 0, 0);
  try {
    // 1. 收集文件（歌词先进全局索引，走完再统一匹配，支持跨目录）
    const found = new Map(); // rel -> {file?, handle?}
    state.lrcMap = new Map();
    state.lyricFiles = new Map();
    state.lyricTitles = new Map();
    if (state.mode === 'fsa') {
      for (const r of state.roots) {
        const prefix = r.key === 'musicDir' ? '' : r.key;
        for await (const rel of walkFsa(r.handle, prefix)) {
          found.set(rel, {});
        }
      }
    } else {
      for (const rel of state.files.keys()) {
        if (isLyric(rel)) registerLyricFile(rel);
      }
      for (const rel of state.files.keys()) {
        if (isAudio(rel)) found.set(rel, {});
      }
    }
    for (const rel of found.keys()) {
      state.lrcMap.set(rel, matchLyricFor(rel));
    }

    // 2. 与数据库对比（新文件直接解析；已有文件先 stat 出 sig，变了才重新解析）
    const existing = await db.getAllTracks();
    const existingMap = new Map(existing.map(t => [t.rel, t]));
    // 历史状态（喜欢 / 播放统计）：曲库被换源或清空后靠它恢复
    const savedStates = new Map();
    try {
      for (const row of await db.getAllKv()) {
        if (row.k && row.k.startsWith(STATE_PREFIX)) savedStates.set(row.k.slice(STATE_PREFIX.length), row.v);
      }
    } catch { /* 读不到就当没有历史状态 */ }
    const toParse = [];
    const removed = [];
    for (const rel of found.keys()) {
      toParse.push({ rel, isNew: !existingMap.has(rel) });
    }
    for (const t of existing) {
      if (!found.has(t.rel)) removed.push(t);
    }

    let done = 0, failed = 0, added = 0, updated = 0;
    const changed = [];
    const CONCURRENCY = 4;
    let cursor = 0;
    report('parse', 0, toParse.length);

    async function worker() {
      while (cursor < toParse.length) {
        const item = toParse[cursor++];
        try {
          const file = await getFile(item.rel);
          if (!file) { failed++; continue; }
          const sig = `${file.size}|${file.lastModified || 0}`;
          const old = existingMap.get(item.rel);
          if (!item.isNew && old && old.sig === sig) {
            // 文件没变，但新放进来的同名歌词文件要能生效（否则歌词永远不出现）
            const lrc = state.lrcMap.get(item.rel) || undefined;
            if ((old.lrc || undefined) !== lrc) {
              old.lrc = lrc;
              changed.push(old);
              updated++;
            }
            done++; continue;   // 未变更，跳过
          }
          const meta = await parseMeta(file);
          const name = item.rel.split('/').pop();
          const base = name.replace(/\.[^.]+$/, '');
          // 无标签时按 "歌手 - 标题" 或文件名
          let title = meta.title, artist = meta.artist;
          if (!title && !artist) {
            const m = base.match(/^(.+?)\s*[-–—]\s*(.+)$/);
            if (m) { artist = m[1].trim(); title = m[2].trim(); }
          }
          if (!title) title = base;
          const track = {
            rel: item.rel,
            sig,
            name,
            title,
            artist: artist || '未知歌手',
            album: meta.album || '未知专辑',
            albumArtist: meta.albumArtist || undefined,
            trackNo: meta.trackNo ?? undefined,
            discNo: meta.discNo ?? undefined,
            year: meta.year ?? undefined,
            genre: meta.genre || undefined,
            duration: meta.duration ?? undefined,
            lrc: state.lrcMap.get(item.rel) || undefined,
            addedAt: old ? old.addedAt : Date.now(),
            liked: old ? old.liked : false,
            playCount: old ? old.playCount : 0,
            lastPlayed: old ? old.lastPlayed : undefined,
          };
          track.albumKey = albumKeyOf(track);
          track.id = (old && old.id) || trackIdOf(track);
          // 恢复历史状态：换源/清库后重新出现的同一首歌，喜欢与播放统计要回来
          const saved = savedStates.get(track.id);
          if (saved) {
            if (saved.liked) { track.liked = true; track.likedAt = track.likedAt || saved.likedAt; }
            track.playCount = Math.max(track.playCount || 0, saved.playCount || 0);
            track.lastPlayed = Math.max(track.lastPlayed || 0, saved.lastPlayed || 0) || undefined;
          }
          changed.push(track);
          if (item.isNew) added++; else updated++;
        } catch (e) {
          console.warn('解析失败', item.rel, e);
          failed++;
        }
        done++;
        if (done % 5 === 0 || done === toParse.length) report('parse', done, toParse.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, toParse.length || 1) }, worker));

    // 3. 写库
    // 写库前先合并易变字段：扫描期间播放计数/喜欢可能刚被更新过，
    // 直接用扫描开始时的快照覆写会把播放次数写回旧值
    if (changed.length) {
      const latest = await db.getTracksByRels(changed.map(t => t.rel));
      for (let i = 0; i < changed.length; i++) {
        const cur = latest[i];
        const t = changed[i];
        if (!cur) continue;
        if (cur.liked) { t.liked = true; t.likedAt = t.likedAt || cur.likedAt; }
        t.playCount = Math.max(t.playCount || 0, cur.playCount || 0);
        t.lastPlayed = Math.max(t.lastPlayed || 0, cur.lastPlayed || 0) || undefined;
      }
    }
    await db.bulkPutTracks(changed);
    if (removed.length) {
      // 删除前把状态存进 kv：换源或清库不该让喜欢与播放统计一起消失
      const states = {};
      for (const t of removed) {
        if (!t.id) continue;
        if (!t.liked && !t.playCount && !t.lastPlayed) continue;
        states[STATE_PREFIX + t.id] = {
          liked: !!t.liked, likedAt: t.likedAt, playCount: t.playCount || 0, lastPlayed: t.lastPlayed || 0,
        };
      }
      if (Object.keys(states).length) await db.kvSetMany(states);
      await db.deleteTracks(removed.map(t => t.rel));
    }

    // 4. 清理孤儿封面：只在真的有曲目被移除时才做。
    // 以前每次扫描都全表读一遍（万级曲库瞬时几十 MB + 全表 IO），而多数扫描什么都没删
    if (removed.length) {
      try {
        const goneKeys = new Set(removed.map(t => t.albumKey));
        const kept = new Set();
        for (const t of existing) if (!goneKeys.has(t.albumKey)) kept.add(t.albumKey);
        for (const t of changed) kept.add(t.albumKey);
        const artKeys = await db.getAllArtKeys();
        const orphan = artKeys.filter(k => !kept.has(k));
        if (orphan.length) await db.deleteArt(orphan);
      } catch { /* 非关键 */ }
    }

    report('done', 1, 1);
    state.lastScanAt = Date.now();
    return { added, updated, removed: removed.length, failed };
  } finally {
    state.scanning = false;
  }
}

// ---------- 文件访问 ----------
export async function getFile(rel) {
  if (state.mode === 'files') return state.files.get(rel) || null;
  if (state.mode === 'fsa' && state.roots.length) {
    // 附加文件夹的 rel 带 key 前缀（root:<uuid>/path），先定位所属根；
    // 无前缀的 rel 属于主目录，主目录必须排在 roots[0]
    let root = state.roots.find(r => r.key === 'musicDir') || state.roots[0];
    let path = rel;
    for (const r of state.roots) {
      if (r.key === 'musicDir') continue;
      const p = r.key + '/';
      if (rel.startsWith(p)) { root = r; path = rel.slice(p.length); break; }
    }
    const parts = path.split('/');
    const fileName = parts.pop();
    let dir = root.handle;
    // 缓存键沿用完整 rel 前缀，跨根永不冲突
    let prefix = root.key === 'musicDir' ? '' : root.key;
    for (const p of parts) {
      const key = prefix ? `${prefix}/${p}` : p;
      let h = dirCache.get(key);
      if (!h) {
        h = await dir.getDirectoryHandle(p);
        dirCache.set(key, h);
      }
      dir = h;
      prefix = key;
    }
    const fh = await dir.getFileHandle(fileName);
    return fh.getFile();
  }
  return null;
}

export async function getLrcText(rel) {
  // 候选：扫描记录的歌词 → 全局歌词索引（跨目录）→ 同名 .lrc / .krc
  const cands = [];
  const mapped = state.lrcMap.get(rel) || matchLyricFor(rel);
  if (mapped) cands.push(mapped);
  const i = rel.lastIndexOf('.');
  const base = i >= 0 ? rel.slice(0, i) : rel;
  for (const c of [base + '.lrc', base + '.krc']) {
    if (!cands.includes(c)) cands.push(c);
  }
  for (const lrcRel of cands) {
    if (state.mode === 'files' && !state.files.has(lrcRel)) continue;
    try {
      const f = await getFile(lrcRel);
      if (!f) continue;
      if (extOf(lrcRel) === 'krc') {
        const text = await decodeKRC(await f.arrayBuffer());
        if (text) return text;
        continue;
      }
      return await f.text();
    } catch { /* 试下一个候选 */ }
  }
  return null;
}

// ---------- 启动恢复 ----------
// Edge/Chrome 在重启后遇到失效的 File System Access 句柄时，queryPermission 可能永久挂起。
// 必须给它加超时，否则整个启动流程停在恢复授权这一步，页面只剩静态骨架。
function withTimeout(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export async function restoreSavedRoot() {
  try {
    const recs = await db.getAllHandles();
    let granted = 0;
    const pending = [];
    for (const rec of recs) {
      if (!isMusicKey(rec && rec.key)) continue;
      const h = rec && rec.handle;
      if (!h || typeof h.queryPermission !== 'function') continue;
      const perm = await withTimeout(h.queryPermission({ mode: 'read' }), 2000, 'prompt');
      if (perm === 'granted') {
        const name = h.name || (rec.key === 'musicDir' ? '音乐文件夹' : '附加文件夹');
        if (rec.key === 'musicDir') state.roots.unshift({ key: rec.key, handle: h, name });
        else state.roots.push({ key: rec.key, handle: h, name });
        granted++;
      } else {
        pending.push({ key: rec.key, handle: h });
      }
    }
    if (state.roots.length) { state.mode = 'fsa'; dirCache.clear(); updateName(); }
    state.savedHandles = pending;
    if (pending.length) return 'prompt';
    return granted ? 'granted' : null;
  } catch (e) {
    console.warn('恢复文件夹句柄失败', e);
  }
  return null;
}

/** 逐个请求待授权句柄（每次调用只处理一个，浏览器要求每次都在用户手势内） */
export async function authorizeSavedHandle() {
  const pending = state.savedHandles || [];
  if (!pending.length) return false;
  const rec = pending[0];
  if (!isMusicKey(rec.key)) { state.savedHandles = pending.slice(1); return state.savedHandles.length === 0; }
  const perm = await withTimeout(rec.handle.requestPermission({ mode: 'read' }), 10000, 'denied');
  if (perm !== 'granted') return false;
  // 主目录必须置首：getFile() 默认按 roots[0] 解析无前缀的 rel，
  // 若主目录排在附加目录之后，它的曲目会被解析到错误的根上（读不到文件）
  if (rec.key === 'musicDir') state.roots.unshift({ key: rec.key, handle: rec.handle, name: rec.handle.name || '音乐文件夹' });
  else state.roots.push({ key: rec.key, handle: rec.handle, name: rec.handle.name || '附加文件夹' });
  state.savedHandles = pending.slice(1);
  state.mode = 'fsa';
  dirCache.clear();
  updateName();
  return state.savedHandles.length === 0; // true = 全部授权完成
}

export const pendingRootCount = () => (state.savedHandles || []).length;

export function hasSource() {
  return (state.mode === 'fsa' && state.roots.length > 0) || (state.mode === 'files' && state.files.size > 0);
}
