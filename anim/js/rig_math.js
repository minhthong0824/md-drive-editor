// Điều khiển xương Nguoi_rig trong Three.js theo hợp đồng anim_clip_v1:
//   bone.quaternion = restLocalQuat[bn] * delta(bn)       (delta = [qx,qy,qz,qw] == Blender pb.rotation_quaternion)
//   rootPos (không gian nhân vật = hệ cục bộ của modelRoot, Y lên, +X trái nhân vật, +Z trước mặt)
//     -> spine.position = restLocalPos.spine + inv(charQuat(root)) * rootPos
// "World" trong tên hàm = thế giới cảnh Three.js; "char" = không gian nhân vật (modelRoot).
import * as THREE from 'three';
import { MIRROR_BONE_MAP, BONE_LIMITS, FINGERS, HAND_PRESETS, HAND_SIDE_SIGN } from './clip_schema.js';

// GLTFLoader bỏ ký tự '.', ':', '/', '[', ']' khỏi tên nút; so khớp bằng khóa đã bỏ hết dấu.
const keyOf = (n) => String(n).replace(/[\s._:/[\]-]/g, '').toLowerCase();
// Ngưỡng |xyz| để coi delta là identity: 1e-6 (~0.0001°). Ngưỡng 1e-4 (~0.011°) làm vỡ đòi hỏi round-trip < 0.001°.
const PRUNE_EPS = 1e-6;
const ID_Q = new THREE.Quaternion();

const toXYZW = (q) => {
  const s = q.w < 0 ? -1 : 1;
  return [q.x * s, q.y * s, q.z * s, q.w * s];
};
const qFrom = (a) => (a ? new THREE.Quaternion().fromArray(a).normalize() : new THREE.Quaternion());
// Phản xạ qua mặt X=0 của một phép quay: trục a -> S·a, góc đổi dấu => (x, -y, -z, w)
const reflectQ = (q) => q.set(q.x, -q.y, -q.z, q.w);
const D2R = THREE.MathUtils.degToRad;
const R2D = THREE.MathUtils.radToDeg;
const UP = new THREE.Vector3(0, 1, 0);
const FOUR_FINGERS = ['index', 'middle', 'ring', 'pinky'];
const CURL_PHASE = { index: 0.92, middle: 1.0, ring: 1.06, pinky: 1.12 }; // lệch pha trỏ → út
const SPLAY_W = { index: 14, middle: 3, ring: -6, pinky: -16 }; // độ rz đốt .01 khi splay = +1 (tay R)
const handSides = (side) => {
  const out = side === 'both' ? ['R', 'L'] : [side];
  for (const s of out) if (!HAND_SIDE_SIGN[s]) throw new Error(`Tay ${s} không hợp lệ`);
  return out;
};

// Xương phụ giữ khối cơ ở khớp: [xương phụ, xương chính, phần góc, có nở]. Cùng công thức với xuong_phu.py và HeroJoints.cs.
const HELPERS = ['L', 'R'].flatMap((s) => [
  [`shoulder_h.${s}`, `upper_arm.${s}`, 0.5, true], [`elbow_h.${s}`, `forearm.${s}`, 0.5, true], [`hip_h.${s}`, `thigh.${s}`, 0.5, true], [`knee_h.${s}`, `shin.${s}`, 0.5, true],
  [`forearm_t1.${s}`, `forearm.${s}.001`, 1 / 3, false], [`forearm_t2.${s}`, `forearm.${s}.001`, 2 / 3, false],
  ...FINGERS.flatMap((f) => [1, 2, 3].filter((j) => f !== 'thumb' || j > 1).map((j) => [`${f}_h${j}.${s}`, `${f}.0${j}.${s}`, 0.5, true])), // đốt ngón
]);
const HELPER_GROW = 0.7;
const PRONATE_MAX = D2R(85); // cẳng tay người lật tối đa mỗi phía

/** Thân dưới = hông (spine) + hai chân; từ spine.001 trở lên là thân trên. */
export const LOWER_BONE_RE = /^(?:spine$|pelvis|thigh|shin|foot|toe)/;

export class NguoiRigController {
  constructor(modelRoot, rigMeta) {
    this.modelRoot = modelRoot;
    this.rigMeta = rigMeta;
    this.boneNames = rigMeta.bones.map((b) => b.name);
    this.parentMap = {};
    this.boneLength = {};
    for (const b of rigMeta.bones) {
      this.parentMap[b.name] = b.parent;
      this.boneLength[b.name] = b.length;
    }

    const want = new Map(this.boneNames.map((n) => [keyOf(n), n]));
    this._nameByKey = want;
    this.enforceLimits = true; // kẹp góc theo BONE_LIMITS trong các hàm set*; nạp mocap thì truyền bypassLimits = true
    if (want.size !== this.boneNames.length) throw new Error('Tên xương trùng sau khi bỏ dấu');
    this.bones = {};
    const take = (o) => {
      if (!o?.isBone) return;
      const n = want.get(keyOf(o.name));
      if (n && !this.bones[n]) this.bones[n] = o;
    };
    modelRoot.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.bones.forEach(take); });
    modelRoot.traverse(take);
    const fingerSet = new Set(rigMeta.fingerBones || []);
    const missingCore = this.boneNames.filter((n) => !this.bones[n] && !fingerSet.has(n));
    if (missingCore.length) throw new Error(`Thiếu xương chính trong mô hình: ${missingCore.join(', ')}`);
    // Giữ lại danh sách xương thực sự có trong mô hình (hỗ trợ cả model 70 xương lẫn 40 xương cũ)
    this.boneNames = this.boneNames.filter((n) => !!this.bones[n]);

    this.helpers = [];
    const byKey = new Map();
    modelRoot.traverse((o) => { if (o.isBone && !byKey.has(keyOf(o.name))) byKey.set(keyOf(o.name), o); });
    for (const [h, c, k, grow] of HELPERS) {
      const o = byKey.get(keyOf(h));
      if (o && this.bones[c]) this.helpers.push({ o, c, k, grow, rest: o.quaternion.clone() });
    }

    // Dáng lúc nạp = rest (glb xuất ở bind pose).
    this.restLocalQuat = {};
    this.restLocalPos = {};
    this.restWorldQuat = {};
    this.restWorldPos = {};
    for (const n of this.boneNames) {
      this.restLocalQuat[n] = this.bones[n].quaternion.clone();
      this.restLocalPos[n] = this.bones[n].position.clone();
    }
    modelRoot.updateMatrixWorld(true);
    for (const n of this.boneNames) {
      this.restWorldQuat[n] = this.bones[n].getWorldQuaternion(new THREE.Quaternion());
      this.restWorldPos[n] = this.bones[n].getWorldPosition(new THREE.Vector3());
    }
    // Hướng char của nút cha xương root (Nguoi_rig...), hằng số.
    this._baseCharQuat = new THREE.Quaternion();
    for (let o = this.bones[this.boneNames[0]].parent; o && o !== modelRoot; o = o.parent) {
      this._baseCharQuat.premultiply(o.quaternion);
    }
    this.restCharQuat = this._fkCharQuats(() => ID_Q);
    // điểm đế bàn chân của lưới (meta ghi theo không gian nhân vật ở dáng nghỉ) -> tọa độ cục bộ của xương
    modelRoot.updateMatrixWorld(true);
    this.solePoints = Object.entries(rigMeta?.solePoints || {}).filter(([n]) => this.bones[n])
      .map(([n, ps]) => [n, ps.map((p) => this.bones[n].worldToLocal(modelRoot.localToWorld(new THREE.Vector3(...p))))]);
  }

  /** Độ cao world thấp nhất của đế bàn chân bên s ('L' | 'R'); null nếu meta không có điểm đế. */
  getSoleMinY(s) {
    let y = null;
    for (const [n, ps] of this.solePoints) {
      if (!n.endsWith(s)) continue;
      const b = this.bones[n];
      b.updateWorldMatrix(true, false);
      for (const p of ps) y = Math.min(y ?? Infinity, b.localToWorld(p.clone()).y);
    }
    return y;
  }

  /** Động học thuận thuần (không đụng xương): charQuat mọi xương với delta(bn) cho trước. */
  _fkCharQuats(deltaOf) {
    const C = {};
    const get = (n) => {
      if (C[n]) return C[n];
      const p = this.parentMap[n];
      const base = p ? get(p) : this._baseCharQuat;
      C[n] = base.clone().multiply(this.restLocalQuat[n]).multiply(deltaOf(n));
      return C[n];
    };
    this.boneNames.forEach(get);
    return C;
  }

  /** Hướng hiện tại của xương trong không gian nhân vật (đi ngược chuỗi quaternion cục bộ, không cần matrixWorld). */
  getBoneCharQuat(bn) {
    const q = new THREE.Quaternion();
    for (let n = bn; n; n = this.parentMap[n]) q.premultiply(this.bones[n].quaternion);
    return q.premultiply(this._baseCharQuat);
  }

  _driveHelpers() {
    for (const { o, c, k, grow, rest } of this.helpers) {
      const d = this.getBoneDeltaQuat(c);
      o.quaternion.copy(rest).multiply(new THREE.Quaternion().slerp(d, k));
      if (grow) o.scale.setScalar(1 + HELPER_GROW * (1 / Math.cos(d.angleTo(ID_Q) / 4) - 1));
    }
  }

  _update() {
    this._driveHelpers();
    this.modelRoot.updateMatrixWorld(true);
  }

  resetToRestPose() {
    for (const n of this.boneNames) {
      this.bones[n].quaternion.copy(this.restLocalQuat[n]);
      this.bones[n].position.copy(this.restLocalPos[n]);
    }
    this._update();
  }

  applyPose(pose) {
    const bones = pose?.bones || {};
    for (const n of this.boneNames) {
      const b = this.bones[n];
      b.quaternion.copy(this.restLocalQuat[n]);
      if (bones[n]) b.quaternion.multiply(qFrom(bones[n]));
      b.position.copy(this.restLocalPos[n]);
    }
    const r = pose?.rootPos || [0, 0, 0];
    this._setRootPos(r[0], r[1], r[2]);
    this._update();
  }

  extractPose(weaponState = null) {
    const bones = {};
    for (const n of this.boneNames) {
      const d = this.getBoneDeltaQuat(n);
      if (Math.hypot(d.x, d.y, d.z) < PRUNE_EPS) continue;
      bones[n] = toXYZW(d);
    }
    const pose = { rootPos: this.getRootPos(), bones };
    if (weaponState) pose.weapon = structuredClone(weaponState);
    return pose;
  }

  /**
   * Thân trên của poseUp trên hông + chân của poseLow; hướng thân trên (spine.001) giữ như poseUp, cùng luật PutLegs trong ModelView.cs.
   * Vũ khí 'free' dời theo eo. Áp lên rig và trả pose đã ghép.
   */
  mergeLower(poseUp, poseLow) {
    this.applyPose(poseUp);
    const upQ = this.getBoneWorldQuaternion('spine.001');
    const waist = () => this.modelRoot.worldToLocal(this.getBoneWorldPosition('spine.001'));
    const p0 = waist();
    const pick = (p, lower) => Object.entries(p.bones).filter(([n]) => LOWER_BONE_RE.test(n) === lower);
    this.applyPose({ rootPos: poseLow.rootPos, bones: Object.fromEntries([...pick(poseUp, false), ...pick(poseLow, true)]) });
    this.setBoneWorldQuaternion('spine.001', upQ, true);
    const weapon = poseUp.weapon ? structuredClone(poseUp.weapon) : null;
    if (weapon?.attach === 'free') weapon.pos = waist().sub(p0).add(new THREE.Vector3().fromArray(weapon.pos || [0, 0, 0])).toArray();
    return this.extractPose(weapon);
  }

  /** Tên chuẩn của xương; nhận cả tên đã bỏ dấu kiểu GLTFLoader ('index01R' -> 'index.01.R'). */
  resolveBoneName(bn) {
    return this.bones[bn] ? bn : this._nameByKey.get(keyOf(bn)) ?? bn;
  }

  getBoneDeltaQuat(bn) {
    bn = this.resolveBoneName(bn);
    return this.restLocalQuat[bn].clone().invert().multiply(this.bones[bn].quaternion).normalize();
  }

  /** Delta đã kẹp Euler 'XYZ' theo BONE_LIMITS (khi enforceLimits bật); không chạm giới hạn thì trả nguyên q. */
  clampBoneDeltaQuat(bn, q) {
    const n = q.clone().normalize();
    const lim = this.enforceLimits && BONE_LIMITS[this.resolveBoneName(bn)];
    if (!lim) return n;
    const e = new THREE.Euler().setFromQuaternion(n, 'XYZ');
    let hit = false;
    for (const ax of ['x', 'y', 'z']) {
      const v = THREE.MathUtils.clamp(e[ax], D2R(lim[ax][0]), D2R(lim[ax][1]));
      if (v !== e[ax]) { e[ax] = v; hit = true; }
    }
    return hit ? new THREE.Quaternion().setFromEuler(e) : n;
  }

  /**
   * Bàn tay không tự lật / úp: phần xoay quanh trục cẳng tay chuyển hết sang forearm.X.001 (tối đa ±85 độ), cổ tay chỉ còn gập và nghiêng.
   * Trả delta bàn tay không còn phần lật.
   */
  _pronate(bn, q) {
    const fa = `forearm.${bn.slice(-1)}.001`;
    if (!this.bones[fa]) return q;
    const rest = this.restLocalQuat[bn];
    const inFa = rest.clone().multiply(q).multiply(rest.clone().invert()); // delta bàn tay nhìn từ cẳng tay
    const twist = (a) => { const t = 2 * Math.atan2(a.y, a.w); return Math.atan2(Math.sin(t), Math.cos(t)); };
    const rotY = (t) => new THREE.Quaternion().setFromAxisAngle(UP, t);
    const t = twist(inFa);
    const now = twist(this.getBoneDeltaQuat(fa));
    const want = this.enforceLimits ? THREE.MathUtils.clamp(now + t, -PRONATE_MAX, PRONATE_MAX) : now + t;
    this.bones[fa].quaternion.copy(this.restLocalQuat[fa]).multiply(rotY(want));
    return rest.clone().invert().multiply(rotY(-t)).multiply(inFa).multiply(rest).normalize();
  }

  setBoneDeltaQuat(bn, q, bypassLimits = false) {
    bn = this.resolveBoneName(bn);
    if (bn === 'hand.L' || bn === 'hand.R') q = this._pronate(bn, q.clone().normalize());
    const d = bypassLimits ? q.clone().normalize() : this.clampBoneDeltaQuat(bn, q);
    this.bones[bn].quaternion.copy(this.restLocalQuat[bn]).multiply(d);
    this._update();
  }

  getBoneEulerDeg(bn) {
    const e = new THREE.Euler().setFromQuaternion(this.getBoneDeltaQuat(bn), 'XYZ');
    return [R2D(e.x), R2D(e.y), R2D(e.z)];
  }

  setBoneEulerDeg(bn, rx, ry, rz, bypassLimits = false) {
    this.setBoneDeltaQuat(bn, new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(rx), D2R(ry), D2R(rz), 'XYZ')), bypassLimits);
  }

  /** Áp dáng bàn tay HAND_PRESETS[presetId] cho 'R' | 'L' | 'both'; strength 0..1 nhân vào góc (0 = duỗi thẳng). */
  applyHandPreset(side, presetId, strength = 1.0) {
    const pr = HAND_PRESETS[presetId];
    if (!pr) throw new Error(`Không có dáng tay ${presetId}`);
    const k = Number.isFinite(strength) ? strength : 1;
    for (const s of side === 'both' ? ['R', 'L'] : [side]) {
      const sg = HAND_SIDE_SIGN[s];
      if (!sg) throw new Error(`Tay ${s} không hợp lệ`);
      for (const f of FINGERS) {
        pr[f].forEach(([x, y, z], j) => {
          const bn = `${f}.0${j + 1}.${s}`;
          if (this.bones[bn]) this.setBoneEulerDeg(bn, x * k * sg.x, y * k * sg.y, z * k * sg.z);
        });
      }
    }
  }

  /** Co/duỗi đồng bộ 4 ngón (trỏ→út) theo cung 3 đốt; curl01 0..1. Giữ rz (giãn/khép) trên đốt .01. */
  applyFourFingerCurl(side, curl01) {
    const c = THREE.MathUtils.clamp(Number(curl01) || 0, 0, 1);
    for (const s of handSides(side)) {
      for (const f of FOUR_FINGERS) {
        const k = c * CURL_PHASE[f];
        const b1 = `${f}.01.${s}`;
        if (!this.bones[b1]) continue;
        const [, ry, rz] = this.getBoneEulerDeg(b1);
        this.setBoneEulerDeg(b1, 82 * k, ry, rz);
        if (this.bones[`${f}.02.${s}`]) this.setBoneEulerDeg(`${f}.02.${s}`, 102 * k, 0, 0);
        if (this.bones[`${f}.03.${s}`]) this.setBoneEulerDeg(`${f}.03.${s}`, 78 * k, 0, 0);
      }
    }
  }

  /** Giãn (+1) / khép (−1) 4 ngón: chỉ đổi rz đốt .01, giữ rx (co) và ry. */
  applyFourFingerSplay(side, splay) {
    const v = THREE.MathUtils.clamp(Number(splay) || 0, -1, 1);
    for (const s of handSides(side)) {
      for (const f of FOUR_FINGERS) {
        const b1 = `${f}.01.${s}`;
        if (!this.bones[b1]) continue;
        const [rx, ry] = this.getBoneEulerDeg(b1);
        this.setBoneEulerDeg(b1, rx, ry, SPLAY_W[f] * v * HAND_SIDE_SIGN[s].z);
      }
    }
  }

  /** Co/duỗi ngón cái 3 đốt ôm chéo lòng bàn tay; curl01 0..1. */
  applyThumbCurl(side, curl01) {
    const k = THREE.MathUtils.clamp(Number(curl01) || 0, 0, 1);
    for (const s of handSides(side)) {
      const sg = HAND_SIDE_SIGN[s];
      [[42 * k, 16 * k * sg.y, 28 * k * sg.z], [52 * k, 0, 0], [55 * k, 0, 0]].forEach(([x, y, z], j) => {
        const bn = `thumb.0${j + 1}.${s}`;
        if (this.bones[bn]) this.setBoneEulerDeg(bn, x, y, z);
      });
    }
  }

  /** Đọc ngược { curl4, splay4, thumbCurl } từ xương ngón hiện tại ('R' | 'L') để đồng bộ thanh trượt. */
  getHandControls(side) {
    const sg = HAND_SIDE_SIGN[side];
    if (!sg) throw new Error(`Tay ${side} không hợp lệ`);
    let curl = 0; let n = 0; let sw = 0; let sww = 0;
    for (const f of FOUR_FINGERS) {
      const b1 = `${f}.01.${side}`;
      if (!this.bones[b1]) continue;
      const [rx, , rz] = this.getBoneEulerDeg(b1);
      curl += rx / (82 * CURL_PHASE[f]); n++; // đọc đốt .01: 82°×1.12 vẫn trong giới hạn nên không bị kẹp méo
      sw += SPLAY_W[f] * rz * sg.z; sww += SPLAY_W[f] ** 2;
    }
    const t2 = this.bones[`thumb.02.${side}`] ? this.getBoneEulerDeg(`thumb.02.${side}`)[0] / 52 : 0;
    const C = THREE.MathUtils.clamp;
    return { curl4: n ? C(curl / n, 0, 1) : 0, splay4: sww ? C(sw / sww, -1, 1) : 0, thumbCurl: C(t2, 0, 1) };
  }

  /** Đưa một xương (boneName) hoặc cả người (null) về dáng Idle (pose anim_clip_v1, ví dụ khung 0 của Idle_Loop). */
  setIdlePose(idlePose, boneName = null) {
    if (boneName === null) return this.applyPose(idlePose);
    const bn = this.resolveBoneName(boneName);
    this.setBoneDeltaQuat(bn, qFrom(idlePose?.bones?.[bn]), true);
  }

  /** Hướng đứng (độ) quanh +Y nhân vật: 0 = nhìn +Z như rest. */
  getStandingYaw() {
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(this.getBoneCharQuat('spine').multiply(this.restCharQuat.spine.clone().invert()));
    return R2D(Math.atan2(f.x, f.z));
  }

  /** Xoay cả người quanh trục đứng +Y (char) qua đầu xương spine; dáng thân/chân và rootPos giữ nguyên. */
  rotateStandingYaw(deltaDeg) {
    const G = new THREE.Quaternion().setFromAxisAngle(UP, D2R(deltaDeg));
    const parentC = this.getBoneCharQuat(this.parentMap.spine);
    const local = parentC.invert().multiply(G).multiply(this.getBoneCharQuat('spine'));
    this.setBoneDeltaQuat('spine', this.restLocalQuat.spine.clone().invert().multiply(local), true);
  }

  setStandingYaw(deg) {
    this.rotateStandingYaw(deg - this.getStandingYaw());
  }

  getRootPos() {
    const parentQ = this.getBoneCharQuat(this.parentMap.spine);
    const d = this.bones.spine.position.clone().sub(this.restLocalPos.spine).applyQuaternion(parentQ);
    return [d.x, d.y, d.z];
  }

  _setRootPos(x, y, z) {
    const invParentQ = this.getBoneCharQuat(this.parentMap.spine).invert();
    const local = new THREE.Vector3(x, y, z).applyQuaternion(invParentQ);
    this.bones.spine.position.copy(this.restLocalPos.spine).add(local);
  }

  setRootPos(x, y, z) {
    this._setRootPos(x, y, z);
    this._update();
  }

  /** Kéo gizmo xoay world: xoay thêm worldDeltaQuat quanh đầu xương bn. */
  applyWorldDeltaToBone(bn, worldDeltaQuat, bypassLimits = false) {
    bn = this.resolveBoneName(bn);
    const b = this.bones[bn];
    b.updateWorldMatrix(true, false);
    const worldQ = b.getWorldQuaternion(new THREE.Quaternion());
    const parentQ = b.parent.getWorldQuaternion(new THREE.Quaternion());
    const local = parentQ.invert().multiply(worldDeltaQuat).multiply(worldQ);
    this.setBoneDeltaQuat(bn, this.restLocalQuat[bn].clone().invert().multiply(local), bypassLimits);
  }

  setBoneWorldQuaternion(bn, worldQuat, bypassLimits = false) {
    const cur = this.getBoneWorldQuaternion(this.resolveBoneName(bn));
    this.applyWorldDeltaToBone(bn, worldQuat.clone().multiply(cur.invert()), bypassLimits);
  }

  getBoneWorldPosition(bn) {
    const b = this.bones[this.resolveBoneName(bn)];
    b.updateWorldMatrix(true, false);
    return b.getWorldPosition(new THREE.Vector3());
  }

  getBoneTailWorldPosition(bn) {
    const b = this.bones[bn];
    b.updateWorldMatrix(true, false);
    return b.localToWorld(new THREE.Vector3(0, this.boneLength[bn], 0)); // xương Blender chạy dọc +Y cục bộ
  }

  getBoneWorldQuaternion(bn) {
    const b = this.bones[this.resolveBoneName(bn)];
    b.updateWorldMatrix(true, false);
    return b.getWorldQuaternion(new THREE.Quaternion());
  }

  /**
   * Đối xứng Trái↔Phải qua mặt X=0 của không gian nhân vật. Thuần (không đụng xương).
   * Với mỗi xương: G = C·inv(Crest) (độ quay so với rest, trong char); xương đối xứng nhận S·G·S rồi đổi về delta cục bộ.
   * Phép phản xạ là đối hợp nên mirror(mirror(p)) == p (sai số dấu phẩy động).
   */
  mirrorPose(pose) {
    const src = pose?.bones || {};
    const C = this._fkCharQuats((n) => qFrom(src[n]));
    const Cm = {};
    for (const n of this.boneNames) {
      const G = reflectQ(C[n].clone().multiply(this.restCharQuat[n].clone().invert()));
      const m = MIRROR_BONE_MAP[n] ?? n;
      Cm[m] = G.multiply(this.restCharQuat[m]);
    }
    const bones = {};
    for (const n of this.boneNames) {
      const p = this.parentMap[n];
      const parentC = p ? Cm[p] : this._baseCharQuat;
      const d = this.restLocalQuat[n].clone().invert().multiply(parentC.clone().invert()).multiply(Cm[n]).normalize();
      if (Math.hypot(d.x, d.y, d.z) < PRUNE_EPS) continue;
      bones[n] = toXYZW(d);
    }
    const r = pose?.rootPos || [0, 0, 0];
    const out = { ...structuredClone(pose || {}), rootPos: [-r[0], r[1], r[2]], bones };
    if (pose?.weapon) {
      const w = pose.weapon;
      // Khung tay L/R là ảnh gương theo trục X cục bộ (xem weaponMounts) => cùng công thức cho cả gắn tay lẫn free.
      const p = w.pos || [0, 0, 0];
      const q = w.rot || [0, 0, 0, 1];
      out.weapon = {
        attach: w.attach === 'hand.R' ? 'hand.L' : w.attach === 'hand.L' ? 'hand.R' : w.attach,
        pos: [-p[0], p[1], p[2]],
        rot: [q[0], -q[1], -q[2], q[3]],
      };
    }
    return out;
  }

  /** { position, quaternion } world của vũ khí. */
  computeWeaponWorldTransform(weaponState) {
    const w = weaponState || { attach: 'hand.R' };
    const offP = new THREE.Vector3().fromArray(w.pos || [0, 0, 0]);
    const offQ = qFrom(w.rot);
    const mount = this.rigMeta.weaponMounts?.[w.attach];
    if (mount && this.bones[w.attach]) {
      const hand = this.bones[w.attach];
      hand.updateWorldMatrix(true, false);
      const mQ = qFrom(mount.rot);
      const localPos = new THREE.Vector3().fromArray(mount.pos).add(offP.applyQuaternion(mQ));
      return {
        position: hand.localToWorld(localPos),
        quaternion: hand.getWorldQuaternion(new THREE.Quaternion()).multiply(mQ).multiply(offQ),
      };
    }
    // free: pos/rot trong không gian nhân vật
    this.modelRoot.updateWorldMatrix(true, false);
    return {
      position: this.modelRoot.localToWorld(offP),
      quaternion: this.modelRoot.getWorldQuaternion(new THREE.Quaternion()).multiply(offQ),
    };
  }
}
