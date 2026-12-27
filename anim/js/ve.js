// Vẽ nhân vật 2D lên canvas: bản màu, bản đen tuyệt đối + sáng ở cẳng tay / bàn tay / cẳng chân / bàn chân, và vũ khí năng lượng như trong game.
import { VK, VU_KHI, fk, chi, thuocChi } from './rig2d.js';
// Đúng số của ModelView.ElementPalette: lõi, giữa, sâu, vũ khí
export const HE = {
  khong: ['Không', [.96, .98, 1], [.55, .76, 1], [.16, .24, .48], [.78, .88, 1]], hoa: ['Hỏa', [1, .84, .28], [1, .28, .015], [.48, .03, .004], [1, .42, .12]],
  thuy: ['Thủy', [.62, .96, 1], [.06, .68, 1], [.01, .14, .55], [.25, .78, 1]], moc: ['Mộc', [.72, 1, .55], [.14, .92, .26], [.02, .28, .06], [.35, .95, .42]],
  kim: ['Kim', [1, .96, .72], [1, .70, .12], [.40, .22, .025], [1, .88, .48]], tho: ['Thổ', [1, .80, .30], [.95, .40, .04], [.34, .10, .015], [.92, .65, .24]],
};
const LE = 26;   // lề quanh mảnh cho quầng sáng
const tao = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.min(255, Math.round(v * k * 255))).join()})`;
const mem = (a, b, x) => { const q = Math.min(1, Math.max(0, (x - a) / (b - a))); return q * q * (3 - 2 * q); };

function nhuom(im, mau) { const c = tao(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = mau; g.fillRect(0, 0, c.width, c.height); return c; }
const bam = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };
function on(x, y) { const i = Math.floor(x), j = Math.floor(y), u = mem(0, 1, x - i), v = mem(0, 1, y - j); return (bam(i, j) * (1 - u) + bam(i + 1, j) * u) * (1 - v) + (bam(i, j + 1) * (1 - u) + bam(i + 1, j + 1) * u) * v; }

/** Mảnh phát sáng: cẳng sáng dần từ ngay dưới khuỷu / gối, bàn tay bàn chân sáng trọn; màu sâu → giữa → lõi theo vân, thêm quầng. */
function sang(im, r, b, canSang, he) {
  const [, loi, giua, sau] = HE[he], w = im.width, h = im.height, c = tao(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, w, h), a = d.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; if (!a[i + 3]) continue;
    const X = x + r.x, Y = y + r.y, s = canSang ? mem(0.02, 0.42, ((X - b.goc[0]) * b.u[0] + (Y - b.goc[1]) * b.u[1]) / b.dai) : 1;
    const n = 0.65 * on(X / 34, Y / 60) + 0.35 * on(X / 15 + 7, Y / 26), v = Math.min(1, mem(0.2, 0.85, n) + (canSang ? 0 : 0.12)) , q = v < 0.5 ? v * 2 : v * 2 - 1, A = v < 0.5 ? sau : giua, B = v < 0.5 ? giua : loi;
    for (let k = 0; k < 3; k++) a[i + k] = Math.min(255, (A[k] * 1.5 * (1 - q) + B[k] * q) * 255 * (v < 0.5 ? 1 : 1.05));
    a[i + 3] *= s;
  }
  g.putImageData(d, 0, 0); const o = tao(w + 2 * LE, h + 2 * LE), p = o.getContext('2d');
  p.shadowColor = rgb(giua); p.shadowBlur = LE * 0.8; p.drawImage(c, LE, LE); p.shadowBlur = LE * 0.35; p.drawImage(c, LE, LE); return o;
}
/** Vệt tròn mềm r² của shader EnvGlow, cộng sáng; k = cường độ (>1 thì lòng trắng loang rộng). */
function vet(mau, k) {
  const N = 128, c = tao(N, N), g = c.getContext('2d'), d = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const r = Math.max(0, 1 - Math.hypot((x + .5) / N - .5, (y + .5) / N - .5) * 2), i = (y * N + x) * 4; for (let j = 0; j < 3; j++) d.data[i + j] = Math.min(255, mau[j] * k * r * r * 255); d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0); return c;
}

/** Tóc lửa, mắt: phần có màu của ảnh gốc sáng theo hệ (đậm → sâu, tươi → giữa, rực → lõi); phần còn lại để đen. */
function sangVien(im, he) {
  const [, loi, giua, sau] = HE[he], w = im.width, h = im.height, c = tao(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, w, h), a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    const M = Math.max(a[i], a[i + 1], a[i + 2]), v = Math.min(1, a[i + 1] / 135), s = mem(38, 110, M - Math.min(a[i], a[i + 1], a[i + 2])), q = v < 0.5 ? v * 2 : v * 2 - 1, A = v < 0.5 ? sau : giua, B = v < 0.5 ? giua : loi;
    for (let k = 0; k < 3; k++) a[i + k] = Math.min(255, (A[k] * 1.3 * (1 - q) + B[k] * (v < 0.5 ? q : q * 0.6) + (v < 0.5 ? 0 : A[k] * 0.4 * q)) * 255); a[i + 3] *= s;
  }
  g.putImageData(d, 0, 0); const o = tao(w + 2 * LE, h + 2 * LE), p = o.getContext('2d'); p.shadowColor = rgb(giua); p.shadowBlur = LE * 0.6; p.drawImage(c, LE, LE); return o;
}

export async function taoVe(nv, rig) {
  const manh = {};
  await Promise.all(Object.entries(nv.manh).map(async ([t, r]) => { const im = new Image(); im.src = r.png; await im.decode(); const c = tao(r.w, r.h); c.getContext('2d').drawImage(im, 0, 0); manh[t] = { r, mau: c, den: nhuom(c, '#000') }; }));
  const nhoSang = {}, nhoVet = {}, nhoBong = {};
  const laySang = (t, he) => { const c = thuocChi(t); if (nv.sang?.includes(t)) return nhoSang[he + t] ??= sangVien(manh[t].mau, he); if (!c || c[2] === 0) return null; return nhoSang[he + t] ??= sang(manh[t].mau, manh[t].r, rig.x[t], c[2] === 1, he); };
  const layVet = (he) => nhoVet[he] ??= (() => { const e = HE[he][4]; return [vet(e.map((v) => v * .4 + .6), 1.6), vet(e, .9)]; })();
  const layBong = (t, mau) => nhoBong[mau + t] ??= nhuom(manh[t].mau, mau);

  /** Thứ tự vẽ: xa → gần; tay ở lớp nào theo p.z; cẳng co ngắn (chĩa về người xem) thì bàn tay nằm trên cẳng. */
  function lop(p) {
    const tay = (f) => { const [U, L, H] = chi(f, 'Arm'), ngan = (p.l[L] ?? 1) < 0.55, vk = f === 'F' ? [VK] : []; return f === 'F' ? (ngan ? [U, L, ...vk, H] : [U, ...vk, H, L]) : (ngan ? [U, L, H] : [H, L, U]); };
    const than = nv.thu_tu.filter((t) => thuocChi(t)?.[1] !== 'Arm'), F = tay('F'), B = tay('B');
    return [...(p.z.F ? F : []), ...(p.z.B ? [] : B), ...than, ...(p.z.B ? B : []), ...(p.z.F ? [] : F)].filter((t) => t === VK || manh[t]);
  }
  function datMa(g, W, t) { const w = W[t], b = rig.x[t], a = -w.g * Math.PI / 180, e = Math.atan2(b.u[1], b.u[0]); g.translate(w.x, w.y); g.rotate(a); if (w.l !== 1) { g.rotate(e); g.scale(w.l, 1); g.rotate(-e); } g.translate(-b.goc[0], -b.goc[1]); }
  function vuKhi(g, W, vk, he) {
    const v = VU_KHI[vk]; if (!v.luoi.length) return; const [loi, quang] = layVet(he), w = W[VK], b = rig.x[VK], m = rig.met;
    g.save(); g.translate(w.x, w.y); g.rotate(-w.g * Math.PI / 180 + Math.atan2(b.u[1], b.u[0])); g.globalCompositeOperation = 'lighter';
    const tam = (c, z, dai, rong) => { const L = dai * m * w.l, R = rong * m; g.drawImage(c, z * m * w.l - L / 2, -R / 2, L, R); };
    for (const [z, d, r] of v.luoi) { tam(quang, z, d * 1.25, r + 0.22); tam(loi, z, d, r); }
    if (v.ngang) { const [z, d, r] = v.ngang; g.drawImage(loi, z * m * w.l - r * m / 2, -d * m / 2, r * m, d * m); }
    g.restore();
  }
  /** kieu: 'den' | 'mau' | mã màu (bóng mờ). */
  return { manh, lop, ve(g, p, { kieu = 'den', he = 'hoa', vk = 'kiem' } = {}) {
    const W = fk(rig, p);
    for (const t of lop(p)) {
      if (t === VK) { if (kieu === 'den' || kieu === 'mau') vuKhi(g, W, vk, he); continue; }
      const { r, mau, den } = manh[t]; g.save(); datMa(g, W, t);
      if (kieu === 'mau') g.drawImage(mau, r.x, r.y); else if (kieu !== 'den') g.drawImage(layBong(t, kieu), r.x, r.y);
      else { g.drawImage(den, r.x, r.y); const s = laySang(t, he); if (s) g.drawImage(s, r.x - LE, r.y - LE); }
      g.restore();
    }
    return W;
  } };
}
