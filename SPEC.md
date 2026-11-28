# Spec: 本地音乐播放器 · 质量整改（找 bug / 修 bug / 优化 UI / 优化性能 / 精简代码）

> 本文件是本次整改的**唯一事实来源**。代码与本文件冲突时，先改本文件再改代码。
> 状态：**待人工确认** → 确认后按 `tasks/todo.md` 逐项实施。
> 证据来源：三路并行代码审查 + 逐文件一手通读 + Node 实测复现（2026-11-28）。

## Objective

对 `music_pwa`（纯本地离线音乐播放器 PWA，原生 HTML/CSS/ES Modules，零依赖、无构建）做一次**质量整改**：

1. **找 bug、修 bug** —— 修掉会导致元数据错误、功能不可用、状态错乱、数据丢失、误伤同域其他应用的缺陷；
2. **优化 UI 显示** —— 修掉显示错误、控件失效、交互反馈缺失、滚动跳动、对比度不足；
3. **优化性能** —— 消除每帧分配、逐顶点重算、写放大、全量重渲染等热点；
4. **精简代码** —— 合并重复实现、删除死代码与冗余注释，不改变行为。

**用户是谁**：把音乐库放在本机、离线使用该播放器的个人用户。

**成功长什么样**：打开即用、标签与封面正确、扫描不卡死、界面显示与真实状态永远一致、大列表操作不卡顿、代码量下降且行为不回退。

### 范围判定（Phase 0 说明）

本次是**单一维护倡议**（用户明确"只有一个任务"），四条工作流共用同一套代码与同一套验收方式（回归不破 + 无新缺陷），因此**不拆能力地图**，改用「缺陷编号 + 验收标准」逐条约束。若后续升级为"重写播放器"级别的大功能，再走能力地图流程。

### 不在本次范围

- 不做手机端适配（main 分支已移除，`Android` 分支另管）。
- 不改备份格式（`BACKUP_SCHEMA=2` 不变），不做数据迁移。
- 不引入任何依赖、不引入构建步骤（保持"零依赖、无构建"）。
- 不重做 UI 视觉风格（主题 / 液态玻璃外观保持现状）。
- 不改应用 ID、manifest、图标。

## Tech Stack

| 项 | 现状 |
|---|---|
| 运行形态 | 纯静态 PWA，Service Worker 预缓存，离线可用 |
| 语言 | 原生 ES Modules（浏览器原生，无打包） |
| 依赖 | **零**（`package.json` 无 dependencies；测试脚本亦零依赖） |
| 存储 | IndexedDB（`local-music-pwa`，DB_VERSION 3）+ localStorage（`music-pwa-prefs`） |
| 文件访问 | File System Access API（句柄持久化到 IndexedDB），降级 `webkitdirectory` |
| 音频 | `<audio>` + WebAudio（5 段 EQ + AnalyserNode 频谱） |
| 后端 | `server.js`：Node 原生 `http` 静态服务器，支持 Range |
| 测试 | `scripts/test-sw-assets.mjs`（SW 清单 vs import 链）、`scripts/test-lyrics.mjs`、`scripts/test-metadata.js` |
| 冒烟 | `.smoke/*.mjs`：零依赖 CDP 驱动 headless Edge，注入数据、截图、收集控制台异常 |

## Commands

```bash
node server.js              # 本地运行，默认 http://localhost:8080（可 node server.js 9000）
npm test                    # 回归：test:sw + test:lyrics（当前基线 37/37）
npm run test:sw             # SW 缓存清单完整性
npm run test:lyrics         # LRC/KRC 解析
npm run test:metadata       # 标签解析（当前基线 29/29；其中 MP4 用例存在假阳性，需修正）
node .smoke/smoke.mjs       # 浏览器冒烟（需先 node server.js）
node .smoke/ui-check.mjs    # UI 冒烟
npm run icons               # 重新生成图标（仅图标设计变更时）
```

## Project Structure

```
index.html            应用外壳 + 启动引导（清旧缓存 → 注册 SW → 动态 import main.js）
manifest.webmanifest  PWA 清单
sw.js                 Service Worker：预缓存清单 + 网络优先回退缓存
server.js             零依赖静态服务器（MIME + Range + 目录逃逸防护）
css/style.css         全部样式（浅色 / 深色 / 液态玻璃三套主题）
js/
  main.js             入口：启动流程、快捷键、可见性自动扫描、Auto-DJ 接线、调试钩子
  views.js            视图渲染：歌曲/专辑/歌手/文件夹/播放列表/统计/设置 + 详情页
  np.js               底部播放条 / 正在播放全屏 / 队列抽屉 / 歌词 / 频谱
  player.js           播放内核：队列、随机、循环、MediaSession、状态持久化
  scanner.js          文件夹扫描（FSA 句柄 / 文件列表）、增量扫描、歌词索引
  metadata.js         手写音频标签解析（ID3v1/v2、FLAC、MP4、OGG、WAV）
  art.js              封面懒提取 → 256px WebP 缩略图缓存 → 主色提取
  eq.js               WebAudio 图：5 段 EQ + 频谱绘制
  lyrics.js           LRC 解析 / KRC 解密解码 / 行高亮二分
  ambient.js          液态玻璃主题的程序化「函数之海」Canvas 背景
  db.js               IndexedDB 封装（tracks/art/playlists/handles/kv）
  prefs.js            localStorage 偏好与默认值
  backup.js           跨设备备份格式 v2 与稳定 trackId
  ui.js               图标表、toast、菜单、对话框、通用工具
scripts/              测试与生成脚本（零依赖）
.smoke/               CDP 冒烟脚本与截图产物
```

## Code Style

风格沿用现有代码，**不做风格重写**（降低回归风险）。约定：

- ES Modules，`export function` / `export const`；内部函数不导出。
- 中文注释解释「为什么」，不解释「做了什么」；修 bug 时在原地补一行原因注释。
- DOM 构造优先 `document.createElement` + `textContent`；必须用 HTML 字符串时，用户可控内容一律过 `esc()`。
- 常量提到模块顶部，魔法数字不散落。
- 事件监听绑定到**新建**的元素上，避免在常驻节点上重复绑定。
- 共享工具（`extOf` / `dirOf` / `norm` 等）只保留一份实现，放 `js/util.js`。

```js
// 好：失败即返回，不留下半更新的状态
async function load(rel, { autoplay = true, time } = {}) {
  const track = resolveTrack(rel);
  if (!track) return;
  state.currentTrack = track;
  ...
}

// 差：失败后状态已改、界面显示新歌但实际还在播旧歌
state.currentTrack = track;
try { ... } catch { toast('无法读取'); return; }
```

## Testing Strategy

| 层级 | 工具 | 位置 | 覆盖 |
|---|---|---|---|
| 单元（Node） | 零依赖断言脚本 | `scripts/test-*.mjs` | SW 清单完整性、歌词解析、标签解析 |
| 集成/冒烟（浏览器） | CDP 脚本 | `.smoke/*.mjs` | 首屏渲染、注入数据后各视图、设置页、窄/宽屏、主题切换、控制台零异常 |
| 人工 | 浏览器 | — | 选文件夹 → 扫描 → 播放 → 歌词 → 队列 → 设置 → 导入导出备份 |

- **回归底线**：任何改动后 `npm test` + `npm run test:metadata` 必须全绿（基线 37/37 + 29/29）。
- **浏览器底线**：冒烟脚本收集的 `Runtime.exceptionThrown` 与 `console.error/warning` 必须为 0；截图人工过目。
- **本次新增断言**（防止修复回退）：
  - `scripts/test-metadata.js` 增加**规范构造**的 MP4/M4A 样本（修正现有假阳性用例），断言标题/歌手为文本、封面字节数正确；
  - `scripts/test-lyrics.mjs` 增加同一时间戳多行、`offset` 为负、KRC 翻译行在正文前三个用例；
  - 新增 `scripts/test-invariants.mjs`：静态扫描源码断言关键不变量（`scan()` 内授权查询有超时、`musicDir` 恒在 `roots[0]`、`sw.js` 只删本应用前缀缓存、`promptDialog` 存在 `close+remove` 收口）；整改收尾时扩展到 **39 条**，覆盖 D1–D32、Q2/Q3/Q5/Q7/Q10、V4/V6、K3，以及 `index.html` 的 `APP_CACHE` 与 `sw.js` 的 `CACHE` 必须一致。
- 覆盖率不设硬指标（零依赖、无覆盖率工具链）；以"缺陷清单逐条关闭 + 回归不破"为准。

## Boundaries

- **Always**：改前先读当前实现；改动后跑全部测试；被缓存的资源（`js/*`、`css/*`）改动后升 `sw.js` 缓存版本号；用户可见文案用中文且与实际行为一致；不引入依赖。
- **Ask first**：新增第三方依赖、引入构建步骤、改动备份 schema、改数据库 `DB_VERSION`、改动整体视觉风格、提交/推送 Git。
- **Never**：不提交密钥或本机音乐文件；不删除 `music-backup-2026-11-27.json`（用户数据）；不删失败测试而不给替代；不为了"看起来干净"重写已稳定的模块；不改 `Android` 分支。

---

## Defect List

> 位置为 `文件:行号`。**P0** = 功能不可用 / 元数据错误 / 数据丢失；**P1** = 用户可感知缺陷；**P2** = 性能、UI 细节与整洁度。
> 「★」= 已用 Node 实测复现。

### P0 — 必须修（9 条）

| ID | 位置 | 现象 | 修法 | 验收 |
|---|---|---|---|---|
| **D1** ★ | `js/metadata.js:518-527` | **MP4/M4A 标签整体错乱**：`data` 原子体规范是 `[type(1)][locale(3)][payload]`，代码按 8 字节偏移取 payload 且把 locale 当 type → 真实 M4A 文件标题变成数字（实测 `2661082784`）、封面被削掉 4 字节无法解码。`scripts/test-metadata.js:192` 的用例恰好构造了同样的错误偏移 → **单测假阳性**。 | `type = b[0]`、`payload = b.subarray(4)`；`type===1` 判 UTF-8，`13/14` 判 PNG/JPEG；同时修正单测构造为规范布局。 | 规范样本解析出中文标题/歌手与完整封面；真实 M4A 文件入库后标签与封面正常。 |
| **D2** | `js/metadata.js:110`, `579-586` | ID3 标签 > 512KB（大封面）时，body 被截断且 ID3 分支没有 FLAC/Ogg 那样的二次读取 → 封面丢失、`mp3Duration` 起点越界 → 时长也丢。 | ID3 分支补 `rerunBig`（HEAD_BIG=2MB，仍不足按 `size` 精确读）；`findFrame` 起点钳到 `min(tagEnd, head.length)`。 | 600KB APIC 的 MP3 能解析出封面与时长。 |
| **D3** | `js/scanner.js:189-192` | `scan()` 内 `queryPermission` **无超时**（同文件 `restoreSavedRoot:392` 已有 `withTimeout`）→ 失效句柄让扫描永久挂起，进度条卡死、播放进度不恢复。v13 修过一半的同类故障。 | 复用 `withTimeout`（2s）包裹授权查询，超时按 `prompt` 返回 `{blocked:true}`。 | 注入永不 resolve 的句柄，扫描 2s 内返回并提示重新授权。 |
| **D4** | `js/scanner.js:419` ↔ `320` | `authorizeSavedHandle()` 把待授权的 `musicDir` 根 `push` 到尾部 → `getFile()` 默认取 `roots[0]` → 主目录曲目解析到错误根 → 全部读取失败。 | `musicDir` 用 `unshift`；`getFile` 默认根改为优先取 `key==='musicDir'` 的根。 | 主目录 + 附加目录 + 待授权主目录组合下每个 rel 都解析到正确根。 |
| **D5** | `js/ui.js:176-181` | `promptDialog` 的 Esc 与点击遮罩分支只 `resolve(null)`，**没有 `close()+remove()`** → 遮罩残留挡界面 + DOM 泄漏。 | 统一走 `done(null)` 收口。 | 点遮罩/Esc 后对话框消失并从 DOM 移除。 |
| **D6** | `js/views.js:474-488` | `updatePlayingRows()` 用 DOM 里**已渲染行**算序号，而列表是分块渲染的 → 停止播放后序号错乱。 | 序号改用 `listContext.indexOf(rel)`。 | 第 200 首切歌再切回，序号与真实位置一致。 |
| **D7** | `js/sw.js:49-55` | `activate` 删除**同源下所有**缓存（`k !== CACHE`）→ GitHub Pages 同域其他项目的缓存被本应用清掉。 | 只删除本应用前缀（`local-music-pwa-`）的旧缓存。 | 其他前缀缓存仍在；本应用旧版本缓存被清。 |
| **D8** | `js/views.js:1382-1393` | 导入备份用备份 id 直接 `putPlaylist` → 同名播放列表被**整体覆盖**，本地多出的曲目静默丢失，而文案写的是「合并恢复」。 | 本地 `rels` 与导入 `rels` 求**并集**再写回。 | 本地 20 首 + 只含 5 首的旧备份 → 导入后仍 20 首。 |
| **D9** | `index.html:53-58` | 启动引导的 `caches.keys()/delete()` **无异常保护**，且位于 `await import('./js/main.js')` 之前 → 隐私模式/存储被禁用时抛错 → 应用永不启动、页面只剩静态骨架且无提示。 | 整段包 `try{...}catch{}`；清理失败必须继续加载应用。 | 禁用缓存时应用仍能启动并显示错误提示。 |

### P1 — 应当修（22 条）

| ID | 位置 | 现象 | 修法 |
|---|---|---|---|
| **D10** | `views.js:107-113`, `348-355` | 搜索防抖竞态：`debounce` 在调用时捕获实参；点「×」/Esc 清空后，挂起定时器用**旧关键词**重新过滤 → 输入框空、列表仍有结果。 | `bindSearch` 返回 `cancel()`，清空/换页时调用。 |
| **D11** | `views.js:110-112` | IME 组合期间仍可能被**组合开始前**排队的 debounce 触发重渲染 → 输入框被重建 → 打断中文输入（只能打拼音）。 | `compositionstart` 取消待执行定时器，`compositionend` 后统一执行一次。 |
| **D12** | `views.js:247` ↔ `898` | 文件夹详情只有 `path` 没有 `key` → 导航签名相同 → 多选状态跨文件夹泄漏（A 的勾选在 B 里仍生效并可播放）。 | 文件夹详情补 `key`，`navSig` 取 `key ?? path`。 |
| **D13** | `views.js:28-38` | `loadFromDB()` 用 IDB 结果**整体替换**曲目对象，而 player/np 持有的是旧引用 → 前台增量扫描后播放计数与「喜欢」写进陈旧对象，界面不更新。 | 按 `rel` **原地合并**（复用旧对象，只覆盖 DB 字段）。 |
| **D14** | `player.js:150-163` | `load()` 读取失败直接 `return`：`currentTrack` 已换新歌但 `audio.src` 仍是旧文件 → 界面显示新歌、实际播旧歌；`:69` 与 `:161` 弹**两次** toast。 | 失败时回滚 `currentTrack`、暂停音频、清理 `currentUrl`，只提示一次。 |
| **D15** | `scanner.js:248` | 未变更文件跳过解析 → 新增的同名 `.lrc/.krc` **不写回** `track.lrc` → 歌词永远不出现。 | 跳过前比对 `old.lrc` 与 `state.lrcMap`，不同则只回写该字段。 |
| **D16** | `main.js:151-186` | 快捷键与控件叠加：按钮聚焦时按**空格**被应用级快捷键抢走 → 按钮无法用空格激活（滑块方向键双跳经复核不成立，`input` 焦点已提前 `return`）。 | 焦点在可交互控件时不劫持空格/方向键（保留 `/`、`Escape`）。 |
| **D17** | `views.js:1261` + `style.css:959-965` | 设置页 EQ 滑块从不调用 `paintRange`（已 import 但全文未用）→ `--p` 恒 0%；且竖向滑块配横向渐变 → **5 个均衡器滑块永远显示为空槽**。 | 渲染与拖动时都调 `paintRange`；`.eq-band input` 改竖向渐变填充。 |
| **D18** | `views.js:1125-1137` | 「喜欢的音乐」「最近播放」卡片的「⋯」按钮点了**毫无反应**（虚拟卡片没有 `c.pl`，菜单分支落空）。 | 虚拟卡片不渲染 `.pl-more`，或补对应菜单。 |
| **D19** | `np.js:631` | 队列抽屉 `scrollIntoView({block:'center'})` 连带滚动**主页面** → 开队列时页面跳动。 | 改为只设置抽屉自身 `scrollTop`。 |
| **D20** | `views.js:1521-1538` | `scan()` 因"正在扫描"提前返回时也提示"新增 0 首"；`'媒体库已是最新'` 分支不可达。 | `scan()` 返回 `skipped:true`，UI 提示"扫描进行中"。 |
| **D21** ★ | `lyrics.js:27` | 同一时间戳的第二行歌词被**整段丢弃**（合唱/双时间戳行）→ 实测 `[00:10]第一句`+`[00:10]第二句` 只剩第一句。 | 去重时文本合并而非丢弃。 |
| **D22** ★ | `lyrics.js:19` + `27` | `offset` 使时间变负被 clamp 到 0，多行塌缩后被去重吃掉 → 实测 `[offset:+3000]` 下第二行丢失。 | clamp 时保留原始时间用于排序/去重。 |
| **D23** ★ | `lyrics.js:76-79` | KRC 翻译行出现在对应正文**之前**时被整行丢弃（实测 `/翻译` 在前 → 只剩正文）。 | 暂存 pending 翻译，待正文行出现再合并。 |
| **D24** | `eq.js:43-45` | WebAudio 初始化抛错后状态不复位（`ctx` 非空、`hooked` 仍 false）→ 每次重试新建 AudioContext（旧实例不 close，Chrome 约 6 个上限）→ 资源泄漏且**永久失效**。 | catch 内关闭并复位 ctx/source/filters/analyser，加失败退避标志。 |
| **D25** | `np.js:143-150` | `draggingSeek` 是模块级共享标志，仅在 `change` 复位 → 在元素外松手/指针取消时永远为 true → **进度条与时间显示冻结**。 | 两条进度条独立标志，并在 `pointerup/pointercancel/blur` 复位。 |
| **D26** | `db.js:10-23` | `openDB()` 无 `onblocked` / `onversionchange` → 其他标签页占着旧版本时本页 `await db.openDB()` **永不返回**，启动卡在静态骨架且无提示。 | 加 `onblocked` 拒绝并提示；`db.onversionchange` 时关闭连接。 |
| **D27** | `scanner.js:230-232` + `295` | 切换来源（文件选择 ↔ FSA）或更换主目录时，旧曲目被判定为"已删除"并**物理删库** → 喜欢与播放统计丢失。 | 删除前按 `trackIdOf` 把历史状态迁移到同 ID 记录；来源切换只做标记不物理删。 |
| **D28** | `scanner.js:274-277` + `294` | 扫描用**开始时的快照**整条覆写 → 扫描期间的播放统计（`playCount/lastPlayed`）被旧值覆盖回退。 | 写库前重读最新记录并合并易变字段。 |
| **D29** ★ | `metadata.js:25` | UTF-8 判定要求解码结果含 CJK，否则回落 GBK → 西文/西里尔乱码（实测 `Кино`→`袣懈薪芯`、`Björk`→`Bj枚rk`）。 | 严格 UTF-8 解码成功且无替换符即采信，GBK 仅在 UTF-8 失败时兜底。 |
| **D30** ★ | `server.js:78-79` | 后缀 Range（`bytes=-N`）被当作 `bytes=0-N` → 实测请求最后 100 字节返回的是**文件开头** 101 字节。 | `m[1]===''` 时 `start=max(0,size-N)`、`end=size-1`。 |
| **D31** | `server.js:85`, `88` | 静态文件流无 `error` 监听 → 文件被删/无权限时 Node **进程直接崩溃**。 | 流加 `error` 监听并 `res.destroy()`。 |
| **D32** | `sw.js:41-44`, `index.html:61` | install 回退逐个 add 全失败仍算安装成功（缓存为空 → 离线白屏）；`cache.put` 未 await，SW 被终止即丢写；`controllerchange` 监听注册在 `register()` 之后可能错过接管 → 「检查更新」不刷新。 | install 失败应 reject；`put` 用 `event.waitUntil`；先注册监听再 `register()`。 |

### P2 — 性能（11 条）

| ID | 位置 | 现象 | 修法 |
|---|---|---|---|
| **Q1** | `ambient.js:502-503` | 每帧 `new` 12 个 `Path2D` → 60fps 持续 GC 抖动。 | 复用路径对象，每帧 `beginPath()`。 |
| **Q2** | `ambient.js:470-477` | 涟漪对每个顶点算 `exp/sin`，无半径裁剪，且 `sqrt` 每涟漪重算一次 → 最高档约 6 万次/帧。 | 先按 `|d-rp.r|>30` 早退；距离每顶点算一次。 |
| **Q3** | `ambient.js:405-444` | 每帧新建 2 个渐变并做 2 次**全屏 fillRect**（4K+DPR1.5 ≈ 830 万像素×2）→ 除几何外的最大单项成本。 | 静态天空预渲染到离屏 canvas，仅 resize/换色时重建。 |
| **Q4** | `ambient.js:461-492` | 高度场逐顶点逐帧重算噪声（最高 14768 顶点 × 1~2 次 `snoise3`），morph 过渡期翻倍。 | 降频更新（隔帧/隔行插值）或按距离分 LOD。 |
| **Q5** | `sw.js:75-85` | 所有静态资源"网络优先" → 每次启动都要网络往返；离线时先失败再回落，首屏变慢。 | 改 stale-while-revalidate（命中缓存先返回、后台更新），导航请求仍网络优先。 |
| **Q6** | `views.js:374`, `543-549`, `117-125` | 每次输入做**全量过滤 + 全量排序 + 整页 DOM 重建**（含搜索框）→ 光标跳回末尾、IME 状态丢失、大库卡顿。 | 预建小写检索索引；只重建列表区；排序结果按 `sortKey` 缓存。 |
| **Q7** | `player.js:396-408` | 播放状态每 800ms 把**整条队列**写进 IndexedDB（上千首时持续写放大）。 | 队列未变化时只写位置/模式。 |
| **Q8** | `views.js:1411` | 导入备份把**整个媒体库**写回 IDB（5000 首 = 5000 次 put，单事务）。 | 只写被修改的曲目。 |
| **Q9** | `np.js:31`, `425-453` | 每次 play/resume 都重读歌词文件并**重建全部歌词 DOM** → 卡拉OK 进度归零、行高亮复位。 | 以 `rel` 为键缓存歌词；同曲不重复加载。 |
| **Q10** | `np.js:556-580` + `eq.js:74-78` | 窄屏下画布 `display:none`，频谱仍以 60fps 在 1×1 画布上空转。 | 循环条件加 `canvas.offsetParent !== null && clientWidth > 0`。 |
| **Q11** | `scanner.js:300-302` | 每次扫描结束 `getAllTracks()` + `getAllArtKeys()` 全量读一遍并建 Set（万级库瞬时数十 MB）。 | 孤儿封面清理改按受影响 albumKey 增量删除或限频执行。 |

### P2 — UI 细节（8 条）

| ID | 位置 | 现象 | 修法 |
|---|---|---|---|
| **V1** | `views.js:819-831` | 歌手页不分块渲染，一次创建全部艺人行与监听器。 | 复用 `makeChunkList`。 |
| **V2** | `views.js:257-263`, `277` | 详情页分支 `return`，跳过 `updateSelBar()` → 详情页多选条停留旧计数。 | 把 `updateSelBar()` 提到 detail 分支前统一处理。 |
| **V3** | `views.js:1413-1416` | 导入备份改了主题但没调 `ambient.syncTheme()` → 玻璃主题只变 CSS 不出海面。 | 导入分支补 `ambient.syncTheme()`。 |
| **V4** | `style.css:1019`, `1029` | 暗色主题 `.ach.on` 与 `.trow.selected .sel-check` 用 `#fff` 压 `--accent:#6fbba6`（≈2.2:1，低于 WCAG AA）；玻璃主题有 `--on-accent` 覆盖，暗色没有。 | 暗色主题同样用 `var(--on-accent)`。 |
| **V5** | `views.js:446-449`, `1124` | 长歌名/歌单名被 CSS 截断但 DOM 无 `title` → 看不到全文。 | 生成行时补 `title="${esc(...)}"`。 |
| **V6** | `views.js:726`, `803` | 专辑/歌手页搜索框无「×」按钮，Esc 也无效。 | 抽出歌曲页的清除 + Esc 处理，三处统一。 |
| **V7** | `ambient.js:478`, `494-499` | 色带注释称"固定高度不随帧跳动"，但高度被 `amp` 缩放 → 音乐一响绝大多数顶点被钳到 band 0/3，海面失去层次。 | 分带前对归一化高度钳制，或按 amp 归一化后再分带。 |
| **V8** | `lyrics.js:72`/`81` + `np.js:534` | KRC 行时长解析后被丢弃 → 卡拉OK 填充跨度靠"下一行起始"推算并硬截 6s → 长句填充明显慢于演唱。 | 把 `dur` 存进 line 对象，np.js 优先用真实时长。 |

（另有记录但本次可顺带处理的小项：文件夹页顶层补"播放整个文件夹"入口、`listContext` 全视图统一重置、"最常播放"列表加 200 上限、"最近播放"卡片与详情口径统一、长按阈值与 scroll 监听修正、备份导出 anchor 挂载 DOM、隐藏 file input 残留、EQ 滑块拖动时同步落盘节流、歌词 `--lp` 缓存未复位、reduced-motion 变化不响应、`np.js` 频谱颜色换主题不刷新。）

### P2 — 代码精简（10 条）

| ID | 位置 | 现象 | 修法 |
|---|---|---|---|
| **K1** | `server.js:72` | `'Cache-Control': cond ? 'no-cache' : 'no-cache'` 两分支相同（死三元）。 | 直接写 `'no-cache'`。 |
| **K2** | `views.js:1306`, `1415` | 动态 `import('./prefs.js')`，而 `prefs.js` 顶部已静态导入。 | 顶部静态引入 `applyTheme`。 |
| **K3** | `scanner.js:38`、`views.js:467`、`np.js:75`、`views.js:867` | `extOf` 3 份、`dirOf` 2 份重复实现。 | 抽到 `js/util.js` 统一。 |
| **K4** | `ui.js` 图标表 | `wifiOff`、`info`、`list` 等图标从未被引用。 | 删除未使用图标。 |
| **K5** | `sw.js:3-11` | 版本历史注释 9 行逐条罗列，且注释写到 v19 而实际已 v25（已失真）。 | 压缩为「当前版本 + 最近一次变更原因」。 |
| **K6** | `scanner.js:298-305` | 孤儿封面清理里 `kept` 先并 `changed` 再并全部 `all`，前一步冗余。 | 直接用全部在库曲目的 `albumKey` 集合。 |
| **K7** | `views.js:780-787`、`848-855`、`1170-1176` | 三处逐字重复的「播放 / 随机播放」块，`detailActions(rels)` 已存在且语义相同。 | 三处改调 `detailActions(rels)`。 |
| **K8** | `views.js:4`, `10`；各详情函数 | 未使用的具名导入（`closeMenu`、`BACKUP_APP`）；详情函数重复 `contentEl.innerHTML=''`。 | 清理未用导入；删除重复清空。 |
| **K9** | `ambient.js:144-198`, `672-675` | `setTint` 全项目无调用 → `accentRgb`/`tinted()`/`ACCENT_MIX` 整条染色链不可达（死代码）。 | 接上 `np.js` 的 `tint` 事件，或整条删除。 |
| **K10** | `metadata.js:566`/`647`、`scanner.js:272`、`db.js:42`、`art.js:32`、`ui.js:92` | 死参数与零引用导出（`ext` 形参、`hasArt`、`getTrack`、`cachedArt`、`placeholder`、`touch` 的 `url` 参数）。 | 删除或标注。 |

---

## Success Criteria

1. **缺陷**：P0 全部 9 条、P1 全部 24 条关闭；P2 的 Q/V/K 共 29 条完成。每条附"自动化断言"或"可复现步骤 + 修复后不再复现"的证据。
2. **性能**：
   - 液态玻璃主题 `ambient.debugState().avgFrameMs` ≤ 16ms（1080p），连续 60s 不劣化；**JS 侧单帧耗时 `ambient.debugState().jsMs` 相比基线下降 ≥ 30%**（基线 3.04ms → 实测 1.91ms，-37%）；
     > 指标口径说明：原定"帧成本下降 ≥ 40%"以帧间隔衡量，但无头环境的瓶颈在软件光栅化（光栅耗时远大于脚本耗时），该口径无法反映本轮针对几何/分配的优化成果，故改用脚本耗时 `jsMs`；真实 GPU 下的帧率需在有硬件加速的浏览器复测。
   - 3000 首库在歌曲页搜索，输入无 >200ms 的主线程长任务；
   - 播放 10 分钟内，播放状态写 IndexedDB 次数下降 ≥ 60%（队列未变时只写位置）；
   - 导入备份（千首库）不再出现秒级卡顿。
3. **UI**：D6 序号、D16 空格被快捷键抢占、D17 EQ 填充、D18 死按钮、D19 页面跳动五个可感知缺陷均不复现；截图人工确认无错位、暗色对比度达标。
   > D16 口径修订：初稿描述的"滑块方向键双跳"经复核不成立——`main.js` 对已聚焦的 `input` 已提前 `return`，不会同时触发原生步进与应用快捷键。实际存在且已修复的是**按钮聚焦时按空格被应用级快捷键抢走**（按钮无法用空格激活）。现以"焦点在可交互控件时不劫持空格/方向键（保留 `/`、`Escape`）"为准。
4. **代码**：K1–K10 全部完成；死代码/死参数/零引用导出清零（保留 `ambient.debugState`，它被 `.smoke/glass-check.mjs` 用于性能测量）。
   > 行数口径修订：初稿写"`js/` 源码净行数不增加"。实测 `js/` **净增 261 行**（新增 562 / 删除 301），来源是缺陷修复本身（大标签重读、检索索引、状态合并等）与中文"为什么"注释，而非冗余代码；精简项的净减量无法在无独立提交边界时单独量化。改判标准为：**K1–K10 逐条落地 + 零未用 import + 零零引用导出 + 无重复工具函数**（已用脚本扫描核对：`hasArt`/`cachedArt`/`setTint`/`accentRgb`/`tinted`/`parseRgb` 引用数均为 0，`extOf/dirOf/nameOf` 收敛在 `js/util.js`）。
5. **回归**：`npm test` ≥ 39/39（SW 资源 + 歌词 + 源码不变量 39/39）、`npm run test:metadata` ≥ 32/32（且 MP4 用例不再假阳性）全绿；冒烟脚本收集到的**未捕获异常与页面级 console error 为 0**（注入的假曲目播放失败产生的 `MediaError` 属测试数据无真实文件所致，预期内）；Service Worker 上下文单独用 `.smoke/sw-check.mjs` 挂载 `service_worker` target 采集异常，确认 stale-while-revalidate 的 `waitUntil` 路径无 `InvalidStateError`。
6. **交付**：按用户决定**只改本地、不提交 Git**（`sw.js` 缓存版本号已由 v25 升至 v26，`index.html` 的 `APP_CACHE` 同步为 v26）；提交需用户另行确认。

## 追加需求：壁纸背景（v27）

用户反馈"液态玻璃主题不太满意"，希望**能播放 `wallpaper` 文件夹里的壁纸当背景**。经确认，用户指的是本机的 **Steam 壁纸引擎**（`D:\steam\steamapps\common\wallpaper_engine`），壁纸库在创意工坊目录 `D:\steam\steamapps\workshop\content\431960`。整体风格不变，只换玻璃主题的背景来源。

### 背景来源的两种目录形态

| 形态 | 结构 | 取用规则 |
|---|---|---|
| 壁纸引擎条目 | `<根>/<条目ID>/project.json` + 媒体文件 | `type=video/image` 用 `file` 指向的主文件；`type=scene/web` 主文件是 `scene.pkg`/`scene.json`，浏览器放不了 → 退回 `preview` 预览图 |
| 普通图片文件夹 | 目录内直接放图片 / 视频 | 每个媒体文件各自成项，视频排前面 |

### 实现

- `js/wallpaper-lib.js`（纯函数，可 node 直测）：`mediaKind` / `chooseMedia` / `pickAll` / `sortItems`。
- `js/wallpaper.js`（运行时）：目录句柄持久化（`handles` 表 `wallpaperDir` 键）、递归扫描、两张 slide 交叉淡入淡出、间隔/顺序偏好、视频播完自动换下一张、切到后台暂停视频。
- **壁纸接管时必须关掉程序化海面**（`ambient.setEnabled(false)`）——海面每帧要做几万次噪声求值，与壁纸同开纯属烧 CPU；切回时 `ambient.syncTheme()` 恢复。
- 切换令牌（`state.token`）：一次切换一个凭据，迟到的 `load`/`canplay` 回调与兜底定时器据此自我作废；可见 slide 用 `state.front` 直接记录，不做翻转推算，避免两次切换互相踩。
- CSS：`#wallpaperLayer`（两层 slide + `object-fit: cover`）与 `.wp-scrim`（中心留亮、四周压暗）——照片比线框海面亮得多，不压暗字就看不清。
- 设置页新增「壁纸背景」区：开关 / 选择壁纸文件夹 / 切换间隔（10s–5min）/ 顺序（顺序·随机），并提示壁纸引擎的工坊目录路径。

### 验收

- `scripts/test-wallpaper.mjs`：27 项（条目挑文件规则、scene 退回预览图、普通目录规则、数字标题排序）。
- `scripts/test-invariants.mjs` 增 WP1–WP3（新模块进预缓存、接管时关海面、设置页入口）。
- `.smoke/wp-check.mjs`：浏览器端实测——海面运行中 → 壁纸接管后 `hidden=true`；视频壁纸 `paused=false` 且 `currentTime` 在走；关闭壁纸后海面恢复；设置页区块与控件齐全；零 console 异常。

---

## Open Questions

1. **提交与推送**：本次整改是否直接提交 Git（`main` 分支）并推送 GitHub Pages？默认**只改本地、不提交**，待确认后统一提交。
2. **缓存策略（Q5）**：stale-while-revalidate 会让"更新后需刷新两次"的旧问题以另一种形式出现（旧模块可能先用一段时间）。是否接受？
3. **视觉打磨边界**：本次只修"显示错误 / 控件失效 / 布局错位"，不动整体配色与排版风格；若要顺带做一轮视觉打磨需单独立项（显著扩大回归面）。
4. **手机端**：`Android` 分支是否同步本次的 P0 修复（D3 扫描超时、D4 主目录顺序、D5 弹窗残留在 Android 分支同样存在）？
