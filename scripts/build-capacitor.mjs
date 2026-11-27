// 把现有 ES 模块打包成 Capacitor / 单机 PWA 可直接加载的静态目录 dist/。
// 渐进迁移阶段保留源码为 .js，TypeScript 只做类型检查；后续可逐个改成 .ts。
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'assets'), { recursive: true });
mkdirSync(join(dist, 'css'), { recursive: true });

await build({
  entryPoints: [join(root, 'js/main.js')],
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  minify: true,
  sourcemap: true,
  outfile: join(dist, 'assets/app.js'),
  logLevel: 'info',
});

const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace("await import('./js/main.js')", "await import('./assets/app.js')");
writeFileSync(join(dist, 'index.html'), html);

cpSync(join(root, 'css/style.css'), join(dist, 'css/style.css'));
cpSync(join(root, 'manifest.webmanifest'), join(dist, 'manifest.webmanifest'));
cpSync(join(root, 'icons'), join(dist, 'icons'), { recursive: true });

// 打包后模块已合并，Service Worker 只需缓存合并产物与静态资源。
const sw = readFileSync(join(root, 'sw.js'), 'utf8')
  .replace(/local-music-pwa-v\d+/, 'local-music-pwa-cap-v1')
  .replace(/const ASSETS = \[[\s\S]*?\];/, `const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './assets/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
];`);
writeFileSync(join(dist, 'sw.js'), sw);

console.log('dist 构建完成：', dist);
