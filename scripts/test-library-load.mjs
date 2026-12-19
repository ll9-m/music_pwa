import assert from 'node:assert/strict';
import { createLibraryLoader } from '../js/views-load.js';

function deferred() { let resolve, reject; const promise = new Promise((ok, bad) => { resolve=ok; reject=bad; }); return {promise, resolve, reject}; }
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }

await test('迟到的旧读取不能覆盖新快照和加载状态', async () => {
  const old = deferred(), newer = deferred(), pl1 = deferred(), pl2 = deferred();
  const writes=[], applied=[], lists=[];
  let trackRead=0, plRead=0;
  const gate = createLibraryLoader({
    readTracks: () => (++trackRead === 1 ? old : newer).promise,
    readPlaylists: () => (++plRead === 1 ? pl1 : pl2).promise,
    writeMissing: xs => { writes.push(xs); },
    applyTracks: list => { applied.push(list); return list; },
    applyPlaylists: list => lists.push(list),
  });
  gate.invalidate(); const first = gate.load();
  const second = gate.load();
  assert.equal(gate.loading, true, '后发读取未完成时仍为加载状态');
  newer.resolve({ old: [] });
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0));
  pl1.resolve(['latest']);
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0));
  old.resolve({ old: [{id:'old'}] }); pl2.resolve(['stale']);
  assert.equal((await first), false);
  const secondResult = await second;
  assert.equal(secondResult.ok, true);
  assert.deepEqual(applied,[{ old: [] }]);
  assert.deepEqual(lists,[['latest']]);
  assert.deepEqual(writes,[]);
  assert.equal(gate.settle(secondResult.ticket), true);
  assert.equal(gate.loading, false, '最新读取成功后解除加载状态');
  assert.equal(gate.settle(secondResult.ticket - 1), false, '旧读取不能解除后一场加载');
});

await test('旧读取失败不影响后发的成功读取', async () => {
  const old = deferred(), newer = deferred();
  let n = 0;
  const gate = createLibraryLoader({readTracks:()=> (++n === 1 ? old : newer).promise, readPlaylists:async()=>[], applyTracks: x=>x, applyPlaylists:()=>{}});
  const failed = gate.load();
  const next = gate.load();
  old.reject(new Error('旧读取失效'));
  await assert.rejects(failed, /旧读取失效/);
  assert.equal(gate.loading, true);
  newer.resolve([]);
  assert.equal((await next).ok, true);
});

await test('缺失 ID 回写期间先发布曲目与歌单，但延后解除加载状态', async () => {
  const missing = deferred(); const seen=[], lists=[];
  const gate = createLibraryLoader({readTracks:async()=>[{rel:'1'}], readPlaylists:async()=>['new'], writeMissing:()=>missing.promise,
    applyTracks:async ()=> { seen.push('tracks'); return { missing:['1'] }; }, applyPlaylists: v=>lists.push(v)});
  const task = gate.load();
  const done = await Promise.race([task.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 25))]);
  assert.equal(done, false, '缺失 ID 回写未结束前不声明全记录完成');
  // 曲目和歌单已先发布，UI 不被缺失 ID 的回写拖住；但加载状态要等回写结束才可解除。
  assert.deepEqual(lists,[['new']]); assert.equal(gate.loading,true);
  missing.resolve(); assert.equal((await task).ok,true); assert.deepEqual(seen,['tracks']);
});

console.log(`\n${passed} tests passed`);
