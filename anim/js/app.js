// Web app hoạt ảnh 2D. Lõi tính ở rig2d.js, vẽ ở ve.js; tệp này lo thao tác, dòng thời gian, lưu / mở.
// /api/... do serve.py (laptop) hoặc drive-shim.js (trang web, Drive) trả lời.
import * as R from './rig2d.js';
import { taoVe, HE } from './ve.js';
const $ = (id) => document.getElementById(id), KHOI = '2d_', FPS = 60;
const TEN = { Hips: 'Hông', Chest: 'Ngực', Neck: 'Cổ', Head: 'Đầu', Hair: 'Tóc', [R.VK]: 'Vũ khí' };
const PHAN = { Arm: ['Bắp tay', 'Cẳng tay', 'Bàn tay'], Leg: ['Đùi', 'Cẳng chân', 'Bàn chân'] };
const tenXuong = (t) => { const c = R.thuocChi(t); return c ? `${PHAN[c[1]][c[2]]} ${c[0] === 'F' ? 'gần' : 'xa'}` : TEN[t]; };
let nv, rig, ve, clip, f = 0, sel = 'F_Arm_Lower_R', cach = 'keo', kieu = 'den', he = localStorage.a2he || 'hoa', hienXuong = true, bong = false, doThi = false, lap = true;
let A = null, B = null, chay = null, cw = 0, buf = null, daLuu = '', cam = { x: 0, y: 0, s: 0.4 }, hoan = [], lam = [];
const cv = $('cv'), g = cv.getContext('2d'), tl = $('tl'), th = $('thuoc'), vid = $('vid');
const noi = (t, loi) => { $('trangThai').textContent = t; $('trangThai').style.color = loi ? '#ff8a7a' : ''; };

// ---------- clip ----------
const kf = () => clip.keys.find((k) => k.f === f);
const dang = (khung = f) => { const p = R.tai(rig, clip.keys, khung); return clip.haiTay ? R.namHaiTay(rig, p, clip.vk) : p; };
const chup = () => JSON.stringify(clip);
function nhoLai() { hoan.push(chup()); if (hoan.length > 200) hoan.shift(); lam = []; }
function xong() { try { localStorage['a2nhap_' + clip.ten] = chup(); } catch { } capNhat(); }
function doi(ham) { dung(); nhoLai(); ham(); xong(); }
function lui(tu, sang) { if (!tu.length) return; dung(); sang.push(chup()); clip = JSON.parse(tu.pop()); f = Math.min(f, clip.tong); xong(); }
/** Sửa dáng ở khung đang đứng; chưa có khung chính thì tự thêm. */
function suaDang(ham, nho = true) {
  dung(); if (nho) nhoLai();
  let k = kf(); if (!k) { const truoc = clip.keys.findLast((x) => x.f < f); k = { f, e: truoc?.e || 'muot', p: R.tai(rig, clip.keys, f) }; clip.keys.push(k); clip.keys.sort((a, b) => a.f - b.f); }
  const dau = R.fk(rig, k.p).Head.g; ham(k.p);
  if ($('gioiHan').checked) for (const [a, b] of [['F', 'Arm'], ['B', 'Arm'], ['F', 'Leg'], ['B', 'Leg']]) R.gioiHan(rig, k.p, R.chi(a, b)[1]);
  if ($('khoaDau').checked && sel !== 'Head') k.p.r.Head = R.chuan(dau - R.fk(rig, k.p).Neck.g);
  for (const t in k.p.r) k.p.r[t] = +k.p.r[t].toFixed(2);
  k.p.hx = +k.p.hx.toFixed(1); k.p.hy = +k.p.hy.toFixed(1); xong();
}
const thanDoi = (t) => ['Hips'].includes(t);
const clipMoi = (ten) => ({ ver: 1, loai: '2d', ten, nhanVat: nv.ten, fps: FPS, vk: 'kiem', haiTay: false, tong: 40, as: 14, ae: 20, keys: [{ f: 0, e: 'muot', p: R.dangGoc() }, { f: 40, e: 'muot', p: R.dangGoc() }] });

async function dsClip(chon) {
  const r = await (await fetch('/api/clips')).json(); if (r.error) throw new Error(r.error);
  const ds = r.clips.map((c) => c.name).filter((n) => n.startsWith(KHOI) && n.endsWith('.json')).map((n) => n.slice(KHOI.length, -5));
  if (chon && !ds.includes(chon)) ds.push(chon);
  $('clipSel').replaceChildren(...ds.map((t) => new Option(t, t))); if (chon) $('clipSel').value = chon; return ds;
}
const doc = async (ten) => { const r = await fetch('/api/clips/' + encodeURIComponent(KHOI + ten + '.json')); if (!r.ok) throw new Error('không mở được ' + ten); return r.json(); };
function kiem(c) { if (c?.loai !== '2d' || !Array.isArray(c.keys) || !c.keys.length || !c.keys.every((k) => Number.isFinite(k.f) && k.p?.r && k.p?.l)) throw new Error('không phải tệp hoạt ảnh 2D'); for (const k of c.keys) k.p.z ??= { F: 0, B: 0 }; if (!R.VU_KHI[c.vk]) c.vk = 'kiem'; return c; }
async function mo(ten) {
  dung(); let luu = null; try { luu = kiem(await doc(ten)); } catch (e) { if (!localStorage['a2nhap_' + ten]) throw e; }
  daLuu = luu ? JSON.stringify(luu) : ''; const nhap = localStorage['a2nhap_' + ten]; clip = nhap ? kiem(JSON.parse(nhap)) : luu;
  clip.ten = ten; f = 0; A = B = null; hoan = []; lam = []; localStorage.a2clip = ten; cw = 0; capNhat(); if (nhap && nhap !== daLuu) noi('Đang mở bản sửa chưa lưu');
}
async function luu() {
  dung(); noi('Đang lưu…'); const s = chup(), ten = clip.ten;
  try {
    const r = await (await fetch('/api/clips/' + encodeURIComponent(KHOI + ten + '.json'), { method: 'POST', body: s })).json(); if (!r.ok) throw new Error(r.error || 'máy chủ từ chối');
    if (clip.ten === ten) daLuu = s; if (localStorage['a2nhap_' + ten] === s) delete localStorage['a2nhap_' + ten]; capNhat(); noi('Đã lưu ' + ten);
  } catch (e) { noi('Chưa lưu được: ' + e.message, true); }
}

// ---------- vẽ sân ----------
function cuaSo() { const r = $('san').getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); cv.width = r.width * d; cv.height = r.height * d; cv._d = d; cv._r = r; }
function vuaKhung() { const r = cv._r, lun = r.height < 320; cam.s = Math.min(lun ? r.height * 0.78 / rig.cao : (r.height - 90) / (rig.cao * 1.45), r.width / (rig.cao * 1.5)); cam.x = r.width / 2 - rig.x.Hips.goc[0] * cam.s; cam.y = r.height * (lun ? 0.94 : 0.86) - rig.dat * cam.s; }
const raMan = (x, y) => [x * cam.s + cam.x, y * cam.s + cam.y], raGiay = (x, y) => [(x - cam.x) / cam.s, (y - cam.y) / cam.s];
let cho = false; const veLai = () => { if (!cho) { cho = true; requestAnimationFrame(() => { cho = false; veSan(); }); } };
function veSan() {
  if (!ve || !clip) return; const d = cv._d, W0 = cv.width / d, H0 = cv.height / d; g.setTransform(d, 0, 0, d, 0, 0); g.globalAlpha = 1; g.fillStyle = kieu === 'den' ? '#343b47' : '#4a525e'; g.fillRect(0, 0, W0, H0);
  const [, san] = raMan(0, rig.dat); g.fillStyle = '#262c36'; g.fillRect(0, san, W0, H0);
  if (vid.src && vid.readyState >= 2) { const s = cam.s * rig.cao / vid.videoHeight * $('vCo').value / 100, [x, y] = raMan(rig.x.Hips.goc[0] + +$('vX').value, rig.dat + +$('vY').value); g.save(); g.globalAlpha = $('vMo').value / 100; g.translate(x, y); if ($('vLat').checked) g.scale(-1, 1); g.drawImage(vid, -vid.videoWidth * s / 2, -vid.videoHeight * s, vid.videoWidth * s, vid.videoHeight * s); g.restore(); }
  const vaoGiay = () => g.setTransform(d * cam.s, 0, 0, d * cam.s, d * cam.x, d * cam.y), khung = chay ? chay.f : f;
  if (bong && !chay) { const t = clip.keys.findLast((k) => k.f < f), s = clip.keys.find((k) => k.f > f); g.globalAlpha = 0.32; for (const [k, m] of [[t, '#3f9bff'], [s, '#ff5a4a']]) if (k) { vaoGiay(); ve.ve(g, dang(k.f), { kieu: m, vk: clip.vk }); } g.globalAlpha = 1; }
  vaoGiay(); const W = ve.ve(g, dang(khung), { kieu, he, vk: clip.vk }); g.setTransform(d, 0, 0, d, 0, 0);
  if (hienXuong && !chay) {
    for (const t of rig.ds) { if (t === R.VK && clip.vk === 'quyen') continue; const w = W[t], a = raMan(w.x, w.y), b = raMan(w.tx, w.ty), c = t === sel; g.lineCap = 'round'; g.strokeStyle = '#000a'; g.lineWidth = c ? 7 : 4; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); g.strokeStyle = c ? '#ffb03a' : w.l < 0.99 ? '#c58bff' : t[0] === 'B' ? '#6fb2e8' : '#dfe5ec'; g.lineWidth = c ? 4 : 2; g.stroke(); }
    for (const [t, x, y] of nut(W)) { const [a, b] = raMan(x, y), c = t === sel, co = Math.min(1, Math.max(0.5, cam.s * rig.cao / 260)); g.beginPath(); g.arc(a, b, (c || t === '_hong' ? 9 : 6) * co, 0, 7); g.fillStyle = c ? '#ffb03a' : t === '_hong' ? '#4fd08a' : '#fff'; g.fill(); g.strokeStyle = '#111'; g.lineWidth = 1.5; g.stroke(); }
  }
}
const nut = (W) => [['_hong', W.Hips.x, W.Hips.y], ...rig.ds.filter((t) => t !== R.VK || clip.vk !== 'quyen').map((t) => [t, W[t].tx, W[t].ty])];

// ---------- kéo trên sân ----------
const ngon = new Map(); let keo = null, kep2 = null;
const vt = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.onpointerdown = (e) => {
  cv.setPointerCapture(e.pointerId); const [x, y] = vt(e); ngon.set(e.pointerId, [x, y]);
  if (ngon.size === 2) { if (keo?.da) { clip = JSON.parse(hoan.pop()); xong(); } keo = null; const [a, b] = [...ngon.values()]; kep2 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], c: { ...cam } }; return; }
  if (cach === 'doi') { const p = dang(); keo = { t: '_ca', x0: x, y0: y, hx: p.hx, hy: p.hy }; return; }
  let tot = null, gan = e.pointerType === 'mouse' ? 18 : 34; const W = R.fk(rig, dang());
  if (hienXuong && !chay) for (const [t, px, py] of nut(W)) { const [a, b] = raMan(px, py), h = Math.hypot(a - x, b - y) - (t === sel ? 6 : 0); if (h < gan) { gan = h; tot = [t, a - x, b - y]; } }
  if (tot) { if (tot[0] !== '_hong') { sel = tot[0]; capNhat(); } const p = dang(); keo = { t: tot[0], ox: tot[1], oy: tot[2], x0: x, y0: y, hx: p.hx, hy: p.hy }; }
  else keo = { t: '_nen', x0: x, y0: y, cx: cam.x, cy: cam.y };
};
cv.onpointermove = (e) => {
  if (!ngon.has(e.pointerId)) return; const [x, y] = vt(e); ngon.set(e.pointerId, [x, y]);
  if (kep2 && ngon.size === 2) { const [a, b] = [...ngon.values()], q = Math.min(4, Math.max(0.05, kep2.c.s * Math.hypot(a[0] - b[0], a[1] - b[1]) / kep2.d)), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; cam = { s: q, x: m[0] - (kep2.m[0] - kep2.c.x) * q / kep2.c.s, y: m[1] - (kep2.m[1] - kep2.c.y) * q / kep2.c.s }; return veLai(); }
  if (!keo) return; if (!keo.da && Math.hypot(x - keo.x0, y - keo.y0) < 4) return;
  if (keo.t === '_nen') { keo.da = 0; cam.x = keo.cx + x - keo.x0; cam.y = keo.cy + y - keo.y0; return veLai(); }
  const lanDau = !keo.da; keo.da = true; const dx = (x - keo.x0) / cam.s, dy = (y - keo.y0) / cam.s, [gx, gy] = raGiay(x + (keo.ox || 0), y + (keo.oy || 0));
  suaDang((p) => {
    if (keo.t === '_ca') { p.hx = keo.hx + dx; p.hy = keo.hy + dy; return; }
    const dich = (q) => { q.hx = keo.hx + dx; q.hy = keo.hy + dy; };
    if (keo.t === '_hong') return $('giuChan').checked ? R.giuChan(rig, p, dich) : dich(p);
    const c = R.thuocChi(keo.t), t = keo.t;
    if (cach === 'keo' && c && c[2] >= 1 && !(c[1] === 'Leg' && c[2] === 2)) { let tx = gx, ty = gy; if (c[2] === 2) { const W = R.fk(rig, p), w = W[t]; tx -= w.tx - w.x; ty -= w.ty - w.y; } return R.ik(rig, p, c[0], c[1], tx, ty, { gh: $('gioiHan').checked }); }
    const quay = (q) => R.chiVe(rig, q, t, gx, gy, cach === 'co'); thanDoi(t) && $('giuChan').checked ? R.giuChan(rig, p, quay) : quay(p);
  }, lanDau);
};
cv.onpointerup = cv.onpointercancel = (e) => { ngon.delete(e.pointerId); if (ngon.size < 2) kep2 = null; if (!ngon.size) keo = null; };
cv.onwheel = (e) => { e.preventDefault(); const [x, y] = vt(e), s = Math.min(4, Math.max(0.05, cam.s * Math.exp(-e.deltaY / 600))); cam = { s, x: x - (x - cam.x) * s / cam.s, y: y - (y - cam.y) * s / cam.s }; veLai(); };

// ---------- dòng thời gian ----------
const LX = 14, TH = 24, TC = 62;
function veTl() {
  const rong = $('cuon').clientWidth, vua = (rong - 2 * LX) / clip.tong; if (!cw || cw < vua) cw = Math.max(vua, 9);
  const w = Math.max(rong, clip.tong * cw + 2 * LX), d = Math.min(2, devicePixelRatio || 1, 16000 / w), X = (n) => LX + n * cw, khung = chay ? chay.f : f;
  for (const [c, h] of [[th, TH], [tl, TC]]) { if (c.width !== Math.round(w * d) || c.height !== h * d) { c.width = Math.round(w * d); c.height = h * d; c.style.width = w + 'px'; c.style.height = h + 'px'; } }
  let c = th.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.fillStyle = '#1d232d'; c.fillRect(0, 0, w, TH); c.fillStyle = '#9aa5b4'; c.font = '12px system-ui'; c.textAlign = 'center';
  const b = [1, 2, 5, 10, 20, 50].find((k) => k * cw >= 30) || 100; for (let i = 0; i <= clip.tong; i += b) c.fillText(i, X(i), 16);
  c = tl.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.fillStyle = '#171c24'; c.fillRect(0, 0, w, TC);
  if (clip.ae > clip.as) for (const [a, z, m, s] of [[0, clip.as, '#3b3520', 'Lấy đà'], [clip.as, clip.ae, '#4d2322', 'Chạm'], [clip.ae, clip.tong, '#1f3244', 'Thu về']]) { c.fillStyle = m; c.fillRect(X(a), 0, (z - a) * cw, TC); c.fillStyle = '#ffffff70'; c.textAlign = 'left'; c.font = '12px system-ui'; if ((z - a) * cw > 48) c.fillText(s, X(a) + 5, 13); }
  if (A !== null && B !== null) { c.fillStyle = '#58b7ff30'; c.fillRect(X(Math.min(A, B)), 0, Math.abs(B - A) * cw, TC); }
  if (doThi) { const t = clip.vk === 'quyen' ? 'F_Arm_Lower_R' : R.VK, v = []; let cu = null; for (let i = 0; i <= clip.tong; i++) { const q = R.fk(rig, dang(i))[t]; v.push(cu ? Math.hypot(q.tx - cu.tx, q.ty - cu.ty) : 0); cu = q; } const m = Math.max(...v, 1); c.beginPath(); c.moveTo(X(0), TC); v.forEach((y, i) => c.lineTo(X(i), TC - y / m * (TC - 16))); c.lineTo(X(clip.tong), TC); c.fillStyle = '#4fd08a55'; c.fill(); }
  if (cw >= 6) { c.fillStyle = '#ffffff12'; for (let i = 0; i <= clip.tong; i++) c.fillRect(X(i), 0, 1, TC); }
  for (const [n, s] of [[A, 'A'], [B, 'B']]) if (n !== null) { c.fillStyle = '#58b7ff'; c.fillRect(X(n) - 1, 0, 2, TC); c.font = 'bold 13px system-ui'; c.textAlign = 'left'; c.fillText(s, X(n) + 4, TC - 5); }
  c.fillStyle = '#ffb03a'; c.fillRect(X(khung) - 1, 0, 2, TC);
  for (const k of clip.keys) { const x = X(k.f), r = 9; c.beginPath(); c.moveTo(x, 34 - r); c.lineTo(x + r, 34); c.lineTo(x, 34 + r); c.lineTo(x - r, 34); c.closePath(); c.fillStyle = k.f === f && !chay ? '#ffb03a' : '#e8ebef'; c.fill(); c.strokeStyle = '#111'; c.lineWidth = 1.5; c.stroke(); }
}
let keoTl = null; const khungO = (e) => Math.min(clip.tong, Math.max(0, Math.round((e.clientX - tl.getBoundingClientRect().left - LX) / cw)));
tl.onpointerdown = (e) => { tl.setPointerCapture(e.pointerId); dung(); const n = khungO(e), k = clip.keys.reduce((a, b) => Math.abs(b.f - n) < Math.abs(a.f - n) ? b : a), x = e.clientX - tl.getBoundingClientRect().left; keoTl = { k: Math.abs(LX + k.f * cw - x) < 13 && k.f > 0 ? k.f : null, x: e.clientX }; f = keoTl.k ?? n; if (e.shiftKey) B = f; capNhat(); };
tl.onpointermove = (e) => {
  if (!keoTl) return; const n = khungO(e); if (keoTl.k === null) { if (n !== f) { f = n; capNhat(); } return; }
  if (Math.abs(e.clientX - keoTl.x) < 6 || n === keoTl.k || n === 0 || clip.keys.some((k) => k.f === n)) return;
  if (!keoTl.da) { nhoLai(); keoTl.da = true; } clip.keys.find((k) => k.f === keoTl.k).f = n; clip.keys.sort((a, b) => a.f - b.f); keoTl.k = f = n; xong();
};
tl.onpointerup = tl.onpointercancel = () => { keoTl = null; };

// ---------- phát ----------
function dung() { if (!chay) return; cancelAnimationFrame(chay.id); f = Math.round(chay.f); chay = null; if (vid.src) vid.pause(); capNhat(); }
function phat(a = 0, b = clip.tong) {
  if (chay) return dung(); if (b <= a) return; let cu = performance.now(); chay = { f: f >= b || f < a ? a : f };
  const buoc = (t) => { chay.f += (t - cu) / 1000 * FPS * $('tocDo').value; cu = t; if (chay.f >= b) { if (lap) chay.f = a + (chay.f - a) % (b - a); else { chay.f = b; dung(); return; } } dongVid(); veSan(); veTl(); $('soKhung').textContent = `${Math.round(chay.f)} / ${clip.tong}`; chay.id = requestAnimationFrame(buoc); };
  chay.id = requestAnimationFrame(buoc); capNhat();
}
function dongVid() { if (!vid.src || !vid.duration) return; const t = +$('vDau').value + (chay ? chay.f : f) / FPS * $('vToc').value; if (Math.abs(vid.currentTime - t) > 0.012 && !vid.seeking) vid.currentTime = Math.min(vid.duration - 0.01, Math.max(0, t)); }
vid.onseeked = vid.onloadeddata = veLai;

// ---------- cập nhật giao diện ----------
const an = (id, v) => $(id).setAttribute('aria-pressed', !!v);
function capNhat() {
  if (!clip) return; const k = kf(), p = dang(), khac = chup() !== daLuu;
  $('soKhung').textContent = `${f} / ${clip.tong}`; $('btnPlay').textContent = chay ? '⏸ Dừng' : '▶ Phát'; $('btnUndo').disabled = !hoan.length; $('btnRedo').disabled = !lam.length;
  $('btnXoaKf').disabled = !k || clip.keys.length < 2 || f === 0; $('btnKf').disabled = !!k; $('btnPaste').disabled = !buf; $('btnTween').disabled = $('btnPhatAB').disabled = A === null || B === null || A === B; $('btnVeLuu').disabled = !khac || !daLuu;
  $('btnSave').textContent = khac ? 'Lưu ●' : 'Lưu'; const doan = clip.keys.findLast((x) => x.f <= f); $('nhip').value = doan?.e || 'muot';
  $('boneSel').value = sel; const gg = Math.round(p.r[sel] ?? 0), ll = Math.round((p.l[sel] ?? 1) * 100); for (const [a, v] of [['rGoc', gg], ['nGoc', gg], ['rDai', ll], ['nDai', ll]]) if (document.activeElement !== $(a)) $(a).value = v;
  $('btnLopF').textContent = p.z.F ? 'Tay gần: sau' : 'Tay gần: trước'; $('btnLopB').textContent = p.z.B ? 'Tay xa: trước' : 'Tay xa: sau'; $('haiTay').checked = !!clip.haiTay; $('haiTay').disabled = clip.vk === 'quyen';
  for (const [a, v] of [['inTong', clip.tong], ['inAs', clip.as], ['inAe', clip.ae]]) if (document.activeElement !== $(a)) $(a).value = v;
  document.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.k === cach)); document.querySelectorAll('[data-m]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === kieu));
  document.querySelectorAll('[data-vk]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.vk === clip.vk)); document.querySelectorAll('[data-he]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.he === he));
  an('btnXuong', hienXuong); an('btnBong', bong); an('btnDoThi', doThi); an('btnLap', lap); an('btnA', A !== null); an('btnB', B !== null); dongVid(); veTl(); veLai();
}
const toi = (n) => { dung(); f = Math.min(clip.tong, Math.max(0, n)); capNhat(); };
const hoiTen = (tieuDe, goi) => new Promise((ok) => { $('tenTieuDe').textContent = tieuDe; $('tenMoi').value = goi; const h = $('hopTen'); h.returnValue = ''; h.onclose = () => ok(h.returnValue === 'ok' ? $('tenMoi').value.trim().toLowerCase().replace(/[\\/:*?"<>|%#\s]+/g, '_') : ''); h.showModal(); $('tenMoi').select(); });
async function themClip(tieuDe, goi, tao) { const ten = await hoiTen(tieuDe, goi); if (!ten) return; if ([...$('clipSel').options].some((o) => o.value === ten)) return noi(`Đã có "${ten}", chọn tên khác`, true); const c = tao(ten); $('clipSel').add(new Option(ten, ten)); $('clipSel').value = ten; daLuu = ''; clip = c; clip.ten = ten; f = 0; A = B = null; hoan = []; lam = []; cw = 0; localStorage.a2clip = ten; xong(); noi('Động tác mới, bấm Lưu để giữ'); }

// ---------- nút ----------
$('clipSel').onchange = () => mo($('clipSel').value).catch((e) => noi(e.message, true));
$('btnNew').onclick = () => themClip('Động tác mới', 'don_moi', clipMoi);
$('btnDup').onclick = () => themClip('Nhân bản', clip.ten + '_2', () => JSON.parse(chup()));
$('btnSave').onclick = luu; $('btnUndo').onclick = () => lui(hoan, lam); $('btnRedo').onclick = () => lui(lam, hoan);
$('btnPanel').onclick = () => document.body.classList.toggle('moBang');
document.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { cach = b.dataset.k; capNhat(); }; }); document.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { kieu = b.dataset.m; capNhat(); }; });
$('btnXuong').onclick = () => { hienXuong = !hienXuong; capNhat(); }; $('btnBong').onclick = () => { bong = !bong; capNhat(); }; $('btnDoThi').onclick = () => { doThi = !doThi; capNhat(); }; $('btnLap').onclick = () => { lap = !lap; capNhat(); };
$('btnPrev').onclick = () => toi(f - 1); $('btnNext').onclick = () => toi(f + 1); $('btnPlay').onclick = () => phat(); $('btnPhatAB').onclick = () => { dung(); phat(Math.min(A, B), Math.max(A, B)); };
$('btnKf').onclick = () => suaDang(() => { }); $('btnXoaKf').onclick = () => doi(() => { clip.keys = clip.keys.filter((k) => k.f !== f); });
$('nhip').onchange = () => doi(() => { clip.keys.findLast((k) => k.f <= f).e = $('nhip').value; });
$('btnA').onclick = () => { dung(); A = A === f ? null : f; capNhat(); }; $('btnB').onclick = () => { dung(); B = B === f ? null : f; capNhat(); };
$('btnTween').onclick = () => { const n = clip.keys.filter((k) => k.f > Math.min(A, B) && k.f < Math.max(A, B)).length; doi(() => { clip.keys = R.tween(rig, clip.keys, A, B, $('nhip').value); }); noi(n ? `Đã tween, bỏ ${n} khung chính ở giữa` : 'Đã tween A → B'); };
$('btnTo').onclick = () => { cw *= 1.4; veTl(); }; $('btnNho').onclick = () => { cw /= 1.4; veTl(); };
$('boneSel').onchange = () => { sel = $('boneSel').value; capNhat(); };
const suaSo = (id, ham) => { let dau = true; const el = $(id); el.oninput = () => { if (el.value === '') return; suaDang((p) => ham(p, +el.value), dau); dau = false; }; el.onchange = () => { dau = true; el.blur(); capNhat(); }; };
const datGoc = (p, v) => { const q = (x) => { x.r[sel] = R.chuan(v); }; thanDoi(sel) && $('giuChan').checked ? R.giuChan(rig, p, q) : q(p); }, datDai = (p, v) => { p.l[sel] = Math.min(1, Math.max(R.LMIN, v / 100)); };
suaSo('rGoc', datGoc); suaSo('nGoc', datGoc); suaSo('rDai', datDai); suaSo('nDai', datDai);
$('btnVeGoc').onclick = () => suaDang((p) => { delete p.r[sel]; delete p.l[sel]; }); $('btnHetCo').onclick = () => suaDang((p) => { p.l = {}; });
$('btnLopF').onclick = () => suaDang((p) => { p.z.F = p.z.F ? 0 : 1; }); $('btnLopB').onclick = () => suaDang((p) => { p.z.B = p.z.B ? 0 : 1; });
const chep = () => { buf = dang(); noi('Đã chép dáng khung ' + f); capNhat(); }, dan = (q) => q && suaDang((p) => Object.assign(p, R.saoDang(q)));
$('btnCopy').onclick = chep; $('btnPaste').onclick = () => dan(buf); $('btnIdle').onclick = async () => { try { dan((await doc('dung')).keys[0].p); } catch (e) { noi(e.message, true); } };
$('btnSan').onclick = () => suaDang((p) => { p.hy += rig.dat - R.thapNhat(rig, p, nv.manh); });
$('vk').append(...Object.entries(R.VU_KHI).map(([k, v]) => { const b = document.createElement('button'); b.dataset.vk = k; b.textContent = v.ten; b.onclick = () => doi(() => { clip.vk = k; if (k === 'quyen') { clip.haiTay = false; if (sel === R.VK) sel = 'F_Arm_Lower_R'; } }); return b; }));
$('he').append(...Object.entries(HE).map(([k, v]) => { const b = document.createElement('button'); b.dataset.he = k; b.textContent = v[0]; b.onclick = () => { he = localStorage.a2he = k; capNhat(); }; return b; }));
$('haiTay').onchange = () => doi(() => { clip.haiTay = $('haiTay').checked; });
$('inTong').onchange = () => { const n = Math.min(600, Math.max(1, Math.round(+$('inTong').value) || clip.tong)); doi(() => { const q = n / clip.tong; if ($('keoCa').checked) { const da = new Set(); clip.keys = clip.keys.map((k) => ({ ...k, f: Math.round(k.f * q) })).filter((k) => !da.has(k.f) && da.add(k.f)); clip.as = Math.round(clip.as * q); clip.ae = Math.round(clip.ae * q); } else { const cuoi = R.tai(rig, clip.keys, n); if (clip.keys.some((k) => k.f > n)) clip.keys = [...clip.keys.filter((k) => k.f < n), { f: n, e: 'muot', p: cuoi }]; } clip.tong = n; clip.as = Math.min(clip.as, n); clip.ae = Math.min(clip.ae, n); f = Math.min(f, n); A = B = null; cw = 0; }); };
for (const [id, k] of [['inAs', 'as'], ['inAe', 'ae']]) $(id).onchange = () => doi(() => { clip[k] = Math.min(clip.tong, Math.max(0, Math.round(+$(id).value) || 0)); });
$('btnVid').onclick = () => $('fVid').click(); $('fVid').onchange = () => { const t = $('fVid').files[0]; if (!t) return; if (vid.src) URL.revokeObjectURL(vid.src); vid.src = URL.createObjectURL(t); vid.load(); }; for (const id of ['vMo', 'vCo', 'vX', 'vY', 'vLat', 'vDau', 'vToc']) $(id).oninput = () => { dongVid(); veLai(); };
$('btnTai').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([chup()], { type: 'application/json' })); a.download = KHOI + clip.ten + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$('btnMo').onclick = () => $('fMo').click(); $('fMo').onchange = async () => { const t = $('fMo').files[0]; $('fMo').value = ''; if (!t) return; try { const c = kiem(JSON.parse(await t.text())); await themClip('Mở từ tệp', c.ten || 'tu_tep', () => c); } catch (e) { noi('Không mở được: ' + e.message, true); } };
$('btnVeLuu').onclick = () => { doi(() => { clip = JSON.parse(daLuu); f = Math.min(f, clip.tong); }); delete localStorage['a2nhap_' + clip.ten]; noi('Đã về bản đã lưu (vẫn hoàn tác được)'); };
$('btnCombo').onclick = () => {
  const chon = [], hop = $('hopCombo'), hien = () => { $('chuoi').textContent = chon.join(' → '); };
  $('dsCombo').replaceChildren(...[...$('clipSel').options].map((o) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = o.value; b.onclick = () => { chon.push(o.value); hien(); }; return b; })); hien(); hop.returnValue = '';
  hop.onclose = async () => { if (hop.returnValue !== 'ok' || chon.length < 2) return; try { const cs = await Promise.all(chon.map(async (t) => t === clip.ten ? clip : localStorage['a2nhap_' + t] ? kiem(JSON.parse(localStorage['a2nhap_' + t])) : kiem(await doc(t)))), g2 = R.ghep(rig, cs); await themClip('Ghép combo', $('tenCombo').value, (ten) => ({ ...clipMoi(ten), vk: cs[0].vk, haiTay: cs[0].haiTay, ...g2, as: 0, ae: 0 })); } catch (e) { noi('Chưa ghép được: ' + e.message, true); } }; hop.showModal();
};
addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox' || document.querySelector('dialog[open]') || !clip) return; const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const lam1 = c ? { z: () => lui(hoan, lam), y: () => lui(lam, hoan), c: chep, v: () => dan(buf), s: luu }[k] : { ' ': () => phat(), arrowleft: () => toi(f - 1), arrowright: () => toi(f + 1), 1: () => { cach = 'keo'; capNhat(); }, 2: () => { cach = 'xoay'; capNhat(); }, 3: () => { cach = 'co'; capNhat(); }, 4: () => { cach = 'doi'; capNhat(); } }[k];
  if (lam1) { e.preventDefault(); lam1(); }
});
new ResizeObserver(() => { cuaSo(); if (clip) { cw = 0; vuaKhung(); capNhat(); } }).observe($('san'));

// ---------- mở app ----------
async function moNhanVat(url) { nv = await (await fetch(url)).json(); if (!nv.xuong) throw new Error('không đọc được nhân vật'); rig = R.taoRig(nv); ve = await taoVe(nv, rig); $('boneSel').replaceChildren(...rig.ds.map((t) => new Option(tenXuong(t), t))); cuaSo(); vuaKhung(); }
(async () => {
  try {
    const m = (await (await fetch('/api/models')).json()).models; $('nvSel').replaceChildren(...m.map((x) => new Option(x.name.replace('.nhanvat.json', ''), x.url))); await moNhanVat(m[0].url); $('nvSel').onchange = async () => { await moNhanVat($('nvSel').value); capNhat(); };
    $('nhip').append(...Object.entries(R.NHIP).map(([k, v]) => new Option(v, k)));
    const ds = await dsClip(); if (!ds.length) { clip = clipMoi('dung'); $('clipSel').add(new Option('dung', 'dung')); return capNhat(); }
    const dau = ds.includes(localStorage.a2clip) ? localStorage.a2clip : ds.includes('kiem_1') ? 'kiem_1' : ds[0]; $('clipSel').value = dau; await mo(dau);
  } catch (e) { noi('Không mở được: ' + e.message, true); console.error(e); }
})();
