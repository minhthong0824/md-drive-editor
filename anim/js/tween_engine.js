// Nội suy / tween / rút gọn clip anim_clip_v1. Toán trên mảng thuần; riêng tween vòng cung cần three + NguoiRigController.
import * as THREE from 'three';
import { cloneClip, clonePose, createEmptyPose, upsertKeyframe } from './clip_schema.js';
import { solveWeaponLockedHands, captureWeaponHandLock } from './ik_solver.js';
import { poseSpline } from './spline.js';

const OVERSHOOT_C = 1.2; // nảy nhẹ (easeOutBack chuẩn dùng 1.70158)
export const EASINGS = {
  linear: (t) => t,
  easeIn: (t) => t * t * t,
  easeOut: (t) => 1 - (1 - t) ** 3,
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  snap: (t) => 1 - (1 - t) ** 6,
  overshoot: (t) => 1 + (OVERSHOOT_C + 1) * (t - 1) ** 3 + OVERSHOOT_C * (t - 1) ** 2,
};
export const EASING_OPTIONS = [
  { id: 'linear', label: 'Đều (tuyến tính)' },
  { id: 'easeIn', label: 'Lấy đà chậm (vào chậm)' },
  { id: 'easeOut', label: 'Giữ dáng Zanshin (ra chậm)' },
  { id: 'easeInOut', label: 'Mượt hai đầu' },
  { id: 'snap', label: 'Bật nổ (Active cực nhanh)' },
  { id: 'overshoot', label: 'Nảy quán tính nhẹ' },
];
/** easing = tên trong EASINGS hoặc hàm t → tiến độ (nhịp tự kéo, paceEase). */
const ease = (e, t) => (typeof e === 'function' ? e : EASINGS[e] || EASINGS.linear)(t);

/** Nhịp tự kéo: speeds = tốc độ tại các mốc thời gian cách đều (nối thẳng, >= 0) → hàm tiến độ 0..1 (diện tích chuẩn hóa, nên tổng quãng đường luôn đủ). */
export function paceEase(speeds) {
  const v = speeds.map((x) => Math.max(0.02, x));
  const n = v.length - 1;
  const area = [0];
  for (let i = 0; i < n; i++) area.push(area[i] + (v[i] + v[i + 1]) / 2);
  return (t) => {
    const x = Math.min(1, Math.max(0, t)) * n;
    const i = Math.min(n - 1, Math.floor(x));
    const u = x - i;
    return (area[i] + v[i] * u + ((v[i + 1] - v[i]) * u * u) / 2) / area[n];
  };
}
/** Tốc độ tại n mốc của một easing có sẵn (1 = nhịp đều), để vẽ đồ thị và làm điểm bắt đầu khi tự kéo. */
export function paceOf(easing, n = 5) {
  const h = 0.06;
  return Array.from({ length: n }, (_, i) => {
    const a = Math.max(0, i / (n - 1) - h); const b = Math.min(1, i / (n - 1) + h);
    return Math.max(0, (ease(easing, b) - ease(easing, a)) / (b - a));
  });
}

// ---------- toán quaternion [x,y,z,w] ----------
const ID = [0, 0, 0, 1];
const qdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
function qnorm(q) {
  const L = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const s = (q[3] < 0 ? -1 : 1) / L;
  return [q[0] * s, q[1] * s, q[2] * s, q[3] * s];
}
/** Slerp đường ngắn nhất (dot >= 0); t ngoài [0,1] thì ngoại suy (dùng cho overshoot). */
export function slerpArr(a, b, t) {
  let d = qdot(a, b);
  const bb = d < 0 ? b.map((v) => -v) : b;
  d = Math.abs(d);
  if (d > 0.9995) return qnorm(a.map((v, i) => v + (bb[i] - v) * t));
  const th = Math.acos(Math.min(1, d));
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return qnorm(a.map((v, i) => v * wa + bb[i] * wb));
}
/** Góc (độ) giữa hai quaternion. */
export function quatAngleDeg(a, b) {
  // góc của conj(a)·b bằng atan2 (acos mất chính xác khi góc ~0)
  const [ax, ay, az, aw] = qnorm(a);
  const [bx, by, bz, bw] = qnorm(b);
  const x = aw * bx - ax * bw - ay * bz + az * by;
  const y = aw * by - ay * bw - az * bx + ax * bz;
  const z = aw * bz - az * bw - ax * by + ay * bx;
  const w = aw * bw + ax * bx + ay * by + az * bz;
  return (2 * Math.atan2(Math.hypot(x, y, z), Math.abs(w)) * 180) / Math.PI;
}
const lerp3 = (a, b, t) => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---------- trộn pose ----------
export function blendPoses(poseA, poseB, alpha) {
  const ra = poseA.rootPos || [0, 0, 0];
  const rb = poseB.rootPos || [0, 0, 0];
  const bones = {};
  const ba = poseA.bones || {};
  const bb = poseB.bones || {};
  for (const n of new Set([...Object.keys(ba), ...Object.keys(bb)])) {
    bones[n] = slerpArr(ba[n] || ID, bb[n] || ID, alpha);
  }
  const out = { rootPos: lerp3(ra, rb, alpha), bones };
  const wa = poseA.weapon;
  const wb = poseB.weapon;
  if (wa || wb) {
    if (wa && wb && wa.attach === wb.attach) {
      out.weapon = { attach: wa.attach, pos: lerp3(wa.pos || [0, 0, 0], wb.pos || [0, 0, 0], alpha), rot: slerpArr(wa.rot || ID, wb.rot || ID, alpha) };
    } else {
      out.weapon = structuredClone(alpha < 1 ? wa || wb : wb || wa); // đổi tay cầm: nhảy bậc, không nội suy
    }
  }
  return out;
}

const poseOf = (kf) => {
  const p = { rootPos: kf.rootPos, bones: kf.bones };
  if (kf.weapon) p.weapon = kf.weapon;
  return p;
};

/** Pose tại khung thực bất kỳ (slow-mo / 60Hz). */
export function sampleClipPose(clip, frameFloat) {
  const ks = clip.keyframes;
  if (!ks?.length) return createEmptyPose();
  if (ks.length === 1) return clonePose(poseOf(ks[0]));
  const N = clip.totalFrames;
  let f = Number.isFinite(frameFloat) ? frameFloat : 0;
  let a;
  let b;
  let fa;
  let fb;
  if (clip.loop && N > 0) {
    f = ((f % N) + N) % N;
    let i = -1;
    for (let k = 0; k < ks.length; k++) if (ks[k].frame <= f) i = k;
    if (i < 0) { a = ks[ks.length - 1]; fa = a.frame - N; b = ks[0]; fb = b.frame; }
    else if (i === ks.length - 1) { a = ks[i]; fa = a.frame; b = ks[0]; fb = b.frame + N; }
    else { a = ks[i]; fa = a.frame; b = ks[i + 1]; fb = b.frame; }
  } else {
    if (f <= ks[0].frame) return clonePose(poseOf(ks[0]));
    const last = ks[ks.length - 1];
    if (f >= last.frame) return clonePose(poseOf(last));
    let i = 0;
    while (ks[i + 1].frame <= f) i++;
    a = ks[i]; fa = a.frame; b = ks[i + 1]; fb = b.frame;
  }
  if (fb <= fa) return clonePose(poseOf(a));
  const t = (f - fa) / (fb - fa);
  return blendPoses(poseOf(a), poseOf(b), ease(a.easing, t));
}

/**
 * Thay mọi khung nằm giữa frameA và frameB bằng `count` khung trung gian theo `easing` (nướng sẵn, các đoạn mới để linear).
 * Sửa trực tiếp clip, trả clip.
 */
export function generateTweenFrames(clip, frameA, frameB, count, easing = 'easeInOut') {
  if (frameB < frameA) [frameA, frameB] = [frameB, frameA];
  const span = frameB - frameA;
  const poseA = sampleClipPose(clip, frameA);
  const poseB = sampleClipPose(clip, frameB);
  const kfA = upsertKeyframe(clip, poseA, frameA);
  upsertKeyframe(clip, poseB, frameB);
  clip.keyframes = clip.keyframes.filter((k) => k.frame <= frameA || k.frame >= frameB);
  const n = Math.max(0, Math.min(Math.round(count), span - 1));
  const frames = new Set();
  for (let i = 1; i <= n; i++) frames.add(Math.round(frameA + (span * i) / (n + 1)));
  for (const f of frames) {
    if (f <= frameA || f >= frameB) continue;
    upsertKeyframe(clip, blendPoses(poseA, poseB, ease(easing, (f - frameA) / span)), f, 'linear');
  }
  kfA.easing = n > 0 || typeof easing === 'function' ? 'linear' : easing;
  return clip;
}

/**
 * Clip khung của một đòn (spec = ATTACK_SPECS[...]): keyframe ở khung đầu, cuối VÀO THẾ, khung chạm, khung cuối (về idle).
 * Có src (clip cũ đã có động tác) thì lấy dáng theo mốc của src và thêm vài khung giữa; không thì mọi khóa là dáng idle để tự tạo.
 */
export function attackTemplate(name, spec, idle, src = null) {
  const { activeStart, activeEnd: hit } = spec.landmarks;
  const wound = activeStart - 1; // khung vung hết đà, tay lóe sáng
  const last = spec.totalFrames - 1;
  const c = { name, weapon: spec.weapon, fps: spec.fps, totalFrames: spec.totalFrames, loop: false, moveId: spec.moveId, landmarks: { ...spec.landmarks }, keyframes: [] };
  const l = src?.landmarks;
  const put = (f, srcF, easing) => upsertKeyframe(c, l ? sampleClipPose(src, srcF) : idle, Math.round(f), easing);
  put(0, 0, l ? 'linear' : 'easeOut');
  if (l) put(wound / 2, l.activeStart / 2, 'linear');
  put(wound, l?.activeStart, l ? 'linear' : 'easeIn');
  if (l) for (let f = wound + 2; f < hit; f += 2) put(f, l.activeStart + ((f - wound) / (hit - wound)) * (l.activeEnd - l.activeStart), 'linear');
  put(hit, l?.activeEnd, l ? 'easeOut' : 'easeInOut');
  if (l) put(hit + (last - hit) * 0.4, src.totalFrames - 1, 'easeInOut');
  upsertKeyframe(c, idle, last, 'linear');
  return c;
}

/** Nối các đòn thành một clip: đòn sau bắt đầu ngay sau khung chạm của đòn trước (cắt đoạn thu thế), chỉ đòn cuối giữ thu thế về idle. */
export function composeCombo(clips, name) {
  const out = { ...cloneClip(clips[0]), name, loop: false, keyframes: [], segments: [] };
  delete out.moveId; delete out.landmarks;
  let at = 0;
  clips.forEach((c, i) => {
    const end = i < clips.length - 1 ? c.landmarks.activeEnd : c.totalFrames - 1;
    for (const k of c.keyframes) if (k.frame <= end) upsertKeyframe(out, k, at + k.frame, k.easing);
    // khung cắt chưa có khóa thì lấy mẫu, để đường nội suy không chạy lẫn sang đòn sau
    if (!c.keyframes.some((k) => k.frame === end)) upsertKeyframe(out, sampleClipPose(c, end), at + end, 'linear');
    out.segments.push({ start: at, end: at + end, activeStart: at + c.landmarks.activeStart, activeEnd: at + c.landmarks.activeEnd });
    at += end + 1;
  });
  out.totalFrames = at;
  return out;
}

/** Chỉ đổi nhịp đoạn A → B: giữ nguyên đường đi và mọi dáng đang có, chỉ dời thời điểm. Sửa trực tiếp clip. */
export function repaceFrames(clip, frameA, frameB, easing) {
  if (frameB < frameA) [frameA, frameB] = [frameB, frameA];
  const src = cloneClip(clip);
  const span = frameB - frameA;
  upsertKeyframe(clip, sampleClipPose(src, frameB), frameB);
  for (let f = frameA; f < frameB; f++) {
    const t = Math.min(1, Math.max(0, ease(easing, (f - frameA) / span)));
    upsertKeyframe(clip, sampleClipPose(src, frameA + span * t), f, 'linear');
  }
  return clip;
}

// ---------- tween vòng cung (cổ tay / vũ khí đi theo cung sin giữa hai khung) ----------
export const ARC_OPTIONS = [
  { id: 'straight', label: 'Tự nhiên (xoay theo khớp, nên dùng)' },
  { id: 'arcUp', label: 'Vòng trên (Chém bổ từ trên)' },
  { id: 'arcOut', label: 'Vòng ngoài / ngang (Quạt rộng)' },
  { id: 'arcDown', label: 'Vòng dưới (Hất từ dưới lên)' },
  { id: 'arcIn', label: 'Vòng vào trong (Chém chéo ngực)' },
  { id: 'free', label: 'Tự kéo (chấm vàng trên khung nhìn)' },
];
const ARC_DEFAULTS = {
  count: 3, easing: 'easeInOut', arcMode: 'straight', arcHeight: 0.35, arcDir: [0, 1, 0],
  affectRightArm: true, affectLeftArm: false, affectWeapon: true, weaponLocks: null, weaponLength: 1.17, marks: [], keepStrike: true,
};
const ARC_BEND = THREE.MathUtils.degToRad(60); // cung được gập thêm khuỷu nhiều nhất chừng này
const STRIKE_LOST = 0.6; // m: mũi vũ khí lệch hơn mức này giữa pha ra đòn = tween làm mất cú chém
const SHOULDER_ARC_DEG = 8; // vai nhún theo cung, tối đa ở giữa cung khi arcHeight = 0.35 m

function handPositions(rig, pose) {
  rig.applyPose(pose);
  return { R: rig.getBoneWorldPosition('hand.R'), L: rig.getBoneWorldPosition('hand.L') };
}

/** Hướng lệch cung (world, đơn vị): 'free' theo arcDir (không gian nhân vật), còn lại vuông góc với đường đi thẳng của cổ tay. */
function arcDirection(rig, o, side, motion) {
  const mode = o.arcMode;
  rig.modelRoot.updateWorldMatrix(true, false);
  const rootQ = rig.modelRoot.getWorldQuaternion(new THREE.Quaternion());
  if (mode === 'free') return new THREE.Vector3().fromArray(o.arcDir).applyQuaternion(rootQ);
  const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(rig.getStandingYaw()));
  const toWorld = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(yawQ).applyQuaternion(rootQ);
  const out = side === 'R' ? -1 : 1; // +X nhân vật = bên trái
  const base = { arcUp: toWorld(0, 1, 0), arcDown: toWorld(0, -1, 0), arcOut: toWorld(out, 0, 0), arcIn: toWorld(-out, 0, 0) }[mode];
  const m = motion.lengthSq() > 1e-10 ? motion.clone().normalize() : new THREE.Vector3();
  const perp = (v) => v.clone().sub(m.clone().multiplyScalar(v.dot(m)));
  let d = perp(base);
  if (d.lengthSq() < 1e-6) d = perp(toWorld(0, 0, 1)); // cung song song đường đi: lệch ra trước
  return d.normalize();
}

const heldBy = (w) => /^hand[.]([RL])$/.exec(w?.attach)?.[1] || null;

/** Tay thứ hai trên cán: chỗ nắm (so với vũ khí) ở A và ở B. null nếu tay đó không cầm vũ khí ở cả hai mốc. */
function secondGrip(rig, poseA, poseB, o, slide = 0.04) {
  const main = heldBy(poseA.weapon);
  if (!main || heldBy(poseB.weapon) !== main) return null;
  const side = main === 'R' ? 'L' : 'R';
  const [a, b] = [poseA, poseB].map((p) => { rig.applyPose(p); const W = rig.computeWeaponWorldTransform(p.weapon); return captureWeaponHandLock(rig, side, W.position, W.quaternion); });
  // vũ khí chạy dọc +Y của nó: cổ tay cách trục cán < 13 cm (đao, thương 18 cm) ở cả hai mốc => đang cầm hai tay. Kiếm: chỗ nắm phải gần như đứng yên (tay kia chỉ lướt ngang thì không tính); đao, thương: tay được trượt dọc cán
  const near = (g) => Math.hypot(g.posInWeapon.x, g.posInWeapon.z) < (slide > 0.04 ? 0.18 : 0.13) && g.posInWeapon.y > -0.7 && g.posInWeapon.y < 0.9;
  if (!o.weaponLocks?.[side] && !(near(a) && near(b) && a.posInWeapon.distanceTo(b.posInWeapon) < slide)) return null;
  return { side, a, b };
}
/**
 * Đưa cổ tay tới target chỉ bằng góc gập khuỷu + hướng bắp tay: phía khuỷu, độ lật cẳng tay và cổ tay giữ như dáng đang có nên không lật, không nhảy.
 * range(góc gập đang có) → [ít nhất, nhiều nhất] (rad, 0 = duỗi thẳng); đích đòi quá khoảng này thì tay dừng ở đó.
 */
function reachArm(rig, s, target, range) {
  const [up, fa, hd] = ['upper_arm', 'forearm', 'hand'].map((b) => `${b}.${s}`);
  const at = (b) => rig.getBoneWorldPosition(b);
  const A = at(up);
  const u = at(fa).sub(A);
  const l = at(hd).sub(at(fa));
  const bend = u.angleTo(l); // 0 = duỗi thẳng
  const cos = (target.distanceToSquared(A) - u.lengthSq() - l.lengthSq()) / (2 * u.length() * l.length());
  const want = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(cos, -1, 1)), ...range(bend));
  rig.setBoneDeltaQuat(fa, rig.getBoneDeltaQuat(fa).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), want - bend)), true);
  rig.applyWorldDeltaToBone(up, new THREE.Quaternion().setFromUnitVectors(at(hd).sub(A).normalize(), target.clone().sub(A).normalize()), true);
}
/** Đưa tay thứ hai về đúng chỗ nắm trên vũ khí tại tiến độ t. */
function followSecond(rig, weapon, grip, t) {
  if (!grip || !weapon) return;
  const W = rig.computeWeaponWorldTransform(weapon);
  const hand = rig.bones[`hand.${grip.side}`];
  reachArm(rig, grip.side, grip.a.posInWeapon.clone().lerp(grip.b.posInWeapon, t).applyQuaternion(W.quaternion).add(W.position), () => [0, THREE.MathUtils.degToRad(145)]);
  // đặt thẳng hướng bàn tay (không qua _pronate): dáng nền đã gần đúng, dồn độ lật sang cẳng tay ở đây sẽ làm tay nhảy ngay khung đầu
  const want = W.quaternion.multiply(grip.a.rotInWeapon.clone().slerp(grip.b.rotInWeapon, t));
  hand.quaternion.copy(hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(want));
  rig.modelRoot.updateMatrixWorld(true);
}

/** Pose đã applyPose lên rig; đẩy tay/vũ khí lệch theo cung tại tiến độ t. Trả weapon state (có thể đã dịch). Vũ khí gắn tay thì tự đi theo tay. */
function applyArc(rig, pose, t, ctx, o) {
  const weapon = pose.weapon ? structuredClone(pose.weapon) : undefined;
  const k = o.arcMode === 'straight' ? 0 : Math.sin(Math.PI * t);
  if (Math.abs(k) < 1e-9) { followSecond(rig, weapon, ctx.second, t); return weapon; }
  const sides = [o.affectRightArm && 'R', o.affectLeftArm && 'L'].filter(Boolean);
  const lead = sides[0] || 'R';
  const off = arcDirection(rig, o, lead, ctx.hB[lead].clone().sub(ctx.hA[lead])).multiplyScalar(k * o.arcHeight);
  const locked = o.weaponLocks && o.affectWeapon && weapon && !heldBy(weapon);
  const W = locked ? rig.computeWeaponWorldTransform(weapon) : null;
  const targets = Object.fromEntries(sides.map((s) => [s, rig.getBoneWorldPosition(`hand.${s}`).add(off)]));
  // vai nhún nhẹ về phía cung (trước khi giải IK để tay bù lại)
  const shAng = THREE.MathUtils.degToRad(SHOULDER_ARC_DEG) * k * Math.min(1, Math.abs(o.arcHeight) / 0.35);
  for (const s of locked ? ['R', 'L'].filter((x) => o.weaponLocks[x]) : sides) {
    const arm = rig.getBoneWorldPosition(`hand.${s}`).sub(rig.getBoneWorldPosition(`shoulder.${s}`));
    const axis = arm.cross(off);
    if (axis.lengthSq() > 1e-12) rig.applyWorldDeltaToBone(`shoulder.${s}`, new THREE.Quaternion().setFromAxisAngle(axis.normalize(), shAng), true);
  }
  if (locked) {
    solveWeaponLockedHands(rig, W.position.add(off), W.quaternion, o.weaponLocks);
  } else {
    // tay gần duỗi thì dời cổ tay vài cm đã đòi gập khuỷu mấy chục độ: cho đổi dần theo độ mạnh của cung
    for (const s of sides) reachArm(rig, s, targets[s], (bend) => [bend * (1 - 0.3 * k), bend + ARC_BEND * k]);
  }
  if (weapon?.attach === 'free' && o.affectWeapon) {
    rig.modelRoot.updateWorldMatrix(true, false);
    const offChar = off.clone().applyQuaternion(rig.modelRoot.getWorldQuaternion(new THREE.Quaternion()).invert());
    weapon.pos = [0, 1, 2].map((i) => (weapon.pos?.[i] || 0) + offChar.getComponent(i));
  }
  followSecond(rig, weapon, ctx.second, t);
  return weapon;
}

const tipOf = (rig, weapon, length) => {
  const W = rig.computeWeaponWorldTransform(weapon);
  return new THREE.Vector3(0, length, 0).applyQuaternion(W.quaternion).add(W.position);
};

/** Dáng mốc của lần tween: A, các mốc giữa hợp lệ, B. */
const markKeys = (clip, a, b, marks) => [...new Set([a, ...marks.filter((f) => f > a && f < b), b])].sort((x, y) => x - y)
  .map((frame) => ({ frame, pose: sampleClipPose(clip, frame) }));

/**
 * Ba dáng giữ lại từ clip đang có để tween thưa mốc không làm mất cú chém (kiếm đi đường ngắn nhất, không vung ra trước):
 * 2 khung trước pha ra đòn, giữa pha, 2 khung sau pha. Kiếm một tay: tay kia vẫn đi theo mốc. [] nếu đã có mốc ở đó, đang dùng đường cung, hoặc cú chém không mất.
 */
export function strikeKeys(clip, frameA, frameB, options, rig) {
  const o = { ...ARC_DEFAULTS, ...options };
  const l = clip.landmarks;
  if (!o.keepStrike || !l || !rig || o.arcMode !== 'straight') return [];
  const keys = markKeys(clip, frameA, frameB, o.marks);
  const [a, b] = [l.activeStart - 2, l.activeEnd + 2];
  const i = keys.findIndex((k) => k.frame >= a);
  if (i < 1 || keys[i].frame <= b) return [];
  const curve = poseSpline(keys);
  const mid = Math.round((l.activeStart + l.activeEnd) / 2);
  const old = sampleClipPose(clip, mid);
  const held = heldBy(old.weapon);
  if (!held) return [];
  const saved = rig.extractPose();
  const [p, q] = [old, curve(mid)].map((pose) => { rig.applyPose({ ...pose, rootPos: old.rootPos }); return tipOf(rig, old.weapon, o.weaponLength); });
  rig.applyPose(saved);
  if (p.distanceTo(q) < STRIKE_LOST) return [];
  const free = clip.weapon === 'kiem' ? new RegExp(`^(?:shoulder|upper_arm|forearm|hand|thumb|index|middle|ring|pinky)[.](?:\\d+[.])?${held === 'R' ? 'L' : 'R'}`) : null;
  return [a, mid, b].map((frame) => {
    const pose = sampleClipPose(clip, frame);
    const along = curve(frame).bones;
    for (const n of Object.keys(along)) if (free?.test(n)) pose.bones[n] = along[n];
    return { frame, pose };
  });
}
const tweenKeys = (clip, a, b, o, rig) => [...markKeys(clip, a, b, o.marks), ...strikeKeys(clip, a, b, o, rig)].sort((x, y) => x.frame - y.frame);

/**
 * Đường đi của lần tween qua keys (tweenKeys): hàm (khung) → pose hoàn chỉnh, đã áp lên rig.
 * Khớp đi theo poseSpline; cung `arcMode` cộng thêm ở giữa mỗi đoạn và bằng 0 tại mốc; easing tính riêng từng đoạn (linear = liền mạch qua mốc).
 */
function tweenPath(clip, keys, o, rig) {
  const curve = poseSpline(keys);
  const segs = keys.slice(1).map(({ pose: b }, i) => {
    const { pose: a } = keys[i];
    return rig && { hA: handPositions(rig, a), hB: handPositions(rig, b), second: secondGrip(rig, a, b, o, clip.weapon === 'kiem' ? 0.04 : 0.8) };
  });
  return (frame) => {
    let i = 0;
    while (i < segs.length - 1 && frame >= keys[i + 1].frame) i++;
    const [a, b] = [keys[i], keys[i + 1]];
    const t = ease(o.easing, (frame - a.frame) / (b.frame - a.frame));
    const pose = curve(a.frame + (b.frame - a.frame) * t);
    const { weapon } = blendPoses({ weapon: a.pose.weapon }, { weapon: b.pose.weapon }, t);
    if (weapon) pose.weapon = weapon;
    if (!rig) return pose;
    rig.applyPose(pose);
    return rig.extractPose(applyArc(rig, pose, t, segs[i], o));
  };
}

/**
 * Tween A → B, đi qua các mốc giữa options.marks. Sửa trực tiếp clip, trả clip; dáng rig được trả lại như trước khi gọi.
 * options: { count, easing, marks, arcMode, arcHeight, arcDir, affectRightArm, affectLeftArm, affectWeapon, weaponLocks: { R, L } }; easing là tên hoặc hàm (paceEase).
 * Cầm hai tay thì tay thứ hai được giải lại ở từng khung để nằm trên cán. Thiếu rigCtrl => chỉ có đường cong khớp.
 */
export function generateArcTweenFrames(clip, frameA, frameB, options = {}, rigCtrl = null) {
  const o = { ...ARC_DEFAULTS, ...options };
  if (frameB < frameA) [frameA, frameB] = [frameB, frameA];
  const src = cloneClip(clip);
  const keys = tweenKeys(src, frameA, frameB, o, rigCtrl);
  generateTweenFrames(clip, frameA, frameB, o.count, o.easing); // xóa khung cũ, rải khung mới
  for (const k of keys.slice(1, -1)) upsertKeyframe(clip, k.pose, k.frame, 'linear');
  const saved = rigCtrl?.extractPose();
  try {
    const at = tweenPath(src, keys, o, rigCtrl);
    for (const kf of clip.keyframes) if (kf.frame > frameA && kf.frame < frameB && !keys.some((k) => k.frame === kf.frame)) Object.assign(kf, at(kf.frame));
  } finally {
    rigCtrl?.applyPose(saved);
  }
  return clip;
}

/** Đường cung xem trước (world): { hand: [[x,y,z]...], weaponTip: [...] } với steps+1 điểm; mid = giữa đoạn chứa khung chính giữa khi không cong, handle = đỉnh cung (chấm kéo). Rig giữ nguyên dáng. */
export function computeArcPreviewPoints(clip, frameA, frameB, options = {}, rigCtrl = null, steps = 16) {
  const o = { ...ARC_DEFAULTS, ...options };
  const res = { hand: [], weaponTip: [], mid: null, handle: null };
  const lead = o.affectLeftArm && !o.affectRightArm ? 'L' : 'R';
  if (!rigCtrl) return res;
  const saved = rigCtrl.extractPose();
  try {
    const keys = tweenKeys(clip, frameA, frameB, o, rigCtrl);
    const at = tweenPath(clip, keys, o, rigCtrl);
    const n = Math.max(1, Math.round(steps));
    for (let i = 0; i <= n; i++) {
      const pose = at(frameA + ((frameB - frameA) * i) / n);
      res.hand.push(rigCtrl.getBoneWorldPosition(`hand.${lead}`).toArray());
      if (pose.weapon) res.weaponTip.push(tipOf(rigCtrl, pose.weapon, o.weaponLength).toArray());
    }
    const i = Math.max(1, keys.findIndex((k) => k.frame > (frameA + frameB) / 2));
    const [a, b] = [keys[i - 1].frame, keys[i].frame];
    const flat = tweenPath(clip, keys, { ...o, arcMode: 'straight', easing: 'linear' }, rigCtrl);
    const [hA, hB, mid] = [a, b, (a + b) / 2].map((f) => { flat(f); return rigCtrl.getBoneWorldPosition(`hand.${lead}`); });
    res.mid = mid.toArray();
    if (o.arcMode !== 'straight') mid.add(arcDirection(rigCtrl, o, lead, hB.sub(hA)).multiplyScalar(o.arcHeight));
    res.handle = mid.toArray();
  } finally {
    rigCtrl.applyPose(saved);
  }
  return res;
}

/** Clip mới = clipTo có thêm bridgeFrames khung đầu nối mượt từ pose cuối của clipFrom. */
export function bridgeClipsSmooth(clipFrom, clipTo, bridgeFrames = 6, easing = 'easeInOut') {
  const out = cloneClip(clipTo);
  const nb = Math.max(1, Math.round(bridgeFrames));
  const lastFrom = clipFrom.loop ? clipFrom.totalFrames - 1 : clipFrom.keyframes[clipFrom.keyframes.length - 1]?.frame ?? 0;
  const startPose = sampleClipPose(clipFrom, lastFrom);
  for (const k of out.keyframes) k.frame += nb;
  if (out.landmarks) for (const key of Object.keys(out.landmarks)) out.landmarks[key] += nb;
  out.totalFrames += nb;
  if (!out.keyframes.length) upsertKeyframe(out, createEmptyPose(), nb);
  upsertKeyframe(out, startPose, 0, easing);
  return generateTweenFrames(out, 0, nb, nb - 1, easing);
}

/** Sai số lớn nhất giữa hai pose: { angleDeg, pos, attachChanged }. */
export function poseError(p, q) {
  let angleDeg = 0;
  const bp = p.bones || {};
  const bq = q.bones || {};
  for (const n of new Set([...Object.keys(bp), ...Object.keys(bq)])) {
    angleDeg = Math.max(angleDeg, quatAngleDeg(bp[n] || ID, bq[n] || ID));
  }
  let pos = dist3(p.rootPos || [0, 0, 0], q.rootPos || [0, 0, 0]);
  let attachChanged = false;
  if (p.weapon || q.weapon) {
    const wp = p.weapon || {};
    const wq = q.weapon || {};
    attachChanged = wp.attach !== wq.attach;
    pos = Math.max(pos, dist3(wp.pos || [0, 0, 0], wq.pos || [0, 0, 0]));
    angleDeg = Math.max(angleDeg, quatAngleDeg(wp.rot || ID, wq.rot || ID));
  }
  return { angleDeg, pos, attachChanged };
}

/** Rút gọn keyframe dày (mocap) kiểu Douglas–Peucker; giữ khung đầu, cuối, landmarks. Trả clip mới. */
export function simplifyKeyframes(clip, angleThresholdDeg = 2.0, posThreshold = 0.01) {
  const out = cloneClip(clip);
  const ks = out.keyframes;
  if (ks.length <= 2) return out;
  const keep = new Array(ks.length).fill(false);
  keep[0] = keep[ks.length - 1] = true;
  const marks = new Set(Object.values(out.landmarks || {}));
  ks.forEach((k, i) => { if (marks.has(k.frame)) keep[i] = true; });

  const rdp = (i, j) => {
    let worst = -1;
    let worstScore = 1;
    for (let k = i + 1; k < j; k++) {
      const t = (ks[k].frame - ks[i].frame) / (ks[j].frame - ks[i].frame);
      const e = poseError(blendPoses(poseOf(ks[i]), poseOf(ks[j]), ease(ks[i].easing, t)), poseOf(ks[k]));
      const score = e.attachChanged ? Infinity : Math.max(e.angleDeg / angleThresholdDeg, e.pos / posThreshold);
      if (score > worstScore) { worstScore = score; worst = k; }
    }
    if (worst < 0) return;
    keep[worst] = true;
    rdp(i, worst);
    rdp(worst, j);
  };
  let prev = 0;
  for (let i = 1; i < ks.length; i++) {
    if (!keep[i]) continue;
    rdp(prev, i);
    prev = i;
  }
  out.keyframes = ks.filter((_, i) => keep[i]);
  return out;
}

/** Lịch sử undo/redo (tối đa 50 bước). push() trạng thái hiện tại sau mỗi thao tác (và một lần lúc mở clip). */
export class HistoryStack {
  constructor(limit = 50) {
    this.limit = limit;
    this.states = [];
    this.index = -1;
  }

  push(state) {
    this.states.length = this.index + 1;
    this.states.push(structuredClone(state));
    if (this.states.length > this.limit) this.states.shift();
    this.index = this.states.length - 1;
  }

  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.states.length - 1; }

  undo() {
    if (!this.canUndo()) return null;
    return structuredClone(this.states[--this.index]);
  }

  redo() {
    if (!this.canRedo()) return null;
    return structuredClone(this.states[++this.index]);
  }
}
