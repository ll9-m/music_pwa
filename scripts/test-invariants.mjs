// 不变量静态检查：node scripts/test-invariants.mjs
//
// 为什么需要它：本次整改修掉的多条缺陷都是「改回去也不会报错」的那类
// （一个超时包裹、一个数组顺序、一个缓存作用域），靠行为测试很难覆盖，
// 而它们一旦回退，症状又极具迷惑性（卡死、错根、白屏）。
// 这个脚本把关键不变量写成源码级断言，让回归在 CI/本地都能被立刻抓住。
//
// ENFORCED：已经修复并开始强制的编号。新修复落地时把编号加进来即可。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = {};   // 按需读取并缓存
function read(p) {
  if (src[p] == null) src[p] = fs.readFileSync(path.join(ROOT, p), 'utf8');
  return src[p];
}

// 取某个函数的源码片段（按函数名找起始位置，再截到下一个顶层 function 之前）
function fn(code, name) {
  const i = code.indexOf(`function ${name}`);
  if (i < 0) return '';
  const rest = code.slice(i + 1);
  const j = rest.search(/\n(?:export )?(?:async )?function \w/);
  return j < 0 ? code.slice(i) : code.slice(i, i + 1 + j);
}

const CHECKS = [
  {
    id: 'D1', file: 'js/metadata.js', desc: 'MP4 data 原子体按规范取 [type(1)+locale(3)]，payload 偏移为 4',
    test: (s) => fn(s, 'readIlstItem').includes('b.subarray(4)') && !fn(s, 'readIlstItem').includes('b.subarray(8)'),
  },
  {
    id: 'D2', file: 'js/metadata.js', desc: 'ID3 分支在标签被截断时会用更大的窗口重读',
    test: (s) => /magic\.startsWith\('ID3'\)/.test(s) && /r\.truncated/.test(s),
  },
  {
    id: 'D3', file: 'js/scanner.js', desc: 'scan() 内的权限查询有超时包裹（失效句柄不再永久挂起）',
    test: (s) => fn(s, 'scan').includes('withTimeout('),
  },
  {
    id: 'D4', file: 'js/scanner.js', desc: 'authorizeSavedHandle 对 musicDir 用 unshift 置首（主目录不会被解析到错误根）',
    test: (s) => fn(s, 'authorizeSavedHandle').includes('unshift'),
  },
  {
    id: 'D5', file: 'js/ui.js', desc: 'promptDialog 的取消路径统一收口（close + remove），不再残留遮罩',
    test: (s) => {
      const f = fn(s, 'promptDialog');
      return f.includes('done(') && !/resolve\(null\);?\s*\n\s*\}/.test(f);
    },
  },
  {
    id: 'D7', file: 'sw.js', desc: 'Service Worker 只清理本应用前缀的缓存，不误删同域其他站点',
    test: (s) => /local-music-pwa-/.test(s) && !/keys\.filter\(\(k\) => k !== CACHE\)/.test(s),
  },
  {
    id: 'D8', file: 'js/views.js', desc: '导入备份对同名播放列表取并集，不再覆盖本地条目',
    test: (s) => /local\?\.rels/.test(s) && /const add = /.test(s),
  },
  {
    id: 'D9', file: 'index.html', desc: '启动引导的缓存清理有异常保护，失败也继续加载应用',
    test: (s) => /try\s*\{[\s\S]*caches\.keys[\s\S]*\}\s*catch/.test(s),
  },
  {
    id: 'D21', file: 'js/lyrics.js', desc: '同一时间戳的歌词行合并文本而不是丢弃',
    test: (s) => /prev\.text = prev\.text \?/.test(s),
  },
  {
    id: 'D23', file: 'js/lyrics.js', desc: 'KRC 翻译行出现在正文之前时先暂存再合并',
    test: (s) => /pending/.test(s),
  },
  {
    id: 'D26', file: 'js/db.js', desc: 'openDB 处理 onblocked（跨标签页升级不再永久挂起）',
    test: (s) => /onblocked/.test(s),
  },
  {
    id: 'D13', file: 'js/views.js', desc: 'loadFromDB 原地合并曲目对象（player/np 持有的引用不会变陈旧）',
    test: (s) => /Object\.assign\(old, t/.test(s),
  },
  {
    id: 'D14', file: 'js/player.js', desc: 'load() 失败回滚 currentTrack（界面与实际播放内容一致）',
    test: (s) => /state\.currentTrack = prevTrack/.test(s),
  },
  {
    id: 'D15', file: 'js/scanner.js', desc: '未变更文件也会回写新增的歌词映射',
    test: (s) => /old\.lrc = lrc/.test(s),
  },
  {
    id: 'D16', file: 'js/main.js', desc: '按钮聚焦时空格键留给控件本身',
    test: (s) => /onControl/.test(s),
  },
  {
    id: 'D17', file: 'js/views.js', desc: 'EQ 滑块调用 paintRange（填充进度可见）',
    test: (s) => /paintRange\(inp\)/.test(s),
  },
  {
    id: 'D18', file: 'js/views.js', desc: '虚拟卡片（喜欢/最近播放）不再渲染无响应的「⋯」',
    test: (s) => /c\.pl \? `<button class="icon-btn small pl-more/.test(s),
  },
  {
    id: 'D19', file: 'js/np.js', desc: '队列定位只滚动抽屉自身（不再连带滚动主页面）',
    test: (s) => !/\.scrollIntoView\(/.test(s),
  },
  {
    id: 'D20', file: 'js/scanner.js', desc: '并发扫描返回 skipped，界面提示不再误导',
    test: (s) => /skipped: true/.test(s),
  },
  {
    id: 'D24', file: 'js/eq.js', desc: 'WebAudio 初始化失败后复位并退避（不泄漏 Context、不永久失效）',
    test: (s) => /failedAt/.test(s) && /ctx = null/.test(s),
  },
  {
    id: 'D25', file: 'js/np.js', desc: '拖动标志按滑块独立跟踪并能复位（进度条不会永久冻结）',
    test: (s) => /seekDragging/.test(s) && /pointercancel/.test(s),
  },
  {
    id: 'D27', file: 'js/scanner.js', desc: '曲目被移除前先保存喜欢与播放统计（换源/清库不丢状态）',
    test: (s) => /STATE_PREFIX/.test(s),
  },
  {
    id: 'D28', file: 'js/scanner.js', desc: '写库前合并最新记录（扫描期间的播放计数不会被旧快照覆盖）',
    test: (s) => /getTracksByRels/.test(s),
  },
  {
    id: 'D29', file: 'js/metadata.js', desc: 'UTF-8 判定不再要求含 CJK（西文/西里尔标签不再乱码）',
    test: (s) => !/u4e00-\\u9fff/.test(s),
  },
  {
    id: 'D30', file: 'server.js', desc: '支持后缀 Range（bytes=-N 返回文件末尾）',
    test: (s) => /stat\.size - n/.test(s),
  },
  {
    id: 'D31', file: 'server.js', desc: '文件流错误被接住（不会让 Node 进程崩溃）',
    test: (s) => /stream\.on\('error'/.test(s),
  },
];

// 尚未修复的编号：只提示、不失败（修复落地后移入 ENFORCED）
const ENFORCED = new Set(['D1', 'D2', 'D3', 'D4', 'D5', 'D7', 'D8', 'D9', 'D13', 'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D20', 'D21', 'D23', 'D24', 'D25', 'D26', 'D27', 'D28', 'D29', 'D30', 'D31']);

let pass = 0, fail = 0, pending = 0;
for (const c of CHECKS) {
  if (!ENFORCED.has(c.id)) {
    console.log(`○ 待实施 ${c.id}  ${c.desc}`);
    pending++;
    continue;
  }
  let ok = false;
  try { ok = !!c.test(read(c.file)); } catch { ok = false; }
  if (ok) { pass++; console.log(`PASS ${c.id}  ${c.desc}`); }
  else { fail++; console.error(`FAIL ${c.id}  ${c.desc}  (${c.file})`); }
}

console.log(`\n=== 结果 ===\n通过 ${pass} / ${pass + fail}（另有 ${pending} 项待实施）`);
process.exit(fail ? 1 : 0);
