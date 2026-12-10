// 壁纸媒体的纯函数：判断类型、挑选条目、排序
//
// 单独拆出来是为了能在 node 里直接跑单测：
// js/wallpaper.js 依赖 IndexedDB / DOM，导入就会碰浏览器环境；
// 这里没有任何副作用，测试脚本 import 进来即可。

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp']);
const VIDEO_EXT = new Set(['mp4', 'webm', 'm4v', 'mov', 'ogv']);

const ext = (name) => {
  const i = String(name || '').lastIndexOf('.');
  return i >= 0 ? String(name).slice(i + 1).toLowerCase() : '';
};

/** 文件类型：'video' | 'image' | null（不是壁纸素材） */
export function mediaKind(name) {
  const e = ext(name);
  if (VIDEO_EXT.has(e)) return 'video';
  if (IMAGE_EXT.has(e)) return 'image';
  return null;
}

const HTML_RE = /\.html?$/i;

/**
 * 从一个壁纸条目目录里挑出「该显示的那一个」。
 *
 * 兼容 Steam 壁纸引擎的目录结构：每个壁纸一个子目录，里面有 project.json，
 * 其中 type 决定主文件是什么：
 *   - video / image → 直接用 file 字段指向的媒体文件；
 *   - web           → file 是本地 HTML（自带 JS/贴图），用 iframe 播放；
 *   - scene         → scene.pkg / scene.json 是壁纸引擎私有格式，浏览器渲染不了。
 * 场景类以前会退回 preview 预览图，但预览图只是 200px 上下的方形小图（多数还是循环 GIF），
 * 拿它当壁纸就是「画面被裁切 + 循环播放同一个动作」，所以直接跳过。
 * 没有 project.json 的普通目录 → 目录里的媒体文件各自成项（这里只挑一个代表，见 pickAll）。
 *
 * @param {string[]} names 目录内文件名
 * @param {object|null} project 解析后的 project.json
 * @returns {{name:string, kind:string, title:string}|null}
 */
export function chooseMedia(names, project) {
  const list = Array.isArray(names) ? names : [];
  const title = (project && project.title) || '';
  const file = project && project.file;
  if (file) {
    if (HTML_RE.test(file)) return { name: file, kind: 'web', title };
    const kind = mediaKind(file);
    return kind ? { name: file, kind, title } : null;   // scene.json / scene.pkg → 跳过
  }
  // 没有 file 字段的老条目：退回预览图
  if (project && project.preview && mediaKind(project.preview)) {
    return { name: project.preview, kind: mediaKind(project.preview), title };
  }
  const vids = list.filter((n) => mediaKind(n) === 'video');
  if (vids.length) return { name: vids[0], kind: 'video', title: '' };
  const imgs = list.filter((n) => mediaKind(n) === 'image');
  if (imgs.length) return { name: imgs[0], kind: 'image', title: '' };
  return null;
}

/**
 * 普通目录里的媒体文件：每张各自成项。
 * 视频与图片混在一起时，视频排前面（动态壁纸更适合当背景）。
 */
export function pickAll(names) {
  const list = Array.isArray(names) ? names : [];
  const vids = list.filter((n) => mediaKind(n) === 'video');
  const imgs = list.filter((n) => mediaKind(n) === 'image');
  return [...vids, ...imgs].map((name) => ({ name, kind: mediaKind(name), title: '' }));
}

/**
 * 普通目录里用哪个网页当壁纸：优先 index.html，否则目录里第一个 .html。
 * 没有返回 null。
 */
export function pickWeb(names) {
  const list = Array.isArray(names) ? names : [];
  return list.find((n) => /^index\.html?$/i.test(n)) || list.find((n) => HTML_RE.test(n)) || null;
}

/** 按标题排序：中文按拼音、数字按数值大小（壁纸 ID 是一串大数字） */
export function sortItems(items) {
  const coll = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  return [...items].sort((a, b) => coll.compare(a.title || '', b.title || ''));
}

/**
 * 距离下一张壁纸还有多久（毫秒）。
 *
 * 两种切换方式：
 *   - 'video-end'：视频播完才换（靠 ended 事件推进），这里的时长只是防卡死的兜底；
 *   - 'timer'     ：所有壁纸都按固定间隔换，视频到点直接切（会截断）。
 * 图片在两种方式下都按间隔换。web 壁纸没有「播完」这回事，按视频的方式处理（长兜底）。
 */
export function switchDelayMs(kind, { switchMode = 'video-end', intervalSec = 30 } = {}) {
  const sec = Math.max(5, Number(intervalSec) || 30);
  if ((kind === 'video' || kind === 'web') && switchMode !== 'timer') return 30 * 60 * 1000;  // 等播完，30 分钟兜底
  return sec * 1000;
}
