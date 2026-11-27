// 跨设备备份格式：只保存用户数据，不保存音频与文件句柄。
// main（桌面 FSA）和 Android（手机多文件）共用这一套 schema。
export const BACKUP_APP = 'local-music-pwa';
export const BACKUP_SCHEMA = 2;

function norm(s) {
  return String(s ?? '').toLowerCase().normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, '').trim();
}

/** 稳定曲目 ID：路径在不同设备会变，元数据不会。 */
export function trackIdOf(t) {
  const dur = Math.round(Number(t && t.duration) || 0);
  const raw = [norm(t && t.artist), norm(t && t.title), norm(t && t.album), dur].join('|');
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 't_' + (h >>> 0).toString(36).padStart(7, '0');
}

export function metaKeyOf(t) {
  return [norm(t && t.artist), norm(t && t.title), Math.round(Number(t && t.duration) || 0)].join('|');
}

/** 生成备份对象。resolveId(rel) 由调用方提供，把本地 rel 映射到稳定 ID。 */
export function buildBackup({ prefsData, playlists, listenMs, tracks, resolveId }) {
  return {
    app: BACKUP_APP,
    version: BACKUP_SCHEMA,
    schema: BACKUP_SCHEMA,
    exportedAt: new Date().toISOString(),
    prefs: prefsData,
    listenMs,
    playlists: playlists.map(p => {
      const rels = (p.rels || []).map(String);
      const trackIds = rels.map(resolveId).filter(Boolean);
      return { id: String(p.id), name: String(p.name || '未命名'), created: p.created || Date.now(), rels, trackIds };
    }),
    tracks: tracks.map(t => ({
      id: t.id || trackIdOf(t),
      rel: t.rel,
      title: t.title,
      artist: t.artist,
      album: t.album,
      duration: t.duration || 0,
      liked: !!t.liked,
      likedAt: t.likedAt || undefined,
      playCount: t.playCount || 0,
      lastPlayed: t.lastPlayed || undefined,
      addedAt: t.addedAt || undefined,
    })),
  };
}

/** 解析并校验备份，兼容老版 version=1（只有 rel）。 */
export function parseBackup(text) {
  const data = JSON.parse(text);
  if (!data || data.app !== BACKUP_APP) throw new Error('不是本应用导出的备份文件');
  const version = Number(data.schema || data.version || 1);
  if (version > BACKUP_SCHEMA) throw new Error('备份版本比当前应用更新，请先升级应用');
  return { ...data, version };
}
