// Đường cong liền mạch qua nhiều dáng mốc (giống Bezier clamped của Cascadeur). Toán thuần, không cần three. Test: node js/spline.test.mjs
const ID = [0, 0, 0, 1];

/** a⁻¹·b dạng vectơ xoay (rad), đường ngắn nhất. */
export function rotBetween(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  const v = [aw * bx - ax * bw - ay * bz + az * by, aw * by - ay * bw - az * bx + ax * bz, aw * bz - az * bw - ax * by + ay * bx];
  let w = aw * bw + ax * bx + ay * by + az * bz;
  if (w < 0) { w = -w; for (let i = 0; i < 3; i++) v[i] = -v[i]; }
  const s = Math.hypot(...v);
  const k = s < 1e-9 ? 2 : (2 * Math.atan2(s, w)) / s;
  return v.map((x) => x * k);
}

/** q·exp(r), r = vectơ xoay (rad). */
export function rotBy(q, r) {
  const th = Math.hypot(...r);
  const k = th < 1e-9 ? 0.5 : Math.sin(th / 2) / th;
  const [x, y, z] = r.map((v) => v * k);
  const w = Math.cos(th / 2);
  const [qx, qy, qz, qw] = q;
  const o = [qw * x + qx * w + qy * z - qz * y, qw * y - qx * z + qy * w + qz * x, qw * z + qx * y - qy * x + qz * w, qw * w - qx * x - qy * y - qz * z];
  const L = Math.hypot(...o) * (o[3] < 0 ? -1 : 1);
  return o.map((v) => v / L);
}

/** Tốc độ tại mốc giữa hai đoạn có tốc độ trung bình a, b, dài ha, hb (Fritsch–Carlson). Đổi chiều thì 0, nên không vọt quá dáng mốc. */
export function keySpeed(a, b, ha, hb) {
  if (a * b <= 0) return 0;
  const wa = 2 * hb + ha;
  const wb = hb + 2 * ha;
  return (wa + wb) / (wa / a + wb / b);
}

/** Hermite bậc 3 từ 0 tới d; m0, m1 = độ dốc hai đầu theo u. */
const hermite = (d, m0, m1, u) => u * (1 - u) ** 2 * m0 + u * u * (3 - 2 * u) * d - u * u * (1 - u) * m1;

/** Một kênh 3 số: steps[i] = độ dời từ mốc i tới i+1, hs[i] = số khung. Trả (i, u) → độ dời tính từ mốc i. */
function channel(steps, hs) {
  const n = steps.length;
  const speed = (i) => [0, 1, 2].map((c) => (i <= 0 || i >= n ? 0 : keySpeed(steps[i - 1][c] / hs[i - 1], steps[i][c] / hs[i], hs[i - 1], hs[i])));
  const v = Array.from({ length: n + 1 }, (_, i) => speed(i));
  return (i, u) => [0, 1, 2].map((c) => hermite(steps[i][c], v[i][c] * hs[i], v[i + 1][c] * hs[i], u));
}

/**
 * keys = [{ frame, pose: { rootPos, bones } }] tăng dần theo frame (>= 2 mốc) → hàm (frame) → { rootPos, bones }.
 * Đi đúng qua mọi mốc; góc mỗi khớp luôn nằm giữa hai mốc kề nó nên khuỷu không tự duỗi, cẳng tay không tự lật. Dừng hẳn ở mốc đầu và cuối.
 */
export function poseSpline(keys) {
  const hs = keys.slice(1).map((k, i) => k.frame - keys[i].frame);
  const root = keys.map((k) => k.pose.rootPos || [0, 0, 0]);
  const rootAt = channel(hs.map((_, i) => root[i + 1].map((x, c) => x - root[i][c])), hs);
  const names = new Set(keys.flatMap((k) => Object.keys(k.pose.bones || {})));
  const bones = [...names].map((n) => {
    const q = keys.map((k) => k.pose.bones?.[n] || ID);
    return [n, q, channel(hs.map((_, i) => rotBetween(q[i], q[i + 1])), hs)];
  });
  return (frame) => {
    let i = 0;
    while (i < hs.length - 1 && frame >= keys[i + 1].frame) i++;
    const u = (frame - keys[i].frame) / hs[i];
    const d = rootAt(i, u);
    return { rootPos: root[i].map((x, c) => x + d[c]), bones: Object.fromEntries(bones.map(([n, q, at]) => [n, rotBy(q[i], at(i, u))])) };
  };
}
