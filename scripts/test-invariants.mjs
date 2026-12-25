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
    id: 'D8', file: 'js/views-settings.js', desc: '导入备份对同名播放列表取并集，不再覆盖本地条目',
    test: (s) => /local\?\.rels/.test(s) && /const add = /.test(s),
  },
  {
    id: 'D9', file: 'js/boot.js', desc: '启动引导的缓存维护有异常保护，失败也继续加载应用',
    test: (s) => /try\s*\{[\s\S]*caches\.keys[\s\S]*\}\s*catch/.test(s) && /<script type="module" src="js\/boot\.js">/.test(read('index.html')),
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
    id: 'D13', file: 'js/views-load.js', desc: 'loadFromDB 原地合并曲目对象（player/np 持有的引用不会变陈旧）',
    test: (s) => /Object\.assign\(old, t/.test(s) && /mergeTracks\(list, byRel\)/.test(read('js/views.js')),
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
    id: 'D17', file: 'js/views-settings.js', desc: 'EQ 滑块调用 paintRange（填充进度可见）',
    test: (s) => /paintRange\(inp\)/.test(s),
  },
  {
    id: 'D18', file: 'js/views-pages.js', desc: '虚拟卡片（喜欢/最近播放）不再渲染无响应的「⋯」',
    test: (s) => /c\.pl \? `<button class="icon-btn small pl-more/.test(s),
  },
  {
    id: 'D19', file: 'js/np-queue.js', desc: '队列定位只滚动抽屉自身（不再连带滚动主页面）',
    test: (s) => !/\.scrollIntoView\(/.test(s) && /list\.scrollTop = Math\.max\(0, cur\.offsetTop/.test(s),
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
    id: 'D25', file: 'js/np-shared.js', desc: '拖动标志按滑块独立跟踪并能复位（进度条不会永久冻结）',
    test: (s) => /seekDragging/.test(s) && /pointercancel/.test(s) && /pointerup/.test(s) && /'blur'/.test(s),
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
  {
    id: 'D10', file: 'js/views-query.js', desc: '搜索防抖可取消（清空/换页时能立刻丢弃待执行结果）',
    test: (s) => fn(s, 'bindSearch').includes('return debounced') && /debounced\.cancel\(\)/.test(s),
  },
  {
    id: 'D11', file: 'js/views-query.js', desc: 'IME 组合期间不触发过滤（拼音能正常上屏）',
    test: (s) => /compositionstart/.test(s) && /compositionend/.test(s) && /if \(!composing\)/.test(s),
  },
  {
    id: 'D12', file: 'js/views.js', desc: '文件夹详情带 key，导航签名优先用 key（跨文件夹自动退出多选）',
    test: (s) => /nav\.detail\.key \?\? nav\.detail\.path/.test(s),
  },
  {
    id: 'D32', file: 'sw.js', desc: 'SW 安装校验缓存完整性；install 不抢先接管；controllerchange 监听先于 register',
    test: (s) => {
      const html = read('index.html');
      const boot = read('js/boot.js');
      return /throw new Error\('资源缓存失败/.test(s)
        // install 内 skipWaiting 会在会话中途接管并删旧缓存，正在加载的旧页面随即断资源
        && !/\.then\(\(\) => self\.skipWaiting\(\)\)/.test(s)
        && /<script type="module" src="js\/boot\.js">/.test(html)
        && /import '\.\/main\.js'/.test(boot)
        && boot.indexOf('controllerchange') >= 0
        && boot.indexOf('controllerchange') < boot.indexOf('.register(\'sw.js\'');
    },
  },
  {
    id: 'Q2', file: 'js/ambient.js', desc: '涟漪在作用半径外早退（省掉每顶点的 exp/sin）',
    test: (s) => /if \(w < -3\.5 \|\| w > 3\.5\) continue;/.test(s),
  },
  {
    id: 'Q3', file: 'js/ambient.js', desc: '静态天空预渲染到离屏画布（不再每帧重建全屏渐变）',
    test: (s) => /function buildSkyLayer\(\)/.test(s) && /S\.sky = document\.createElement\('canvas'\)/.test(s),
  },
  {
    id: 'Q5', file: 'sw.js', desc: '静态资源缓存优先且不回写，避免旧 worker 混写新版本文件',
    test: (s) => /const cached = await cache\.match\(req\)/.test(s)
      && /if \(cached\) return cached;/.test(s)
      && !/cache\.put\(req, copy\)/.test(s)
      && !/cache\.put\(key,/.test(s),
  },
  {
    id: 'Q7', file: 'js/player.js', desc: '播放状态拆成 playstate（队列）与 playpos（位置）两条键，避免整队写放大',
    test: (s) => /kvSet\('playstate'/.test(s) && /kvSet\('playpos'/.test(s),
  },
  {
    id: 'Q10', file: 'js/np.js', desc: '频谱画布不可见时停帧（不空跑 60fps）',
    test: (s) => /canvas\.offsetParent !== null/.test(s),
  },
  {
    id: 'V4', file: 'css/views.css', desc: '徽章/勾选的前景色统一走 --on-accent（暗色主题对比度达标）',
    test: (s) => ((s + read('css/player.css')).match(/var\(--on-accent\)/g) || []).length >= 3,
  },
  {
    id: 'V6', file: 'js/views-pages.js', desc: '歌曲/专辑/歌手三页统一用 mountSearch（清除按钮 + Esc）',
    test: (s) => (s.match(/mountSearch\(/g) || []).length >= 3,
  },
  {
    id: 'K3', file: 'js/util.js', desc: 'extOf/dirOf/nameOf 收敛到 util.js，scanner/views 不再各写一份',
    test: (s) => /export const extOf/.test(s) && /export const dirOf/.test(s) && /export const nameOf/.test(s)
      && /from '\.\/util\.js'/.test(read('js/scanner.js'))
      && /from '\.\/util\.js'/.test(read('js/views-pages.js')),
  },
  {
    id: 'CACHE', file: 'js/boot-sync.js', desc: '应用与 SW 使用的 CACHE 一致（不一致会互删缓存导致首屏白屏）',
    test: (s) => {
      const m = s.match(/APP_CACHE = '([^']+)'/);
      const sw = read('sw.js').match(/const CACHE = '([^']+)'/);
      return !!(m && sw && m[1] === sw[1] && /APP_CACHE/.test(read('js/boot.js')));
    },
  },
  {
    id: 'WP1', file: 'sw.js', desc: '壁纸背景的新模块进入预缓存清单（离线也要能用）',
    test: (s) => /'\.\/js\/wallpaper\.js'/.test(s) && /'\.\/js\/wallpaper-lib\.js'/.test(s),
  },
  {
    id: 'WP2', file: 'js/wallpaper.js', desc: '壁纸接管背景时必须关掉程序化海面（两者同开会白白烧 CPU）',
    test: (s) => /ambient\.setEnabled\(false\)/.test(s) && /ambient\.syncTheme\(\)/.test(s),
  },
  {
    id: 'WP3', file: 'js/views-settings.js', desc: '设置页提供壁纸背景开关与目录选择入口',
    test: (s) => /id="swWallpaper"/.test(s) && /id="btnPickWp"/.test(s) && /wallpaper\.applyPrefs\(\)/.test(s),
  },
  {
    id: 'WP4', file: 'js/views-settings.js', desc: '设置页提供切换方式（播完/定时）与填充方式（不放大/完整/铺满）',
    test: (s) => /id="wpSwitch"/.test(s) && /id="wpFit"/.test(s) && /video-end/.test(s) && /wallpaperFit/.test(s),
  },
  {
    id: 'WP5', file: 'css/base.css', desc: '壁纸默认不放大：前景按原始像素显示，铺满裁切只是可选项',
    test: (s) => /fit-blur \.wp-media/.test(s) && /max-width: 100%/.test(s) && /fit-cover \.wp-media/.test(s),
  },
  {
    // 填充方式的 class 挂在 .wp-slide 上；选择器若写成 #wallpaperLayer.fit-xxx 就永远匹配不上，
    // 三种方式实际只生效默认那种（曾经踩过）。
    id: 'WP6', file: 'css/base.css', desc: '填充方式的 CSS 选择器作用域正确（挂在 .wp-slide 上而不是 #wallpaperLayer）',
    test: (s) => /\.wp-slide\.fit-(blur|contain|cover) \.wp-media/.test(s) && !/#wallpaperLayer\.fit-/.test(s),
  },
  {
    id: 'WP7', file: 'js/wallpaper.js', desc: '定时切换模式下视频播完不推进（否则两种切换方式行为一样）',
    test: (s) => /addEventListener\('ended'/.test(s) && /wallpaperSwitch === 'timer'/.test(s),
  },
  {
    // ambient.js 没有导出 enabled（它在内部分配给 S），读到的永远是 undefined：
    // 拿它做「状态已一致」的早退判断等于恒假，形同虚设；哪天有人把它导出了，
    // 早退就会变成真 bug——运行中打开壁纸时壁纸永远不接管。
    id: 'WP8', file: 'js/wallpaper.js', desc: '壁纸与海面的交接不依赖 ambient.enabled（该字段未导出，读到的恒为 undefined）',
    test: (s) => !/ambient\.enabled/.test(s)
      && /ambient\.setEnabled\(false\)/.test(s) && /ambient\.syncTheme\(\)/.test(s)
      && !/export const enabled|export let enabled/.test(read('js/ambient.js')),
  },
  {
    id: 'T1', file: 'sw.js', desc: '封面染色的新模块进入预缓存清单（离线也要能用）',
    test: (s) => /'\.\/js\/tint\.js'/.test(s),
  },
  {
    // 模块写了却忘了 init：功能静默失效，界面上看不出任何异常
    id: 'T2', file: 'js/main.js', desc: 'tint.init() 在启动流程里被调用',
    test: (s) => /import \* as tint from '\.\/tint\.js'/.test(s) && /tint\.init\(\)/.test(s),
  },
  {
    id: 'T3', file: 'js/views-settings.js', desc: '设置页提供封面氛围染色开关',
    test: (s) => /id="swTint"/.test(s) && /setPref\('tintOn'/.test(s) && /tint\.refresh\(\)/.test(s),
  },
  {
    // 色雾层若不挂在 html.tint-on 下，没有封面时也会给界面罩一层默认色
    id: 'T4', file: 'css/base.css', desc: '染色规则只在 html.tint-on 下生效，玻璃主题不叠色雾层',
    test: (s) => /html\.tint-on #tintLayer/.test(s) && /html\[data-theme="glass"\] #tintLayer \{ display: none/.test(s),
  },
  {
    // 壁纸目录句柄与音乐根共用一张 handles 表；不过滤的话壁纸里的 .opus/.webm 会被当成歌曲扫进音乐库
    id: 'SC1', file: 'js/scanner.js', desc: '恢复/授权句柄时只认 musicDir 与 root: 前缀（壁纸目录句柄不能被当成音乐根）',
    test: (s) => /const isMusicKey/.test(s)
      && fn(s, 'restoreSavedRoot').includes('isMusicKey(rec && rec.key)')
      && fn(s, 'authorizeSavedHandle').includes('isMusicKey(rec.key)'),
  },
  {
    // 漏一个样式文件进预缓存：本地一切正常，离线打开就是无样式页面
    id: 'C1', file: 'index.html', desc: 'index.html 里链接的每个样式表都在 SW 预缓存清单里',
    test: (s) => {
      const sw = read('sw.js');
      const linked = [...s.matchAll(/href="css\/([a-z0-9-]+\.css)"/g)].map((m) => './css/' + m[1]);
      return linked.length > 0 && linked.every((u) => sw.includes("'" + u + "'"));
    },
  },
  {
    id: 'M1', file: 'sw.js', desc: '动效模块的样式与脚本都进入预缓存清单（离线也要有动效）',
    test: (s) => /'\.\/css\/motion\.css'/.test(s) && /'\.\/js\/motion\.js'/.test(s)
      && /css\/motion\.css/.test(read('index.html')),
  },
  {
    id: 'M2', file: 'js/main.js', desc: 'motion.init() 在启动流程里被调用（否则 html.motion-on 永远加不上）',
    test: (s) => /import \* as motion from '\.\/motion\.js'/.test(s) && /motion\.init\(\)/.test(s),
  },
  {
    // 规则若不挂在 html.motion-on 下，脚本没跑时入场动画的 from 状态会把内容藏起来
    id: 'M3', file: 'css/motion.css', desc: '所有动效规则都挂在 html.motion-on 下，且不给 #view 本身加 transform',
    test: (s) => {
      const rules = s.split('\n').filter((l) => /^\s*(html|#|\.|@keyframes)/.test(l) && !/^\s*\/\*/.test(l));
      const bare = rules.filter((l) => !/html\.motion-on|@keyframes|^\s*\}/.test(l) && /\{/.test(l));
      return bare.length === 0 && !/#view[^{]*\{[^}]*transform/.test(s);
    },
  },
  {
    id: 'E1', file: 'js/views-settings.js', desc: '设置页提供海面省电模式开关，且 ambient 暴露 applyPrefs',
    test: (s) => /id="swAmbientEco"/.test(s) && /setPref\('ambientLowPower'/.test(s) && /ambient\.applyPrefs\(\)/.test(s)
      && /export function applyPrefs/.test(read('js/ambient.js')) && /ambientLowPower: false/.test(read('js/prefs.js')),
  },
  {
    // 普通文件夹里的网页也要认：以前只有带 project.json 的壁纸引擎条目才认 HTML
    id: 'W3', file: 'js/wallpaper.js', desc: '扫描普通目录时把 index.html / 任意 .html 当成网页壁纸',
    test: (s) => /pickWeb\(/.test(s) && /entry: web/.test(s),
  },
  {
    id: 'W4', file: 'js/wallpaper.js', desc: '切走之后停掉上一张的视频 / 网页壁纸（不留在后台解码和出声）',
    test: (s) => /cur\.querySelectorAll\(.iframe.\)/.test(s) && /v\.pause\(\)/.test(s),
  },
  {
    // 短视频在定时模式里播完就冻在最后一帧：必须 loop 播到切换时刻
    id: 'W1', file: 'js/wallpaper.js', desc: '定时切换模式下短视频循环播放（否则会冻在最后一帧）',
    test: (s) => /v\.loop = prefs\(\)\.wallpaperSwitch === 'timer'/.test(s),
  },
  {
    id: 'W2', file: 'js/views-settings.js', desc: '设置页提供壁纸上一张 / 下一张',
    test: (s) => /id="btnWpPrev"/.test(s) && /id="btnWpNext"/.test(s) && /wallpaper\.prevItem\(\)/.test(s),
  },
  {
    // 迁移不落盘的话，用户后来手动改回的选择会在下次启动被再覆盖一遍
    id: 'P1', file: 'js/prefs.js', desc: '偏好迁移结果要写回 localStorage',
    test: (s) => /migrated = true/.test(s) && /if \(migrated\)/.test(s) && /localStorage\.setItem\(KEY/.test(s),
  },
  {
    id: 'B1', file: 'sw.js', desc: '播放条频谱的样式与脚本都进入预缓存清单',
    test: (s) => /'\.\/css\/pb-spectrum\.css'/.test(s) && /'\.\/js\/pb-spectrum\.js'/.test(s)
      && /css\/pb-spectrum\.css/.test(read('index.html')),
  },
  {
    id: 'B2', file: 'js/main.js', desc: 'pbSpectrum.init() 在启动流程里被调用（否则画布不会建）',
    test: (s) => /import \* as pbSpectrum from '\.\/pb-spectrum\.js'/.test(s) && /pbSpectrum\.init\(\)/.test(s),
  },
  {
    id: 'B3', file: 'js/views-settings.js', desc: '设置页提供播放条频谱开关，且界面版本与 package.json 一致',
    test: (s) => {
      const m = read('js/views.js').match(/APP_VERSION = '([^']+)'/);
      const pkg = JSON.parse(read('package.json')).version;
      return /id="swBarSpec"/.test(s) && /setPref\('barSpectrumOn'/.test(s) && /pbSpectrum\.sync\(\)/.test(s)
        && !!m && m[1] === pkg && new RegExp(`版本 \\$\\{appVersion\\}`).test(s);
    },
  },
];

// 尚未修复的编号：只提示、不失败（修复落地后移入 ENFORCED）
const ENFORCED = new Set([
  'D1', 'D2', 'D3', 'D4', 'D5', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12',
  'D13', 'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D20', 'D21', 'D23',
  'D24', 'D25', 'D26', 'D27', 'D28', 'D29', 'D30', 'D31', 'D32',
  'Q2', 'Q3', 'Q5', 'Q7', 'Q10',
  'V4', 'V6',
  'K3', 'CACHE',
  'WP1', 'WP2', 'WP3', 'WP4', 'WP5', 'WP6', 'WP7', 'WP8',
  'T1', 'T2', 'T3', 'T4', 'C1', 'E1', 'W1', 'W2', 'W3', 'W4', 'P1',
  'SC1', 'M1', 'M2', 'M3', 'B1', 'B2', 'B3',
]);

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
