// Bản web của Anim Studio: app.js vẫn gọi /api/... và assets/... như khi chạy serve.py trên laptop, lớp này trả lời từ Drive.
// Đọc: gói dự án (pack.js). Lưu: thư mục CLIP_DIR do chính trang tạo trên Drive (quyền drive.file đủ dùng); laptop lấy về bằng tools/site/lay_clip.py.
const CLIP_DIR = 'Game Offline - clip';
const setStatus = (t) => { $('drvMsg').textContent = t; };
const up = 'https://www.googleapis.com/upload/drive/v3/files';
let dirs;   // mọi thư mục CLIP_DIR: hai lần lưu đầu chạy cùng lúc từng tạo ra hai thư mục trùng tên, nên đọc hết
let last = Promise.resolve();   // lưu lần lượt, không tạo trùng thư mục / tệp
const seen = {};   // tên clip → modifiedTime trên Drive lúc trang đọc / lưu gần nhất ('' = chưa có trên Drive)
const listQ = async (q, fields) => (await (await api(F + '?' + new URLSearchParams({ q: q + ' and trashed=false', orderBy: 'modifiedTime desc', fields: `files(${fields})`, pageSize: 200 }))).json()).files;
async function clipDirs(create) {
  if (dirs?.length) return dirs;
  const type = 'application/vnd.google-apps.folder';
  dirs = (await listQ(`name='${CLIP_DIR}' and mimeType='${type}' and 'me' in owners`, 'id')).map((f) => f.id);
  if (!dirs.length && create) dirs = [(await (await api(F + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: CLIP_DIR, mimeType: type }) })).json()).id];
  return dirs;
}
/** Mới nhất đứng trước, nên find() theo tên luôn ra bản mới nhất. */
const driveClips = async () => (await clipDirs()).length ? listQ(`(${dirs.map((d) => `'${d}' in parents`).join(' or ')})`, 'id,name,size,modifiedTime') : [];
const ms = (f) => Date.parse(f.modifiedTime);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const round = (k, v) => typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(5) + 0 : v;   // như round_floats của serve.py

async function readClip(name) {
  const d = (await driveClips()).find((f) => f.name === name), p = D.anim.clips.find((c) => c.name === name);
  seen[name] = d?.modifiedTime || '';
  if (d && (!p || ms(d) >= p.mtime)) return new Response(await (await api(`${F}/${d.id}?alt=media`)).blob());   // bản mới hơn thắng
  return p ? new Response(await file(p.f)) : json({ error: 'Không có tệp' }, 404);
}
async function writeClip(name, body) {
  const text = JSON.stringify(JSON.parse(body), round);
  await clipDirs(true);
  const d = (await driveClips()).find((f) => f.name === name);
  if (d && name in seen && d.modifiedTime !== seen[name] && !confirm(`"${name}" trên Drive đã được lưu từ máy khác. OK = ghi đè bằng bản đang mở. Hủy = không lưu.`)) throw new Error('đã hủy, chưa lưu');
  const id = d?.id || (await (await api(F + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, parents: [dirs[0]], mimeType: 'application/json' }) })).json()).id;
  const r = await api(`${up}/${id}?uploadType=media&fields=modifiedTime`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
  seen[name] = (await r.json()).modifiedTime;
  return json({ ok: true, file: `Drive: ${CLIP_DIR}/${name}`, bytes: new Blob([text]).size });
}
async function clipList() {
  const m = new Map(D.anim.clips.map((c) => [c.name, { name: c.name, size: D.files[c.f][1], mtime: c.mtime }]));
  for (const f of await driveClips()) if (!(m.get(f.name)?.mtime >= ms(f))) m.set(f.name, { name: f.name, size: +f.size, mtime: ms(f) });
  return [...m.values()].filter((c) => !c.name.startsWith('weights_')).sort((a, b) => a.name.localeCompare(b.name));   // weights_*.json của tab Weight lưu cùng thư mục
}

const netFetch = window.fetch.bind(window), here = new URL('.', location.href).pathname;
window.fetch = async (req, opt = {}) => {
  const u = new URL(req.url || req, location.href), p = decodeURIComponent(u.pathname);
  if (u.origin !== location.origin) return netFetch(req, opt);
  try {
    if (p === '/api/clips') return json({ clips: await clipList() });
    if (p === '/api/models') return json({ models: D.anim.models.map((f) => ({ name: f.split('/').pop(), url: 'assets/' + f.split('/').pop() })) });
    if (p === '/api/videos') return json({ videos: [] });   // shortcut: video mẫu không gói lên Drive, muốn xem thì thêm tệp từ máy bằng nút Video
    if (p.startsWith('/api/clips/')) { const n = p.slice(11); return await (opt.method === 'POST' ? (last = last.catch(() => {}).then(() => writeClip(n, opt.body))) : readClip(n)); }
    if (p.startsWith(here + 'assets/')) return new Response(await file('tools/anim_studio/' + p.slice(here.length)));
  } catch (e) { if (!LS.get('rt', '')) $('signin').hidden = false; return json({ ok: false, error: e.message }, 502); }
  return netFetch(req, opt);
};

$('fresh').onclick = () => location.reload();
$('signin').onclick = () => { if (!D || confirm('Đăng nhập sẽ tải lại trang, thay đổi chưa lưu sẽ mất. Bấm Hủy rồi "Tải JSON" nếu cần giữ.')) signin(); };
openPack().then((ok) => {
  if (!ok) return;
  if (!D.anim) return say('Sổ trên Drive chưa có phần hoạt ảnh, chờ laptop tải bản mới lên.');
  $('drv').hidden = true;
  import('./js/app.js');
});
