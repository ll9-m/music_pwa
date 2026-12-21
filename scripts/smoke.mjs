// 浏览器冒烟总控：node scripts/smoke.mjs [--quick]
//
// 之前 .smoke/ 下十几个检查脚本散着，每次改完都要挑着跑；这里把它们串成一条，
// 逐个跑（每个脚本自己起 server + headless Edge，端口各不相同）并汇总结果。
// --quick 只跑最核心的三项（启动 / 各视图渲染 / 列表交互）。
import { spawn } from 'node:child_process';

const CHECKS = [
  ['启动与模块加载', '.smoke/boot-check.mjs', true],
  ['各视图渲染', '.smoke/views-smoke.mjs', true],
  ['列表交互（播放 / 喜欢 / 菜单 / 多选 / 搜索）', '.smoke/views-interact-smoke.mjs', true],
  ['播放条 / 全屏页 / 队列抽屉', '.smoke/np-smoke.mjs', false],
  ['全局搜索', '.smoke/global-search-check.mjs', false],
  ['列表键盘导航', '.smoke/list-keynav-check.mjs', false],
  ['播放列表拖拽排序', '.smoke/playlist-drag-check.mjs', false],
  ['壁纸上一张 / 下一张', '.smoke/wp-prevnext-check.mjs', false],
  ['播放条切换壁纸按钮', '.smoke/pb-wallpaper-btn-check.mjs', false],
  ['壁纸按钮（播放条 / 大屏页 / 弹窗）', '.smoke/wp-buttons-check.mjs', false],
  ['壁纸选择器', '.smoke/wp-picker-check.mjs', false],
  ['壁纸播放列表', '.smoke/wp-playlist-check.mjs', false],
  ['壁纸与海面交接', '.smoke/wp-handoff-check.mjs', false],
  ['设置页行与图标方向', '.smoke/settings-rows-check.mjs', false],
  ['空队列起播（下一首播放后按播放）', '.smoke/queue-start-check.mjs', false],
  ['网页壁纸开关', '.smoke/wp-web-toggle-check.mjs', false],
  ['海面渲染与混色', '.smoke/ambient-split-check.mjs', false],
];

const quick = process.argv.includes('--quick');
const list = quick ? CHECKS.filter(([, , core]) => core) : CHECKS;

function run(file) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn('node', [file], { cwd: process.cwd() });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out, ms: Date.now() - t0 }));
    p.on('error', (e) => resolve({ code: 1, out: String(e), ms: Date.now() - t0 }));
  });
}

const results = [];
for (const [name, file] of list) {
  process.stdout.write(`· ${name} … `);
  const r = await run(file);
  // 脚本正常结束会打印「完成」；抛错时不会
  const ok = r.code === 0 && /完成/.test(r.out) && !/^Error:/m.test(r.out);
  console.log(`${ok ? '通过' : '失败'}（${(r.ms / 1000).toFixed(0)}s）`);
  results.push({ name, file, ok, out: r.out });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n=== 结果：${results.length - failed.length} / ${results.length} 通过 ===`);
for (const f of failed) {
  console.log(`\n--- ${f.name}（${f.file}）---`);
  console.log(f.out.split('\n').slice(-18).join('\n'));
}
process.exit(failed.length ? 1 : 0);
