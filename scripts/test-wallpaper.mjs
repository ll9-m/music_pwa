// 壁纸素材挑选逻辑 单元测试（Node 18+，无浏览器依赖）
//
// 为什么要测：壁纸目录的两种形态（Steam 壁纸引擎的 project.json 条目、
// 普通图片文件夹）挑文件的规则很容易改错，而挑错的后果是
// "壁纸全没了"或"放了张预览图当动态壁纸"——都很难靠肉眼发现。
import { chooseMedia, pickAll, mediaKind, sortItems, switchDelayMs } from '../js/wallpaper-lib.js';

let fail = 0;
const check = (name, cond) => { console.log((cond ? '✓' : '✗') + ' ' + name); if (!cond) fail++; };

// ---------- 1. 文件类型判定 ----------
check('mp4 判为视频', mediaKind('a.mp4') === 'video');
check('大写扩展名也认', mediaKind('A.MP4') === 'video');
check('jpg 判为图片', mediaKind('preview.jpg') === 'image');
check('webp 判为图片', mediaKind('x.webp') === 'image');
check('gif 判为图片', mediaKind('x.gif') === 'image');
check('pkg 不是素材', mediaKind('scene.pkg') === null);
check('json 不是素材', mediaKind('project.json') === null);
check('无扩展名不是素材', mediaKind('README') === null);

// ---------- 2. 壁纸引擎条目（有 project.json）----------
// 真实结构：type=video，file 指向 .mp4，preview 是 preview.jpg
const videoItem = chooseMedia(
  ['156044583635aa3988827147c2.mp4_last.mp4', 'preview.jpg', 'project.json'],
  { title: '鬼刀', type: 'video', file: '156044583635aa3988827147c2.mp4_last.mp4', preview: 'preview.jpg' },
);
check('video 条目取主文件而不是预览图', videoItem && videoItem.name.endsWith('.mp4') && videoItem.kind === 'video');
check('video 条目带上标题', videoItem && videoItem.title === '鬼刀');

// scene 条目：主文件是 scene.pkg，浏览器放不了，必须退回 preview
const sceneItem = chooseMedia(
  ['scene.pkg', 'preview.jpg', 'project.json'],
  { title: 'White China Dress Girl', type: 'scene', file: 'scene.json', preview: 'preview.jpg' },
);
check('scene 条目退回预览图', sceneItem && sceneItem.name === 'preview.jpg' && sceneItem.kind === 'image');
check('scene 条目标题保留', sceneItem && sceneItem.title === 'White China Dress Girl');

// image 条目
const imageItem = chooseMedia(
  ['wallpaper.png', 'project.json'],
  { title: '静图', type: 'image', file: 'wallpaper.png', preview: 'preview.jpg' },
);
check('image 条目取主文件', imageItem && imageItem.name === 'wallpaper.png' && imageItem.kind === 'image');

// project.json 存在但主文件与预览都不可用 → 该条目放弃（不能拿 json 当壁纸）
const broken = chooseMedia(['project.json', 'readme.txt'], { title: '坏的', type: 'web', file: 'index.html', preview: 'nope.txt' });
check('不可播放的条目返回 null', broken === null);

// ---------- 3. 普通目录（没有 project.json）----------
const plainVideo = chooseMedia(['clip.mp4', 'a.jpg'], null);
check('普通目录优先视频', plainVideo && plainVideo.kind === 'video' && plainVideo.name === 'clip.mp4');
const plainImg = chooseMedia(['b.jpg', 'c.png'], null);
check('普通目录只有图片时取图片', plainImg && plainImg.kind === 'image' && plainImg.name === 'b.jpg');
check('空目录没有素材', chooseMedia([], null) === null);
check('只有无关文件的目录没有素材', chooseMedia(['notes.txt', 'project.json'], null) === null);

// pickAll：普通目录里每张图各自成项
const all = pickAll(['a.jpg', 'b.png', 'clip.mp4', 'notes.txt', 'project.json']);
check('pickAll 过滤掉非素材文件', all.length === 3);
check('pickAll 视频排在前面', all[0].name === 'clip.mp4');
check('pickAll 图片按原序', all[1].name === 'a.jpg' && all[2].name === 'b.png');
check('pickAll 空数组', pickAll([]).length === 0);
check('pickAll 非数组入参不炸', pickAll(null).length === 0);

// ---------- 4. 排序 ----------
const sorted = sortItems([
  { title: '壁纸 10' }, { title: '壁纸 2' }, { title: 'Aardvark' }, { title: '壁纸 1' },
]).map(x => x.title);
check('数字标题按数值排序（2 在 10 前）', sorted.indexOf('壁纸 2') < sorted.indexOf('壁纸 10'));
check('数字标题与其它标题都保留', sorted.length === 4);

// ---------- 5. 切换时机 ----------
// 视频播完模式：视频不按间隔切（靠 ended 事件），定时器只是防卡死的兜底
check('video-end 模式下视频用兜底时长（30 分钟）', switchDelayMs('video', { switchMode: 'video-end', intervalSec: 10 }) === 30 * 60 * 1000);
check('video-end 模式下图片按间隔换', switchDelayMs('image', { switchMode: 'video-end', intervalSec: 30 }) === 30000);
// 定时模式：所有壁纸都按间隔换，视频会被截断
check('timer 模式下视频按间隔换', switchDelayMs('video', { switchMode: 'timer', intervalSec: 10 }) === 10000);
check('timer 模式下图片按间隔换', switchDelayMs('image', { switchMode: 'timer', intervalSec: 60 }) === 60000);
check('间隔小于 5 秒时夹到 5 秒', switchDelayMs('image', { switchMode: 'timer', intervalSec: 1 }) === 5000);
check('间隔非法时用默认 30 秒', switchDelayMs('image', { switchMode: 'timer', intervalSec: 'abc' }) === 30000);
check('未指定切换方式时按视频播完处理', switchDelayMs('video', { intervalSec: 10 }) === 30 * 60 * 1000);

console.log(`\n结果: ${fail ? fail + ' 项失败' : '全部通过'}`);
process.exit(fail ? 1 : 0);
