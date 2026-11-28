# 实施计划：本地音乐播放器 · 质量整改

规格见 [`../SPEC.md`](../SPEC.md)。本计划把规格里的 62 条缺陷拆成 7 个阶段、21 个可独立验证的任务。

## 原则

1. **先建防护网，再动代码**：第 0 阶段先把"假阳性单测"修好并加不变量检查，避免后续修复被错误的绿灯掩盖。
2. **按依赖而非按文件排期**：状态一致性类（D13/D14/D27/D28）必须在性能与精简之前完成——它们决定了"界面显示是否等于真实状态"，性能优化建立在状态正确的前提上。
3. **每阶段末跑全量回归**：`npm test` + `npm run test:metadata` + 冒烟脚本。
4. **一次提交对应一组编号**：`fix(D3,D4): …` 形式，便于回溯。

## 阶段与依赖

```
Phase 0  防护网（不变量脚本 + 修正假阳性单测）
   │
Phase 1  P0 修复（9 条）：元数据 D1/D2 → 扫描 D3/D4 → 交互 D5/D6/D8 → 平台 D7/D9
   │
Phase 2  P1 状态一致性（D13 D14 D26 D27 D28 D24 D25）
   │
Phase 3  P1 交互与内容（D10 D11 D12 D15 D16 D17 D18 D19 D20 D21 D22 D23 D29 D30 D31 D32）
   │
Phase 4  性能（Q1–Q11）
   │
Phase 5  UI 细节（V1–V8）
   │
Phase 6  精简（K1–K10）+ 全量回归 + 缓存升版
```

依赖说明：
- D1/D2 必须先于 Q8（导入写库）与 V8（歌词时长）——它们决定元数据是否可信。
- D13（原地合并）必须先于 D28（扫描合并易变字段）——否则合并的是陈旧对象。
- D27（来源切换不删库）必须先于 D3（扫描授权超时）——两者都改 `scanner.scan()` 的删除路径。
- K3（抽 `util.js`）放在最后，避免与前面的修改产生冲突面。

## 任务清单（详细验收见 `todo.md`）

| # | 任务 | 涉及缺陷 | 主要文件 |
|---|---|---|---|
| T0 | 防护网：修正 MP4 单测构造 + 新增歌词用例 + 新增不变量脚本 | D1 前置 | `scripts/test-metadata.js`、`scripts/test-lyrics.mjs`、`scripts/test-invariants.mjs` |
| T1 | 元数据解析修复（MP4 偏移 + 大标签重读） | D1 D2 | `js/metadata.js`、`scripts/test-metadata.js` |
| T2 | 扫描授权超时 + 主目录句柄置首 | D3 D4 | `js/scanner.js` |
| T3 | 对话框收口 + 序号修正 | D5 D6 | `js/ui.js`、`js/views.js` |
| T4 | SW 缓存作用域 + 启动引导兜底 | D7 D9 D32 | `js/sw.js`、`index.html` |
| T5 | 导入备份改并集 | D8 | `js/views.js` |
| T6 | 内存与数据库状态一致（原地合并 / 失败回滚 / 合并易变字段 / 换源不删库） | D13 D14 D27 D28 | `js/views.js`、`js/player.js`、`js/scanner.js` |
| T7 | DB 打开阻塞与 WebAudio 失败复位 | D26 D24 | `js/db.js`、`js/eq.js` |
| T8 | 搜索与 IME：可取消防抖 + 组合期保护 | D10 D11 | `js/views.js`、`js/ui.js` |
| T9 | 导航签名与多选状态隔离 | D12 | `js/views.js` |
| T10 | 歌词内容不丢（去重合并 / offset / KRC 翻译 / 行时长） | D21 D22 D23 V8 | `js/lyrics.js`、`js/np.js`、`scripts/test-lyrics.mjs` |
| T11 | 交互细节：快捷键避让、EQ 填充、死按钮、队列滚动、扫描提示、歌词增量回写 | D15 D16 D17 D18 D19 D20 | `js/main.js`、`js/views.js`、`js/np.js`、`js/scanner.js`、`css/style.css` |
| T12 | 播放进度条冻结与 UTF-8 判定 | D25 D29 | `js/np.js`、`js/metadata.js` |
| T13 | 服务器 Range 与流错误 | D30 D31 | `server.js` |
| T14 | 液态玻璃帧成本下降 | Q1 Q2 Q3 Q4 V7 | `js/ambient.js` |
| T15 | 启动与列表性能（SW 策略、搜索索引化、写库节流、导入只写改动、歌词缓存、频谱空转、扫描全量读） | Q5 Q6 Q7 Q8 Q9 Q10 Q11 | `js/sw.js`、`js/views.js`、`js/player.js`、`js/np.js`、`js/scanner.js` |
| T16 | UI 细节（歌手分块、详情多选条、导入同步主题、暗色对比度、title 提示、搜索清除） | V1 V2 V3 V4 V5 V6 | `js/views.js`、`css/style.css` |
| T17 | 代码精简（死三元、动态 import、共享工具、未用图标、注释、重复块、死代码、死参数） | K1 K2 K3 K4 K5 K6 K7 K8 K9 K10 | `server.js`、`js/views.js`、`js/ui.js`、`js/sw.js`、`js/scanner.js`、`js/ambient.js`、`js/metadata.js`、`js/db.js`、`js/art.js` |
| T18 | 全量回归 + 缓存升版 + 交付说明 | — | 全部 |

## 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| D1 修复后既有 M4A 库显示的"数字标题"变成真标题，条目顺序/数量可能变化 | 用户看到列表变化（其实是修复） | 提前在测试库与用户库各验证一次，提交说明里写清 |
| D27 改为"不物理删除"可能让已删歌曲仍出现在库里 | 媒体库出现幽灵条目 | 改为"标记隐藏"（新增 `hidden` 字段，列表过滤但保留统计），并在 UI 上提供"清理已删除条目"入口；若实现成本高则退化为"按 trackId 迁移状态 + 保留记录" |
| Q5 改 SW 策略影响更新时效 | 用户拿到旧版本 | 保留导航请求网络优先 + 背景更新；并在设置页"检查更新"里强制 `reg.update()` |
| Q3/Q4 改 ambient 渲染结构可能改变视觉 | 海面观感变化 | 只改计算路径不改配色与几何参数；改动前后用 `.smoke` 截图对比 |
| K3 抽 `util.js` 影响多模块导入 | 循环依赖 | `util.js` 不 import 任何业务模块，纯函数 |
| D13 原地合并改变对象身份语义 | player 持有的引用行为变化 | 合并后仍保证 `byRel.get(rel) === player.getCurrent()` 成立，写断言验证 |

## 并行与串行

- 可并行：T1（metadata）与 T2（scanner）、T4（sw/index）互不重叠。
- 必须串行：T0 → 其余全部；T6 → T15（性能改动依赖状态一致）；T17 最后（避免与前面冲突）。
- 建议一次只开 2 个并行 worker，文件不重叠。

## 验证检查点

| 检查点 | 位置 | 验证方式 |
|---|---|---|
| CP1 防护网就绪 | T0 后 | `npm test` 与 `npm run test:metadata` 仍全绿；不变量脚本能故意失败（改一处源码看它报错） |
| CP2 P0 全清 | T1–T5 后 | 逐条走 SPEC 的 P0 验收；`npm test` 全绿 |
| CP3 P1 全清 | T6–T13 后 | 逐条走 SPEC 的 P1 验收；冒烟脚本零异常 |
| CP4 性能达标 | T14–T15 后 | `ambient.debugState().jsMs` 前后对比；搜索响应测量；IDB 写入次数对比 |
| CP5 精简完成 | T17 后 | 无重复工具函数；未用导入/零引用导出清零（`js/` 净增 261 行来自修复与注释，非冗余） |
| CP6 交付 | T18 后 | `npm test` + `test:metadata` + 冒烟全绿；`sw.js` 版本 +1；提交说明列出编号对照 |
