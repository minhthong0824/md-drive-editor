// node anim/drive-shim.test.js — Drive giả: có sẵn hai thư mục trùng tên; lưu hai lần cùng lúc không được tạo tệp trùng, đọc phải ra bản mới nhất.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
async function drive(startDirs) {
  let n = 0; const files = startDirs.map((id) => ({ id, name: 'Game Offline - clip', dir: true, modifiedTime: new Date(0).toISOString() }));
  const tick = () => new Date(1e12 + ++n * 1000).toISOString(), res = (o) => ({ json: async () => o, blob: async () => new Blob([o.text ?? '']) });
  const api = async (url, opt = {}) => {
    await new Promise((r) => setTimeout(r, 2));
    const u = new URL(url, 'https://x');
    if (opt.method === 'POST') { const b = JSON.parse(opt.body); const f = { id: 'n' + ++n, name: b.name, parents: b.parents, dir: !b.parents, modifiedTime: tick() }; files.push(f); return res({ id: f.id }); }
    const at = files.find((f) => u.pathname.endsWith('/' + f.id));
    if (opt.method === 'PATCH') { at.text = opt.body; at.modifiedTime = tick(); return res(at); }
    if (at) return res(at);
    const q = u.searchParams.get('q'); const hit = files.filter((f) => (f.dir ? q.includes("name='") : (f.parents || []).some((p) => q.includes(`'${p}' in parents`))));
    return res({ files: hit.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime)) });
  };
  const ctx = { $: () => ({}), F: 'https://x/f', api, D: { anim: { clips: [], models: [] }, files: {} }, LS: { get: () => 'co' }, location: { href: 'https://x/anim/', origin: 'https://x', pathname: '/anim/' },
    openPack: async () => false, confirm: () => true, URL, URLSearchParams, Response, Blob, Promise, JSON, Date, Map, Object, setTimeout };
  ctx.window = { fetch: async () => { throw new Error('không được gọi mạng'); } };
  vm.runInNewContext(fs.readFileSync(__dirname + '/drive-shim.js', 'utf8'), ctx);
  return { files, f: (p, o) => ctx.window.fetch(p, o) };
}
(async () => {
  for (const start of [[], ['d1', 'd2']]) {
    const { files, f } = await drive(start); const save = (v) => f('/api/clips/A.json', { method: 'POST', body: JSON.stringify({ v }) });
    const r = await Promise.all([save(1), save(2)]);
    assert.ok(r.every((x) => x.status === 200));
    assert.equal(files.filter((x) => x.dir).length, Math.max(1, start.length), 'không tạo thêm thư mục');
    assert.equal(files.filter((x) => x.name === 'A.json').length, 1, 'không tạo tệp trùng');
    assert.deepEqual(await (await f('/api/clips/A.json')).json(), { v: 2 });
  }
  const { files, f } = await drive(['d1', 'd2']); // bản trùng cũ ở hai thư mục: phải đọc bản mới
  files.push({ id: 'c', name: 'A.json', parents: ['d1'], text: '{"v":"cu"}', modifiedTime: '2026-01-01T00:00:00Z' }, { id: 'm', name: 'A.json', parents: ['d2'], text: '{"v":"moi"}', modifiedTime: '2026-02-01T00:00:00Z' });
  assert.deepEqual(await (await f('/api/clips/A.json')).json(), { v: 'moi' });
  console.log('drive-shim: đạt');
})();
