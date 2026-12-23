// Vũ khí 3D, vật liệu Silhouette + VFX 7 cấp, lớp phủ xương, vệt chém, onion skin.
import * as THREE from 'three';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { NguoiRigController } from './rig_math.js';
import { sampleClipPose } from './tween_engine.js';
import { EDITABLE_BONES } from './clip_schema.js';

// ====================== VŨ KHÍ ======================
// Chuôi quanh gốc (0,0,0), lưỡi dọc +Y, chắn tay / sống dọc ±Z, bề dày dọc X.
const mat = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
const M = {
  steel: () => mat(0xdfe6ee, 0.92, 0.22),
  edge: () => mat(0xffffff, 1, 0.1),
  gold: () => mat(0xd9a93a, 0.9, 0.3),
  leather: () => mat(0x2a1d18, 0.1, 0.8),
  wood: () => mat(0x6b4a2b, 0.05, 0.7),
  red: () => mat(0xc62828, 0, 0.8, { side: THREE.DoubleSide }),
  blue: () => mat(0x1e63c9, 0, 0.8, { side: THREE.DoubleSide }),
};

/** Tấm phẳng từ đa giác (z, y), bề dày dọc X, căn giữa X=0. */
function plate(pts, thick) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.translate(0, 0, -thick / 2);
  g.rotateY(-Math.PI / 2); // x(hình) -> +Z, đùn -> X
  g.computeVertexNormals();
  return g;
}
const cyl = (r1, r2, h, y, m, seg = 16) => {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), m);
  o.position.y = y;
  return o;
};
const box = (x, y, z, py, m) => {
  const o = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), m);
  o.position.y = py;
  return o;
};

function makeKiem() {
  const g = new THREE.Group();
  g.add(cyl(0.017, 0.017, 0.18, -0.01, M.leather()));
  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), M.gold());
  pom.position.y = -0.105;
  g.add(pom);
  g.add(box(0.03, 0.028, 0.26, 0.094, M.gold())); // chắn tay chữ thập
  const B0 = 0.09;
  g.add(new THREE.Mesh(plate([[-0.03, B0], [0.03, B0], [0.027, 1.04], [0, 1.17], [-0.027, 1.04]], 0.011), M.steel()));
  g.add(new THREE.Mesh(plate([[-0.008, B0], [0.008, B0], [0.006, 1.06], [-0.006, 1.06]], 0.024), M.edge())); // sống kiếm
  g.userData = { kind: 'kiem', length: 1.17, bladeFrom: 0.1 };
  return g;
}

function makeDao() {
  const g = new THREE.Group();
  g.add(cyl(0.018, 0.018, 0.2, -0.01, M.leather()));
  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 12), M.gold());
  pom.position.y = -0.115;
  g.add(pom);
  const guard = cyl(0.07, 0.07, 0.014, 0.098, M.gold(), 24);
  guard.scale.set(0.55, 1, 1); // đĩa chắn tay hình bầu dục, dài theo Z
  guard.rotation.y = Math.PI / 2;
  g.add(guard);
  const L = 1.0;
  const c = (s) => -0.13 * s * s; // độ cong về -Z
  const spine = [];
  const edge = [];
  for (let i = 0; i <= 14; i++) {
    const s = i / 14 * 0.96;
    const y = 0.11 + s * L;
    const w = 0.028 + 0.026 * Math.sin(Math.min(1, s / 0.9) * Math.PI * 0.8);
    spine.push([c(s) + 0.012, y]);
    edge.push([c(s) - w, y]);
  }
  const tip = [c(1) - 0.004, 0.11 + L * 1.02];
  g.add(new THREE.Mesh(plate([...spine, tip, ...edge.reverse()], 0.011), M.steel()));
  g.add(new THREE.Mesh(plate([...spine.map(([z, y]) => [z, y]), ...spine.map(([z, y]) => [z - 0.016, y]).reverse()], 0.022), M.edge())); // sống dày
  g.userData = { kind: 'dao', length: 1.13, bladeFrom: 0.11 };
  return g;
}

function makeThuong() {
  const g = new THREE.Group();
  g.add(cyl(0.013, 0.013, 1.82, 0.36, M.wood(), 12)); // cán -0.55 .. 1.27
  g.add(cyl(0.02, 0.016, 0.06, -0.52, M.gold(), 12)); // đuôi
  g.add(cyl(0.021, 0.021, 0.05, 1.27, M.gold(), 12)); // cổ mũi
  g.add(new THREE.Mesh(plate([[-0.036, 1.3], [0.036, 1.3], [0.018, 1.42], [0, 1.5], [-0.018, 1.42]], 0.012), M.steel()));
  g.add(new THREE.Mesh(plate([[-0.006, 1.3], [0.006, 1.3], [0.004, 1.46], [-0.004, 1.46]], 0.026), M.edge()));
  const tr = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.2, 12, 1, true), M.red()); // tua đỏ
  tr.position.y = 1.16;
  tr.rotation.x = Math.PI;
  g.add(tr);
  const tb = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.16, 12, 1, true), M.blue()); // tua lam
  tb.position.y = 1.2;
  tb.rotation.x = Math.PI;
  g.add(tb);
  g.userData = { kind: 'thuong', length: 1.5, bladeFrom: 1.3 };
  return g;
}

/** Đại kiếm 2 tay: cán dài đủ hai bàn tay (tay phải sát chắn tay, tay trái ở đuôi), lưỡi rộng và dài hơn kiếm. */
function makeDaiKiem() {
  const g = new THREE.Group();
  g.add(cyl(0.018, 0.018, 0.42, -0.125, M.leather())); // cán -0.335 .. 0.085
  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), M.gold());
  pom.position.y = -0.36;
  g.add(pom);
  g.add(box(0.036, 0.034, 0.36, 0.1, M.gold()));
  const B0 = 0.1;
  g.add(new THREE.Mesh(plate([[-0.055, B0], [0.055, B0], [0.05, 1.38], [0, 1.55], [-0.05, 1.38]], 0.014), M.steel()));
  g.add(new THREE.Mesh(plate([[-0.014, B0], [0.014, B0], [0.01, 1.4], [-0.01, 1.4]], 0.03), M.edge()));
  g.userData = { kind: 'daikiem', length: 1.55, bladeFrom: 0.12 };
  return g;
}

export const WEAPON_KINDS = [
  { id: 'kiem', label: 'Kiếm' }, { id: 'dao', label: 'Đao' }, { id: 'thuong', label: 'Thương' }, { id: 'daikiem', label: 'Đại kiếm' }, { id: 'none', label: 'Không' },
];
export function createWeapons() {
  const w = { kiem: makeKiem(), dao: makeDao(), thuong: makeThuong(), daikiem: makeDaiKiem() };
  for (const o of Object.values(w)) { o.visible = false; o.matrixAutoUpdate = true; }
  return w;
}

// ====================== VẬT LIỆU NHÂN VẬT ======================
export const VFX_SYSTEMS = [
  { id: 'none', label: 'Không', a: [0.85, 0.9, 1.0], b: [0.55, 0.6, 0.75] },
  { id: 'hoa', label: 'Hỏa', a: [1.0, 0.3, 0.04], b: [1.0, 0.8, 0.2] },
  { id: 'thuy', label: 'Thủy', a: [0.08, 0.45, 1.0], b: [0.4, 0.95, 1.0] },
  { id: 'moc', label: 'Mộc', a: [0.15, 0.9, 0.3], b: [0.75, 1.0, 0.4] },
  { id: 'kim', label: 'Kim', a: [0.95, 0.85, 0.5], b: [1.0, 1.0, 1.0] },
  { id: 'tho', label: 'Thổ', a: [0.75, 0.45, 0.15], b: [1.0, 0.8, 0.4] },
];
// Cấp 1..7: rim, lõi ngực, cẳng tay/chân, mắt, tốc độ nhấp nháy
const LV = {
  rim: [0.5, 0.7, 0.9, 1.2, 1.6, 2.1, 2.8],
  core: [0.8, 1.1, 1.5, 2.0, 2.6, 3.4, 4.4],
  limb: [0, 0.6, 1.0, 1.5, 2.2, 3.0, 4.0],
  eye: [1.2, 1.6, 2.0, 2.4, 2.8, 3.2, 3.6],
  pulse: [1, 1.5, 2, 2.5, 3.5, 5, 7],
};

export function createCharacterMaterials() {
  const parts16 = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide });
  const clay = new THREE.MeshStandardMaterial({ color: 0xb8b4ad, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  const black = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
  const u = {
    uColA: { value: new THREE.Vector3(1, 1, 1) }, uColB: { value: new THREE.Vector3(1, 1, 1) },
    uRim: { value: 1 }, uCore: { value: 1 }, uLimb: { value: 0 }, uEye: { value: 1 }, uPulse: { value: 1 },
    uLevel: { value: 1 }, uTime: { value: 0 },
  };
  const silhouette = new THREE.MeshStandardMaterial({ color: 0x07070b, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  silhouette.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 color_1;\nvarying vec4 vGlowMask;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlowMask = color_1;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vGlowMask;
uniform vec3 uColA; uniform vec3 uColB;
uniform float uRim; uniform float uCore; uniform float uLimb; uniform float uEye; uniform float uPulse; uniform float uLevel; uniform float uTime;`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
{
  float fres = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
  float rim = pow(fres, 2.2);
  float pulse = 0.82 + 0.18 * sin(uTime * uPulse + vViewPosition.y * 4.0);
  vec3 glow = uColA * rim * uRim * pulse;
  glow += uColB * vGlowMask.g * uCore * pulse;
  glow += mix(uColA, uColB, 0.5) * vGlowMask.r * uLimb * pulse;
  glow += vec3(1.0) * vGlowMask.b * uEye;
  if (uLevel >= 5.0) glow += uColB * pow(fres, 4.0) * (uLevel - 4.0) * 0.8;
  if (uLevel >= 7.0) glow += uColA * (0.5 + 0.5 * sin(uTime * 11.0 + vViewPosition.y * 9.0)) * 0.25 * (vGlowMask.r + vGlowMask.g);
  gl_FragColor.rgb = gl_FragColor.rgb * 0.35 + glow;
}`);
  };
  silhouette.customProgramCacheKey = () => 'nguoi-silhouette-v1';

  return {
    parts16, silhouette, clay, black,
    setVfx(systemId, level) {
      const s = VFX_SYSTEMS.find((x) => x.id === systemId) || VFX_SYSTEMS[0];
      const i = Math.min(7, Math.max(1, Math.round(level))) - 1;
      u.uColA.value.fromArray(s.a);
      u.uColB.value.fromArray(s.b);
      u.uRim.value = LV.rim[i]; u.uCore.value = LV.core[i]; u.uLimb.value = LV.limb[i];
      u.uEye.value = LV.eye[i]; u.uPulse.value = LV.pulse[i]; u.uLevel.value = i + 1;
    },
    tick(t) { u.uTime.value = t; },
    /** Gán vật liệu theo chế độ cho mọi SkinnedMesh trong root; kiểm tra có color_1. */
    apply(root, mode) {
      root.traverse((o) => {
        if (!o.isMesh || o.userData.pickKind) return; // chấm khớp gắn vào xương: giữ vật liệu riêng, không thì chọn khớp nhuộm màu cả người
        const a = o.geometry.attributes;
        if (!a.color_1 && a._color_1) a.color_1 = a._color_1;
        o.material = mode === 'silhouette' ? (a.color_1 ? silhouette : parts16) : { clay, black }[mode] || parts16;
      });
    },
    hasGlowMask(root) {
      let ok = false;
      root.traverse((o) => { if (o.isMesh && (o.geometry.attributes.color_1 || o.geometry.attributes._color_1)) ok = true; });
      return ok;
    },
  };
}

// ====================== LỚP PHỦ XƯƠNG ======================
const EDIT_SET = new Set(EDITABLE_BONES.map((b) => b.name));
const FINGER_RE = /^(thumb|index|middle|ring|pinky)[.]/;

export class SkeletonOverlay {
  constructor(rig, scene) {
    this.rig = rig;
    this.joints = new Map();
    this.segs = new Map();
    this.sel = null;
    this.showFingers = false;
    this.autoFingers = false;
    this.segGroup = new THREE.Group();
    scene.add(this.segGroup);
    const geo = new THREE.SphereGeometry(0.024, 12, 8);
    const segGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1).translate(0, 0.5, 0);
    for (const n of rig.boneNames) {
      if (!EDIT_SET.has(n)) continue;
      const finger = FINGER_RE.test(n);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x9be7ff, depthTest: false, transparent: true, opacity: 0.95 }));
      m.renderOrder = 998;
      m.userData = { bone: n, pickKind: 'joint', finger, base: finger ? 0.4 : 1 };
      m.scale.setScalar(m.userData.base);
      rig.bones[n].add(m); // bám đầu xương nên tự theo pose
      this.joints.set(n, m);
      const s = new THREE.Mesh(segGeo, new THREE.MeshBasicMaterial({ color: 0x5fd0f0, depthTest: false, transparent: true, opacity: 0.3 }));
      s.renderOrder = 996;
      s.frustumCulled = false;
      s.userData = { bone: n, pickKind: 'segment', finger, r: finger ? 0.006 : 0.02 };
      this.segGroup.add(s);
      this.segs.set(n, s);
    }
    const names = rig.boneNames.filter((n) => n !== 'root');
    this.names = names;
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(names.length * 6), 3));
    this.lines = new THREE.LineSegments(this.lineGeo, new THREE.LineBasicMaterial({ color: 0x5fd0f0, depthTest: false, transparent: true, opacity: 0.7 }));
    this.lines.renderOrder = 997;
    this.lines.frustumCulled = false;
    scene.add(this.lines);
    this.visible = true;
    this._applyVis();
  }

  _fingersOn() { return this.showFingers || this.autoFingers; }

  _applyVis() {
    const fo = this._fingersOn();
    for (const m of [...this.joints.values(), ...this.segs.values()]) m.visible = this.visible && (!m.userData.finger || fo);
    this.lines.visible = this.visible;
  }

  setVisible(v) { this.visible = v; this._applyVis(); }

  setShowFingers(v) { this.showFingers = !!v; this._applyVis(); }

  select(bn) {
    this.sel = bn;
    this.autoFingers = !!bn && /^(hand|fingers)\.|^(thumb|index|middle|ring|pinky)\./.test(bn);
    for (const [n, m] of this.joints) {
      const on = n === bn;
      m.material.color.set(on ? 0xffd23f : 0x9be7ff);
      m.scale.setScalar(m.userData.base * (on ? 1.7 : 1));
    }
    this._applyVis();
  }

  update() {
    if (!this.visible) return;
    const p = this.lineGeo.attributes.position;
    const Y = new THREE.Vector3(0, 1, 0);
    const d = new THREE.Vector3();
    this.names.forEach((n, i) => {
      const h = this.rig.getBoneWorldPosition(n);
      const t = this.rig.getBoneTailWorldPosition(n);
      p.setXYZ(i * 2, h.x, h.y, h.z);
      p.setXYZ(i * 2 + 1, t.x, t.y, t.z);
      const s = this.segs.get(n);
      if (s?.visible) {
        d.subVectors(t, h);
        const len = d.length();
        s.position.copy(h);
        if (len > 1e-6) s.quaternion.setFromUnitVectors(Y, d.divideScalar(len));
        s.scale.set(s.userData.r, Math.max(len, 1e-4), s.userData.r);
      }
    });
    p.needsUpdate = true;
  }

  /** Hình cầu khớp gần nhất bị tia chạm (chỉ các khớp đang hiện). */
  pickJoint(raycaster) {
    if (!this.visible) return null;
    const hit = raycaster.intersectObjects([...this.joints.values()].filter((m) => m.visible), false)[0];
    return hit ? hit.object.userData.bone : null;
  }

  /** Ống xương gần nhất bị tia chạm. */
  pickSegment(raycaster) {
    if (!this.visible) return null;
    this.segGroup.updateMatrixWorld(true);
    const hit = raycaster.intersectObjects([...this.segs.values()].filter((m) => m.visible), false)[0];
    return hit ? hit.object.userData.bone : null;
  }
}

/** Chọn xương chỉnh được từ điểm chạm trên lưới skin (xương trội nhất của mặt trúng). */
export function pickBoneFromMesh(raycaster, root, rig) {
  const meshes = [];
  root.traverse((o) => { if (o.isSkinnedMesh && o.visible) meshes.push(o); });
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit?.face) return null;
  const g = hit.object.geometry.attributes;
  const tally = new Map();
  for (const v of [hit.face.a, hit.face.b, hit.face.c]) {
    for (let k = 0; k < 4; k++) {
      const bi = g.skinIndex.getComponent(v, k);
      tally.set(bi, (tally.get(bi) || 0) + g.skinWeight.getComponent(v, k));
    }
  }
  let best = -1;
  let bw = -1;
  for (const [bi, w] of tally) if (w > bw) { bw = w; best = bi; }
  const obj = hit.object.skeleton.bones[best];
  let name = rig.boneNames.find((n) => rig.bones[n] === obj);
  while (name && !EDIT_SET.has(name)) name = rig.parentMap[name];
  return name || null;
}

// ====================== VỆT CHÉM ======================
export class SlashTrail {
  constructor(scene, N = 24) {
    this.N = N;
    this.samples = [];
    this.enabled = true;
    this.color = new THREE.Color(0xffffff);
    this.prevTip = null;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * 2 * 3);
    this.col = new Float32Array(N * 2 * 4);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    const idx = [];
    for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 50;
    scene.add(this.mesh);
  }

  setColorHex(hex) { this.color.set(hex); }
  clear() { this.samples.length = 0; this.prevTip = null; this._rebuild(); }

  /** weapon: Object3D có userData.length; forceActive: đang ở pha Active; boost: hitstop sáng rực. */
  update(dt, weapon, forceActive, boost = 1) {
    if (this.enabled && weapon?.visible && dt > 0) {
      const len = weapon.userData.length;
      const tip = weapon.localToWorld(new THREE.Vector3(0, len, 0));
      const base = weapon.localToWorld(new THREE.Vector3(0, weapon.userData.bladeFrom ?? len * 0.15, 0));
      const speed = this.prevTip ? tip.distanceTo(this.prevTip) / dt : 0;
      const last = this.samples[this.samples.length - 1];
      if ((forceActive || speed > 6) && (!last || last.tip.distanceToSquared(tip) > 1e-6)) {
        this.samples.push({ tip, base, life: 1 });
        if (this.samples.length > this.N) this.samples.shift();
      }
      this.prevTip = tip;
    } else if (!this.enabled) this.samples.length = 0;
    if (dt > 0) {
      for (const s of this.samples) s.life -= dt * 4;
      while (this.samples.length && this.samples[0].life <= 0) this.samples.shift();
    }
    this.boost = boost;
    this._rebuild();
  }

  _rebuild() {
    const n = this.samples.length;
    const c = this.color;
    for (let i = 0; i < this.N; i++) {
      const s = this.samples[Math.min(i, n - 1)];
      const a = n ? Math.max(0, s.life) * (n > 1 ? 0.35 + 0.65 * (Math.min(i, n - 1) / (n - 1)) : 1) : 0;
      const alpha = i < n ? a * 0.85 * (this.boost || 1) : 0;
      const t = s ? s.tip : { x: 0, y: 0, z: 0 };
      const b = s ? s.base : t;
      this.pos.set([b.x, b.y, b.z, t.x, t.y, t.z], i * 6);
      this.col.set([c.r, c.g, c.b, alpha * 0.2, c.r, c.g, c.b, alpha], i * 8);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}

// ====================== ONION SKIN ======================
/** Dựng NGAY sau khi nạp mô hình (khi còn ở dáng rest) vì NguoiRigController coi dáng lúc nạp là rest. */
export class OnionSkinManager {
  constructor(scene, srcRoot, rigMeta) {
    this.src = srcRoot;
    this.ghosts = [0x38bdf8, 0xfb7185].map((hex) => {
      const root = skeletonClone(srcRoot);
      const m = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
      root.traverse((o) => { if (o.isMesh) { o.material = m; o.frustumCulled = false; o.renderOrder = 5; } });
      root.visible = false;
      scene.add(root);
      const weapons = createWeapons(); // bóng của vũ khí, để cân cả đường kiếm
      for (const w of Object.values(weapons)) { w.traverse((o) => { if (o.isMesh) { o.material = m; o.renderOrder = 5; } }); scene.add(w); }
      return { root, weapons, rig: new NguoiRigController(root, rigMeta) };
    });
    this.enabled = false;
  }

  setEnabled(v) { this.enabled = v; if (!v) this.ghosts.forEach((g) => this._show(g, false)); }
  _show(g, on, kind) { g.root.visible = on; for (const [k, w] of Object.entries(g.weapons)) w.visible = on && k === kind; }
  dispose(scene) { this.ghosts.forEach((g) => { scene.remove(g.root); Object.values(g.weapons).forEach((w) => scene.remove(w)); }); }

  /** byKey = true: bóng của hai keyframe gần nhất hai bên; false: khung liền trước / sau. */
  update(clip, frame, byKey = false) {
    if (!this.enabled || !clip) return;
    const ks = clip.keyframes.map((k) => k.frame);
    const pair = byKey ? [Math.max(-1, ...ks.filter((f) => f < frame)), ks.find((f) => f > frame) ?? clip.totalFrames] : [frame - 1, frame + 1];
    pair.forEach((f, i) => {
      const g = this.ghosts[i];
      const ok = f >= 0 && f <= clip.totalFrames - 1;
      this._show(g, ok, clip.weapon);
      if (!ok) return;
      g.root.position.copy(this.src.position);
      g.root.quaternion.copy(this.src.quaternion);
      g.root.scale.copy(this.src.scale);
      const pose = sampleClipPose(clip, f);
      g.rig.applyPose(pose);
      const w = g.weapons[clip.weapon];
      if (w) { const t = g.rig.computeWeaponWorldTransform(pose.weapon); w.position.copy(t.position); w.quaternion.copy(t.quaternion); }
    });
  }
}
