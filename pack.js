// Gói riêng tư của dự án trên Drive, dùng chung cho so-tay.html, bao-cao.html, anim/. Cần drive.js; trang phải có #main và #fresh.
// Nội dung riêng tư nằm ở một tệp gói trên Drive (trang này công khai, chỉ chứa mã): 12 chữ số = độ dài JSON, rồi JSON, rồi các tệp nối đuôi.
// Một tệp để chỉ xin quyền một lần; tệp con lấy từng đoạn theo D.files[tên] = [vị trí, độ dài, kiểu].
const PACK = 'game-offline-tai-lieu.json';
let D, packId, packMod, base;
const meta = async () => (await api(`${F}/${packId}?fields=modifiedTime,trashed`)).json();
async function range(at, len) {
  const r = await api(`${F}/${packId}?alt=media`, { headers: { Range: `bytes=${at}-${at + len - 1}` } }), b = await r.arrayBuffer();
  const cut = r.status === 206 ? b : b.slice(at, at + len);
  if (cut.byteLength !== len) throw new Error('tải thiếu dữ liệu');
  return cut;
}
const got = {};
function file(name) {
  return got[name] ??= (async () => {
    const [at, len, type] = D.files[name] || (() => { throw new Error('không có tệp ' + name); })();
    if ((await meta()).modifiedTime !== packMod) { $('fresh').hidden = false; throw new Error('sổ vừa có bản mới, bấm "Tải bản mới"'); }
    const b = await range(base + at, len);
    return new Blob([b], { type });
  })().catch((e) => { delete got[name]; throw e; });
}
// true = D đã sẵn sàng; false = đã hiện lý do / nút bấm trong #main
async function openPack() {
  packId = LS.get('docsId', '');
  try {
    if (!packId) {
      const q = new URLSearchParams({ q: `name='${PACK}' and 'me' in owners and trashed=false`, fields: 'files(id)' });
      packId = (await (await api(F + '?' + q)).json()).files[0]?.id;
      if (!packId) return say('Chưa thấy sổ trên Drive của tài khoản này.');
      LS.set('docsId', packId);
    }
    const m = await meta();
    if (m.trashed) { LS.set('docsId', ''); return say('Tệp sổ trên Drive đã bị xóa.'); }
    const txt = (b) => new TextDecoder().decode(b), head = txt(await range(0, 12));
    if (!/^\d{12}$/.test(head)) return say('Sổ trên Drive là bản cũ, chờ laptop tải bản mới lên.');
    D = JSON.parse(txt(await range(12, +head))); base = 12 + +head; packMod = m.modifiedTime;
    return true;
  } catch (e) {
    if (!/^HTTP 40[34]$/.test(e.message)) { say(`Không mở được sổ (${e.message}).`); if (!LS.get('rt', '')) needSignin(e); return false; }
    // Trang chưa được đọc tệp này: hiện nút mở hộp chọn của Google. Tìm lại mã tệp ở lần sau phòng khi tệp đã bị thay.
    LS.set('docsId', '');
    askGrant('Lần đầu cần cho phép trang đọc sổ: bấm nút, chọn tệp hiện ra rồi bấm Chọn.', [packId]);
    return false;
  }
}
function say(t) { $('main').innerHTML = '<p></p><button class="btn">Thử lại</button>'; $('main').firstChild.textContent = t; $('main').lastChild.onclick = () => location.reload(); return false; }
function askGrant(t, ids) {
  $('main').innerHTML = '<p></p><button class="btn go">🔓 Cho phép</button>';
  $('main').firstChild.textContent = t; $('main').lastChild.onclick = () => grant(ids);
}
async function grant(ids) {
  try {
    const t = await ensureToken();
    await new Promise((r) => gapi.load('picker', r));
    new google.picker.PickerBuilder().addView(new google.picker.DocsView().setFileIds(ids.join(','))).enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(t).setDeveloperKey(cfg.apiKey).setAppId(cfg.appId)
      .setCallback((d) => { if (d.action === 'picked') location.reload(); }).build().setVisible(true);
  } catch (e) { needSignin(e); }
}
