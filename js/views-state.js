// 视图层共享状态：曲库数据、导航位置、挂载点
//
// 只导出「读」绑定 + 显式写入函数：ES 模块的 import 绑定对导入方是只读的，
// 所以谁要改就调这里的 setter，而不是各模块各自维护一份副本。
// 这样 views-list.js / views-pages.js 都不必反向 import views.js，也就不会成环。
export let tracks = [];
export const byRel = new Map();
export let playlists = [];
export const nav = { tab: 'songs', detail: null, search: '' };
export let contentEl = null;
export let reconnectNeeded = false;

export function setTracks(list) { tracks = list; }
export function setPlaylists(list) { playlists = list; }
export function setContentEl(el) { contentEl = el; }
export function setReconnectNeeded(v) { reconnectNeeded = v; }
