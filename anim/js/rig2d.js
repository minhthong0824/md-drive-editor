// Lõi xương 2D: thuần tính toán, dùng chung cho web app, test node và (sau này) script đưa vào game.
// Góc tính bằng độ, dương = ngược kim đồng hồ trên màn hình (y xuống). Tư thế p = { hx, hy, r:{xương:góc}, l:{xương:độ dài 0..1}, z:{F,B} }.
// l < 1 = xương chĩa về phía người xem nên trông ngắn lại. Tween nội suy theo góc nghiêng khỏi mặt giấy (acos l), nên tay tự giãn ra như đang quay thật.
export const VK = 'VuKhi', CAO_M = 1.8;   // nhân vật trong game cao 1,8 m: đổi mét của vũ khí ra điểm ảnh
export const LMIN = 0.08;
// Đúng số của HeroProp trong ModelView.cs (gốc = tâm nắm đấm, z = dọc lưỡi): [tâm z, dài, rộng]; quang = dài × 1,25, rộng + 0,22; ngang = chắn tay
export const VU_KHI = {
  kiem: { ten: 'Kiếm', luoi: [[0.75, 1.65, 0.11]], ngang: [0.08, 0.36, 0.08], nam2: -0.15, mui: 1.575 },
  dao: { ten: 'Đao', luoi: [[0.70, 1.55, 0.24]], nam2: -0.15, mui: 1.475 },
  thuong: { ten: 'Thương', luoi: [[0.35, 2.3, 0.05], [1.35, 0.5, 0.13]], nam2: -0.26, mui: 1.6 },
  quyen: { ten: 'Quyền', luoi: [], nam2: 0, mui: 0 },
};
const D2R = Math.PI / 180;
export const chuan = (g) => ((g + 180) % 360 + 360) % 360 - 180;
export const goc = (x, y) => Math.atan2(-y, x) / D2R;
export const xoay = (x, y, g) => { const c = Math.cos(g * D2R), s = Math.sin(g * D2R); return [c * x + s * y, -s * x + c * y]; };
const kep = (v, a, b) => Math.min(b, Math.max(a, v));

/** nv = tệp *.nhanvat.json → bộ xương đã xếp cha trước con, thêm xương vũ khí ở nắm tay gần. */
export function taoRig(nv) {
  const cao = nv.dat - nv.dinh, met = cao / CAO_M, X = { ...nv.xuong, [VK]: { cha: nv.xuong.F_Hand_R ? 'F_Hand_R' : 'F_Arm_Lower_R', goc: nv.nam, ngon: [nv.nam[0] + 0.45 * met, nv.nam[1]] } };
  const ds = [], them = (t) => { if (ds.includes(t)) return; if (X[t].cha) them(X[t].cha); ds.push(t); };
  Object.keys(X).forEach(them);
  const x = {};
  for (const t of ds) {
    const [vx, vy] = [X[t].ngon[0] - X[t].goc[0], X[t].ngon[1] - X[t].goc[1]], dai = Math.hypot(vx, vy);
    x[t] = { cha: X[t].cha, goc: X[t].goc, v: [vx, vy], u: [vx / dai, vy / dai], dai, g0: goc(vx, vy) };
  }
  return { ds, x, met, dat: nv.dat, cao };
}
export const dangGoc = () => ({ hx: 0, hy: 0, r: {}, l: {}, z: { F: 0, B: 0 } });
export const saoDang = (p) => ({ hx: p.hx, hy: p.hy, r: { ...p.r }, l: { ...p.l }, z: { ...p.z } });

/** Thế giới của mọi xương: { x, y, g, l, tx, ty } (gốc, góc cộng dồn, độ dài, ngọn). Co giãn không lây sang con, chỉ dời chỗ con gắn vào. */
export function fk(rig, p) {
  const W = {};
  for (const t of rig.ds) {
    const b = rig.x[t], l = p.l[t] ?? 1, r = p.r[t] ?? 0; let x, y, g;
    if (!b.cha) { x = b.goc[0] + p.hx; y = b.goc[1] + p.hy; g = r; }
    else {
      const c = rig.x[b.cha], w = W[b.cha], ox = b.goc[0] - c.goc[0], oy = b.goc[1] - c.goc[1], d = ox * c.u[0] + oy * c.u[1], k = d * (w.l - 1);
      const [ax, ay] = xoay(ox + c.u[0] * k, oy + c.u[1] * k, w.g); x = w.x + ax; y = w.y + ay; g = w.g + r;
    }
    const [tx, ty] = xoay(b.v[0] * l, b.v[1] * l, g); W[t] = { x, y, g, l, tx: x + tx, ty: y + ty };
  }
  return W;
}
/** [trên, dưới, bàn]; nhân vật không có bàn tay / bàn chân riêng thì rig.x[bàn] trống, ngọn cẳng là chỗ nắm và chỗ chạm đất. */
export const chi = (f, k) => { const s = f === 'F' ? 'R' : 'L'; return k === 'Arm' ? [`${f}_Arm_Upper_${s}`, `${f}_Arm_Lower_${s}`, `${f}_Hand_${s}`] : [`${f}_Leg_Upper_${s}`, `${f}_Leg_Lower_${s}`, `${f}_Foot_${s}`]; };
/** Xương thuộc chi nào: [trước/xa, Arm/Leg, 0 trên | 1 dưới | 2 bàn] hoặc null. */
export const thuocChi = (t) => { const m = /^([FB])_(Arm_Upper|Arm_Lower|Hand|Leg_Upper|Leg_Lower|Foot)_/.exec(t); return m && [m[1], /Arm|Hand/.test(m[2]) ? 'Arm' : 'Leg', /Upper/.test(m[2]) ? 0 : /Lower/.test(m[2]) ? 1 : 2]; };

/** Giải khuỷu / gối cho ngọn cẳng tới (tx, ty), giữ độ dài đang co. Khuỷu chỉ gập ra trước, gối chỉ gập ra sau (gh = false: giữ chiều đang gập). */
export function ik(rig, p, f, k, tx, ty, { gh = true, giuBan = k === 'Leg' } = {}) {
  const [U, L, B] = chi(f, k), W = fk(rig, p), cha = W[rig.x[U].cha].g, a = rig.x[U].dai * W[U].l, b = rig.x[L].dai * W[L].l, ban = W[B]?.g;
  let dx = tx - W[U].x, dy = ty - W[U].y; const D0 = Math.hypot(dx, dy) || 1e-6, D = kep(D0, Math.abs(a - b) + 1e-3, a + b - 1e-3);
  dx *= D / D0; dy *= D / D0;
  const gap = chuan((W[L].g + rig.x[L].g0) - (W[U].g + rig.x[U].g0)), chieu = gh ? (k === 'Arm' ? 1 : -1) : gap >= 0 ? 1 : -1;
  const gu = goc(dx, dy) - chieu * Math.acos(kep((a * a + D * D - b * b) / (2 * a * D), -1, 1)) / D2R;
  const ex = a * Math.cos(gu * D2R), ey = -a * Math.sin(gu * D2R), gl = goc(dx - ex, dy - ey);
  p.r[U] = chuan(gu - rig.x[U].g0 - cha); const wu = cha + p.r[U]; p.r[L] = chuan(gl - rig.x[L].g0 - wu);
  if (giuBan && rig.x[B]) p.r[B] = chuan(ban - wu - p.r[L]);
}
/** Kẹp khớp trong tầm người thật: khuỷu 0..155, gối −155..0 (tính từ thẳng hàng). */
export function gioiHan(rig, p, t) {
  const c = thuocChi(t); if (!c || c[2] !== 1) return;
  const [U, L] = chi(c[0], c[1]), leo = chuan(rig.x[L].g0 - rig.x[U].g0), g = chuan((p.r[L] ?? 0) + leo);
  p.r[L] = chuan((c[1] === 'Arm' ? kep(g, 0, 155) : kep(g, -155, 0)) - leo);
}
/** Quay xương t cho ngọn chỉ về (tx, ty); co = true thì đổi luôn độ dài để ngọn nằm đúng chỗ. */
export function chiVe(rig, p, t, tx, ty, co = false) {
  const W = fk(rig, p), b = rig.x[t], w = W[t], cha = b.cha ? W[b.cha].g : 0, dx = tx - w.x, dy = ty - w.y, D = Math.hypot(dx, dy);
  if (D > 1) p.r[t] = chuan(goc(dx, dy) - b.g0 - cha);
  if (co) p.l[t] = +kep(D / b.dai, LMIN, 1).toFixed(3);
}
/** Dời / nghiêng thân mà hai cổ chân đứng yên: đổi = hàm sửa p. */
export function giuChan(rig, p, doi) {
  const W = fk(rig, p), giu = ['F', 'B'].map((f) => { const L = W[chi(f, 'Leg')[1]], B = chi(f, 'Leg')[2]; return [f, L.tx, L.ty, B, W[B]?.g]; });
  doi(p);
  for (const [f, x, y, B, g] of giu) { ik(rig, p, f, 'Leg', x, y); if (!rig.x[B]) continue; const w = fk(rig, p); p.r[B] = chuan(g - w[rig.x[B].cha].g); }
}
/** Tay xa nắm cán: bàn tay tới điểm nắm thứ hai như trong game. */
export function namHaiTay(rig, p, vk) {
  const v = VU_KHI[vk]; if (!v?.nam2) return p;
  const [, L, B] = chi('B', 'Arm');
  const W = fk(rig, p), k = W[VK], ban = W[B] || W[L], [ox, oy] = xoay(rig.x[VK].u[0] * v.nam2 * rig.met * k.l, rig.x[VK].u[1] * v.nam2 * rig.met * k.l, k.g);
  ik(rig, p, 'B', 'Arm', k.x + ox - (ban.tx - W[L].tx), k.y + oy - (ban.ty - W[L].ty), { giuBan: true });
  return p;
}
/** Điểm thấp nhất của hai bàn chân (đế giày) — để đặt chạm sàn. */
export function thapNhat(rig, p, manh) {
  const W = fk(rig, p); let m = -1e9;
  for (const f of ['F', 'B']) {
    if (!rig.x[chi(f, 'Leg')[2]]) { m = Math.max(m, W[chi(f, 'Leg')[1]].ty); continue; }
    const t = chi(f, 'Leg')[2], b = rig.x[t], r = manh[t], w = W[t];
    for (const [x, y] of [[r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) m = Math.max(m, w.y + xoay(x - b.goc[0], y - b.goc[1], w.g)[1]);
  }
  return m;
}

// ---------- thời gian ----------
export const NHIP = { muot: 'Mượt', deu: 'Đều', vao: 'Chậm → nhanh', ra: 'Nhanh → chậm', vaora: 'Chậm hai đầu', vut: 'Vút quá đà', giu: 'Giữ yên' };
const cong = { deu: (q) => q, vao: (q) => q * q * q, ra: (q) => 1 - (1 - q) ** 3, vaora: (q) => q * q * (3 - 2 * q), vut: (q) => 1 + 2.7 * (q - 1) ** 3 + 1.7 * (q - 1) ** 2, giu: () => 0 };
/** Nhịp "mượt": tiếp tuyến theo hai khung kề, tự bằng 0 ở chỗ đổi chiều nên không vọt lố. d = độ dời của đoạn trước / này / sau. */
function muot(q, d0, h0, d1, h1, d2, h2) {
  const s0 = d0 / h0, s1 = d1 / h1, s2 = d2 / h2, m = (a, b) => (a * b <= 0 ? 0 : 2 * a * b / (a + b)), m0 = h0 ? m(s0, s1) * h1 : d1 * 0.6, m1 = h2 ? m(s1, s2) * h1 : d1 * 0.6;
  return (q ** 3 - 2 * q * q + q) * m0 + (3 * q * q - 2 * q ** 3) * d1 + (q ** 3 - q * q) * m1;
}
/** keys = [{ f, e, p }] xếp theo f; trả tư thế ở khung f (số lẻ được). */
export function tai(rig, keys, f) {
  let i = keys.findIndex((k) => k.f > f); if (i < 0) i = keys.length;
  if (i === 0) return saoDang(keys[0].p); const A = keys[i - 1]; if (i === keys.length || A.f === f) return saoDang(A.p);
  const B = keys[i], T = keys[i - 2], S = keys[i + 1], h = B.f - A.f, q = (f - A.f) / h, e = A.e || 'muot', o = saoDang(A.p);
  const tr = (lay, hieu) => {
    const a = lay(A.p), d = hieu(a, lay(B.p)); if (e !== 'muot') return a + d * cong[e](q);
    return a + muot(q, T ? hieu(lay(T.p), a) : 0, T ? A.f - T.f : 0, d, h, S ? hieu(lay(B.p), lay(S.p)) : 0, S ? S.f - B.f : 0);
  };
  const tru = (a, b) => b - a, tron = (a, b) => chuan(b - a);
  o.hx = tr((p) => p.hx, tru); o.hy = tr((p) => p.hy, tru);
  for (const t of rig.ds) {
    o.r[t] = tr((p) => p.r[t] ?? 0, tron);
    if ((A.p.l[t] ?? 1) !== 1 || (B.p.l[t] ?? 1) !== 1) o.l[t] = Math.cos(kep(tr((p) => Math.acos(kep(p.l[t] ?? 1, LMIN, 1)), tru), 0, Math.acos(LMIN)));
  }
  return o;
}
/** Tween A → B: bỏ mọi khung chính nằm giữa, đoạn A–B theo một nhịp. */
export function tween(rig, keys, a, b, e) {
  if (a > b) [a, b] = [b, a]; const pa = tai(rig, keys, a), pb = tai(rig, keys, b), eb = keys.findLast((k) => k.f <= b)?.e || 'muot';
  return [...keys.filter((k) => k.f < a || k.f > b), { f: a, e, p: pa }, { f: b, e: eb, p: pb }].sort((x, y) => x.f - y.f);
}
/** Ghép các đòn: mỗi đòn trừ đòn cuối dừng ở lúc hết chạm, đòn sau bỏ khung đứng đầu tiên. */
export function ghep(rig, clips) {
  const keys = []; let at = 0;
  clips.forEach((c, i) => {
    const cuoi = i === clips.length - 1, het = cuoi ? c.tong : Math.min(c.ae || c.tong, c.tong);
    let ks = c.keys.filter((k) => k.f <= het && (i === 0 || k.f > 0)); if (!ks.some((k) => k.f === het)) ks = [...ks, { f: het, e: 'muot', p: tai(rig, c.keys, het) }];
    for (const k of ks) if (!keys.length || k.f + at > keys.at(-1).f) keys.push({ f: k.f + at, e: k.e, p: saoDang(k.p) });
    at += het;
  });
  return { tong: at, keys };
}
