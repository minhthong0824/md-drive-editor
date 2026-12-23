// IK 2 xương cho Nguoi_rig (dùng với NguoiRigController).
import * as THREE from 'three';
import { getBoneLimits, FINGERS } from './clip_schema.js';

const X_AXIS = new THREE.Vector3(1, 0, 0);

export const IK_CHAINS = {
  'arm.R': { upper: 'upper_arm.R', upperTwist: 'upper_arm.R.001', lower: 'forearm.R', lowerTwist: 'forearm.R.001', end: 'hand.R', defaultPole: [0, 0, -1], poleRef: 'spine.003' },
  'arm.L': { upper: 'upper_arm.L', upperTwist: 'upper_arm.L.001', lower: 'forearm.L', lowerTwist: 'forearm.L.001', end: 'hand.L', defaultPole: [0, 0, -1], poleRef: 'spine.003' },
  'leg.R': { upper: 'thigh.R', upperTwist: 'thigh.R.001', lower: 'shin.R', lowerTwist: 'shin.R.001', end: 'foot.R', defaultPole: [0, 0, 1], poleRef: 'spine' },
  'leg.L': { upper: 'thigh.L', upperTwist: 'thigh.L.001', lower: 'shin.L', lowerTwist: 'shin.L.001', end: 'foot.L', defaultPole: [0, 0, 1], poleRef: 'spine' },
};

// Khoảng từ khớp tới đáy giải phẫu (m) của 4 đầu chi; dùng đo chạm / xuyên sàn.
export const LIMB_FLOOR_CLEARANCE = { foot: 0.083, toe: 0.022, toeTip: 0.022, hand: 0.025, handTip: 0.020, fingerTip: 0.010 };
const FOOT_SOLE = LIMB_FLOOR_CLEARANCE.foot; // đầu xương foot -> đế
const TOE_SOLE = LIMB_FLOOR_CLEARANCE.toe;

/** Hướng pole (world) = defaultPole xoay theo ngực (tay) / hông (chân) so với rest. */
function defaultPoleWorld(rig, ch) {
  const g = rig.getBoneCharQuat(ch.poleRef).multiply(rig.restCharQuat[ch.poleRef].clone().invert());
  rig.modelRoot.updateWorldMatrix(true, false);
  const rootQ = rig.modelRoot.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Vector3().fromArray(ch.defaultPole).applyQuaternion(g).applyQuaternion(rootQ);
}

function anyPerpendicular(dir) {
  const a = Math.abs(dir.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  return a.sub(dir.clone().multiplyScalar(a.dot(dir))).normalize();
}

/** Khung trực chuẩn (a, h⊥a, a×h) dạng ma trận xoay. */
function frameOf(a, h) {
  const x = a.clone().normalize();
  const y = h.clone().sub(x.clone().multiplyScalar(x.dot(h))).normalize();
  return new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
}

/**
 * Đưa đầu xương `end` tới targetWorldPos.
 * Khuỷu/gối là bản lề thuần quanh X cục bộ của xương dưới (+rx = gập), góc trong [max(0, min giới hạn), max giới hạn]
 * => không bao giờ gập ngược; gần duỗi thẳng thì trục bản lề vẫn xác định nên không giật.
 * options: { keepEndWorldQuat?: boolean, poleWorld?: THREE.Vector3 (hướng khuỷu/gối chĩa tới, world) }
 * Trả { reached, error } (error = khoảng cách m từ đầu chi tới đích sau khi giải).
 */
export function solveTwoBoneIK(rig, chainId, targetWorldPos, options = {}) {
  const ch = IK_CHAINS[chainId];
  if (!ch) throw new Error(`Không có chuỗi IK ${chainId}`);
  const keepQ = options.keepEndWorldQuat ? rig.getBoneWorldQuaternion(ch.end) : null;

  // Twist về identity để khuỷu/gối là bản lề sạch, không xoắn lưới.
  for (const t of [ch.upperTwist, ch.lowerTwist]) if (t) rig.setBoneDeltaQuat(t, new THREE.Quaternion(), true);

  const lim = getBoneLimits(ch.lower);
  const lo = Math.max(0, rig.enforceLimits && lim ? THREE.MathUtils.degToRad(lim.x[0]) : 0);
  const hi = THREE.MathUtils.degToRad(rig.enforceLimits && lim ? lim.x[1] : 170);
  const A = rig.getBoneWorldPosition(ch.upper);
  const hinge = (th) => rig.setBoneDeltaQuat(ch.lower, new THREE.Quaternion().setFromAxisAngle(X_AXIS, th), true);
  const reachAt = (th) => { hinge(th); return rig.getBoneWorldPosition(ch.end).distanceTo(A); };

  const dist = targetWorldPos.distanceTo(A);
  const dMax = reachAt(lo);
  const dMin = reachAt(hi);
  let th = hi;
  if (!Number.isFinite(dist) || dist >= dMax) th = lo;
  else if (dist > dMin) {
    // khoảng cách vai->cổ tay giảm đơn điệu khi gập thêm => chia đôi
    let a = lo;
    let b = hi;
    for (let i = 0; i < 32; i++) {
      const m = (a + b) / 2;
      if (reachAt(m) > dist) a = m; else b = m;
    }
    th = (a + b) / 2;
  }
  hinge(th);

  // Xoay xương trên: (A->C hiện tại, trục bản lề) -> (A->đích, trục bản lề mong muốn).
  // Gập +rx quanh n đẩy khuỷu về phía dir×n, nên n = pole⊥ × dir để khuỷu/gối chĩa về pole.
  const curAC = rig.getBoneWorldPosition(ch.end).sub(A);
  const curHinge = X_AXIS.clone().applyQuaternion(rig.getBoneWorldQuaternion(ch.lower));
  const toT = new THREE.Vector3().subVectors(targetWorldPos, A);
  const dir = toT.lengthSq() > 1e-12 && Number.isFinite(dist) ? toT.normalize() : curAC.clone().normalize();
  const pole = options.poleWorld ? options.poleWorld.clone() : defaultPoleWorld(rig, ch);
  const pPerp = pole.sub(dir.clone().multiplyScalar(pole.dot(dir)));
  const n = pPerp.lengthSq() > 1e-8 ? pPerp.normalize().cross(dir) : curHinge.clone(); // pole // dir: giữ trục cũ
  if (n.clone().sub(dir.clone().multiplyScalar(dir.dot(n))).lengthSq() < 1e-10) n.copy(anyPerpendicular(dir));
  const R = frameOf(dir, n).multiply(frameOf(curAC, curHinge).transpose());
  rig.applyWorldDeltaToBone(ch.upper, new THREE.Quaternion().setFromRotationMatrix(R));

  if (keepQ) {
    if (chainId.startsWith('arm.')) setHandWorldQuat(rig, chainId.slice(-1), keepQ); // xoắn dồn vào cẳng tay
    else rig.setBoneWorldQuaternion(ch.end, keepQ);
  }

  const error = rig.getBoneWorldPosition(ch.end).distanceTo(targetWorldPos);
  return { reached: Number.isFinite(dist) && dist >= dMin - 1e-6 && dist <= dMax + 1e-6, error };
}

/**
 * Đặt hướng world của hand.{side}: phần xoắn dọc cẳng tay dồn vào forearm.{side}.001 (±85°), phần còn lại cho cổ tay
 * (cả hai kẹp giới hạn nếu rig.enforceLimits). Trả sai số góc (độ) còn lại.
 */
export function setHandWorldQuat(rig, side, handWorldQuat) {
  const tw = `forearm.${side}.001`;
  const hand = `hand.${side}`;
  const twBone = rig.bones[tw];
  twBone.parent.updateWorldMatrix(true, false);
  const base = twBone.parent.getWorldQuaternion(new THREE.Quaternion()).multiply(rig.restLocalQuat[tw]);
  // X = dT · restHand · dH; tách phần xoắn quanh Y cục bộ của X·inv(restHand)
  const Y = base.invert().multiply(handWorldQuat).multiply(rig.restLocalQuat[hand].clone().invert());
  const L = Math.hypot(Y.y, Y.w);
  const twist = L > 1e-9 ? new THREE.Quaternion(0, Y.y / L, 0, Y.w / L) : new THREE.Quaternion();
  rig.setBoneDeltaQuat(tw, twist);
  rig.setBoneWorldQuaternion(hand, handWorldQuat);
  return THREE.MathUtils.radToDeg(rig.getBoneWorldQuaternion(hand).angleTo(handWorldQuat));
}

/** Ghi vị trí + hướng của hand.{side} trong không gian vũ khí (world pos/quat của vũ khí). */
export function captureWeaponHandLock(rig, side, weaponWorldPos, weaponWorldQuat) {
  const invW = weaponWorldQuat.clone().invert();
  return {
    side,
    posInWeapon: rig.getBoneWorldPosition(`hand.${side}`).sub(weaponWorldPos).applyQuaternion(invW),
    rotInWeapon: invW.multiply(rig.getBoneWorldQuaternion(`hand.${side}`)),
  };
}

/**
 * Bàn tay bám vũ khí: locks = { R: lock|null, L: lock|null } (từ captureWeaponHandLock).
 * Trả { R?: { error, rotErrorDeg, reached }, L?: ... } (error m, rotErrorDeg độ).
 */
export function solveWeaponLockedHands(rig, weaponWorldPos, weaponWorldQuat, locks) {
  const res = {};
  for (const s of ['R', 'L']) {
    const lock = locks?.[s];
    if (!lock) continue;
    const tPos = lock.posInWeapon.clone().applyQuaternion(weaponWorldQuat).add(weaponWorldPos);
    const tQuat = weaponWorldQuat.clone().multiply(lock.rotInWeapon);
    const ik = solveTwoBoneIK(rig, `arm.${s}`, tPos, { keepEndWorldQuat: false });
    const rotErrorDeg = setHandWorldQuat(rig, s, tQuat);
    res[s] = { reached: ik.reached, error: rig.getBoneWorldPosition(`hand.${s}`).distanceTo(tPos), rotErrorDeg };
  }
  return res;
}

/** Dịch rootPos.y để điểm thấp nhất của đế chân chạm floorY. Trả độ dịch.
 *  shortcut: coi modelRoot đứng thẳng, tỉ lệ 1 (Y world == Y nhân vật); nếu nghiêng/scale modelRoot thì đổi sang hệ char. */
export function snapFeetToFloor(rig, floorY = 0) {
  const low = Math.min(
    rig.getBoneWorldPosition('foot.L').y - FOOT_SOLE,
    rig.getBoneWorldPosition('foot.R').y - FOOT_SOLE,
    rig.getBoneWorldPosition('toe.L').y - TOE_SOLE,
    rig.getBoneWorldPosition('toe.R').y - TOE_SOLE,
  );
  const dy = floorY - low;
  const [x, y, z] = rig.getRootPos();
  rig.setRootPos(x, y + dy, z);
  return dy;
}

/** pinState = { L: Vector3|null, R: Vector3|null } (vị trí đầu xương foot đã ghim, world). */
export function applyPinnedFeet(rig, pinState) {
  const res = {};
  for (const s of ['L', 'R']) {
    if (pinState?.[s]) res[s] = solveTwoBoneIK(rig, `leg.${s}`, pinState[s], { keepEndWorldQuat: true });
  }
  return res;
}

/** Ghim tổ hợp bất kỳ trong 4 chi: pins = { 'leg.L'?, 'leg.R'?, 'arm.L'?, 'arm.R'? : Vector3|null } (đầu xương end, world). */
export function applyPinnedLimbs(rig, pins) {
  const res = {};
  for (const id of Object.keys(IK_CHAINS)) {
    if (pins?.[id]) res[id] = solveTwoBoneIK(rig, id, pins[id], { keepEndWorldQuat: true });
  }
  return res;
}

// ---------- Dời chậu / cột sống, chân neo tự chùng / duỗi ----------

export function captureFootAnchors(rig) {
  return { L: rig.getBoneWorldPosition('foot.L'), R: rig.getBoneWorldPosition('foot.R') };
}

/** Chiều dài chân duỗi thẳng (đo ở rest), trừ 8 mm để gối không khóa cứng. */
function legMaxReach(rig, s) {
  const P = rig.restWorldPos;
  return P[`thigh.${s}`].distanceTo(P[`shin.${s}`]) + P[`shin.${s}`].distanceTo(P[`foot.${s}`]) - 0.008;
}

/**
 * Đặt rootPos mới rồi giải IK cho mỗi chân đang neo (anchors = { L, R }: Vector3|null) => hạ hông thì gối chùng, nâng thì duỗi.
 * options.clampMaxReach (mặc định bật): hạ rootPos.y vừa đủ để chân neo còn với tới.
 * Trả { rootPos, clamped, legs: { L?, R? } }.
 */
export function movePelvisWithLegIK(rig, newRootPos, anchors, options = {}) {
  const r = [...newRootPos];
  rig.setRootPos(r[0], r[1], r[2]);
  let clamped = false;
  if (options.clampMaxReach !== false) {
    // u = độ dời world của háng khi rootPos.y tăng 1 (đúng cả khi modelRoot xoay / scale)
    rig.modelRoot.updateWorldMatrix(true, false);
    const u = rig.modelRoot.localToWorld(new THREE.Vector3(0, 1, 0)).sub(rig.modelRoot.localToWorld(new THREE.Vector3()));
    let t = 0;
    for (const s of ['L', 'R']) {
      if (!anchors?.[s]) continue;
      const d = rig.getBoneWorldPosition(`thigh.${s}`).sub(anchors[s]);
      const R = legMaxReach(rig, s);
      const a = u.dot(u); const b = 2 * d.dot(u); const c = d.dot(d) - R * R;
      const disc = b * b - 4 * a * c;
      if (c <= 0 || disc < 0) continue; // với tới được, hoặc lệch ngang quá xa (hạ hông cũng vô ích) => để IK duỗi tối đa
      const tHi = (-b + Math.sqrt(disc)) / (2 * a); // nghiệm lớn: hạ ít nhất để vừa vào tầm chân
      if (tHi < 0) t = Math.min(t, tHi);
    }
    if (t < 0) { r[1] += t; clamped = true; rig.setRootPos(r[0], r[1], r[2]); }
  }
  const legs = {};
  for (const s of ['L', 'R']) {
    if (anchors?.[s]) legs[s] = solveTwoBoneIK(rig, `leg.${s}`, anchors[s], { keepEndWorldQuat: true });
  }
  return { rootPos: r, clamped, legs };
}

const SPINE_CHAIN = ['spine', 'spine.001', 'spine.002', 'spine.003'];

/**
 * Kéo xương chậu / cột sống tới targetWorldPos, chân neo theo anchors.
 * 'spine': dời rootPos đúng độ lệch. 'spine.001..003': dời rootPos 75% độ lệch + uốn spine.001..cha của boneName
 * về phía đích (CCD, kẹp BONE_LIMITS). Trả kết quả movePelvisWithLegIK kèm error (m) của đầu xương kéo.
 */
export function dragSpineBoneIK(rig, boneName, targetWorldPos, anchors, lockPelvis = false) {
  const idx = SPINE_CHAIN.indexOf(boneName);
  if (idx < 0) throw new Error(`dragSpineBoneIK không hỗ trợ ${boneName}`);
  const toChar = (v) => rig.modelRoot.worldToLocal(v.clone());
  const cur = rig.getBoneWorldPosition(boneName);
  const dChar = toChar(targetWorldPos).sub(toChar(cur)).multiplyScalar(idx === 0 ? 1 : 0.75);
  const [x, y, z] = rig.getRootPos();
  const res = lockPelvis ? {} : movePelvisWithLegIK(rig, [x + dChar.x, y + dChar.y, z + dChar.z], anchors);
  for (let it = 0; it < 4 && idx > 1; it++) {
    for (let j = idx - 1; j >= 1; j--) {
      const pivot = rig.getBoneWorldPosition(SPINE_CHAIN[j]);
      const e = rig.getBoneWorldPosition(boneName).sub(pivot);
      const t = targetWorldPos.clone().sub(pivot);
      if (e.lengthSq() < 1e-10 || t.lengthSq() < 1e-10) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(e.normalize(), t.normalize());
      rig.applyWorldDeltaToBone(SPINE_CHAIN[j], new THREE.Quaternion().slerp(q, 0.5)); // nửa bước mỗi lượt: cong đều, không gập 1 đốt
    }
  }
  res.error = rig.getBoneWorldPosition(boneName).distanceTo(targetWorldPos);
  return res;
}

// ---------- Dời khớp bất kỳ ----------

/** Khuỷu / gối: bàn tay / bàn chân đứng yên, chỉ khuỷu / gối dời. */
const HINGE_RE = /^(forearm|shin)[.]([LR])$/;
/** Chuỗi xương xoay theo khi kéo đầu xương `bn` (gần đầu kéo nhất đứng trước). */
function dragChain(bn) {
  const f = /^(thumb|index|middle|ring|pinky)[.]0(\d)[.]([LR])$/.exec(bn);
  if (f) return Array.from({ length: +f[2] }, (_, i) => `${f[1]}.0${+f[2] - i}.${f[3]}`);
  const toe = /^toe[.]([LR])$/.exec(bn);
  if (toe) return [bn, `foot.${toe[1]}`];
  const n = ['spine.004', 'spine.005', 'spine.006'].indexOf(bn);
  return n >= 0 ? ['spine.004', 'spine.005', 'spine.006'].slice(0, n + 1).reverse() : [bn];
}
/** Điểm cầm khi dời: khớp (cột sống, khuỷu, gối) hoặc đầu mút xương (đầu, cổ, vai, mũi chân, ngón tay). */
export const ikPoint = (rig, bn) => (SPINE_CHAIN.includes(bn) || HINGE_RE.test(bn) ? rig.getBoneWorldPosition(bn) : rig.getBoneTailWorldPosition(bn));

/** Kéo ikPoint(bn) tới targetWorldPos; mọi góc vẫn kẹp BONE_LIMITS. */
export function dragJointIK(rig, bn, targetWorldPos, anchors, lockPelvis = false) {
  if (SPINE_CHAIN.includes(bn)) { dragSpineBoneIK(rig, bn, targetWorldPos, anchors, lockPelvis); return; }
  const h = HINGE_RE.exec(bn);
  if (h) {
    const id = `${h[1] === 'forearm' ? 'arm' : 'leg'}.${h[2]}`;
    const end = rig.getBoneWorldPosition(IK_CHAINS[id].end);
    const mid = rig.getBoneWorldPosition(IK_CHAINS[id].upper).add(end).multiplyScalar(0.5);
    solveTwoBoneIK(rig, id, end, { keepEndWorldQuat: true, poleWorld: targetWorldPos.clone().sub(mid) });
    return;
  }
  const chain = dragChain(bn);
  for (let it = 0; it < 8; it++) {
    for (const j of chain) {
      const pivot = rig.getBoneWorldPosition(j);
      const e = rig.getBoneTailWorldPosition(bn).sub(pivot);
      const t = targetWorldPos.clone().sub(pivot);
      if (e.lengthSq() < 1e-10 || t.lengthSq() < 1e-10) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(e.normalize(), t.normalize());
      rig.applyWorldDeltaToBone(j, new THREE.Quaternion().slerp(q, chain.length > 1 ? 0.5 : 1)); // nửa bước: cong đều các đốt
    }
  }
}

/** Xương kế tiếp trong chi: đầu mút dùng để đo độ dài và hướng khi vẽ chi. */
const NEXT = Object.fromEntries(Object.values(IK_CHAINS).flatMap((c) => [[c.upper, c.lower], [c.lower, c.end]]));
const limbTip = (rig, bn) => (NEXT[bn] ? rig.getBoneWorldPosition(NEXT[bn]) : rig.getBoneTailWorldPosition(bn));

/**
 * Vẽ chi: xoay xương bn theo nét v (world, trên mặt phẳng song song màn hình, gốc ở khớp). Nét ngắn hơn xương = xương chĩa theo chiều sâu
 * (giữ phía đang chĩa). Vẽ từ vai / háng dài quá 1,5 lần xương trên = cả chi tới cuối nét. Trả độ lệch hướng còn lại (độ).
 */
export function drawBone(rig, bn, v, viewDir) {
  const J = rig.getBoneWorldPosition(bn);
  const dir0 = limbTip(rig, bn).sub(J);
  const len = dir0.length();
  const L = v.length();
  if (len < 1e-5 || L < 1e-5) return 0;
  const id = Object.keys(IK_CHAINS).find((k) => IK_CHAINS[k].upper === bn || IK_CHAINS[k].lower === bn);
  const ch = IK_CHAINS[id];
  const flat = v.clone().divideScalar(L);
  if (ch && bn === ch.upper && L > len * 1.5) {
    const twist = rig.getBoneDeltaQuat(ch.lowerTwist);
    const elbow = rig.getBoneWorldPosition(ch.lower).sub(J);
    solveTwoBoneIK(rig, id, J.clone().add(v), { poleWorld: elbow.addScaledVector(flat, -elbow.dot(flat)).lengthSq() > 1e-4 ? elbow : undefined });
    rig.setBoneDeltaQuat(ch.lowerTwist, twist, true);
    return THREE.MathUtils.radToDeg(rig.getBoneWorldPosition(ch.end).sub(J).angleTo(v));
  }
  const r = Math.min(1, L / (len * 0.85)); // nét từ 85% độ dài xương trở lên coi như nằm ngang màn hình
  const d = flat.multiplyScalar(r).addScaledVector(viewDir, (dir0.dot(viewDir) > 0.02 * len ? 1 : -1) * Math.sqrt(1 - r * r)).normalize();
  if (ch && bn === ch.lower) { // khuỷu / gối là bản lề: xương trên tự vặn để xương dưới chĩa đúng hướng, khớp đứng yên
    const twist = rig.getBoneDeltaQuat(ch.lowerTwist);
    solveTwoBoneIK(rig, id, J.clone().addScaledVector(d, len), { poleWorld: J.clone().sub(rig.getBoneWorldPosition(ch.upper)) });
    rig.setBoneDeltaQuat(ch.lowerTwist, twist, true);
  } else rig.applyWorldDeltaToBone(bn, new THREE.Quaternion().setFromUnitVectors(dir0.normalize(), d));
  return THREE.MathUtils.radToDeg(limbTip(rig, bn).sub(rig.getBoneWorldPosition(bn)).angleTo(d));
}

/**
 * Xoay vũ khí quanh thân nó một góc (rad) từ dáng đang có trên rig: bàn tay khóa giữ chỗ nắm, cẳng tay lật và khuỷu xoay quanh trục vai - cổ tay
 * để chia góc. W = { position, quaternion } của vũ khí; near = góc khuỷu (độ) của lần trước, chỉ dò quanh đó để tay không nhảy dáng.
 * Tay duỗi hết tầm thì chỗ nắm được trôi vài cm, hướng thân vũ khí vẫn giữ. Trả { ok, deg }; ok = false khi cổ tay hết tầm lật.
 */
export function rollWeaponWithArm(rig, side, W, lock, angle, near = 0) {
  const id = `arm.${side}`;
  const ch = IK_CHAINS[id];
  const tq = W.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle));
  const tPos = lock.posInWeapon.clone().applyQuaternion(tq).add(W.position);
  const hq = tq.clone().multiply(lock.rotInWeapon);
  const A = rig.getBoneWorldPosition(ch.upper);
  const axis = tPos.clone().sub(A).normalize();
  const pole0 = rig.getBoneWorldPosition(ch.lower).sub(A);
  const h0 = rig.getBoneDeltaQuat(ch.end);
  const over0 = THREE.MathUtils.radToDeg(h0.angleTo(rig.clampBoneDeltaQuat(ch.end, h0))); // dáng người dùng đặt có thể đã quá giới hạn cổ tay
  const solve = (deg) => {
    solveTwoBoneIK(rig, id, tPos, { poleWorld: pole0.clone().applyAxisAngle(axis, THREE.MathUtils.degToRad(deg)) });
    return setHandWorldQuat(rig, side, hq);
  };
  let best = null;
  const scan = (from, to, step) => {
    for (let deg = Math.max(-90, from); deg <= Math.min(90, to); deg += step) {
      const err = solve(deg);
      const off = rig.getBoneWorldPosition(ch.end).distanceTo(tPos);
      const cost = err * err + (off * 200) ** 2 + (rig.getBoneEulerDeg(ch.lowerTwist)[1] / 60) ** 2 + (deg / 60) ** 2;
      if (!best || cost < best.cost) best = { deg, cost, err };
    }
  };
  scan(near - 15, near + 15, 5);
  if (best.err >= over0 + 8) scan(-90, 90, 15);
  solve(best.deg);
  rig.setBoneWorldQuaternion(ch.end, hq, true); // phần cổ tay lố vài độ vẫn giữ, để thân vũ khí không lệch hướng
  return { ok: best.err < over0 + 8, deg: best.deg };
}

// ---------- Khóa tay ↔ vũ khí chiều Tay → Vũ khí ----------

/** Vũ khí suy từ tay lái đã khóa: qW = qHand·inv(rotInWeapon), pW = pHand − qW·posInWeapon. */
export function computeWeaponFromLockedHand(rig, driverSide, lockObj) {
  const quaternion = rig.getBoneWorldQuaternion(`hand.${driverSide}`).multiply(lockObj.rotInWeapon.clone().invert());
  const position = rig.getBoneWorldPosition(`hand.${driverSide}`).sub(lockObj.posInWeapon.clone().applyQuaternion(quaternion));
  return { position, quaternion };
}

/** Dời vũ khí theo tay lái rồi kéo tay còn lại (nếu đang khóa) bám vũ khí. Trả { position, quaternion, secondary }. */
export function syncWeaponAndSecondaryHandFromDriver(rig, driverSide, locks) {
  const { position, quaternion } = computeWeaponFromLockedHand(rig, driverSide, locks[driverSide]);
  const other = driverSide === 'R' ? 'L' : 'R';
  const secondary = locks?.[other] ? solveWeaponLockedHands(rig, position, quaternion, { [other]: locks[other] })[other] : null;
  return { position, quaternion, secondary };
}

// ---------- Chạm sàn / xuyên sàn cho 4 đầu chi ----------
// shortcut: coi Y world là trục đứng (modelRoot thẳng) như snapFeetToFloor.

function limbLow(rig, chainId) {
  const C = LIMB_FLOOR_CLEARANCE;
  const s = chainId.slice(-1);
  const end = IK_CHAINS[chainId].end;
  const endWorldPos = rig.getBoneWorldPosition(end);
  let minY;
  if (chainId.startsWith('leg.')) {
    minY = rig.getSoleMinY(s) ?? Math.min(endWorldPos.y - C.foot, rig.getBoneWorldPosition(`toe.${s}`).y - C.toe, rig.getBoneTailWorldPosition(`toe.${s}`).y - C.toeTip);
  } else {
    minY = Math.min(endWorldPos.y - C.hand, rig.getBoneTailWorldPosition(end).y - C.handTip);
    for (const f of FINGERS) {
      const tip = `${f}.03.${s}`;
      if (rig.bones[tip]) minY = Math.min(minY, rig.getBoneTailWorldPosition(tip).y - C.fingerTip);
    }
  }
  return { minY, endWorldPos };
}

/** { 'leg.L'|'leg.R'|'arm.L'|'arm.R': { minY, clearanceCm, status, endWorldPos } }. */
export function checkFloorContacts(rig, floorY = 0) {
  const out = {};
  for (const id of Object.keys(IK_CHAINS)) {
    const { minY, endWorldPos } = limbLow(rig, id);
    const status = minY < floorY - 0.004 ? 'penetrating' : Math.abs(minY - floorY) <= 0.008 ? 'grounded' : 'airborne';
    out[id] = { minY, clearanceCm: (minY - floorY) * 100, status, endWorldPos };
  }
  return out;
}

/** Đưa đáy chi chainId chạm đúng floorY bằng IK (giữ hướng bàn chân/tay). Trả vị trí end mới (làm mốc ghim). */
export function groundLimbToFloor(rig, chainId, floorY = 0) {
  if (!IK_CHAINS[chainId]) throw new Error(`Không có chuỗi IK ${chainId}`);
  for (let i = 0; i < 2; i++) {
    const { minY, endWorldPos } = limbLow(rig, chainId);
    if (Math.abs(minY - floorY) < 1e-4) break;
    endWorldPos.y -= minY - floorY;
    solveTwoBoneIK(rig, chainId, endWorldPos, { keepEndWorldQuat: true });
  }
  return rig.getBoneWorldPosition(IK_CHAINS[chainId].end);
}

/** Bản sao targetPos đã kẹp y để đáy chi (theo hướng bàn chân/tay hiện tại) không xuống dưới floorY. */
export function clampTargetAboveFloor(rig, chainId, targetPos, floorY = 0) {
  const { minY, endWorldPos } = limbLow(rig, chainId);
  const out = targetPos.clone();
  out.y = Math.max(out.y, floorY + (endWorldPos.y - minY));
  return out;
}
