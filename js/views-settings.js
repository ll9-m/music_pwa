// 设置页：外观 / 壁纸背景 / 音乐文件夹 / 播放 / 均衡器 / 数据与安装 / 快捷键 / 关于
//
// 独立成模块的原因：设置页是全应用最容易长的一页（每加一个开关就要动它），
// 放在 1681 行的 views.js 里会让那个文件越来越难改。
// 它需要的视图层状态（曲库、挂载点、重渲染回调）统一由 ctx 传入，
// 不反向 import views.js —— 那样会成环。
import { prefs, setPref, applyTheme, DEFAULTS } from './prefs.js';
import { icon, esc, toast, confirmDialog, paintRange } from './ui.js';
import * as db from './db.js';
import * as scanner from './scanner.js';
import * as player from './player.js';
import * as eq from './eq.js';
import { BANDS } from './eq.js';
import { BACKUP_SCHEMA, trackIdOf, metaKeyOf, buildBackup, parseBackup } from './backup.js';
import * as art from './art.js';
import * as ambient from './ambient.js';
import * as wallpaper from './wallpaper.js';
import * as tint from './tint.js';
import * as pbSpectrum from './pb-spectrum.js';

const EQ_PRESETS = {  '自定义': null,
  '平坦': [0, 0, 0, 0, 0],
  '低音增强': [6, 4, 1, 0, 0],
  '人声突出': [-2, 1, 4, 3, 0],
  '高音增强': [0, 0, 1, 4, 6],
  '电子': [4, 2, 0, 2, 4],
  '摇滚': [5, 2, -1, 2, 5],
};

// 壁纸选择器的展开状态：设置页每次重渲染都会重建，这里跨渲染保留
let wpPickerOpen = false;
let cancelThumbs = null;

function eqPresetOf(gains) {
  for (const [name, g] of Object.entries(EQ_PRESETS)) {
    if (g && g.every((v, i) => Math.abs(v - (gains[i] || 0)) < 0.5)) return name;
  }
  return '自定义';
}

/**
 * @param {object} ctx 视图层提供的状态与回调
 *   contentEl 挂载点 · tracks / byRel / playlists 当前曲库 · appVersion 版本文案
 *   renderContent() 重渲染当前视图 · loadFromDB() 重新读库 · rescanAndRefresh(v) 扫描并刷新
 *   pickFolder() 选择音乐文件夹 · installPrompt() 读取安装事件 · clearInstallPrompt() 用掉它
 */
export function renderSettings(ctx) {
  const { contentEl, tracks, byRel, playlists, appVersion } = ctx;
  const p = prefs();
  const supportsFSA = 'showDirectoryPicker' in window;
  const wp = wallpaper.snapshot();
  // 多文件夹列表（主文件夹不可移除，只能更换）
  const rootsRows = scanner.state.roots.map(r => `
      <div class="set-row">
        <span class="icon-btn" style="cursor:default">${icon('folder')}</span>
        <div class="lab"><b>${esc(r.name)}</b><span>${r.key === 'musicDir' ? '主文件夹' : '附加文件夹'}</span></div>
        ${r.key !== 'musicDir' ? `<button class="icon-btn small root-rm" data-k="${esc(r.key)}" aria-label="移除该文件夹" title="移除">${icon('trash')}</button>` : ''}
      </div>`).join('');
  const wrap = document.createElement('div');
  wrap.className = 'settings';
  const themeIcon = { light: 'sun', dark: 'moon', glass: 'drop' }[p.theme];
  wrap.innerHTML = `
    <h2>外观</h2>
    <div class="card set-group">
      <div class="set-row">
        <span class="icon-btn" style="cursor:default">${icon(themeIcon)}</span>
        <div class="lab"><b>主题</b><span>液态玻璃＝函数实时生成的线框海面：浪高随音乐节奏起伏、鼓点扩散涟漪；深浅色为纯色</span></div>
        <div class="seg" id="themeSeg">
          <button data-t="light" class="${p.theme === 'light' ? 'active' : ''}">浅色</button>
          <button data-t="dark" class="${p.theme === 'dark' ? 'active' : ''}">深色</button>
          <button data-t="glass" class="${p.theme === 'glass' ? 'active' : ''}">液态玻璃</button>
        </div>
      </div>
      <div class="set-row">
        <span class="icon-btn" style="cursor:default">${icon('disc')}</span>
        <div class="lab"><b>封面氛围染色</b><span>播放时用当前歌曲封面的主色给界面染色：背景色雾、播放条光带与强调色都跟着专辑变（液态玻璃主题改为把海面配色混向主色）</span></div>
        <label class="switch"><input type="checkbox" id="swTint" ${p.tintOn ? 'checked' : ''}><span class="knob"></span></label>
      </div>
      <div class="set-row">
        <span class="icon-btn" style="cursor:default">${icon('drop')}</span>
        <div class="lab"><b>海面省电模式</b><span>仅液态玻璃主题生效：锁定最低画质、分辨率倍率降到 1、帧率压到 30fps。核显或软件渲染下海面卡顿时打开</span></div>
        <label class="switch"><input type="checkbox" id="swAmbientEco" ${p.ambientLowPower ? 'checked' : ''}><span class="knob"></span></label>
      </div>
    </div>

    <h2>壁纸背景</h2>
    <div class="card set-group">
      <div class="set-row">
        <span class="icon-btn" style="cursor:default">${icon('image')}</span>
        <div class="lab"><b>用壁纸当背景</b><span>仅液态玻璃主题生效：把本地壁纸文件夹里的图片 / 视频当背景轮播，程序化海面会同时关闭以省电</span></div>
        <label class="switch"><input type="checkbox" id="swWallpaper" ${wp.on ? 'checked' : ''}><span class="knob"></span></label>
      </div>
      <div class="set-row" style="flex-wrap:wrap">
        <span class="icon-btn" style="cursor:default">${icon('folder')}</span>
        <div class="lab"><b id="wpName">${esc(wp.dirName || '未选择壁纸文件夹')}</b><span id="wpStats">${wp.count ? `已载入 ${wp.count} 张壁纸` : '尚未选择壁纸文件夹'}${wp.skipped ? ` · 已跳过 ${wp.skipped} 个场景类壁纸（浏览器无法渲染）` : ''}${wp.needPerm ? ' · 需要重新授权' : ''}</span></div>
        <div style="display:flex;gap:8px">
          ${wp.needPerm ? `<button class="btn small" id="btnAuthWp">重新授权</button>` : ''}
          <button class="btn small" id="btnPickWp">${icon('folder')}${wp.hasDir ? '更换' : '选择文件夹'}</button>
          <button class="btn ghost small" id="btnClearWp" ${wp.hasDir ? '' : 'disabled style="opacity:.5"'}>清除</button>
        </div>
      </div>
      <div class="set-row">
        <span class="icon-btn" style="cursor:default">${icon('drop')}</span>
        <div class="lab"><b>网页壁纸</b><span>把壁纸文件夹里的 <code>.html</code> 当网页播放。它的脚本运行在本应用同源里，能读写本机的曲库数据（外发网络已被 CSP 拦掉）；不信任壁纸来源时关掉</span></div>
        <label class="switch"><input type="checkbox" id="swWpWeb" ${p.wallpaperWebOn ? 'checked' : ''}><span class="knob"></span></label>
      </div>
      <div class="set-row"><div class="lab"><b>切换方式</b><span>定时＝到点就换；视频短于间隔会循环播到点。播完再换＝视频放一遍就切走</span></div>
        <select class="input" id="wpSwitch">
          <option value="timer" ${p.wallpaperSwitch !== 'video-end' ? 'selected' : ''}>定时切换</option>
          <option value="video-end" ${p.wallpaperSwitch === 'video-end' ? 'selected' : ''}>视频播完接着下一个</option>
        </select>
      </div>
      <div class="set-row"><div class="lab"><b>${p.wallpaperSwitch === 'timer' ? '切换间隔' : '图片停留时长'}</b><span>${p.wallpaperSwitch === 'timer' ? '到点就换下一张（视频会从中间截断）' : '视频播完才换；图片按这个时长换'}</span></div>
        <select class="input" id="wpInterval">${[10, 30, 60, 180, 300].map(s => `<option value="${s}" ${Number(p.wallpaperInterval) === s ? 'selected' : ''}>${s < 60 ? s + ' 秒' : (s / 60) + ' 分钟'}</option>`).join('')}</select>
      </div>
      <div class="set-row"><div class="lab"><b>填充方式</b><span>壁纸源多为 1080p/720p，铺满会被拉伸放大、方形竖版还会被裁掉大半；默认按原始像素显示，留边用模糊填充</span></div>
        <select class="input" id="wpFit">
          <option value="blur" ${p.wallpaperFit !== 'contain' && p.wallpaperFit !== 'cover' ? 'selected' : ''}>不放大（模糊填充）</option>
          <option value="contain" ${p.wallpaperFit === 'contain' ? 'selected' : ''}>完整显示（适配屏幕，不裁切）</option>
          <option value="cover" ${p.wallpaperFit === 'cover' ? 'selected' : ''}>铺满（裁切放大）</option>
        </select>
      </div>
      <div class="set-row"><div class="lab"><b>播放顺序</b></div>
        <select class="input" id="wpMode">
          <option value="sequence" ${p.wallpaperMode === 'sequence' ? 'selected' : ''}>顺序</option>
          <option value="shuffle" ${p.wallpaperMode === 'shuffle' ? 'selected' : ''}>随机</option>
        </select>
      </div>
      <div class="set-row"><div class="lab"><b>手动切换</b><span id="wpNow">${wp.count ? `当前第 ${wp.index + 1} / ${wp.count} 张` : '尚未载入壁纸'}（开启壁纸并切到液态玻璃主题后可见）</span></div>
        <div style="display:flex;gap:8px">
          <button class="btn ghost small" id="btnWpPrev" ${wp.count > 1 ? '' : 'disabled style="opacity:.5"'}>上一张</button>
          <button class="btn ghost small" id="btnWpNext" ${wp.count > 1 ? '' : 'disabled style="opacity:.5"'}>下一张</button>
          <button class="btn ghost small" id="btnWpGrid" ${wp.count ? '' : 'disabled style="opacity:.5"'}>${wpPickerOpen ? '收起列表' : '选择壁纸'}</button>
        </div>
      </div>
      ${wpPickerOpen && wp.count ? `<div class="wp-picker" id="wpPicker">${wp.items.map((it, i) => `
        <button class="wp-tile ${i === wp.index ? 'on' : ''}" data-i="${i}" title="${esc(it.title || ('第 ' + (i + 1) + ' 张'))}">
          ${it.kind === 'image' && (it.thumb || it.url)
            ? `<img src="${esc(it.thumb || it.url)}" alt="" loading="lazy" decoding="async">`
            : `<span class="wp-kind">${it.kind === 'video' ? icon('play') : '网页'}</span>`}
          <span class="wp-n">${i + 1}</span>
        </button>`).join('')}</div>` : ''}
      <div class="set-row"><div class="lab"><span>用 Steam 壁纸引擎时，请选择它的创意工坊目录（如 <code>D:\\steam\\steamapps\\workshop\\content\\431960</code>）；普通文件夹也可以：里面的图片、视频各自成一张，文件夹里有 <code>index.html</code>（或任意 <code>.html</code>）时会被当成网页壁纸播放。文件只在本地读取，不会上传。</span></div></div>
    </div>

    <h2>音乐文件夹</h2>
    <div class="card set-group">
      <div class="set-row" style="flex-wrap:wrap">
        <span class="icon-btn" style="cursor:default">${icon('folder')}</span>
        <div class="lab"><b id="folderName">${esc(scanner.state.name || '未选择')}</b><span id="folderStats">${scanner.hasSource() ? `${tracks.length} 首歌曲 · 来源：${scanner.state.mode === 'fsa' ? '已记住的文件夹' : '本次会话文件'}` : '尚未选择音乐文件夹'}</span></div>
        <div style="display:flex;gap:8px">
          <button class="btn small" id="btnPick">${icon('folder')}${scanner.hasSource() ? '更换' : '选择文件夹'}</button>
          <button class="btn ghost small" id="btnRescan" ${scanner.hasSource() ? '' : 'disabled style="opacity:.5"'}>${icon('refresh')}重新扫描</button>
        </div>
      </div>
      ${rootsRows}
      ${supportsFSA && scanner.hasSource() ? `<div class="set-row"><div class="lab"><b>附加音乐文件夹</b><span>把更多文件夹合并进同一媒体库</span></div><button class="btn small" id="btnAddRoot">${icon('plus')}添加</button></div>` : ''}
      ${supportsFSA ? '' : `<div class="set-row"><div class="lab"><span>当前浏览器不支持文件夹句柄记忆（建议 Chrome / Edge），将使用文件选择方式，刷新后需重新选择。</span></div></div>`}
    </div>

    <h2>播放</h2>
    <div class="card set-group">
      <div class="set-row"><div class="lab"><b>显示歌词</b><span>自动读取同名 .lrc / .krc（酷狗）文件</span></div><label class="switch"><input type="checkbox" id="swLyrics" ${p.lyricsOn ? 'checked' : ''}><span class="knob"></span></label></div>
      <div class="set-row"><div class="lab"><b>频谱动画</b><span>正在播放界面底部</span></div><label class="switch"><input type="checkbox" id="swViz" ${p.visualizerOn ? 'checked' : ''}><span class="knob"></span></label></div>
      <div class="set-row"><div class="lab"><b>播放条频谱</b><span>贴着播放条底边的一条实时频谱，颜色跟随封面主色</span></div><label class="switch"><input type="checkbox" id="swBarSpec" ${p.barSpectrumOn ? 'checked' : ''}><span class="knob"></span></label></div>
      <div class="set-row"><div class="lab"><b>记住播放进度</b><span>下次打开时恢复上次队列与进度</span></div><label class="switch"><input type="checkbox" id="swRestore" ${p.restoreOn ? 'checked' : ''}><span class="knob"></span></label></div>
    </div>

    <h2>均衡器</h2>
    <div class="card set-group">
      <div class="set-row"><div class="lab"><b>启用均衡器</b><span>5 段均衡，实时生效</span></div><label class="switch"><input type="checkbox" id="swEq" ${p.eqOn ? 'checked' : ''}><span class="knob"></span></label></div>
      <div class="set-row"><div class="lab"><b>预设</b></div>
        <select class="input" id="eqPreset">${Object.keys(EQ_PRESETS).map(n => `<option ${eqPresetOf(p.eqGains) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </div>
      <div class="eq-sliders" id="eqSliders">
        ${BANDS.map((f, i) => `<div class="eq-band"><input type="range" min="-12" max="12" step="1" value="${p.eqGains[i]}" data-band="${i}" ${p.eqOn ? '' : 'disabled'}><span>${f >= 1000 ? (f / 1000) + 'k' : f}</span></div>`).join('')}
      </div>
    </div>

    <h2>数据与安装</h2>
    <div class="card set-group">
      <div class="set-row"><div class="lab"><b>存储占用</b><span id="storageInfo">计算中…</span></div></div>
      <div class="set-row" id="rowInstall" hidden><div class="lab"><b>安装应用</b><span>像原生应用一样从桌面 / 主屏启动</span></div><button class="btn small" id="btnInstall">${icon('download')}安装</button></div>
      <div class="set-row"><div class="lab"><b>检查更新</b><span>发现新版本后自动下载并刷新页面</span></div><button class="btn ghost small" id="btnUpdate">${icon('refresh')}检查</button></div>
      <div class="set-row"><div class="lab"><b>导出备份</b><span>播放列表、喜欢与播放统计保存为跨设备通用 JSON（格式 v${BACKUP_SCHEMA}）</span></div><button class="btn ghost small" id="btnExport">${icon('download')}导出</button></div>
      <div class="set-row"><div class="lab"><b>恢复备份</b><span>从备份 JSON 合并恢复（不删除现有数据）</span></div><button class="btn ghost small" id="btnImport">${icon('upload')}导入</button></div>
      <div class="set-row"><div class="lab"><b>清除播放统计</b><span>重置播放次数与最近播放</span></div><button class="btn ghost small" id="btnClearStats">清除</button></div>
      <div class="set-row"><div class="lab"><b>清空媒体库</b><span>删除所有索引与封面缓存（源文件不受影响）</span></div><button class="btn ghost-danger small" id="btnWipe">清空</button></div>
    </div>

    <h2>快捷键</h2>
    <div class="card set-group">
      <div class="kbd-list">
        <div><span>播放 / 暂停</span><kbd>空格</kbd></div>
        <div><span>快退 / 快进 5 秒</span><kbd>← / →</kbd></div>
        <div><span>音量</span><kbd>↑ / ↓</kbd></div>
        <div><span>上一首 / 下一首</span><kbd>P / N</kbd></div>
        <div><span>静音</span><kbd>M</kbd></div>
        <div><span>随机播放</span><kbd>S</kbd></div>
        <div><span>循环模式</span><kbd>R</kbd></div>
        <div><span>喜欢当前曲目</span><kbd>L</kbd></div>
        <div><span>正在播放全屏</span><kbd>F</kbd></div>
        <div><span>搜索</span><kbd>/</kbd></div>
        <div><span>列表选行（先 Tab 聚焦列表）</span><kbd>↑ / ↓</kbd></div>
        <div><span>播放选中行</span><kbd>Enter</kbd></div>
      </div>
    </div>

    <h2>关于</h2>
    <div class="card set-group">
      <div class="set-row"><div class="lab"><b>本地音乐播放器</b><span>版本 ${appVersion} · 纯离线 PWA · 所有数据仅存本机</span></div></div>
      <div class="set-row"><div class="lab"><span>功能：多文件夹媒体库 / 文件夹视图 / 播放列表与多选 / 统计与听歌成就 / 5 段均衡器与频谱 / 歌词（LRC · KRC）/ 队列自动接歌 / 封面主色染色 / 视图动效 / 播放条频谱 / 本地壁纸与网页壁纸 / 备份导出导入 / 系统级打开音频文件。</span></div></div>
      <div class="set-row"><div class="lab"><span>所有音乐、封面、播放列表都保存在你的浏览器本地，<b>不发起任何网络请求</b>（除加载本应用自身页面外）。支持的格式：MP3 / FLAC / M4A / AAC / OGG / Opus / WAV / WebM。</span></div></div>
    </div>
  `;
  contentEl.appendChild(wrap);

  // 可访问名称：开关 / 下拉 / 滑块的可见标签在旁边的 .lab 里，程序上没有关联，
  // 读屏软件只会念「复选框」。这里按所在行把标签补到控件上。
  for (const row of wrap.querySelectorAll('.set-row')) {
    const label = row.querySelector('.lab b')?.textContent?.trim();
    if (!label) continue;
    for (const el of row.querySelectorAll('.switch input, select.input, input[type="range"]')) {
      if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', label);
    }
  }
  for (const band of wrap.querySelectorAll('.eq-band')) {
    const inp = band.querySelector('input');
    const hz = band.querySelector('span')?.textContent?.trim();
    if (inp && hz) inp.setAttribute('aria-label', `均衡器 ${hz}`);
  }

  // 主题
  wrap.querySelector('#themeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    setPref('theme', b.dataset.t);
    applyTheme(b.dataset.t);
    ambient.syncTheme();
    wallpaper.syncTheme();
    tint.refresh();
    ctx.renderContent();
  });
  wrap.querySelector('#swTint').addEventListener('change', (e) => {
    setPref('tintOn', e.target.checked);
    tint.refresh();
  });
  wrap.querySelector('#swAmbientEco').addEventListener('change', (e) => {
    setPref('ambientLowPower', e.target.checked);
    ambient.applyPrefs();
  });
  // 壁纸背景（仅液态玻璃主题生效）
  wrap.querySelector('#swWallpaper').addEventListener('change', (e) => {
    setPref('wallpaperOn', e.target.checked);
    wallpaper.applyPrefs();
    ctx.renderContent();
  });
  wrap.querySelector('#btnPickWp').addEventListener('click', async () => {
    const n = await wallpaper.pickDir();
    if (n) ctx.renderContent();
  });
  wrap.querySelector('#btnAuthWp')?.addEventListener('click', async () => {
    const n = await wallpaper.authorize();
    if (n) ctx.renderContent();
  });
  wrap.querySelector('#btnClearWp').addEventListener('click', async () => {
    await wallpaper.clear();
    ctx.renderContent();
  });
  wrap.querySelector('#swWpWeb').addEventListener('change', async (e) => {
    setPref('wallpaperWebOn', e.target.checked);
    await wallpaper.rescan();   // 条目列表要重建：关掉后网页不再参与轮播
    ctx.renderContent();
  });
  wrap.querySelector('#wpInterval').addEventListener('change', (e) => {
    setPref('wallpaperInterval', Number(e.target.value));
    wallpaper.applyPrefs();
  });
  wrap.querySelector('#wpSwitch').addEventListener('change', (e) => {
    setPref('wallpaperSwitch', e.target.value);
    wallpaper.applyPrefs();
    ctx.renderContent();   // 间隔那行的标题/说明随切换方式变
  });
  wrap.querySelector('#wpFit').addEventListener('change', (e) => {
    setPref('wallpaperFit', e.target.value);
    wallpaper.applyPrefs();
  });
  wrap.querySelector('#wpMode').addEventListener('change', (e) => {
    setPref('wallpaperMode', e.target.value);
    wallpaper.applyPrefs();
  });
  wrap.querySelector('#btnWpPrev').addEventListener('click', () => {
    wallpaper.prevItem();
    ctx.renderContent();   // 刷新「第 N / M 张」
  });
  wrap.querySelector('#btnWpNext').addEventListener('click', () => {
    wallpaper.nextItem();
    ctx.renderContent();
  });
  wrap.querySelector('#btnWpGrid').addEventListener('click', () => {
    wpPickerOpen = !wpPickerOpen;
    ctx.renderContent();
  });
  wrap.querySelector('#wpPicker')?.addEventListener('click', (e) => {
    const tile = e.target.closest('.wp-tile');
    if (!tile) return;
    wallpaper.showIndex(Number(tile.dataset.i));
    ctx.renderContent();
  });
  // 视频壁纸的预览帧按需生成（扫描时做会拖慢大目录），好了就把格子里的图标换成图
  cancelThumbs?.();
  cancelThumbs = wpPickerOpen && wp.count
    ? wallpaper.requestThumbs((i, url) => {
      const tile = wrap.querySelector(`#wpPicker .wp-tile[data-i="${i}"]`);
      if (!tile) return;
      tile.querySelector('.wp-kind')?.remove();
      let img = tile.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        tile.insertBefore(img, tile.firstChild);
      }
      img.src = url;
    })
    : null;
  // 文件夹
  wrap.querySelector('#btnPick').addEventListener('click', ctx.pickFolder);
  wrap.querySelector('#btnRescan').addEventListener('click', () => ctx.rescanAndRefresh(true));
  wrap.querySelector('#btnAddRoot')?.addEventListener('click', async () => {
    try {
      const h = await showDirectoryPicker({ mode: 'read', id: 'music-extra' });
      await scanner.addFsaRoot(h);
      await ctx.rescanAndRefresh(true);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn('添加文件夹失败', e);
      toast('添加文件夹失败');
    }
  });
  wrap.querySelectorAll('.root-rm').forEach(b => b.addEventListener('click', async () => {
    const key = b.dataset.k;
    const r = scanner.state.roots.find(x => x.key === key);
    if (!(await confirmDialog('移除文件夹', `将从媒体库移除「${r ? r.name : '该文件夹'}」中的所有歌曲（源文件不受影响）。`, '移除', true))) return;
    await scanner.removeRoot(key);
    await ctx.rescanAndRefresh(true);
  }));
  // 开关
  wrap.querySelector('#swLyrics').addEventListener('change', (e) => setPref('lyricsOn', e.target.checked));
  wrap.querySelector('#swViz').addEventListener('change', (e) => setPref('visualizerOn', e.target.checked));
  wrap.querySelector('#swBarSpec').addEventListener('change', (e) => {
    setPref('barSpectrumOn', e.target.checked);
    pbSpectrum.sync();
  });
  wrap.querySelector('#swRestore').addEventListener('change', (e) => setPref('restoreOn', e.target.checked));
  // EQ
  wrap.querySelector('#swEq').addEventListener('change', (e) => { eq.setEqOn(e.target.checked); ctx.renderContent(); });
  wrap.querySelector('#eqPreset').addEventListener('change', (e) => {
    const g = EQ_PRESETS[e.target.value];
    if (g) { setPref('eqGains', [...g]); eq.applyGains(g, prefs().eqOn); ctx.renderContent(); }
  });
  wrap.querySelectorAll('#eqSliders input').forEach(inp => {
    // 填充进度必须靠 paintRange 写 --p，否则 5 个均衡器滑块永远显示为空槽
    paintRange(inp);
    inp.addEventListener('input', () => {
      eq.setGain(Number(inp.dataset.band), Number(inp.value));
      paintRange(inp);
      const sel = wrap.querySelector('#eqPreset');
      sel.value = eqPresetOf(prefs().eqGains);
    });
  });
  // 备份导出/导入（main 与 Android 分支共用 schema v2）
  wrap.querySelector('#btnExport').addEventListener('click', async () => {
    const data = buildBackup({
      prefsData: prefs(),
      playlists: await db.getPlaylists(),
      listenMs: player.getListenMs(),
      tracks,
      resolveId: (rel) => byRel.get(rel)?.id || null,
    });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `music-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`备份已导出（格式 v${BACKUP_SCHEMA}）`);
  });
  wrap.querySelector('#btnImport').addEventListener('click', () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      let data;
      try { data = parseBackup(await f.text()); }
      catch (e) { toast(String(e && e.message || e)); return; }
      const pls = Array.isArray(data.playlists) ? data.playlists : [];
      const bts = Array.isArray(data.tracks) ? data.tracks : [];
      if (!(await confirmDialog('导入备份', `格式 v${data.version} · ${pls.length} 个播放列表 · ${bts.length} 首歌的喜欢/播放记录。将按稳定曲目 ID 合并进当前媒体库。`, '导入'))) return;

      const idToTrack = new Map(tracks.filter(t => t.id).map(t => [String(t.id), t]));
      // 元数据回退：同名同长的曲目可能有多条（现场版/不同专辑），
      // 命中多条时不能随便挑一条 —— 只在唯一匹配时才用
      const metaBuckets = new Map();
      for (const t of tracks.filter(t => t.title || t.artist)) {
        const k = metaKeyOf(t);
        if (!metaBuckets.has(k)) metaBuckets.set(k, []);
        metaBuckets.get(k).push(t);
      }
      const metaToTrack = new Map([...metaBuckets].filter(([, v]) => v.length === 1).map(([k, v]) => [k, v[0]]));
      const idToRel = new Map(tracks.filter(t => t.id).map(t => [String(t.id), t.rel]));

      for (const pl of pls) {
        if (!pl || !pl.id) continue;
        const local = playlists.find(p => p.id === String(pl.id));
        const rels = [];
        const add = (r) => { if (r && !rels.includes(r)) rels.push(r); };
        // 本地已有条目优先保留：导入是「合并恢复」，不能把本地多出来的歌清空
        for (const r of (local?.rels || [])) add(String(r));
        for (const tid of (Array.isArray(pl.trackIds) ? pl.trackIds : [])) {
          add(idToRel.get(String(tid)));
        }
        for (const r of (Array.isArray(pl.rels) ? pl.rels : [])) {
          if (byRel.has(String(r))) add(String(r));
        }
        await db.putPlaylist({ id: String(pl.id), name: String(pl.name || '未命名'), rels, created: pl.created || Date.now(), trackIds: rels.map(r => byRel.get(r)?.id).filter(Boolean) });
      }

      let applied = 0, unmatched = 0;
      const changedTracks = [];
      for (const b of bts) {
        if (!b) continue;
        const t = (b.id && idToTrack.get(String(b.id)))
          || (b.rel && byRel.get(String(b.rel)))
          || ((b.title || b.artist) && metaToTrack.get(metaKeyOf(b)))
          || null;
        if (!t) { unmatched++; continue; }
        if (b.liked) { t.liked = true; if (b.likedAt && !t.likedAt) t.likedAt = b.likedAt; }
        t.playCount = Math.max(t.playCount || 0, b.playCount || 0);
        const lp = Math.max(t.lastPlayed || 0, b.lastPlayed || 0);
        t.lastPlayed = lp || undefined;
        if (b.addedAt && (t.addedAt == null || b.addedAt < t.addedAt)) t.addedAt = b.addedAt;
        if (!t.id) t.id = trackIdOf(t);
        changedTracks.push(t);
        applied++;
      }
      // 只写被改动的曲目：整库回写会按曲库规模线性放大事务体积
      if (changedTracks.length) await db.bulkPutTracks(changedTracks);
      if (typeof data.listenMs === 'number') player.mergeListenMs(data.listenMs);
      if (data.prefs && typeof data.prefs === 'object') {
        for (const k of Object.keys(DEFAULTS)) if (k in data.prefs) setPref(k, data.prefs[k]);
        applyTheme(prefs().theme);
        ambient.syncTheme();   // 玻璃主题要同步启用背景画布，只换 CSS 变量是不够的
        wallpaper.syncTheme(); // 壁纸背景同理：接管时要把海面关掉
        tint.refresh();        // 备份里带着开关与主题，染色要跟着重算
        pbSpectrum.sync();     // 播放条频谱的开关同理
      }
      await ctx.loadFromDB();
      ctx.renderContent();
      const parts = [`${pls.length} 个播放列表`, `${applied} 首歌的记录`];
      if (unmatched) parts.push(`${unmatched} 首未匹配到本机曲目`);
      toast(`已导入：${parts.join('、')}`);
    });
    inp.click();
  });
  // 数据
  wrap.querySelector('#btnUpdate').addEventListener('click', async () => {
    if (!('serviceWorker' in navigator)) { toast('当前环境不支持 Service Worker'); return; }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) { toast('Service Worker 未注册（首次访问稍后再试）'); return; }
    let found = false;
    const onUpdateFound = () => { found = true; };
    reg.addEventListener('updatefound', onUpdateFound);
    // 新 SW 接管页面时 main.js 会自动刷新（给下载/安装留 20s 窗口）
    window.__updateReady = true;
    setTimeout(() => { window.__updateReady = false; }, 20000);
    toast('正在检查更新…');
    try { await reg.update(); } catch { /* 网络失败保持现状 */ }
    setTimeout(() => {
      reg.removeEventListener('updatefound', onUpdateFound);
      if (!found) toast('已是最新版本');
      else toast('发现新版本，正在下载，完成后自动刷新');
    }, 800);
  });
  wrap.querySelector('#btnClearStats').addEventListener('click', async () => {
    if (!(await confirmDialog('清除播放统计', '将重置所有歌曲的播放次数与最近播放时间。', '清除'))) return;
    for (const t of tracks) { t.playCount = 0; t.lastPlayed = undefined; }
    await db.bulkPutTracks(tracks);
    toast('已清除');
  });
  wrap.querySelector('#btnWipe').addEventListener('click', async () => {
    if (!(await confirmDialog('清空媒体库', '将删除所有索引、封面缓存与播放记录（源文件不受影响）。清空后需重新扫描。', '清空', true))) return;
    const { clearTracks, clearArt, kvSet } = await import('./db.js');
    await clearTracks(); await clearArt(); await kvSet('playstate', undefined);
    art.invalidateArt();
    await ctx.loadFromDB();
    ctx.renderContent();
    toast('媒体库已清空');
  });
  const prompt = ctx.installPrompt();
  if (prompt) wrap.querySelector('#rowInstall').hidden = false;
  wrap.querySelector('#btnInstall')?.addEventListener('click', async () => {
    const p2 = ctx.installPrompt();
    if (!p2) return;
    p2.prompt();
    const r = await p2.userChoice;
    if (r.outcome === 'accepted') toast('感谢安装！');
    ctx.clearInstallPrompt();
    ctx.renderContent();
  });
  // 存储估算
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then(({ usage }) => {
      const s = wrap.querySelector('#storageInfo');
      if (s && usage != null) s.textContent = `约 ${(usage / 1048576).toFixed(1)} MB（索引与封面缓存）`;
    });
  } else {
    const s = wrap.querySelector('#storageInfo');
    if (s) s.textContent = `${tracks.length} 首歌曲已索引`;
  }
}
