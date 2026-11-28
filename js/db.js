// IndexedDB 封装：tracks / art / playlists / handles / kv
const DB_NAME = 'local-music-pwa';
const DB_VERSION = 3;

let _db = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'rel' });
      if (!db.objectStoreNames.contains('art')) db.createObjectStore('art', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
      // v3：番剧库已移除，清理掉 v2 建的 anime 表（版本只能升不能降，不能退回 v2）
      if (db.objectStoreNames.contains('anime')) db.deleteObjectStore('anime');
    };
    // 其他标签页开着旧版本库时会一直阻塞升级：明确报错，别让启动流程无限等待
    req.onblocked = () => reject(new Error('数据库被其他标签页占用，请关闭其他窗口后重试'));
    req.onsuccess = () => {
      _db = req.result;
      // 其他标签页要升级数据库时必须主动断开，否则它会一直卡在 blocked
      _db.onversionchange = () => { try { _db.close(); } catch { /* 忽略 */ } _db = null; };
      resolve(_db);
    };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode, fn) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    try { result = fn(s); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('事务中止'));
  }));
}

const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// ---- tracks ----
export const getAllTracks = () => tx('tracks', 'readonly', s => wrap(s.getAll()));
// 批量取指定 rel 的最新记录（写库前合并易变字段用，避免整表读）
export const getTracksByRels = (rels) => tx('tracks', 'readonly', s => Promise.all(rels.map(r => wrap(s.get(r)))));
export const putTrack = (t) => tx('tracks', 'readwrite', s => s.put(t));
export const bulkPutTracks = (list) => tx('tracks', 'readwrite', s => { for (const t of list) s.put(t); });
export const deleteTracks = (rels) => tx('tracks', 'readwrite', s => { for (const r of rels) s.delete(r); });
export const clearTracks = () => tx('tracks', 'readwrite', s => s.clear());

// ---- art (封面缩略图) ----
export const getArt = (key) => tx('art', 'readonly', s => wrap(s.get(key)));
export const putArt = (key, blob) => tx('art', 'readwrite', s => s.put({ key, blob }));
export const deleteArt = (keys) => tx('art', 'readwrite', s => { for (const k of keys) s.delete(k); });
export const clearArt = () => tx('art', 'readwrite', s => s.clear());
export const getAllArtKeys = () => tx('art', 'readonly', s => wrap(s.getAllKeys()));

// ---- playlists ----
export const getPlaylists = () => tx('playlists', 'readonly', s => wrap(s.getAll()));
export const putPlaylist = (p) => tx('playlists', 'readwrite', s => s.put(p));
export const deletePlaylist = (id) => tx('playlists', 'readwrite', s => s.delete(id));

// ---- handles (文件夹句柄持久化，支持多文件夹) ----
export const getAllHandles = () => tx('handles', 'readonly', s => wrap(s.getAll()));
export const putHandle = (key, handle) => tx('handles', 'readwrite', s => s.put({ key, handle }));
export const deleteHandle = (key) => tx('handles', 'readwrite', s => s.delete(key));

// ---- kv (播放状态等) ----
export const kvGet = (k) => tx('kv', 'readonly', s => wrap(s.get(k)).then(r => r ? r.v : undefined));
export const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put({ k, v }));
export const getAllKv = () => tx('kv', 'readonly', s => wrap(s.getAll()));
export const kvSetMany = (obj) => tx('kv', 'readwrite', s => { for (const [k, v] of Object.entries(obj)) s.put({ k, v }); });
