// Lõi tô weight, không phụ thuộc three.js (test: node tools/anim_studio/js/weight_paint.test.mjs).
// Mỗi đỉnh là một hàng dày `nb` số (nb = số xương của skin); weight lưu Float32Array N×nb.

export const MAX_INF = 4;

/** Đặt lại tổng = 1 nhưng giữ nguyên weight của xương `keep` (như Auto Normalize của Blender).
 *  Các xương khác chia phần còn lại theo tỉ lệ; không còn xương nào khác thì dồn phần thiếu vào `fallback`. */
export function normalizeKeep(row, keep, fallback) {
  let wk = Math.min(1, Math.max(0, row[keep]));
  row[keep] = wk;
  let other = 0;
  for (let i = 0; i < row.length; i++) if (i !== keep) other += row[i];
  const rest = 1 - wk;
  if (other > 1e-9) { const s = rest / other; for (let i = 0; i < row.length; i++) if (i !== keep) row[i] *= s; }
  else if (rest > 1e-9) {
    if (fallback >= 0 && fallback !== keep) row[fallback] = rest;
    else row[keep] = 1;
  }
  return row;
}

/** Giữ `max` xương lớn nhất rồi chia lại cho tổng = 1. Trả về danh sách [chỉ số, weight] giảm dần. */
export function limitTop(row, max = MAX_INF) {
  const idx = [];
  for (let i = 0; i < row.length; i++) if (row[i] > 1e-6) idx.push(i);
  idx.sort((a, b) => row[b] - row[a] || a - b);
  const keep = idx.slice(0, max).map((i) => [i, row[i]]);
  const s = keep.reduce((a, [, w]) => a + w, 0);
  row.fill(0);
  if (s <= 0) return [];
  for (const k of keep) { k[1] /= s; row[k[0]] = k[1]; }
  return keep;
}

/** Hàng sau limitTop vẫn có thể lệch 1e-7; dùng để kiểm. */
export const rowSum = (row) => row.reduce((a, b) => a + b, 0);

/** Một chấm cọ lên một hàng. f = độ mạnh đã nhân suy giảm theo khoảng cách (0..1). */
export function dab(row, op, bone, f, target, fallback) {
  const w = row[bone];
  if (op === 'add') row[bone] = Math.min(1, w + f);
  else if (op === 'sub') row[bone] = Math.max(0, w - f);
  else if (op === 'set') row[bone] = w + (target - w) * f;
  else throw new Error(`op lạ: ${op}`);
  return normalizeKeep(row, bone, fallback);
}

/** Làm mượt cả hàng về trung bình các đỉnh kề (mọi xương), tổng vẫn = 1. */
export function smoothRow(row, neighborRows, f) {
  if (!neighborRows.length) return row;
  const n = neighborRows.length;
  for (let i = 0; i < row.length; i++) {
    let a = 0;
    for (const r of neighborRows) a += r[i];
    row[i] += (a / n - row[i]) * f;
  }
  const s = rowSum(row);
  if (s > 0) for (let i = 0; i < row.length; i++) row[i] /= s;
  return row;
}

/** Phần weight ngoài 2 xương lớn nhất: game mức Mobile chỉ đọc 2 xương / đỉnh, phần này bị bỏ. */
export function lostOnMobile(row) {
  let a = 0, b = 0, s = 0;
  for (let i = 0; i < row.length; i++) {
    const w = row[i]; s += w;
    if (w > a) { b = a; a = w; } else if (w > b) b = w;
  }
  return Math.max(0, s - a - b);
}

/** Tên xương đối xứng: hand.L ↔ hand.R, upper_arm.L.001 ↔ upper_arm.R.001. Không có đuôi L/R thì giữ nguyên. */
export const mirrorName = (n) => n.replace(/\.([LR])(\.\d+)?$/, (_, s, t = '') => `.${s === 'L' ? 'R' : 'L'}${t}`);

/** Suy giảm cọ mượt: 1 ở tâm, 0 ở mép. */
export const falloff = (d, r) => (d >= r ? 0 : (1 - (d / r) ** 2) ** 2);

/** Khóa không gian cho vị trí (gộp đỉnh trùng ở đường nối UV). */
export const posKey = (x, y, z, q = 1e-5) => `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;

/** JSON gọn: chỉ đỉnh trong `ids`; mỗi đỉnh [x, y, z, xương, w, xương, w…] (vị trí rest trong GLB, mét, trục Y lên). */
export function toJson({ model, bones, pos, W, nb, ids }) {
  const r5 = (x) => Math.round(x * 1e5) / 1e5;
  const v = [];
  for (const i of ids) {
    const e = [r5(pos[i * 3]), r5(pos[i * 3 + 1]), r5(pos[i * 3 + 2])];
    const row = W.subarray(i * nb, i * nb + nb);
    const top = [];
    for (let b = 0; b < nb; b++) if (row[b] > 1e-4) top.push(b);
    top.sort((a, b) => row[b] - row[a]);
    for (const b of top.slice(0, MAX_INF)) e.push(b, Math.round(row[b] * 1e4) / 1e4);
    v.push(e);
  }
  return { kind: 'weights', version: 1, model, bones, count: v.length, v };
}
