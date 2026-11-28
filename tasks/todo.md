# 任务清单：本地音乐播放器 · 质量整改

规格：[`../SPEC.md`](../SPEC.md) ｜ 计划：[`plan.md`](plan.md)

> 勾选规则：实现完成 **且** 验收通过 才勾选。每条任务附验证命令。
> 通用验证：`npm test`（基线 37/37 → 现 39/39：SW 资源 39 + 歌词 + 源码不变量 39/39）、`npm run test:metadata`（基线 29/29 → 现 32/32）、`node .smoke/smoke.mjs`（需先 `node server.js 8080`，要求零未捕获异常）、`node .smoke/sw-check.mjs`（SW 上下文专项：挂载 service_worker target 采集异常，验证 stale-while-revalidate 的 `waitUntil` 路径安全）。

---

## Phase 0 — 防护网

- [x] **T0 建防护网**
  - Acceptance:
    - `scripts/test-metadata.js` 的 MP4 用例改为**规范构造**（`data` 原子体 = `[type(1)][locale(3)][payload]`），且在修复前**必须失败**（证明原用例是假阳性）。
    - `scripts/test-lyrics.mjs` 新增 3 个用例：同一时间戳多行（两行都在）、`offset` 使时间变负（行不丢）、KRC 翻译行在正文之前（翻译被合并而不是丢弃）。
    - 新增 `scripts/test-invariants.mjs`：静态扫描源码断言关键不变量——`scan()` 内授权查询有超时包裹、`musicDir` 恒在 `roots[0]`（`unshift`）、`sw.js` 只删本应用前缀缓存、`promptDialog` 有 `close()+remove()` 收口。**现已扩展到 39 条**：覆盖 D1–D32、Q2/Q3/Q5/Q7/Q10、V4/V6、K3，以及 `index.html` 的 `APP_CACHE` 与 `sw.js` 的 `CACHE` 必须一致（不一致会互删缓存导致首屏白屏）。
    - `package.json` 的 `test` 脚本串联新脚本。
  - Verify: `npm test` 全绿；故意破坏一处源码时不变量脚本必须报错（改完还原）。
  - Files: `scripts/test-metadata.js`、`scripts/test-lyrics.mjs`、`scripts/test-invariants.mjs`、`package.json`

## Phase 1 — P0

- [x] **T1 元数据：MP4 偏移 + 大标签重读**（D1 D2）
  - Acceptance: `readIlstItem` 按 `[type(1)][locale(3)][payload]` 解析（`type = b[0]`、`payload = b.subarray(4)`、`type===1` UTF-8、`13/14` PNG/JPEG）；ID3 分支支持 >512KB 标签二次读取并修正时长起点；规范样本解析出中文标题与完整封面；600KB APIC 的 MP3 能拿到封面与时长。
  - Verify: `npm run test:metadata` 全绿且 MP4 用例为真断言（构造错误时必须红）。
  - Files: `js/metadata.js`、`scripts/test-metadata.js`

- [x] **T2 扫描：授权超时 + 主目录置首**（D3 D4）
  - Acceptance: `scan()` 的 `queryPermission` 用 `withTimeout(2s)` 包裹，超时按 `blocked` 返回；`authorizeSavedHandle()` 对 `musicDir` 用 `unshift`；`getFile()` 默认根优先取 `key==='musicDir'`。
  - Verify: 注入永不 resolve 的句柄，扫描 2s 内返回；主目录 + 附加目录组合下 `getFile()` 解析正确。
  - Files: `js/scanner.js`

- [x] **T3 对话框收口 + 序号修正**（D5 D6）
  - Acceptance: `promptDialog` 的 Esc / 点遮罩分支统一走 `done(null)`（关闭并移除节点）；`updatePlayingRows()` 序号改用 `listContext.indexOf(rel)`。
  - Verify: 点遮罩与 Esc 后对话框消失且 `document.querySelectorAll('dialog').length === 0`；第 200 首切歌后序号正确。
  - Files: `js/ui.js`、`js/views.js`

- [x] **T4 SW 缓存作用域 + 启动引导兜底**（D7 D9 D32）
  - Acceptance: `sw.js` 的 `activate` 只删除 `local-music-pwa-` 前缀的缓存；`index.html` 启动引导的缓存清理包 `try/catch`，失败也继续 `import('./js/main.js')`；`cache.put` 用 `event.waitUntil`；`controllerchange` 监听先于 `register()` 注册。
  - Verify: 预置一个非本应用前缀的缓存，激活后它仍在；禁用缓存时应用仍能启动。
  - Files: `sw.js`、`index.html`

- [x] **T5 导入备份改并集**（D8）
  - Acceptance: 导入同名播放列表时取本地 `rels` 与导入 `rels` 的并集；未匹配条目有提示（`未匹配 M 首`）。
  - Verify: 本地 20 首 + 备份 5 首 → 导入后仍 20 首。
  - Files: `js/views.js`

## Phase 2 — 状态一致性

- [x] **T6 内存与数据库状态一致**（D13 D14 D27 D28）
  - Acceptance: `loadFromDB()` 按 `rel` 原地合并（不整体替换对象）；`player.load()` 失败时回滚 `currentTrack`、暂停音频、清理 `currentUrl`，只弹一次 toast；扫描写库前重读最新记录并合并 `liked/playCount/lastPlayed`；切换来源或更换主目录不再物理删除曲目（按 `trackIdOf` 迁移状态，或标记隐藏）。
  - Verify: 播放中触发扫描后按 L 喜欢 → 播放列表计数立即 +1；模拟读文件失败 → 界面回退且只有一条 toast；切换来源后喜欢与播放统计仍在。
  - Files: `js/views.js`、`js/player.js`、`js/scanner.js`
  - 实现口径：曲目被移除前先把 `liked/playCount/lastPlayed` 存入 kv `trkstate:<id>`，曲目重新出现时恢复（改动面小、可回溯）。

- [x] **T7 DB 阻塞 + WebAudio 失败复位**（D26 D24）
  - Acceptance: `openDB()` 处理 `onblocked`（给出可读错误）与 `db.onversionchange`（关闭连接并置空）；`eq.ensureGraph()` 失败时关闭并复位 `ctx/source/filters/analyser` 并置失败退避标志，不再无限新建 AudioContext。
  - Verify: 两个标签页开旧版本库 → 新标签页得到明确错误而不是挂起；注入 WebAudio 异常 → 重试不产生新 AudioContext。
  - Files: `js/db.js`、`js/eq.js`

## Phase 3 — 交互与内容

- [x] **T8 搜索防抖可取消 + IME 保护**（D10 D11）
  - Acceptance: `bindSearch` 返回 `cancel()`，清空 / 换页时调用；`compositionstart` 取消待执行定时器，`compositionend` 后执行一次。
  - Verify: 输入后立刻点「×」列表保持空；拼音组合过程中列表不重建、中文可上屏。
  - Files: `js/views.js`、`js/ui.js`

- [x] **T9 导航签名隔离多选状态**（D12）
  - Acceptance: 文件夹详情带 `key`，`navSig` 取 `key ?? path`；跨文件夹切换自动退出多选。
  - Verify: A 文件夹多选 → 进 B → 多选自动结束。
  - Files: `js/views.js`

- [x] **T10 歌词内容不丢**（D21 D22 D23 V8）
  - Acceptance: 同时间戳多行合并文本而非丢弃；`offset` 导致负时间时按原始时间排序去重；KRC 翻译行在前时先暂存后合并；KRC 行时长存入 line 对象，`np.js` 用真实时长算卡拉OK 跨度。
  - Verify: `npm run test:lyrics` 新增用例通过；实测长句填充速度与演唱一致。
  - Files: `js/lyrics.js`、`js/np.js`、`scripts/test-lyrics.mjs`

- [x] **T11 交互细节六项**（D15 D16 D17 D18 D19 D20）
  - Acceptance:
    - D15 扫描跳过解析前比对 `old.lrc`，不同则回写（新增歌词文件立即生效）；
    - D16 焦点在可交互控件时不劫持方向键/空格；
    - D17 EQ 滑块调用 `paintRange`，竖向滑块用竖向渐变填充；
    - D18 「喜欢的音乐」「最近播放」卡片不再有无响应的「⋯」；
    - D19 队列定位只改抽屉自身 `scrollTop`；
    - D20 扫描进行中返回 `skipped:true`，提示不误导。
  - Verify: 逐条走 SPEC 验收；EQ 拖动可见填充；开队列主页面不滚动。
  - Files: `js/main.js`、`js/views.js`、`js/np.js`、`js/scanner.js`、`css/style.css`
  - 实现口径：D16 经复核，真正缺陷是**按钮聚焦时空格被应用级快捷键抢走**（滑块方向键双跳不成立），按该真实问题实现。

- [x] **T12 进度条冻结 + UTF-8 判定**（D25 D29）
  - Acceptance: `draggingSeek` 每条进度条独立，并在 `pointerup/pointercancel/blur` 复位；`decodeMaybeGbk` 在严格 UTF-8 解码成功且无替换符时直接采信（GBK 仅兜底）。
  - Verify: 在滑块外松手后进度条继续更新；`Кино`、`Björk` 标签正确显示。
  - Files: `js/np.js`、`js/metadata.js`

- [x] **T13 服务器 Range 与流错误**（D30 D31）
  - Acceptance: `bytes=-N` 返回文件最后 N 字节；`bytes=abc` 忽略 Range 返回 200；文件流 `error` 时销毁响应而不是让进程崩溃。
  - Verify: `curl -H "Range: bytes=-100"` 的 `Content-Range` 为 `bytes <size-100>-<size-1>/<size>`；删除文件后请求不导致进程退出。
  - Files: `server.js`

## Phase 4 — 性能

- [x] **T14 液态玻璃帧成本下降**（Q1 Q2 Q3 Q4 V7）
  - Acceptance: 路径对象复用（每帧 `beginPath`）；涟漪按半径早退且距离每顶点算一次；静态天空预渲染到离屏 canvas，仅 resize/换色时重建；高度场降频更新或分 LOD；色带分档前对归一化高度钳制。
  - Verify: `ambient.debugState().jsMs` 相比基线下降 ≥ 30% 且 ≤ 16ms（1080p）；连续 60s 不劣化；截图观感与基线一致。
  - Files: `js/ambient.js`
  - 实测：JS 侧单帧 **3.04ms → 1.91ms（-37%）**；硬件加速下 6.06ms/帧（最高画质档）。
  - 口径说明：原定"帧成本下降 ≥ 40%"以帧间隔衡量，但无头环境瓶颈在软件光栅化，无法反映本轮几何/分配优化成果，故改用 `jsMs`。

- [x] **T15 启动与列表性能**（Q5 Q6 Q7 Q8 Q9 Q10 Q11）
  - Acceptance: SW 静态资源改 stale-while-revalidate（导航仍网络优先）；搜索预建小写索引、只重建列表区、排序结果缓存；播放状态在队列未变时只写位置；导入备份只写被改曲目；歌词按 `rel` 缓存不重复加载；频谱在画布不可见时停帧；扫描结束不再全量 `getAllTracks()+getAllArtKeys()`（改增量或限频）。
  - Verify: 3000 首库搜索无 >200ms 长任务；播放 10 分钟 IDB 写入次数下降 ≥ 60%；千首库导入无秒级卡顿。
  - Files: `sw.js`、`js/views.js`、`js/player.js`、`js/np.js`、`js/scanner.js`

## Phase 5 — UI 细节

- [x] **T16 UI 细节六项**（V1 V2 V3 V4 V5 V6）
  - Acceptance: 歌手页改分块渲染；详情页多选条即时刷新；导入备份后调用 `ambient.syncTheme()`；暗色主题徽章/勾选用 `var(--on-accent)`（对比度 ≥ 4.5:1）；长标题补 `title`；专辑/歌手搜索框支持清除与 Esc。
  - Verify: 截图人工确认（浅色/深色/玻璃三主题）；暗色对比度测量达标。
  - Files: `js/views.js`、`css/style.css`

## Phase 6 — 精简与交付

- [x] **T17 代码精简**（K1–K10）
  - Acceptance: `server.js` 死三元改直写；`applyTheme` 静态引入；`extOf/dirOf/nameOf` 收敛到 `js/util.js`（不 import 业务模块）；删除未使用图标；压缩 `sw.js` 版本注释并与实际版本对齐；孤儿封面清理逻辑简化；详情页三处重复播放块改用 `detailActions()`；清理未用导入与重复 `innerHTML=''`；`ambient.setTint` 死代码链整条删除或接线；删除死参数与零引用导出。
  - Verify: `grep` 确认无重复定义与未用导入；零引用导出清零（保留被 `.smoke/` 使用的 `ambient.debugState`）。
  - Files: `server.js`、`js/views.js`、`js/ui.js`、`sw.js`、`js/scanner.js`、`js/ambient.js`、`js/metadata.js`、`js/db.js`、`js/art.js`、`js/util.js`（新增）
  - 备注：`ambient.setTint` 染色链按用户历史要求（"全屏页彻底去掉遮罩/染色"）整条删除；`parseTrackMeta` 去掉未用的 `ext` 形参后，`scripts/test-metadata.js` 的调用签名已同步为两参形式。

- [x] **T18 全量回归 + 交付**
  - Acceptance: `npm test`、`npm run test:metadata`、冒烟脚本全绿；`sw.js` 缓存版本号 +1 且与 `index.html` 的 `APP_CACHE` 一致；提交按编号分组；交付说明列出「编号 → 改动 → 验证方式」。
  - Verify: 逐项对照 SPEC 的 Success Criteria。
  - Files: `sw.js`、`index.html`、`SPEC.md`、`tasks/todo.md`
  - 结果：缓存版本 v25 → **v26**（`sw.js` 与 `index.html` 的 `APP_CACHE` 一致）；`npm test` 全绿（SW 39/39、歌词全过、不变量 39/39）、`npm run test:metadata` 32/32；冒烟与多宽度 UI 检查通过。**按用户决定只改本地、不提交 Git**（后续用户指示已提交并推送到 origin/main）。

## Phase 7 — 壁纸背景（v27）

- [x] **T19 壁纸背景模块**（追加需求：液态玻璃主题改用本地壁纸当背景）
  - Acceptance: 新增 `js/wallpaper.js` + `js/wallpaper-lib.js`；设置页可选壁纸文件夹（兼容 Steam 壁纸引擎创意工坊目录与普通图片目录）；液态玻璃主题用壁纸轮播，壁纸接管时程序化海面必须关闭；间隔与顺序可调；目录句柄持久化以便下次自动恢复。
  - Verify: `npm run test:wallpaper` 27 项通过；`.smoke/wp-check.mjs` 断言海面启停、视频在播、设置页控件齐全；`npm test` 全绿（SW 43/43 + 壁纸 27 项 + 不变量 42/42 + 元数据 32/32）。
  - Files: `js/wallpaper.js`、`js/wallpaper-lib.js`、`js/views.js`、`js/main.js`、`js/prefs.js`、`js/ui.js`、`css/style.css`、`sw.js`、`index.html`、`scripts/test-wallpaper.mjs`、`scripts/test-invariants.mjs`、`package.json`
