import fs from 'node:fs';

const files = fs.readdirSync('js').filter((f) => f.endsWith('.js')).map((f) => 'js/' + f);
const src = Object.fromEntries(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
// 测试与冒烟脚本也算消费者：parseKRC / loadFrom 这类是给它们用的
const extra = [];
for (const dir of ['scripts', '.smoke']) {
  for (const f of fs.readdirSync(dir)) {
    if (/\.(m?js)$/.test(f)) extra.push(dir + '/' + f);
  }
}
const consumers = [...files, ...extra];
const consumerSrc = Object.fromEntries(extra.map((f) => [f, fs.readFileSync(f, 'utf8')]));

// 收集导出名
const exports = new Map(); // name -> Set(owner files)
for (const f of files) {
  const re = /export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/g;
  let m;
  while ((m = re.exec(src[f]))) {
    if (!exports.has(m[1])) exports.set(m[1], new Set());
    exports.get(m[1]).add(f);
  }
}

// 这些是给自动化脚本 / 外部调试用的入口，不算死代码
const KEEP = new Set(['debugState', 'snapshot', 'useItems']);

const unused = [];
for (const [name, owners] of exports) {
  if (KEEP.has(name)) continue;
  let hits = 0;
  const re = new RegExp('\\b' + name + '\\b');
  for (const f of files) {
    if (owners.has(f)) continue;
    if (re.test(src[f])) hits++;
  }
  for (const f of extra) {
    if (!consumerSrc[f]) consumerSrc[f] = fs.readFileSync(f, 'utf8');
    if (re.test(consumerSrc[f])) hits++;
  }
  if (!hits) unused.push(`${name}  ← ${[...owners].join(', ')}`);
}

console.log(`导出 ${exports.size} 个，其中没有任何其他模块引用的 ${unused.length} 个：`);
for (const u of unused.sort()) console.log('  ' + u);