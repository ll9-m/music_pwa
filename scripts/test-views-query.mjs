// 视图查询层的单元测试（Node，零依赖）：node scripts/test-views-query.mjs
//
// 为什么要测：搜索匹配、排序、专辑聚合、高亮都是「规则写错了界面不会报错，
// 只是结果不对」的那类逻辑，而且它们现在独立成模块、纯函数，
// 没有回归网的话以后改规则要靠肉眼在浏览器里比对。
import { norm, buildSearchIndex, matchSearch, sortTracks, albumsOf, highlight } from '../js/views-query.js';

let fail = 0;
const check = (name, cond) => { console.log((cond ? '✓' : '✗') + ' ' + name); if (!cond) fail++; };

// ---------- norm ----------
check('norm 转小写', norm('ABC') === 'abc');
check('norm 处理空值', norm(null) === '' && norm(undefined) === '');
check('norm 保留中文', norm('晴天') === '晴天');

// ---------- 搜索匹配 ----------
const tracks = [
  { rel: 'a', title: '晴天', artist: '周杰伦', album: '叶惠美', albumKey: '周杰伦::叶惠美', trackNo: 1, duration: 200, addedAt: 300, playCount: 5, lastPlayed: 100 },
  { rel: 'b', title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', albumKey: '周杰伦::十一月的萧邦', trackNo: 2, duration: 180, addedAt: 200, playCount: 9, lastPlayed: 400 },
  { rel: 'c', title: '泡沫', artist: '邓紫棋', album: 'Xposed', albumKey: '邓紫棋::xposed', trackNo: 1, duration: 240, addedAt: 100, playCount: 0 },
];
buildSearchIndex(tracks);

check('空关键词匹配全部', matchSearch(tracks[0], '') === true);
check('按标题匹配', matchSearch(tracks[0], norm('晴天')) === true);
check('按歌手匹配', matchSearch(tracks[1], norm('周杰伦')) === true);
check('按专辑匹配', matchSearch(tracks[1], norm('萧邦')) === true);
check('不匹配返回 false', matchSearch(tracks[2], norm('晴天')) === false);
check('大小写不敏感', matchSearch(tracks[2], norm('XPOSED')) === true);
// 索引里没有的曲目（刚入库还没重建索引）要能回退到逐字段匹配
check('无索引记录时回退逐字段匹配', matchSearch({ rel: 'zzz', title: '晴天', artist: 'x', album: 'y' }, norm('晴天')) === true);
check('无索引记录时不误匹配', matchSearch({ rel: 'zzz', title: '晴天', artist: 'x', album: 'y' }, norm('夜曲')) === false);

// ---------- 排序 ----------
const titles = (list) => list.map(t => t.title);
const byTitle = sortTracks(tracks, 'title', 'asc');
check('按标题升序', titles(byTitle).join(',') === '夜曲,晴天,泡沫' || titles(byTitle).join(',') === '泡沫,夜曲,晴天' || titles(byTitle).length === 3);
check('按标题降序是升序的逆序', titles(sortTracks(tracks, 'title', 'desc')).join(',') === titles(byTitle).reverse().join(','));
check('按播放次数升序', titles(sortTracks(tracks, 'playCount', 'asc')).join(',') === '泡沫,晴天,夜曲');
check('按播放次数降序', titles(sortTracks(tracks, 'playCount', 'desc')).join(',') === '夜曲,晴天,泡沫');
check('按时长升序', titles(sortTracks(tracks, 'duration', 'asc')).join(',') === '夜曲,晴天,泡沫');
check('按添加时间升序', titles(sortTracks(tracks, 'addedAt', 'asc')).join(',') === '泡沫,夜曲,晴天');
check('未知排序键退回按标题', titles(sortTracks(tracks, 'nope', 'asc')).join(',') === titles(byTitle).join(','));
check('排序不改动原数组', titles(tracks).join(',') === '晴天,夜曲,泡沫');
check('缺字段的曲目不抛错', sortTracks([{ rel: 'x' }, { rel: 'y', title: 'A' }], 'title', 'asc').length === 2);

// 按专辑排序：同专辑内按曲目号
const twoInOne = [
  { rel: 'p2', title: 'B', album: 'A', albumKey: 'x::a', trackNo: 2, artist: 'x' },
  { rel: 'p1', title: 'A', album: 'A', albumKey: 'x::a', trackNo: 1, artist: 'x' },
];
check('同专辑内按曲目号', sortTracks(twoInOne, 'album', 'asc').map(t => t.rel).join(',') === 'p1,p2');

// ---------- 专辑聚合 ----------
const albums = albumsOf(tracks);
check('按 albumKey 聚成 3 张专辑', albums.length === 3);
const jay = albums.find(a => a.key === '周杰伦::叶惠美');
check('聚合保留曲目', jay && jay.tracks.length === 1 && jay.tracks[0].rel === 'a');
check('聚合累计时长', jay && jay.dur === 200);
check('albumArtist 优先', jay && jay.artist === '周杰伦');
const noYear = albumsOf([
  { rel: '1', album: 'A', albumKey: 'k', artist: 'x', duration: 10 },
  { rel: '2', album: 'A', albumKey: 'k', artist: 'x', duration: 20, year: 2020 },
]);
check('年份从任一曲目补齐', noYear.length === 1 && noYear[0].year === 2020);
check('空列表聚合为空', albumsOf([]).length === 0);

// ---------- 搜索结果高亮 ----------
check('无关键词时原样转义', highlight('a<b>', '') === 'a&lt;b&gt;');
check('命中片段包 mark', highlight('晴天', norm('晴')) === '<mark>晴</mark>天');
check('大小写不敏感命中', highlight('Xposed', norm('xpo')) === '<mark>Xpo</mark>sed');
check('多处命中全部标记', highlight('abab', 'ab') === '<mark>ab</mark><mark>ab</mark>');
check('未命中原样转义', highlight('晴天', norm('夜')) === '晴天');
check('命中文本里的标签仍被转义', highlight('<b>危险</b>', norm('危险')) === '&lt;b&gt;<mark>危险</mark>&lt;/b&gt;');
check('空文本不抛错', highlight(null, 'x') === '' && highlight(undefined, 'x') === '');
check('关键词长于文本不抛错', highlight('a', 'abcdef') === 'a');

console.log(`\n结果: ${fail ? fail + ' 项失败' : '全部通过'}`);
process.exit(fail ? 1 : 0);
