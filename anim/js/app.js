// Anim Studio 3D — ghép viewport, chỉnh khớp / IK / vũ khí, timeline, tween, video ghost, chơi thử.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  EDITABLE_BONES, BONE_GROUPS, FINGERS, MOVE_FRAME_SPECS, SEGMENT_TO_IK_CHAIN, createEmptyClip, createEmptyPose, normalizeClipDoc,
  upsertKeyframe, deleteKeyframe, getKeyframeAt, getAttackPhase, getBoneLimits, retimeClipToSpec, regripClip,
  ATTACK_SPECS, COMBO_CLIPS, ARMED, comboOf,
} from './clip_schema.js';
import { NguoiRigController, LOWER_BONE_RE } from './rig_math.js';
import {
  solveTwoBoneIK, IK_CHAINS, snapFeetToFloor, applyPinnedLimbs, captureWeaponHandLock, solveWeaponLockedHands, captureFootAnchors,
  movePelvisWithLegIK, dragJointIK, ikPoint, drawBone, rollWeaponWithArm, syncWeaponAndSecondaryHandFromDriver, computeWeaponFromLockedHand, checkFloorContacts, groundLimbToFloor, clampTargetAboveFloor,
} from './ik_solver.js';
import {
  sampleClipPose, generateArcTweenFrames, computeArcPreviewPoints, strikeKeys, ARC_OPTIONS, bridgeClipsSmooth, simplifyKeyframes, HistoryStack, EASING_OPTIONS, attackTemplate, composeCombo, repaceFrames, paceEase, paceOf, EASINGS,
} from './tween_engine.js';
import {
  createWeapons, createCharacterMaterials, VFX_SYSTEMS, SkeletonOverlay, SlashTrail, OnionSkinManager, pickBoneFromMesh,
} from './weapons_vfx.js';
import { PlaytestController } from './playtest.js';
import { createWeightTool } from './weight_tool.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const D2R = THREE.MathUtils.degToRad;
const R2D = THREE.MathUtils.radToDeg;
const defaultWeapon = () => ({ attach: 'hand.R', pos: [0, 0, 0], rot: [0, 0, 0, 1] });
const WEAPON_NAMES = { kiem: 'Kiếm', dao: 'Đao', thuong: 'Thương', quyen: 'Quyền', daikiem: 'Đại kiếm', none: 'Không' };

// ---------------- trạng thái ----------------
const S = {
  meta: null, baseDoc: null, draftDoc: null, userDoc: null, originals: {}, clipName: '', frameF: 0, frame: 0, playing: false, playAB: false, loop: true, playSpeed: 1,
  sel: null, gizmoMode: 'translate', dragging: false, dirty: false, lastDragEnd: 0, wholeBody: false,
  ik: {}, pins: { 'leg.L': null, 'leg.R': null, 'arm.L': null, 'arm.R': null }, svgJoint: 'fk', cellW: 34, clipboard: null, weaponState: defaultWeapon(),
  mode: 'edit', matMode: 'parts16', vfxSys: 'none', vfxLevel: 3, history: new HistoryStack(200),
  videos: [], ghostOn: false, model: null,
  touchMode: 'ik', axis: 'xyz', xray: false, altDown: false, xrayLatch: false, hideBones: false, limbBone: {},
  weaponLocks: { R: null, L: null }, manualUnlocked: {}, markA: 0, markB: 1, marks: [], hand: { side: 'R', preset: null },
  draw: false, onion: localStorage.getItem('animOnion') || 'off', lockLower: true, arcDir: [0, 1, 0], pace: null, split: localStorage.getItem('animSplit') !== '0',
};
const IK_NAMES = { 'arm.R': 'tay phải', 'arm.L': 'tay trái', 'leg.R': 'chân phải', 'leg.L': 'chân trái' };
const PHASE_LBL = { startup: '🟡 1. Vào thế (tay lóe sáng)', active: '🔴 2. Đánh (vệt sáng; khung cuối = chạm)', recovery: '🟠 3. Thu thế về idle (bị cắt khi có đòn nối)' };
const FINGER_RE = /^(thumb|index|middle|ring|pinky)[.]/;
const limbOf = (bn) => SEGMENT_TO_IK_CHAIN[bn] || null;
/** Xương ngón / bàn tay -> hand.X để chạm lưới bàn tay vẫn kéo cả tay. */
const handOf = (bn) => { const m = /^(?:thumb|index|middle|ring|pinky|fingers)[.](?:\d+[.])?([RL])/.exec(bn); return m ? `hand.${m[1]}` : bn; };
let rig = null;
let overlay = null;
let onion = null;
let pt = null;
let unbindKeys = null;

// ---------------- three ----------------
const canvas = $('#gl');
const viewport = $('#viewport');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
// Hai khung nhìn cùng một cảnh: mỗi khung có camera, OrbitControls và gizmo riêng nên chỉnh được ở cả hai. Khung 0 là khung chính (Chơi thử chỉ dùng khung này).
const VIEWS = { side: [-4.2, 1.15, 0], front: [0, 1.1, 4.2], top: [0, 5.2, 0.01], three: [-2.8, 1.45, 2.8] };
const panes = ['#pane0', '#pane1'].map((id) => {
  const el = $(id);
  const cam = new THREE.PerspectiveCamera(38, 1, 0.05, 100);
  const orb = new OrbitControls(cam, el);
  orb.enableDamping = true;
  orb.minDistance = 0.3;
  orb.maxDistance = 14;
  const gizmo = new TransformControls(cam, el);
  gizmo.size = 0.85;
  scene.add(gizmo.getHelper());
  return { el, camera: cam, orbit: orb, tc: gizmo };
});
const { camera, orbit } = panes[0];
const eachTc = (fn) => panes.forEach((p) => fn(p.tc));
/** Đặt góc nhìn một khung; khung hẹp thì lùi camera ra cho đủ người + kiếm. */
function setView(p, name) {
  const k = Math.max(1, 0.8 / (p.camera.aspect || 1));
  p.orbit.target.set(0, 0.95, 0);
  p.camera.position.set(...VIEWS[name]).sub(p.orbit.target).multiplyScalar(k).add(p.orbit.target);
  p.orbit.update();
  p.view = name;
  $$('[data-view]', p.el).forEach((b) => b.classList.toggle('on', b.dataset.view === name));
}
function setSplit(on) {
  S.split = on;
  localStorage.setItem('animSplit', on ? '1' : '0');
  document.body.classList.toggle('split', on);
  $('#btnSplit').classList.toggle('on', on);
  resize();
  if (on) { setView(panes[0], 'side'); setView(panes[1], 'front'); } else setView(panes[0], 'three');
}

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x1a2030, 0.9); scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 5, 4); scene.add(key);
const rimL = new THREE.DirectionalLight(0x88aaff, 1.2); rimL.position.set(-4, 3, -3); scene.add(rimL);
const fill = new THREE.DirectionalLight(0xffd9b0, 0.6); fill.position.set(-3, 1, 4); scene.add(fill);
const grid1 = new THREE.GridHelper(12, 12, 0x6c7ea3, 0x3a4766); scene.add(grid1);
const grid2 = new THREE.GridHelper(12, 60, 0x2a3550, 0x222b42); grid2.position.y = -0.001; scene.add(grid2);

const mats = createCharacterMaterials();
mats.setVfx(S.vfxSys, S.vfxLevel);
const weapons = createWeapons();
Object.values(weapons).forEach((w) => scene.add(w));
const trail = new SlashTrail(scene);
trail.enabled = false;
const raycaster = new THREE.Raycaster();
const mkArcLine = (c) => { const l = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: c, depthTest: false })); l.renderOrder = 999; l.frustumCulled = false; l.visible = false; scene.add(l); return l; };
const arcLines = { hand: mkArcLine(0xfacc15), tip: mkArcLine(0x22d3ee) };
// Chấm kéo ở đỉnh cung tween
const arcHandle = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false }));
arcHandle.renderOrder = 1001; arcHandle.visible = false; scene.add(arcHandle);
// Mỗi khung hình một chấm trên đường đi: chấm thưa = nhanh, chấm dày = chậm
const arcDots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: false, depthTest: false }));
arcDots.renderOrder = 1000; arcDots.frustumCulled = false; arcDots.visible = false; scene.add(arcDots);
const arcMid = new THREE.Vector3(); // giữa đường thẳng A → B, gốc để đo độ lệch khi kéo

// Gizmo: dùng proxy (xương / body / vũ khí) hoặc tay cầm IK
const proxy = new THREE.Object3D();
scene.add(proxy);
const ikHandles = {};
for (const id of Object.keys(IK_CHAINS)) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12),
    new THREE.MeshBasicMaterial({ color: id.startsWith('arm') ? 0xff3df2 : 0x39ff14, depthTest: false, transparent: true, opacity: 0.9 }));
  m.renderOrder = 1000; m.visible = false; m.userData.ik = id;
  scene.add(m);
  ikHandles[id] = m;
}

function resize() {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  for (const p of panes) {
    if (!p.el.clientWidth) continue;
    p.camera.aspect = p.el.clientWidth / p.el.clientHeight;
    p.camera.updateProjectionMatrix();
  }
}
function renderPanes() {
  const H = viewport.clientHeight;
  renderer.setScissorTest(true);
  for (const p of panes) {
    const w = p.el.clientWidth; const h = p.el.clientHeight;
    if (!w || !h) continue;
    const r = [p.el.offsetLeft, H - p.el.offsetTop - h, w, h];
    renderer.setViewport(...r); renderer.setScissor(...r);
    for (const q of panes) q.tc.getHelper().visible = q === p && !!q.tc.object;
    renderer.render(scene, p.camera);
  }
}
new ResizeObserver(resize).observe(viewport);

// ---------------- tiện ích UI ----------------
let toastT = 0;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `show${err ? ' err' : ''}`;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.className = ''; }, err ? 4200 : 2200);
}

function mkSlider(parent, label, min, max, step, onInput, onChange, digits = 0) {
  const d = document.createElement('div');
  d.className = 'sl';
  d.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="0"><output>0</output>`;
  const r = $('input', d);
  const o = $('output', d);
  let note = '';
  const show = () => { o.textContent = note || (+r.value).toFixed(digits); };
  r.addEventListener('input', () => { show(); onInput(+r.value); });
  r.addEventListener('change', () => onChange?.());
  parent.appendChild(d);
  return {
    el: r,
    set(v) { r.value = v; show(); },
    setRange(lo, hi) { r.min = lo; r.max = hi; },
    setDisabled(dis, txt = 'Khóa') { r.disabled = !!dis; note = dis ? txt : ''; d.classList.toggle('off', !!dis); show(); },
  };
}
const fillSelect = (sel, items) => { sel.innerHTML = items.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); };
const qArr = (q) => { q.normalize(); const s = q.w < 0 ? -1 : 1; return [q.x * s, q.y * s, q.z * s, q.w * s]; };

// ---------------- clip ----------------
const findClip = (n) => S.userDoc.clips.find((c) => c.name === n) || S.baseDoc.clips.find((c) => c.name === n) || null;
const curClip = () => findClip(S.clipName);
const allNames = () => [...new Set([...S.userDoc.clips.map((c) => c.name), ...S.baseDoc.clips.map((c) => c.name)])];
const uniqueName = (n) => { let x = n; let i = 2; while (findClip(x)) x = `${n}_${i++}`; return x; };

/** Clip gốc (base) bị sửa thì tự chép sang bản của người dùng cùng tên. */
function ownClip() {
  const mine = S.userDoc.clips.find((c) => c.name === S.clipName);
  if (mine) return mine;
  const c = structuredClone(findClip(S.clipName));
  S.userDoc.clips.push(c);
  fillClipSelect();
  return c;
}
function prepareDoc(doc) {
  doc = normalizeClipDoc(doc);
  for (const c of doc.clips) { c.fps = c.fps || doc.fps; regripClip(c); holdWeapon(c); }
  return doc;
}
/** Clip cũ lưu vũ khí theo tọa độ nhân vật ('free') dù đang cầm trên tay: đổi sang gắn tay để giữa hai khung vũ khí không rời bàn tay. Xa tay trên 15 cm là rời tay thật, giữ nguyên. */
function holdWeapon(c) {
  if (!rig || !weapons[c.weapon]) return;
  for (const k of c.keyframes) {
    if (k.weapon?.attach !== 'free') continue;
    rig.applyPose(k);
    const W = rig.computeWeaponWorldTransform(k.weapon);
    for (const attach of ['hand.R', 'hand.L']) {
      const home = rig.computeWeaponWorldTransform({ attach });
      const d = home.position.distanceTo(W.position);
      if (d > 0.15) continue;
      const near = d < 0.06 && R2D(home.quaternion.angleTo(W.quaternion)) < 8; // lệch ít = chỗ gắn cũ, đưa về đúng lòng bàn tay
      k.weapon = near ? { ...defaultWeapon(), attach } : weaponLocal(attach, W.position, W.quaternion);
      break;
    }
  }
}
function syncHistoryUi() {
  const u = Math.max(0, S.history.index);
  const r = Math.max(0, S.history.states.length - 1 - S.history.index);
  const bu = $('#btnUndo'); const br = $('#btnRedo'); const btu = $('#btnTlUndo');
  if (bu) { bu.textContent = u > 0 ? `↶ Undo (${u})` : '↶ Undo'; bu.disabled = u <= 0 && !S.dirty; }
  if (br) { br.textContent = r > 0 ? `↷ Redo (${r})` : '↷ Redo'; br.disabled = r <= 0; }
  if (btu) { btu.title = `Hoàn tác (Ctrl+Z — còn ${u} bước / tối đa ${S.history.limit})`; btu.disabled = u <= 0 && !S.dirty; }
}
const pushHistory = () => { S.history.push({ clips: S.userDoc.clips, clipName: S.clipName }); syncHistoryUi(); };

function fillClipSelect() {
  const mine = new Set(S.userDoc.clips.map((c) => c.name));
  const label = (n) => (ATTACK_SPECS[n] ? `${ATTACK_SPECS[n].label} (${n})` : comboOf(n) ? `🔗 Combo ${WEAPON_NAMES[comboOf(n)]} (${n})` : n);
  const opts = (ns, pre = '') => ns.map((n) => `<option value="${n}">${pre}${label(n)}</option>`).join('');
  const isAttack = (n) => n.startsWith('f_');
  $('#clipSel').innerHTML = `<optgroup label="Đòn đánh (khung 3 pha)">${opts([...mine].filter(isAttack))}</optgroup>`
    + `<optgroup label="Clip khác">${opts([...mine].filter((n) => !isAttack(n)), '✎ ')}${opts(S.baseDoc.clips.map((c) => c.name).filter((n) => !mine.has(n)))}</optgroup>`;
  $('#clipSel').value = S.clipName;
  const names = allNames().map((n) => [n, n]);
  for (const id of ['#brFrom', '#brTo']) { const v = $(id).value; fillSelect($(id), names); if (v && names.some((x) => x[0] === v)) $(id).value = v; }
}

function selectClip(name, keepFrame = false) {
  if (S.dirty) commitEdit();
  S.clipName = name;
  S.playing = false; syncPlayBtn();
  if (!keepFrame) { S.frameF = 0; S.frame = 0; }
  const c = curClip();
  S.frameF = Math.min(S.frameF, c.totalFrames - 1);
  S.frame = Math.round(S.frameF);
  fillClipSelect();
  $('#btnLoop').classList.toggle('on', S.loop = !!c.loop || S.loop);
  const v = c.sourceVideo || S.userDoc.sourceVideo;
  if (v) { const b = v.split(/[\\/]/).pop(); if (S.videos.some((x) => x.name === b)) { $('#vgSel').value = b; setVideo(b); } }
  $('#vgOffset').value = c.videoFrameOffset || 0;
  S.markA = 0; S.markB = Math.max(1, c.totalFrames - 1); S.marks = [];
  syncMarkInputs();
  S.weaponLocks = { R: null, L: null }; syncLockUi();
  { const k = specKeyOf(c); if (k) $('#specSel').value = k; }
  const brv = $('#btnRevertClip');
  if (brv) brv.disabled = !S.originals[name];
  refreshTimeline();
  applyFrame();
  applyDefaultWeaponLock(true);
}

// ---------------- vũ khí ----------------
function placeWeapon(state, kind) {
  for (const [k, w] of Object.entries(weapons)) w.visible = k === kind;
  const w = weapons[kind];
  if (!w || !rig) return;
  const t = rig.computeWeaponWorldTransform(state || defaultWeapon());
  w.position.copy(t.position);
  w.quaternion.copy(t.quaternion);
}
function setWeaponFromWorld(pos, quat) { Object.assign(S.weaponState, weaponLocal(S.weaponState.attach, pos, quat)); }
/** Trạng thái vũ khí (gắn vào `attach`) ứng với vị trí + hướng world. */
function weaponLocal(attach, pos, quat) {
  const w = { attach };
  const mount = S.meta.weaponMounts?.[attach];
  if (mount && rig.bones[attach]) {
    const hand = rig.bones[attach];
    hand.updateWorldMatrix(true, false);
    const mQ = new Q().fromArray(mount.rot).normalize();
    const local = hand.worldToLocal(pos.clone()).sub(new V3().fromArray(mount.pos)).applyQuaternion(mQ.clone().invert());
    const base = hand.getWorldQuaternion(new Q()).multiply(mQ);
    w.pos = local.toArray();
    w.rot = qArr(base.invert().multiply(quat));
  } else {
    rig.modelRoot.updateWorldMatrix(true, false);
    w.pos = rig.modelRoot.worldToLocal(pos.clone()).toArray();
    w.rot = qArr(rig.modelRoot.getWorldQuaternion(new Q()).invert().multiply(quat));
  }
  return w;
}
/** Vũ khí để ghi vào keyframe: tay đang khóa thì luôn gắn vào tay đó, đúng chỗ nắm (kể cả khi kéo quá tầm tay). */
function heldWeapon() {
  const side = S.weaponLocks.R ? 'R' : S.weaponLocks.L ? 'L' : null;
  if (!side || !weapons[curClip().weapon]) return S.weaponState;
  const w = computeWeaponFromLockedHand(rig, side, S.weaponLocks[side]);
  return weaponLocal(`hand.${side}`, w.position, w.quaternion);
}

// ---------------- áp pose lên khung ----------------
function applyFrame() {
  const clip = curClip();
  if (!clip || !rig) return;
  const f = Math.min(clip.totalFrames - 1, Math.max(0, S.frameF));
  const pose = sampleClipPose(clip, f);
  rig.applyPose(pose);
  S.weaponState = pose.weapon ? structuredClone(pose.weapon) : defaultWeapon();
  if (!S.playing && (S.weaponLocks.R || S.weaponLocks.L)) {
    if (S.weaponState.attach !== 'free') ensureFreeForLocks();
    else recaptureLocks(rig.computeWeaponWorldTransform(S.weaponState));
  }
  placeWeapon(S.weaponState, clip.weapon);
  for (const id of Object.keys(S.pins)) if (S.pins[id]) S.pins[id] = rig.getBoneWorldPosition(IK_CHAINS[id].end).clone();
  if (!S.playing) { syncGizmo(); refreshSliders(); }
  syncVideo(clip, f);
  updateOnion();
  updateCursor();
}

const updateOnion = () => onion?.update(curClip(), S.frame, S.onion === 'key');
function setOnion(mode) {
  S.onion = mode;
  localStorage.setItem('animOnion', mode);
  onion?.setEnabled(mode !== 'off' && S.mode === 'edit');
  $('#onionMode').value = mode;
  $('#btnOnion').classList.toggle('on', mode !== 'off');
  $('#btnOnion').textContent = { off: '👥 Bóng mờ: Tắt', near: '👥 Bóng mờ: khung ±1', key: '👥 Bóng mờ: keyframe kề' }[mode];
  updateOnion();
}

/** Dáng sắp ghi; đang khóa eo + chân thì thân dưới lấy lại từ clip (dán dáng, đối xứng, về Idle chỉ đổi thân trên). */
function poseToStore(clip, whole) {
  const pose = rig.extractPose(heldWeapon());
  const out = S.lockLower && !whole && clip.keyframes.length ? rig.mergeLower(pose, sampleClipPose(clip, S.frame)) : pose;
  S.weaponState = structuredClone(out.weapon);
  ensureFreeForLocks();
  placeWeapon(S.weaponState, clip.weapon);
  return out;
}
/** Ghi rig hiện tại thành keyframe tại khung đang chọn. */
function commitEdit(whole = false) {
  const clip = ownClip();
  upsertKeyframe(clip, poseToStore(clip, whole), S.frame);
  S.dirty = false;
  refreshTimeline();
  updateOnion();
  pushHistory();
}
/** Dáng đứng thủ sẵn sàng đánh = khung đầu của Idle_Loop, tay nắm đúng vũ khí. Đổi dáng trên rig. */
function idlePose(weapon) {
  const c = findClip('Idle_Loop');
  if (!c) return null;
  const p = sampleClipPose(c, 0);
  rig.applyPose(p);
  if (!Object.keys(p.bones).some((n) => FINGER_RE.test(n))) rig.applyHandPreset('both', 'relaxed', 1); // Idle cũ 40 xương không có ngón
  if (weapon === 'none') rig.applyHandPreset('both', 'fist'); else if (weapon !== c.weapon) rig.applyHandPreset('R', weapon);
  return rig.extractPose(p.weapon || defaultWeapon());
}
/** Dán dáng idle vào khung đang chọn: cả người, kể cả khi đang khóa eo + chân. */
function pasteIdle() {
  const p = idlePose(curClip().weapon);
  if (!p) return toast('Không có clip Idle_Loop', true);
  S.weaponState = p.weapon;
  ensureFreeForLocks(); applyPins(); commitEdit(true); syncGizmo(); refreshSliders();
  toast(`Đã dán dáng idle vào khung ${S.frame}`);
}
/** Thêm clip khung cho mọi đòn + combo còn thiếu (không đụng clip đã có). */
function addAttackTemplates() {
  if (!findClip('Idle_Loop')) return;
  const add = (c) => { S.userDoc.clips.push(c); S.originals[c.name] = structuredClone(c); };
  const has = (n) => S.userDoc.clips.some((c) => c.name === n);
  for (const [name, spec] of Object.entries(ATTACK_SPECS)) {
    const old = /^f_kiem_([1-4])$/.exec(name); // combo kiếm người dùng đã sửa: chép dáng sang khung mới
    if (!has(name)) add(attackTemplate(name, spec, idlePose(spec.weapon), old && findClip(`Sword_Combo${old[1]}`)));
  }
  for (const [w, names] of Object.entries(COMBO_CLIPS)) if (!has(`f_${w}_combo`)) add(composeCombo(names.map(findClip), `f_${w}_combo`));
}
/** Ghép lại clip combo của vũ khí đang chọn từ các đòn lẻ hiện có. */
function rebuildCombo() {
  if (S.dirty) commitEdit();
  const w = comboOf(S.clipName);
  if (!w) return toast('Chọn một đòn trong combo (ví dụ Kiếm Đòn 1) rồi bấm lại', true);
  const out = composeCombo(COMBO_CLIPS[w].map(findClip), `f_${w}_combo`);
  const i = S.userDoc.clips.findIndex((c) => c.name === out.name);
  if (i >= 0) S.userDoc.clips[i] = out; else S.userDoc.clips.push(out);
  selectClip(out.name); pushHistory();
  toast(`Đã ghép ${COMBO_CLIPS[w].length} đòn thành ${out.name} (Undo nếu đổi ý)`);
}
/** Khóa đầu nhìn trước: chỉnh khớp khác thì cổ + đầu tự bù để mặt giữ hướng như dáng idle. Đang chỉnh chính cổ / đầu thì không can thiệp. */
const NECK = ['spine.004', 'spine.005', 'spine.006'];
let headFront = null;
function holdHead() {
  if (!S.lockHead || !headFront || !rig || NECK.includes(S.sel?.name)) return;
  for (const [i, n] of NECK.entries()) {
    const cur = rig.getBoneWorldQuaternion('spine.006');
    const d = new Q().slerp(headFront.clone().multiply(cur.invert()), 1 / (NECK.length - i));
    rig.applyWorldDeltaToBone(n, d);
  }
}
function edited() { holdHead(); S.dirty = true; syncHistoryUi(); }

// ---------------- chọn / gizmo ----------------
function selName(sel = S.sel) {
  if (!sel) return 'Chưa chọn';
  if (sel.type === 'bone') return EDITABLE_BONES.find((b) => b.name === sel.name)?.label || sel.name;
  if (sel.type === 'body') return S.wholeBody ? 'Cả người (giữ nguyên chi)' : 'Body / Hông';
  if (sel.type === 'weapon') return 'Vũ khí';
  if (sel.type === 'spineIk') return `Dời khớp — ${EDITABLE_BONES.find((b) => b.name === sel.name)?.label || sel.name}`;
  return `Đầu chi IK — ${IK_NAMES[sel.name]}`;
}
function syncWholeBodyUi() {
  const on = S.wholeBody && S.sel?.type === 'body';
  $('#btnWholeBody')?.classList.toggle('on', on);
  $('#btnWholeBody2')?.classList.toggle('on', on);
}
function setWholeBody(on) {
  if (on && lowerLocked({ type: 'body' })) return;
  S.wholeBody = !!on;
  if (S.wholeBody) {
    setGizmoLabel('translate');
    select({ type: 'body' });
    toast('Chế độ Dời cả người: kéo cả nhân vật mà không đổi dáng bất kỳ chi nào');
  } else {
    syncWholeBodyUi();
    $('#selLabel').textContent = selName(S.sel);
    refreshSliders();
  }
}
/** Đang khóa eo + chân mà chọn hông / chân thì báo và trả true. */
function lowerLocked(sel) {
  const lower = sel?.type === 'body' || ((sel?.type === 'bone' || sel?.type === 'spineIk') && LOWER_BONE_RE.test(sel.name)) || (sel?.type === 'ik' && sel.name.startsWith('leg'));
  if (S.lockLower && lower) toast('Eo + chân đang khóa. Bấm "🔒 Khóa eo + chân" để mở.');
  return S.lockLower && lower;
}
function showTab(name) {
  const b = $(`#ptabs [data-tab="${name}"]`);
  if (b.classList.contains('on')) return;
  b.click();
  $('#panel').scrollTop = 0;
}
function select(sel) {
  if (lowerLocked(sel)) sel = null;
  if (sel) showTab(sel.type === 'weapon' ? 'weapon' : FINGER_RE.test(sel.name || '') ? 'hand' : 'joint');
  if (S.lockLower && sel?.type === 'spineIk' && sel.name === 'spine.001') sel = { type: 'bone', name: sel.name }; // dời eo = dời hông: chỉ còn xoay
  if (sel?.type !== 'body') S.wholeBody = false;
  S.sel = sel;
  overlay?.select(sel?.type === 'bone' ? sel.name : null);
  const segOn = (g) => !!sel && ((sel.type === 'bone' && sel.name === g) || (sel.type === 'ik' && limbOf(g) === sel.name)
    || (sel.type === 'spineIk' && sel.name === g) || (sel.type === 'body' && g === 'spine'));
  $$('#bodySvg [data-seg]').forEach((e) => e.classList.toggle('sel', segOn(e.dataset.seg)));
  $$('#bodySvg [data-joint]').forEach((e) => e.classList.toggle('sel', (sel?.type === 'bone' || sel?.type === 'spineIk') && e.dataset.joint === sel.name));
  $$('#bodySvg [data-svg-weapon]').forEach((e) => e.classList.toggle('sel', sel?.type === 'weapon'));
  $$('#fingerGrid [data-bone]').forEach((e) => e.classList.toggle('on', sel?.type === 'bone' && e.dataset.bone === sel.name));
  if (sel?.type === 'bone' || sel?.type === 'spineIk') $('#boneSelect').value = sel.name;
  $('#selLabel').textContent = selName(sel);
  syncWholeBodyUi();
  syncModeUi();
  attachGizmo();
  refreshSliders();
}
function selectBone(name) {
  const id = limbOf(name);
  if (id) S.limbBone[id] = name;
  select({ type: 'bone', name });
}
function selectIk(id) {
  if (lowerLocked({ type: 'ik', name: id })) return;
  S.ik[id] = true;
  syncBones();
  ikHandles[id].position.copy(rig.getBoneWorldPosition(IK_CHAINS[id].end));
  $(`#ikToggles [data-ik="${id}"]`)?.classList.add('on');
  select({ type: 'ik', name: id });
}
/** Chạm ống xương / lưới chi: IK kéo đầu chi, hoặc FK nếu đang ở chế độ Xoay. */
function pickLimb(bn) {
  const id = limbOf(bn);
  if (S.touchMode !== 'ik') selectBone(bn); else if (id) selectIk(id); else selectJointIk(bn);
}
/** Dời một khớp: khuỷu / gối dời riêng (bàn tay, bàn chân đứng yên); vai / cổ tay / cổ chân kéo cả chi; còn lại kéo đầu xương. */
function selectJointIk(bn) {
  const id = limbOf(bn);
  if (bn === 'spine') return selectBody();
  if (id && !/^(forearm|shin)[.][LR]$/.test(bn)) return selectIk(id);
  select({ type: 'spineIk', name: bn });
}
function pickSeg(b) {
  const id = limbOf(b);
  if (id) selectIk(id); else selectJointIk(b);
}
function selectBody() { setGizmoLabel('translate'); select({ type: 'body' }); }
const posMode = (sel) => sel?.type === 'ik' || sel?.type === 'spineIk' || ((sel?.type === 'body' || sel?.type === 'weapon') && S.gizmoMode === 'translate');
function syncModeUi() {
  $('#btnTouchMode').textContent = `Chạm xương: ${S.touchMode === 'ik' ? 'Dời IK' : 'Xoay FK'}`;
  $('#btnModeIK').classList.toggle('on', posMode(S.sel));
  $('#btnModeFK').classList.toggle('on', !!S.sel && !posMode(S.sel));
}
function setTouchMode(m) {
  S.touchMode = m;
  const sel = S.sel;
  if (m === 'ik') {
    if (sel?.type === 'bone') return selectJointIk(sel.name);
    else if (sel?.type === 'body' || sel?.type === 'weapon') { setGizmoLabel('translate'); attachGizmo(); }
  } else if (sel?.type === 'ik') return selectBone(S.limbBone[sel.name] || IK_CHAINS[sel.name].end);
  else if (sel?.type === 'spineIk') return selectBone(sel.name);
  else if (sel?.type === 'body' || sel?.type === 'weapon') { setGizmoLabel('rotate'); attachGizmo(); }
  syncModeUi();
}
function setGizmoLabel(m) { S.gizmoMode = m; $('#gizmoMode').textContent = m === 'translate' ? '↔ Dịch' : '⟳ Xoay'; }
function setGizmoMode(m) {
  setGizmoLabel(m);
  if (m === 'translate' && S.sel?.type === 'bone') setTouchMode('ik');
  else if (m === 'rotate' && (S.sel?.type === 'ik' || S.sel?.type === 'spineIk')) setTouchMode('fk');
  else if (S.sel?.type === 'body' || S.sel?.type === 'weapon') attachGizmo();
  syncModeUi();
}
function setAxis(a) {
  S.axis = a === 'xyz' || a === S.axis ? 'xyz' : a;
  applyAxisVis();
  $$('#axisBtns button').forEach((b) => b.classList.toggle('on', b.dataset.ax === S.axis));
}

/** Ngón khóa trục (BONE_LIMITS 0..0) chỉ hiện vòng trục còn xoay được khi để XYZ. */
function applyAxisVis() {
  let v = { x: S.axis === 'xyz' || S.axis === 'x', y: S.axis === 'xyz' || S.axis === 'y', z: S.axis === 'xyz' || S.axis === 'z' };
  const sel = S.sel;
  if (S.axis === 'xyz' && sel?.type === 'bone' && rig?.enforceLimits && FINGER_RE.test(sel.name)) {
    const lim = getBoneLimits(sel.name);
    const lk = (r) => r[0] === 0 && r[1] === 0;
    if (lim && !(lk(lim.x) && lk(lim.y) && lk(lim.z))) v = { x: !lk(lim.x), y: !lk(lim.y), z: !lk(lim.z) };
  }
  eachTc((tc) => { tc.showX = v.x; tc.showY = v.y; tc.showZ = v.z; });
}
function attachGizmo() {
  const sel = S.sel;
  if (!sel || S.mode !== 'edit') { eachTc((tc) => tc.detach()); return; }
  eachTc((tc) => attachTc(tc, sel));
  applyAxisVis();
  syncGizmo();
}
function attachTc(tc, sel) {
  if (sel.type === 'bone') { tc.setMode('rotate'); tc.setSpace('local'); tc.attach(proxy); }
  else if (sel.type === 'body') { tc.setMode(S.gizmoMode); tc.setSpace(S.gizmoMode === 'rotate' ? 'local' : 'world'); tc.attach(proxy); }
  else if (sel.type === 'weapon') { tc.setMode(S.gizmoMode); tc.setSpace('local'); tc.attach(proxy); }
  else if (sel.type === 'ik') { tc.setMode('translate'); tc.setSpace('world'); tc.attach(ikHandles[sel.name]); }
  else if (sel.type === 'spineIk') { tc.setMode('translate'); tc.setSpace('world'); tc.attach(proxy); }
}

function syncGizmo() {
  const sel = S.sel;
  if (!sel || S.dragging || !rig) return;
  if (sel.type === 'bone') {
    proxy.position.copy(rig.getBoneWorldPosition(sel.name));
    proxy.quaternion.copy(rig.getBoneWorldQuaternion(sel.name));
  } else if (sel.type === 'spineIk') {
    proxy.position.copy(ikPoint(rig, sel.name));
    proxy.quaternion.identity();
  } else if (sel.type === 'body') {
    proxy.position.copy(rig.getBoneWorldPosition('spine'));
    if (S.gizmoMode === 'rotate') proxy.quaternion.copy(rig.getBoneWorldQuaternion('spine')); else proxy.quaternion.identity();
  } else if (sel.type === 'weapon') {
    const t = rig.computeWeaponWorldTransform(S.weaponState);
    proxy.position.copy(t.position);
    proxy.quaternion.copy(t.quaternion);
  } else if (sel.type === 'ik') {
    ikHandles[sel.name].position.copy(rig.getBoneWorldPosition(IK_CHAINS[sel.name].end));
  }
}

// ---------------- khóa bàn tay vào vũ khí ----------------
function recaptureLocks(t) {
  for (const sd of ['R', 'L']) if (S.weaponLocks[sd]) S.weaponLocks[sd] = captureWeaponHandLock(rig, sd, t.position, t.quaternion);
}
/** Có khóa tay thì vũ khí phải 'free' (nếu còn gắn tay thì kéo vũ khí sẽ vòng lặp với tay). Giữ nguyên vị trí nhìn thấy. */
function ensureFreeForLocks() {
  if ((!S.weaponLocks.R && !S.weaponLocks.L) || S.weaponState.attach === 'free' || !rig) return;
  const t = rig.computeWeaponWorldTransform(S.weaponState);
  S.weaponState.attach = 'free';
  setWeaponFromWorld(t.position, t.quaternion);
  recaptureLocks(t);
}
function weaponMoved() {
  placeWeapon(S.weaponState, curClip().weapon);
  if (S.weaponLocks.R || S.weaponLocks.L) {
    const t = rig.computeWeaponWorldTransform(S.weaponState);
    solveWeaponLockedHands(rig, t.position, t.quaternion, S.weaponLocks);
  }
}
function syncLockUi() {
  const { R, L } = S.weaponLocks;
  $('#lockR').classList.toggle('on', !!R);
  $('#lockL').classList.toggle('on', !!L);
  const sides = [R && 'Phải', L && 'Trái'].filter(Boolean);
  $('#lockBadge').hidden = !sides.length;
  $('#lockBadge').textContent = `🔒 Khóa tay: ${sides.join(' + ')}`;
}
function setLocks(want) {
  if (!rig) return;
  if ((want.R || want.L) && curClip().weapon === 'none') return toast('Clip đang không có vũ khí', true);
  if (want.R === false) S.manualUnlocked[S.clipName] = true;
  else if (want.R === true) delete S.manualUnlocked[S.clipName];
  const t = rig.computeWeaponWorldTransform(S.weaponState);
  for (const sd of ['R', 'L']) {
    if (want[sd] === undefined) continue;
    S.weaponLocks[sd] = want[sd] ? (S.weaponLocks[sd] || captureWeaponHandLock(rig, sd, t.position, t.quaternion)) : null;
  }
  ensureFreeForLocks();
  syncLockUi();
  if (S.weaponLocks.R || S.weaponLocks.L) select({ type: 'weapon' });
  edited(); commitEdit(); syncGizmo(); refreshSliders();
}
function hasRightFingerPose() {
  if (!rig) return false;
  for (const f of FINGERS) {
    for (let j = 1; j <= 3; j++) {
      const bn = `${f}.0${j}.R`;
      if (!rig.bones[bn]) continue;
      const q = rig.getBoneDeltaQuat(bn);
      if (Math.abs(1 - Math.abs(q.w)) > 1e-4) return true;
    }
  }
  return false;
}
/** Mặc định luôn khóa Kiếm / Đao / Thương vào Tay Phải và giữ độ co cụm ngón mặc định nếu clip chưa chỉnh ngón. */
function applyDefaultWeaponLock(applyGripIfEmpty = true) {
  const c = curClip();
  if (!rig || !c) return;
  const wk = c.weapon;
  if (ARMED.includes(wk)) {
    if (applyGripIfEmpty && !hasRightFingerPose()) rig.applyHandPreset('R', wk, 1.0);
    if (!S.manualUnlocked[c.name] && !S.weaponLocks.R) {
      const t = rig.computeWeaponWorldTransform(S.weaponState);
      S.weaponLocks.R = captureWeaponHandLock(rig, 'R', t.position, t.quaternion);
      ensureFreeForLocks();
      syncLockUi();
    }
    placeWeapon(S.weaponState, wk);
    syncGizmo();
    refreshSliders();
  } else {
    S.weaponLocks = { R: null, L: null };
    syncLockUi();
  }
}

// ---------------- X-Ray chọn khớp ----------------
const xrayOrig = new WeakMap();
function applyXray() {
  S.model?.traverse((o) => {
    if (!o.isMesh || o.userData.pickKind) return;
    for (const m of [].concat(o.material)) {
      if (!m) continue;
      const had = xrayOrig.has(m);
      if (S.xray && !had) { xrayOrig.set(m, { t: m.transparent, o: m.opacity, d: m.depthWrite }); m.transparent = true; m.opacity = 0.22; m.depthWrite = false; m.needsUpdate = true; }
      else if (!S.xray && had) { const v = xrayOrig.get(m); m.transparent = v.t; m.opacity = v.o; m.depthWrite = v.d; xrayOrig.delete(m); m.needsUpdate = true; }
    }
  });
  document.body.classList.toggle('xray', S.xray);
  $('#altBadge').hidden = !S.xray;
  $('#btnXray').classList.toggle('on', S.xrayLatch);
}
function setXray() {
  const on = (S.altDown || S.xrayLatch) && S.mode === 'edit';
  if (on === S.xray) return;
  S.xray = on;
  applyXray();
  syncBones();
}
/** Hiện / ẩn mọi xương, khớp và tay cầm IK. Đang ẩn mà bật X-Ray (giữ Alt) thì tạm hiện để chọn khớp. */
function syncBones() {
  const show = S.mode === 'edit' && (!S.hideBones || S.xray);
  overlay?.setVisible(show);
  for (const [id, h] of Object.entries(ikHandles)) h.visible = show && !!S.ik[id];
}

let dragStart = null;
let footAnchors = null;
/** Mốc chân khi kéo hông / cột sống: chân đang ghim thì lấy mốc ghim, còn lại giữ chỗ hiện tại. */
function legAnchors() {
  if (!footAnchors && $('#chkPelvisLegIK').checked) {
    footAnchors = captureFootAnchors(rig);
    for (const s of ['L', 'R']) if (S.pins[`leg.${s}`]) footAnchors[s] = S.pins[`leg.${s}`].clone();
  }
  return footAnchors;
}
const isRigidBodyMove = () => S.wholeBody || !$('#chkPelvisLegIK').checked;
function shiftRootRigidly(nx, ny, nz) {
  const prev = rig.getRootPos();
  rig.setRootPos(nx, ny, nz);
  if (S.weaponState.attach === 'free' && (S.weaponLocks.R || S.weaponLocks.L) && curClip().weapon !== 'none') {
    S.weaponState.pos = [
      S.weaponState.pos[0] + (nx - prev[0]),
      S.weaponState.pos[1] + (ny - prev[1]),
      S.weaponState.pos[2] + (nz - prev[2]),
    ];
    placeWeapon(S.weaponState, curClip().weapon);
  }
  for (const id of Object.keys(S.pins)) if (S.pins[id]) S.pins[id] = rig.getBoneWorldPosition(IK_CHAINS[id].end).clone();
}
function moveBody(r) {
  if (isRigidBodyMove()) return shiftRootRigidly(r[0], r[1], r[2]);
  const a = legAnchors();
  if (a) movePelvisWithLegIK(rig, r, a, { clampMaxReach: true }); else rig.setRootPos(r[0], r[1], r[2]);
  applyPins();
}
/** Dời toàn bộ cơ thể theo trục Y để chân hoặc tay thấp nhất vừa chạm sàn (0 đổi góc bất kỳ chi nào). */
function groundWholeBody() {
  if (!rig || lowerLocked({ type: 'body' })) return;
  const contacts = checkFloorContacts(rig, 0);
  let bestId = null; let minY = Infinity;
  for (const [id] of FLOOR_IDS) {
    const y = contacts[id]?.minY;
    if (Number.isFinite(y) && y < minY) { minY = y; bestId = id; }
  }
  if (!bestId || !Number.isFinite(minY)) return;
  const rp = rig.getRootPos();
  shiftRootRigidly(rp[0], rp[1] - minY, rp[2]);
  if (S.weaponState.attach !== 'free') placeWeapon(S.weaponState, curClip().weapon);
  edited(); commitEdit(); syncGizmo(); refreshSliders(); updateFloor(true);
  const label = FLOOR_IDS.find(([id]) => id === bestId)?.[1] || bestId;
  toast(`Đã dời cả người để ${label} chạm sàn (${(minY * 100).toFixed(1)} cm → 0.0 cm)`);
}
/** Chiều Tay → Vũ khí: tay đang khóa vào vũ khí thì vũ khí bám theo tay (và tay kia kéo theo vũ khí). */
function followHandLock(sel) {
  const L = S.weaponLocks;
  if (!rig || !(L.R || L.L) || curClip().weapon === 'none') return;
  const nm = sel?.name || '';
  const side = nm.endsWith('.L') && L.L ? 'L' : L.R ? 'R' : 'L';
  const w = syncWeaponAndSecondaryHandFromDriver(rig, side, L);
  setWeaponFromWorld(w.position, w.quaternion);
  placeWeapon(S.weaponState, curClip().weapon);
}
eachTc((tc) => tc.addEventListener('dragging-changed', (e) => {
  for (const p of panes) p.orbit.enabled = !e.value && !(S.mode === 'play' && $('#ptCam').checked);
  S.dragging = e.value;
  footAnchors = null;
  if (e.value) {
    if (S.playing) togglePlay();
    dragStart = { pos: proxy.position.clone(), root: rig.getRootPos() };
    if (S.sel?.type === 'body' || S.sel?.type === 'spineIk') legAnchors();
  } else {
    S.lastDragEnd = performance.now();
    if (S.dirty) commitEdit();
    syncGizmo();
    refreshSliders();
  }
}));
eachTc((tc) => tc.addEventListener('objectChange', () => {
  const sel = S.sel;
  if (!sel || !rig) return;
  if (sel.type === 'bone') rig.setBoneWorldQuaternion(sel.name, proxy.quaternion);
  else if (sel.type === 'body') {
    if (S.gizmoMode === 'rotate') rig.setBoneWorldQuaternion('spine', proxy.quaternion);
    else {
      const d = proxy.position.clone().sub(dragStart.pos).applyQuaternion(rig.modelRoot.getWorldQuaternion(new Q()).invert());
      moveBody([dragStart.root[0] + d.x, dragStart.root[1] + d.y, dragStart.root[2] + d.z]);
    }
  } else if (sel.type === 'spineIk') {
    dragJointIK(rig, sel.name, proxy.position.clone(), legAnchors(), S.lockLower);
    applyPins();
  } else if (sel.type === 'weapon') {
    ensureFreeForLocks();
    setWeaponFromWorld(proxy.position, proxy.quaternion);
    weaponMoved();
  } else if (sel.type === 'ik') {
    solveIkHandle(sel.name);
  }
  if (sel.type !== 'weapon' && !(sel.type === 'body' && S.gizmoMode !== 'rotate' && isRigidBodyMove())) followHandLock(sel);
  edited();
  refreshSliders();
}));

function solveIkHandle(id) {
  const h = ikHandles[id];
  if ($('#chkNoFloorPen').checked) h.position.copy(clampTargetAboveFloor(rig, id, h.position, 0));
  solveTwoBoneIK(rig, id, h.position, { keepEndWorldQuat: true });
}
function applyPins() {
  applyPinnedLimbs(rig, S.pins);
}

// ---------------- thanh trượt ----------------
const sl = { pos: [], rot: [], weapon: [], vg: {}, vfx: null, arc: null, hand: null };
const rotBoneOf = (sel) => (sel.type === 'bone' || sel.type === 'spineIk' ? sel.name : sel.type === 'body' ? 'spine' : sel.type === 'ik' ? IK_CHAINS[sel.name].end : null);
const eulerOf = (rot) => new THREE.Euler().setFromQuaternion(new Q().fromArray(rot).normalize(), 'XYZ');
function buildSliders() {
  const end = () => { footAnchors = null; if (S.dirty) commitEdit(); };
  const onPos = () => {
    const sel = S.sel;
    const v = sl.pos.map((x) => +x.el.value);
    if (sel?.type === 'body') moveBody(v);
    else if (sel?.type === 'spineIk') { dragJointIK(rig, sel.name, new V3(v[0], v[1], v[2]), legAnchors(), S.lockLower); applyPins(); }
    else if (sel?.type === 'ik') { ikHandles[sel.name].position.set(v[0], v[1], v[2]); solveIkHandle(sel.name); }
    else if (sel?.type === 'weapon') { S.weaponState.pos = v; weaponMoved(); }
    else return;
    if (sel.type !== 'weapon' && !(sel.type === 'body' && isRigidBodyMove())) followHandLock(sel);
    edited();
    if (sel.type !== 'ik') syncGizmo();
  };
  const onRot = () => {
    const sel = S.sel;
    if (!sel) return;
    const v = sl.rot.map((x) => +x.el.value);
    if (sel.type === 'weapon') {
      S.weaponState.rot = qArr(new Q().setFromEuler(new THREE.Euler(D2R(v[0]), D2R(v[1]), D2R(v[2]), 'XYZ')));
      weaponMoved();
    } else { rig.setBoneEulerDeg(rotBoneOf(sel), v[0], v[1], v[2]); followHandLock(sel); }
    edited(); syncGizmo();
  };
  ['X', 'Y', 'Z'].forEach((a) => sl.pos.push(mkSlider($('#posSliders'), `Dời ${a}`, -1.5, 1.5, 0.005, onPos, end, 3)));
  sl.pos.forEach((x) => x.el.addEventListener('pointerdown', () => { footAnchors = null; if (S.sel?.type === 'body' || S.sel?.type === 'spineIk') legAnchors(); }));
  ['X', 'Y', 'Z'].forEach((a) => sl.rot.push(mkSlider($('#rotSliders'), `Xoay ${a}`, -180, 180, 1, onRot, end)));
  const ws = $('#weaponSliders');
  const upd = () => {
    S.weaponState.pos = sl.weapon.slice(0, 3).map((x) => +x.el.value);
    const r = sl.weapon.slice(3).map((x) => D2R(+x.el.value));
    S.weaponState.rot = qArr(new Q().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ')));
    weaponMoved(); edited(); syncGizmo();
  };
  ['X', 'Y', 'Z'].forEach((a) => sl.weapon.push(mkSlider(ws, `Vị trí ${a}`, -0.4, 0.4, 0.005, upd, end, 3)));
  ['X', 'Y', 'Z'].forEach((a) => sl.weapon.push(mkSlider(ws, `Xoay ${a}`, -180, 180, 1, upd, end)));
}
function refreshSliders() {
  if (!rig) return;
  const sel = S.sel;
  $('#objTitle').textContent = `Đối tượng: ${selName()}`;
  let pos = [0, 0, 0]; let range = [-1.5, 1.5]; let posOn = false; let note = 'Chạm nhân vật, ống xương hoặc khớp để chọn đối tượng.';
  let e = [0, 0, 0]; let lim = null; let rotOn = !!sel;
  if (sel?.type === 'body') {
    pos = rig.getRootPos(); posOn = true;
    note = isRigidBodyMove()
      ? 'Dời cả người: dịch toàn thân theo X/Y/Z mà KHÔNG đổi dáng bất kỳ tay/chân nào.'
      : 'Body / Hông: dời hông (chân tự chùng/thẳng theo IK), xoay thân.';
  }
  else if (sel?.type === 'ik') { pos = ikHandles[sel.name].position.toArray(); range = [-2.5, 2.5]; posOn = true; note = 'Đầu chi IK: dời đích tay/chân (giải IK trực tiếp); thanh xoay = cổ tay / cổ chân.'; }
  else if (sel?.type === 'spineIk') {
    pos = ikPoint(rig, sel.name).toArray(); range = [-2.5, 2.5]; posOn = true;
    note = /^spine[.]00[123]$/.test(sel.name) ? 'Dời cột sống: hông & chân tự chùng / thẳng theo (tắt ở "Chân tự chùng/thẳng theo hông").'
      : /^(forearm|shin)/.test(sel.name) ? 'Dời khuỷu / gối: bàn tay / bàn chân đứng yên.' : 'Dời đầu xương: các đốt phía trên tự xoay theo.';
  }
  else if (sel?.type === 'weapon') { pos = [...S.weaponState.pos]; const r = S.weaponState.attach === 'free' ? 1.5 : 0.5; range = [-r, r]; posOn = true; note = 'Vũ khí: dời / xoay; tay đang khóa sẽ đi theo.'; }
  else if (sel?.type === 'bone') {
    note = 'Khớp xoay FK — bấm "Dời IK" để kéo vị trí.';
  }
  if (sel?.type === 'weapon') { const ew = eulerOf(S.weaponState.rot); e = [R2D(ew.x), R2D(ew.y), R2D(ew.z)]; }
  else if (sel) { const bn = rotBoneOf(sel); e = rig.getBoneEulerDeg(bn); lim = rig.enforceLimits ? getBoneLimits(bn) : null; }
  $('#objNote').textContent = note;
  $('#posBox').hidden = !posOn;
  sl.pos.forEach((x, i) => { x.setRange(range[0], range[1]); x.set(pos[i]); x.setDisabled(!posOn, '—'); });
  ['x', 'y', 'z'].forEach((ax, i) => {
    const r = lim ? lim[ax] : [-180, 180];
    const locked = !!lim && r[0] === 0 && r[1] === 0;
    sl.rot[i].setRange(r[0], r[1]); sl.rot[i].set(e[i]); sl.rot[i].setDisabled(!rotOn || locked, rotOn ? 'Khóa' : '—');
  });
  const w = S.weaponState;
  const eu = eulerOf(w.rot);
  sl.weapon.slice(0, 3).forEach((x) => x.setRange(...(w.attach === 'free' ? [-2.5, 2.5] : [-0.4, 0.4]))); // 'free' = tọa độ nhân vật, để ±0,4 thì kéo thanh xoay làm vũ khí nhảy chỗ
  [...w.pos, R2D(eu.x), R2D(eu.y), R2D(eu.z)].forEach((v, i) => sl.weapon[i].set(v));
  const c = curClip();
  $$('#wpKind button').forEach((b) => b.classList.toggle('on', b.dataset.k === c?.weapon));
  $$('#wpAttach button').forEach((b) => b.classList.toggle('on', b.dataset.a === (S.weaponLocks.R ? 'hand.R' : S.weaponLocks.L ? 'hand.L' : w.attach)));
  const kf = c && getKeyframeAt(c, S.frame);
  $('#kfEase').disabled = !kf;
  if (kf) $('#kfEase').value = kf.easing;
  refreshHandUi();
}

// ---------------- sơ đồ thân người ----------------
function buildBodySvg() {
  const col = Object.fromEntries(EDITABLE_BONES.map((b) => [b.name, b.color]));
  const NS = 'http://www.w3.org/2000/svg';
  const shapes = [
    ['circle', 'spine.006', { cx: 100, cy: 28, r: 20 }], ['rect', 'spine.004', { x: 92, y: 47, width: 16, height: 14, rx: 3 }],
    ['rect', 'spine.003', { x: 68, y: 61, width: 64, height: 50, rx: 8 }], ['rect', 'spine.001', { x: 76, y: 111, width: 48, height: 34, rx: 4 }],
    ['rect', 'spine', { x: 72, y: 145, width: 56, height: 28, rx: 6 }],
    ['circle', 'shoulder.R', { cx: 60, cy: 70, r: 10 }], ['circle', 'shoulder.L', { cx: 140, cy: 70, r: 10 }],
    ['rect', 'upper_arm.R', { x: 38, y: 76, width: 20, height: 46, rx: 8 }], ['rect', 'upper_arm.L', { x: 142, y: 76, width: 20, height: 46, rx: 8 }],
    ['rect', 'forearm.R', { x: 34, y: 124, width: 18, height: 46, rx: 8 }], ['rect', 'forearm.L', { x: 148, y: 124, width: 18, height: 46, rx: 8 }],
    ['rect', 'hand.R', { x: 32, y: 172, width: 18, height: 22, rx: 7 }], ['rect', 'hand.L', { x: 150, y: 172, width: 18, height: 22, rx: 7 }],
    ['rect', 'thigh.R', { x: 72, y: 176, width: 26, height: 54, rx: 9 }], ['rect', 'thigh.L', { x: 102, y: 176, width: 26, height: 54, rx: 9 }],
    ['rect', 'shin.R', { x: 74, y: 232, width: 22, height: 42, rx: 8 }], ['rect', 'shin.L', { x: 104, y: 232, width: 22, height: 42, rx: 8 }],
    ['rect', 'foot.R', { x: 66, y: 276, width: 32, height: 12, rx: 5 }], ['rect', 'foot.L', { x: 102, y: 276, width: 32, height: 12, rx: 5 }],
  ];
  const svg = $('#bodySvg');
  const add = (tag, at, fill, data) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(at)) e.setAttribute(k, v);
    if (fill) e.setAttribute('fill', fill);
    for (const [k, v] of Object.entries(data || {})) e.setAttribute(k, v);
    svg.appendChild(e);
    return e;
  };
  // 1) kiếm (bên tay phải nhân vật = bên trái sơ đồ)
  const W = { 'data-svg-weapon': '1' };
  add('polygon', { points: '20,62 24,76 24,148 16,148 16,76' }, '#cbd5e1', W);
  add('rect', { x: 8, y: 148, width: 24, height: 5, rx: 2 }, '#f59e0b', W);
  add('rect', { x: 18, y: 153, width: 4, height: 26, rx: 1 }, '#92400e', W);
  add('circle', { cx: 20, cy: 183, r: 3.5 }, '#f59e0b', W);
  // 2) đoạn xương / bộ phận: bấm = Dời IK
  for (const [tag, bone, at] of shapes) add(tag, at, col[bone], { 'data-seg': bone });
  // 3) chấm khớp
  const dots = [
    ['spine.004', 100, 54], ['spine.003', 100, 86], ['spine.001', 100, 128], ['spine', 100, 159],
    ['shoulder.R', 60, 70], ['shoulder.L', 140, 70], ['upper_arm.R', 48, 84], ['upper_arm.L', 152, 84],
    ['forearm.R', 43, 124], ['forearm.L', 157, 124], ['hand.R', 41, 172], ['hand.L', 159, 172],
    ['thigh.R', 85, 180], ['thigh.L', 115, 180], ['shin.R', 85, 232], ['shin.L', 115, 232], ['foot.R', 82, 276], ['foot.L', 118, 276],
  ];
  for (const [b, cx, cy] of dots) add('circle', { cx, cy, r: 6.5, class: 'jdot' }, null, { 'data-joint': b });
  svg.addEventListener('click', (ev) => {
    const d = ev.target.dataset || {};
    if (d.joint) return S.svgJoint === 'fk' ? selectBone(d.joint) : selectJointIk(d.joint);
    if (d.svgWeapon) return $('#btnSelWeapon').click();
    if (d.seg) pickSeg(d.seg);
  });
  const sel = $('#boneSelect');
  sel.innerHTML = Object.entries(BONE_GROUPS).map(([g, l]) =>
    `<optgroup label="${l}">${EDITABLE_BONES.filter((b) => b.group === g).map((b) => `<option value="${b.name}">${b.label}</option>`).join('')}</optgroup>`).join('');
  sel.addEventListener('change', () => selectBone(sel.value));
  $$('#svgJointMode button').forEach((b) => b.addEventListener('click', () => {
    S.svgJoint = b.dataset.jm;
    $$('#svgJointMode button').forEach((x) => x.classList.toggle('on', x === b));
  }));
}

// ---------------- timeline ----------------
const specKeyOf = (c) => Object.keys(ATTACK_SPECS).find((k) => ATTACK_SPECS[k] === MOVE_FRAME_SPECS[c.name] || (c.moveId && ATTACK_SPECS[k].moveId === c.moveId)) || null;
function refreshTimeline() {
  const c = curClip();
  if (!c) return;
  const max = Math.max(0, c.totalFrames - 1);
  $('#inTotal').value = c.totalFrames;
  const lm = c.landmarks || {};
  $('#lmStartup').value = lm.startupEnd ?? ''; $('#lmAS').value = lm.activeStart ?? ''; $('#lmAE').value = lm.activeEnd ?? ''; $('#lmRec').value = lm.recoveryEnd ?? '';
  let sum = '';
  if (c.segments) sum = c.segments.map((s, i) => `Đòn ${i + 1}: f${s.start}–${s.end}, chạm f${s.activeEnd}`).join(' · ');
  else if (c.landmarks) {
    sum = `Vào thế: f0–${lm.activeStart - 1} (${lm.activeStart}f) · Đánh: f${lm.activeStart}–${lm.activeEnd} (${lm.activeEnd - lm.activeStart + 1}f, chạm ở f${lm.activeEnd}) · Thu thế: f${lm.activeEnd + 1}–${max} (${max - lm.activeEnd}f)`;
  }
  const spec = MOVE_FRAME_SPECS[specKeyOf(c)];
  if (spec) sum += `${sum ? ' | ' : ''}Quy định tài liệu: ${spec.totalFrames}f @ ${spec.fps}Hz`;
  $('#phaseSum').textContent = sum;
  const off = !!spec && (c.totalFrames !== spec.totalFrames || (c.fps || 24) !== spec.fps);
  $('#specBadge').hidden = !off;
  $('#tlRetime').hidden = !off;
  if (off) $('#specBadge').textContent = `⚠ ${c.totalFrames}f @ ${c.fps || 24}Hz ≠ chuẩn ${spec.totalFrames}f @ ${spec.fps}Hz`;
  buildStrip(c);
  updateCursor();
  refreshSliders();
  updateArcPreview();
}
let stripCur = null;
function buildStrip(c) {
  const kf = new Set(c.keyframes.map((k) => k.frame));
  let h = '';
  for (let f = 0; f < c.totalFrames; f++) {
    const ph = getAttackPhase(c, f);
    h += `<button class="fcell${ph ? ` ph-${ph}` : ''}" data-f="${f}">${f === S.markA ? '<em class="a">A</em>' : ''}${f === S.markB ? '<em class="b">B</em>' : ''}${midMarks().includes(f) ? '<em class="m">•</em>' : ''}<i>${f}</i>${kf.has(f) ? '<s></s>' : ''}</button>`;
  }
  $('#frameStrip').innerHTML = h;
  stripCur = null;
}
function setCellW(w) {
  S.cellW = Math.max(26, Math.min(52, w));
  $('#frameStrip').style.setProperty('--cw', `${S.cellW}px`);
  stripCur?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
function updateCursor() {
  const c = curClip();
  if (!c) return;
  $('#frameLbl').textContent = `Khung ${S.frame}/${c.totalFrames - 1}`;
  const ph = getAttackPhase(c, S.frame);
  $('#phaseLbl').textContent = ph ? PHASE_LBL[ph] : '';
  const cell = $('#frameStrip').children[S.frame] || null;
  if (cell !== stripCur) {
    stripCur?.classList.remove('cur');
    cell?.classList.add('cur');
    stripCur = cell;
    cell?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }
}
function gotoFrame(f) {
  if (S.dirty) commitEdit();
  const c = curClip();
  S.frameF = Math.min(c.totalFrames - 1, Math.max(0, Math.round(f)));
  S.frame = S.frameF;
  S.playing = false; syncPlayBtn();
  applyFrame();
}
function syncPlayBtn() {
  const ab = S.playing && S.playAB;
  $('#btnPlay').textContent = S.playing && !ab ? '⏸' : '▶';
  $('#btnPlayAB').textContent = ab ? '⏸ Phát A–B' : '▶ Phát A–B';
  $('#btnPlayAB').classList.toggle('on', !!ab);
}
/** Khung đầu, cuối của lần phát: cả clip, hoặc chỉ đoạn A–B. */
const playSpan = () => {
  const end = curClip().totalFrames - 1;
  return S.playAB ? [Math.min(S.markA, S.markB), Math.min(end, Math.max(S.markA, S.markB))] : [0, end];
};
/** ab = true: lặp riêng đoạn A–B để soi nhịp. Đang phát kiểu kia thì chuyển luôn sang kiểu này. */
function togglePlay(ab = S.playing && S.playAB) {
  if (S.dirty) commitEdit();
  S.playing = !S.playing || S.playAB !== ab;
  S.playAB = ab;
  const [lo, hi] = playSpan();
  if (S.playing && (S.frameF >= hi || S.frameF < lo)) S.frameF = lo;
  if (!S.playing) { S.frameF = Math.round(S.frameF); S.frame = S.frameF; applyFrame(); }
  syncPlayBtn();
}

// ---------------- tween A ↔ B (đường cung) ----------------
/** Các mốc giữa còn nằm trong khoảng A–B. */
const midMarks = () => S.marks.filter((f) => f > Math.min(S.markA, S.markB) && f < Math.max(S.markA, S.markB));
function syncMarkInputs() {
  $('#twMarks').value = [S.markA, ...midMarks(), S.markB].sort((a, b) => a - b).join('-');
  $('#twA').value = S.markA; $('#twB').value = S.markB;
  $('#twN').value = Math.max(0, Math.abs(S.markB - S.markA) - 1);
}
function setMark(which) {
  if (S.dirty) commitEdit();
  if (which === 'A') S.markA = S.frame; else S.markB = S.frame;
  syncMarkInputs(); refreshTimeline();
}
/** Easing của lần tween: tên có sẵn, hoặc hàm từ đồ thị nhịp khi đang chọn "Tự kéo". */
function tweenEase() {
  const v = $('#twEase').value;
  if (v !== 'custom') { S.pace = null; return v; }
  S.pace = S.pace || paceOf('linear');
  return paceEase(S.pace);
}
const arcOptions = (easing = tweenEase()) => ({
  count: S.pace ? Infinity : Math.max(0, Math.round(+$('#twN').value) || 0), easing, arcMode: $('#arcMode').value, // nhịp tự kéo cần đủ mọi khung giữa
  arcHeight: sl.arc ? +sl.arc.el.value : 0.35, arcDir: S.arcDir,
  affectRightArm: $('#arcR').checked, affectLeftArm: $('#arcL').checked, affectWeapon: $('#arcW').checked,
  weaponLocks: S.weaponLocks.R || S.weaponLocks.L ? S.weaponLocks : null, marks: midMarks(), keepStrike: $('#keepStrike').checked,
});
/** Số điểm đổi theo khoảng A–B, mà setFromPoints không đổi được cỡ của hình đã có: tạo hình mới. */
function setPoints(obj, pts) {
  obj.visible = pts.length > 1;
  if (!obj.visible) return;
  obj.geometry.dispose();
  obj.geometry = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new V3(...p)));
}
function hideArc() { arcLines.hand.visible = arcLines.tip.visible = arcHandle.visible = arcDots.visible = false; }
function updateArcPreview() {
  drawPace();
  const c = curClip();
  const lo = Math.min(S.markA, S.markB); const hi = Math.max(S.markA, S.markB);
  const onTweenTab = $('#tab-tween')?.classList.contains('on');
  if (!rig || !c || S.mode !== 'edit' || S.dirty || !onTweenTab || hi - lo < 1 || hi > c.totalFrames - 1) return hideArc();
  const steps = (hi - lo) * Math.max(1, Math.ceil(24 / (hi - lo)));
  const r = computeArcPreviewPoints(c, lo, hi, arcOptions(), rig, steps);
  const per = steps / (hi - lo);
  setPoints(arcDots, [r.hand, r.weaponTip].flatMap((l) => l.filter((_, i) => i % per === 0)));
  setPoints(arcLines.hand, r.hand);
  setPoints(arcLines.tip, r.weaponTip);
  arcMid.fromArray(r.mid);
  arcHandle.position.fromArray(r.handle);
  arcHandle.visible = true;
}
/** Kéo chấm vàng tới điểm world p: đổi hướng + độ cong của cung. */
function dragArcTo(p) {
  const v = p.clone().sub(arcMid).applyQuaternion(rig.modelRoot.getWorldQuaternion(new Q()).invert());
  const len = v.length();
  if (len > 1e-3) S.arcDir = v.divideScalar(len).toArray();
  $('#arcMode').value = 'free';
  sl.arc.set(len);
  updateArcPreview();
}
const REST_ARM_RE = /^(?:shoulder|upper_arm|forearm|hand|fingers|thumb|index|middle|ring|pinky)[.](?:\d+[.])?([RL])/;
/** Bỏ chọn "Các khớp còn lại": khung giữa giữ nguyên dáng A cho mọi xương ngoài tay/vai đang tween. */
function holdRestAtA(c, lo, hi) {
  const pA = sampleClipPose(c, lo);
  const on = { R: $('#arcR').checked, L: $('#arcL').checked };
  const moves = (n) => { const m = REST_ARM_RE.exec(n); return !!m && on[m[1]]; };
  for (const k of c.keyframes) {
    if (k.frame <= lo || k.frame >= hi) continue;
    k.rootPos = [...pA.rootPos];
    for (const n of new Set([...Object.keys(k.bones), ...Object.keys(pA.bones)])) {
      if (moves(n)) continue;
      if (pA.bones[n]) k.bones[n] = [...pA.bones[n]]; else delete k.bones[n];
    }
  }
}
function doTween() {
  const c = ownClip();
  if (S.dirty) {
    upsertKeyframe(c, poseToStore(c), S.frame);
    S.dirty = false;
  }
  const lo = Math.min(S.markA, S.markB); const hi = Math.max(S.markA, S.markB);
  if (hi - lo < 2 || hi > c.totalFrames - 1 || lo < 0) return toast('Mốc A, B phải cách nhau ≥ 2 và nằm trong clip', true);
  const before = S.lockLower ? structuredClone(c) : null;
  const strike = strikeKeys(c, lo, hi, arcOptions(), rig).map((k) => k.frame);
  generateArcTweenFrames(c, lo, hi, arcOptions(), rig);
  if (!$('#arcRest').checked) holdRestAtA(c, lo, hi);
  // shortcut: thân dưới chỉ giữ đúng tại các khung trung gian được tạo; ít khung hơn mặc định thì chân giữa hai khung là nội suy
  if (before) for (const k of c.keyframes) if (k.frame > lo && k.frame < hi) Object.assign(k, rig.mergeLower(k, sampleClipPose(before, k.frame)));
  refreshTimeline(); pushHistory(); applyFrame(); toast(`Đã Tween qua mốc ${[lo, ...midMarks(), hi].join('-')} (1 bước Undo)${strike.length ? `. Giữ dáng chém cũ ở khung ${strike.join(', ')}: không muốn thì Undo, bỏ chọn "Giữ cú chém" rồi tween lại` : ''}`);
}
/** Giữ mọi dáng đang có giữa A và B, chỉ đổi đoạn nào nhanh / chậm theo đồ thị nhịp. */
function doRepace() {
  if (S.dirty) commitEdit();
  const c = ownClip();
  const lo = Math.min(S.markA, S.markB); const hi = Math.max(S.markA, S.markB);
  if (hi - lo < 2 || hi > c.totalFrames - 1 || lo < 0) return toast('Mốc A, B phải cách nhau ≥ 2 và nằm trong clip', true);
  const before = S.lockLower ? structuredClone(c) : null;
  repaceFrames(c, lo, hi, tweenEase());
  if (before) for (const k of c.keyframes) if (k.frame > lo && k.frame < hi) Object.assign(k, rig.mergeLower(k, sampleClipPose(before, k.frame)));
  refreshTimeline(); pushHistory(); applyFrame(); toast(`Đã đổi nhịp f${lo} ↔ f${hi}, đường đi giữ nguyên (1 bước Undo)`);
}
// Đồ thị nhịp: ngang = thời gian A → B, cao = nhanh. Hàng vạch dưới = chỗ nhân vật ở từng khung (vạch thưa = nhanh).
const PACE = { x0: 12, x1: 288, y0: 104, h: 92, max: 3 };
const paceX = (t) => PACE.x0 + t * (PACE.x1 - PACE.x0);
const paceY = (v) => PACE.y0 - (Math.min(PACE.max, v) / PACE.max) * PACE.h;
function drawPace() {
  const svg = $('#paceSvg');
  if (!svg) return;
  const lo = Math.min(S.markA, S.markB); const hi = Math.max(S.markA, S.markB);
  const e = tweenEase();
  const pts = S.pace || paceOf(e);
  const curve = S.pace || paceOf(e, 41);
  const line = curve.map((v, i) => `${paceX(i / (curve.length - 1)).toFixed(1)},${paceY(v).toFixed(1)}`).join(' ');
  const n = Math.max(1, hi - lo);
  const at = typeof e === 'function' ? e : EASINGS[e];
  const ticks = Array.from({ length: n + 1 }, (_, i) => `<line x1="${paceX(at(i / n)).toFixed(1)}" x2="${paceX(at(i / n)).toFixed(1)}" y1="112" y2="124" class="tick"/>`).join('');
  svg.innerHTML = `<line x1="${PACE.x0}" x2="${PACE.x1}" y1="${paceY(1)}" y2="${paceY(1)}" class="avg"/><polygon points="${PACE.x0},${PACE.y0} ${line} ${PACE.x1},${PACE.y0}" class="area"/><polyline points="${line}" class="curve"/>${ticks}
    <text x="${PACE.x0 + 14}" y="12">Nhanh ↑</text><text x="${PACE.x0 + 14}" y="${PACE.y0 - 3}">Chậm ↓</text><text x="${PACE.x0}" y="137">A · khung ${lo}</text><text x="${PACE.x1}" y="137" text-anchor="end">B · khung ${hi}</text>
    ${pts.map((v, i) => `<circle cx="${paceX(i / (pts.length - 1))}" cy="${paceY(v)}" r="7"/>`).join('')}`;
}
function buildPaceUi() {
  const svg = $('#paceSvg');
  let drag = -1;
  const pos = (e) => { const r = svg.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 300, ((e.clientY - r.top) / r.height) * 140]; };
  const move = (e) => {
    S.pace[drag] = Math.min(PACE.max, Math.max(0.05, ((PACE.y0 - pos(e)[1]) / PACE.h) * PACE.max));
    updateArcPreview();
  };
  svg.addEventListener('pointerdown', (e) => {
    S.pace = S.pace || paceOf($('#twEase').value).map((v) => Math.min(PACE.max, Math.max(0.05, v)));
    $('#twEase').value = 'custom';
    const t = (pos(e)[0] - PACE.x0) / (PACE.x1 - PACE.x0);
    e.preventDefault();
    drag = Math.min(S.pace.length - 1, Math.max(0, Math.round(t * (S.pace.length - 1)))); // chạm cột nào thì kéo chấm cột đó
    svg.setPointerCapture(e.pointerId);
    move(e);
  });
  svg.addEventListener('pointermove', (e) => { if (drag >= 0) move(e); });
  for (const ev of ['pointerup', 'pointercancel']) svg.addEventListener(ev, () => { drag = -1; });
  $('#twEase').insertAdjacentHTML('beforeend', '<option value="custom">Tự kéo (đồ thị nhịp)</option>');
  $('#btnRepace').onclick = doRepace;
}
function retimeTo(name) {
  const spec = MOVE_FRAME_SPECS[name];
  if (!spec) return toast('Chọn đòn chuẩn trước', true);
  if (S.dirty) commitEdit();
  const c = ownClip();
  const out = retimeClipToSpec(c, spec, sampleClipPose);
  S.userDoc.clips[S.userDoc.clips.indexOf(c)] = out;
  S.frameF = Math.min(S.frameF, out.totalFrames - 1); S.frame = Math.round(S.frameF);
  S.markA = 0; S.markB = out.totalFrames - 1; syncMarkInputs();
  refreshTimeline(); pushHistory(); applyFrame();
  toast(`Đã khớp ${spec.label}: ${out.totalFrames}f @ ${spec.fps}Hz`);
}

// ---------------- video ghost ----------------
const vid = $('#ghostVideo');
let vidName = '';
const localVideoUrls = {};
const vgNum = (id, d) => { const e = $(id); const x = +e.value; return e.value !== '' && Number.isFinite(x) ? x : d; };
function setVideo(name) {
  if (!name || name === vidName) return;
  vidName = name;
  vid.src = localVideoUrls[name] || `/video/${encodeURIComponent(name)}`;
  vid.load();
}
function videoStyle() {
  const v = (id) => +$(id).value;
  vid.style.opacity = (v('#vgOpacity') || 0) / 100;
  const k = v('#vgScale') || 1;
  const sx = k * ((v('#vgW') || 100) / 100) * ($('#vgFlipX').checked ? -1 : 1);
  const sy = k * ((v('#vgH') || 100) / 100);
  vid.style.transform = `translate(${v('#vgDx')}%, ${v('#vgDy')}%) scale(${sx}, ${sy})`;
}
function syncVideo(clip, f) {
  const on = S.ghostOn && S.mode === 'edit';
  vid.style.display = on ? 'block' : 'none';
  if (!on) return;
  const fps = vgNum('#vgFps', 24) || 24; const a = vgNum('#vgStart', 0); const b = vgNum('#vgEnd', 0);
  const vf = $('#vgStretch').checked && b > a
    ? a + (f / Math.max(1, clip.totalFrames - 1)) * (b - a)
    : a + (clip.videoFrameOffset || 0) + f * vgNum('#vgRate', 1);
  const t = Math.max(0, Math.min(vid.duration || 1e9, vf / fps));
  $('#vgInfo').textContent = `Video: khung ${vf.toFixed(1)} / ${b} (${t.toFixed(2)}s)`;
  if (!vid.readyState || vid.seeking) return;
  if (Math.abs(vid.currentTime - t) > 0.0005) vid.currentTime = t;
}

// ---------------- chọn bằng chạm ----------------
let down = null;
// Chấm kéo cung: bắt ở pha capture để OrbitControls / gizmo không nhận cùng cú chạm; kéo trên mặt phẳng song song màn hình
let arcDrag = null;
function aimRay(e, pane) {
  const r = pane.el.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), pane.camera);
}
function bindPane(pane) {
const { el: canvas, camera, tc } = pane; // khung nhìn này
for (const b of $$('[data-view]', canvas)) { b.addEventListener('pointerdown', (e) => e.stopPropagation()); b.onclick = () => setView(pane, b.dataset.view); }
const lock = $('.camlock', canvas);
lock.addEventListener('pointerdown', (e) => e.stopPropagation());
lock.onclick = () => {
  const on = lock.classList.toggle('on');
  pane.orbit.enableRotate = !on;
  lock.textContent = on ? '🔒 Đã khóa hướng' : '🔓 Khóa hướng';
};
canvas.addEventListener('pointerdown', (e) => {
  if (!arcHandle.visible || arcDrag || e.target.closest('button')) return;
  const r = canvas.getBoundingClientRect();
  const p = arcHandle.position.clone().project(camera);
  if (Math.hypot(r.left + ((p.x + 1) / 2) * r.width - e.clientX, r.top + ((1 - p.y) / 2) * r.height - e.clientY) > (e.pointerType === 'mouse' ? 16 : 30)) return;
  e.stopImmediatePropagation();
  if (S.playing) togglePlay();
  canvas.setPointerCapture(e.pointerId);
  arcDrag = { id: e.pointerId, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new V3()), arcHandle.position) };
}, true);
canvas.addEventListener('pointermove', (e) => {
  if (arcDrag?.id !== e.pointerId) return;
  e.stopImmediatePropagation();
  aimRay(e, pane);
  const hit = raycaster.ray.intersectPlane(arcDrag.plane, new V3());
  if (hit) dragArcTo(hit);
}, true);
for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, (e) => {
  if (arcDrag?.id !== e.pointerId) return;
  e.stopImmediatePropagation();
  arcDrag = null;
}, true);
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!down || S.mode !== 'edit') return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const quick = performance.now() - down.t < 400;
  down = null;
  if (moved > 6 || !quick || tc.axis || S.dragging || performance.now() - S.lastDragEnd < 200) return;
  aimRay(e, pane);
  if (e.altKey || S.xray) { // xuyên lớp: chỉ dò hình cầu khớp, bỏ qua lưới / vũ khí / ống xương
    const j = overlay?.pickJoint(raycaster);
    if (j) selectBone(j);
    return;
  }
  const hs = raycaster.intersectObjects(Object.values(ikHandles).filter((h) => h.visible), false)[0];
  if (hs) return select({ type: 'ik', name: hs.object.userData.ik });
  const j = overlay?.pickJoint(raycaster);
  if (j) return selectBone(j);
  const sg = overlay?.pickSegment(raycaster);
  if (sg) return pickLimb(sg);
  const wk = curClip()?.weapon;
  if (weapons[wk] && raycaster.intersectObject(weapons[wk], true).length) return select({ type: 'weapon' });
  const b = pickBoneFromMesh(raycaster, S.model, rig);
  if (b) {
    if (FINGER_RE.test(b) && ($('#chkFingers').checked || $('#tab-hand').classList.contains('on'))) return selectBone(b);
    return pickLimb(handOf(b));
  }
  select(null);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------------- vẽ chi: kéo một nét từ khớp, xương xoay về hướng nét ----------------
const drawLine = mkArcLine(0x39ff14);
let draw = null;
/** Khớp gần điểm chạm: ưu tiên khớp đang chọn; nhiều khớp chồng nhau thì lấy khớp gần camera. */
function jointNear(e, pane, tol) {
  const r = pane.el.getBoundingClientRect();
  const near = EDITABLE_BONES.filter((b) => rig.bones[b.name] && (b.group !== 'finger' && !FINGER_RE.test(b.name) || $('#chkFingers').checked)).map((b) => {
    const w = rig.getBoneWorldPosition(b.name);
    const p = w.clone().project(pane.camera);
    return { bn: b.name, d: Math.hypot(r.left + ((p.x + 1) / 2) * r.width - e.clientX, r.top + ((1 - p.y) / 2) * r.height - e.clientY), z: w.distanceTo(pane.camera.position) };
  }).filter((x) => x.d <= tol).sort((a, b) => a.d - b.d);
  const cur = S.sel?.type === 'bone' && near.find((x) => x.bn === S.sel.name);
  const hit = cur || near.filter((x) => x.d <= near[0].d + 10).sort((a, b) => a.z - b.z)[0];
  if (!hit) return null;
  if (hit.d > 14 && pane.tc.object) { // vòng xoay của gizmo đi ngang qua khớp khác: chạm vào vòng thì để gizmo nhận
    pane.tc.pointerHover({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, button: 0 });
    if (pane.tc.axis && pane.tc.axis !== 'XYZE') return null;
  }
  return hit.bn;
}
function setDraw(on) {
  S.draw = on;
  $('#btnDraw').classList.toggle('on', on);
  if (on) { if (S.touchMode === 'ik') setTouchMode('fk'); toast('Vẽ chi: đặt bút lên khớp, kéo theo hướng xương. Kéo từ vai / háng dài gấp rưỡi bắp = cả tay / chân.'); }
}
function bindDraw(pane) {
  const { el, camera: cam } = pane;
  el.addEventListener('pointerdown', (e) => {
    if (!S.draw || S.mode !== 'edit' || draw || e.button !== 0 || e.target.closest('button')) return;
    const bn = jointNear(e, pane, e.pointerType === 'mouse' ? 24 : 36);
    if (!bn) return;
    e.stopImmediatePropagation();
    if (lowerLocked({ type: 'bone', name: bn })) return;
    if (S.playing) togglePlay();
    if (S.dirty) commitEdit();
    el.setPointerCapture(e.pointerId);
    const J = rig.getBoneWorldPosition(bn);
    const view = J.clone().sub(cam.position).normalize();
    draw = { id: e.pointerId, bn, J, view, x: e.clientX, y: e.clientY, moved: false, off: 0, pose: rig.extractPose(S.weaponState),
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(cam.getWorldDirection(new V3()), J) };
  }, true);
  el.addEventListener('pointermove', (e) => {
    if (draw?.id !== e.pointerId) return;
    e.stopImmediatePropagation();
    if (!draw.moved && Math.hypot(e.clientX - draw.x, e.clientY - draw.y) < 8) return;
    draw.moved = true;
    aimRay(e, pane);
    const hit = raycaster.ray.intersectPlane(draw.plane, new V3());
    if (!hit) return;
    rig.applyPose(draw.pose); // luôn tính lại từ dáng lúc đặt bút
    S.weaponState = structuredClone(draw.pose.weapon);
    draw.off = drawBone(rig, draw.bn, hit.clone().sub(draw.J), draw.view);
    if (draw.bn === 'spine') applyPins();
    placeWeapon(S.weaponState, curClip().weapon);
    followHandLock({ name: draw.bn });
    setPoints(drawLine, [draw.J, hit]); drawLine.visible = true;
    edited();
  }, true);
  for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, (e) => {
    if (draw?.id !== e.pointerId) return;
    e.stopImmediatePropagation();
    const { bn, off } = draw;
    draw = null; drawLine.visible = false;
    S.lastDragEnd = performance.now();
    if (ev === 'pointercancel') { S.dirty = false; applyFrame(); return; }
    if (S.dirty) commitEdit();
    selectBone(bn);
    if (off > 10) toast(`Khớp chạm giới hạn giải phẫu, còn lệch nét vẽ ${off.toFixed(0)}°`);
  }, true);
}
panes.forEach(bindDraw);
panes.forEach(bindPane);

// ---------------- vòng xoay quanh trục xương (như vòng FK của rig Rain, Blender Studio) ----------------
// Kéo vòng = vặn xương quanh trục dọc của nó; góc vẫn kẹp theo BONE_LIMITS khi bật "Giới hạn giải phẫu".
const RING_BONES = [ // xương, phần dọc xương đặt vòng, bán kính (m); vòng ở cẳng tay dưới = lật / úp bàn tay
  ['spine', 0.2, 0.17], ['spine.001', 0.5, 0.15], ['spine.003', 0.5, 0.16], ['spine.004', 0.5, 0.065], ['spine.006', 0.35, 0.12],
  ...['L', 'R'].flatMap((s) => [[`upper_arm.${s}`, 0.3, 0.06], [`forearm.${s}.001`, 0.85, 0.05], [`thigh.${s}`, 0.3, 0.095], [`foot.${s}`, 0.35, 0.06]]),
];
const rings = new THREE.Group();
rings.visible = false;
scene.add(rings);
const ringHits = [];
let ringsRig = null;
let ringDrag = null;
function buildRings() {
  rings.clear(); ringHits.length = 0; ringsRig = rig;
  for (const [bn, at, r] of RING_BONES) {
    if (!rig.bones[bn]) continue;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.004, 6, 48).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffd34d, depthTest: false, transparent: true, opacity: 0.85 }));
    ring.renderOrder = 999;
    const hit = new THREE.Mesh(new THREE.TorusGeometry(r, 0.02, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData.bone = bn;
    ring.add(hit); ringHits.push(hit);
    const kid = rig.bones[bn].children.find((c) => c.isBone);
    Object.assign(ring.userData, { bone: bn, at, len: kid ? kid.position.length() : 0 });
    rings.add(ring);
  }
}
// Vòng vuông góc thân vũ khí: kéo = lật vũ khí (ngửa / úp), cẳng tay + bắp tay xoay theo
const weaponRing = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.005, 6, 48).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x22d3ee, depthTest: false, transparent: true, opacity: 0.95 }));
weaponRing.renderOrder = 1000; weaponRing.visible = false; scene.add(weaponRing);
const weaponRingHit = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.025, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false }));
weaponRingHit.userData.bone = '@weapon';
weaponRing.add(weaponRingHit);
function updateWeaponRing() {
  const w = weapons[curClip()?.weapon];
  weaponRing.visible = !!(w && rig && S.mode === 'edit' && !S.playing && (S.rings || S.sel?.type === 'weapon'));
  if (!weaponRing.visible) return;
  weaponRing.quaternion.copy(w.quaternion);
  weaponRing.position.set(0, 0.32, 0).applyQuaternion(w.quaternion).add(w.position);
}
/** Lật vũ khí thêm d (rad) kể từ lúc bắt đầu kéo; quá tầm tay thì dừng ở góc cuối còn với tới. */
function rollWeapon(d) {
  const side = S.weaponLocks.R ? 'R' : S.weaponLocks.L ? 'L' : null;
  const g = ringDrag;
  const kind = curClip().weapon;
  if (!side) { // tay không khóa vào vũ khí: chỉ xoay vũ khí
    const t = rig.computeWeaponWorldTransform(S.weaponState);
    setWeaponFromWorld(t.position, t.quaternion.multiply(new Q().setFromAxisAngle(new V3(0, 1, 0), d)));
  } else {
    if (!g.start) { const t = rig.computeWeaponWorldTransform(S.weaponState); g.start = { pose: rig.extractPose(S.weaponState), W: t, angle: 0, deg: 0 }; }
    const { pose, W } = g.start;
    const tryAngle = (a) => { rig.applyPose(pose); return rollWeaponWithArm(rig, side, W, S.weaponLocks[side], a, g.start.deg); };
    const want = g.start.angle + d;
    const r = tryAngle(want);
    if (r.ok) { g.start.angle = want; g.start.deg = r.deg; g.blocked = false; } else {
      tryAngle(g.start.angle);
      if (!g.blocked) toast('Hết tầm lật của tay ở dáng này');
      g.blocked = true;
    }
    S.weaponState = structuredClone(pose.weapon);
    followHandLock({ name: `hand.${side}` });
  }
  placeWeapon(S.weaponState, kind);
  edited(); syncGizmo(); refreshSliders();
}
function updateRings() {
  updateWeaponRing();
  rings.visible = !!(S.rings && rig && S.mode === 'edit');
  if (!rings.visible) return;
  if (ringsRig !== rig) buildRings();
  for (const ring of rings.children) {
    const { bone, at } = ring.userData;
    const b = rig.bones[bone];
    const kid = b.children.find((c) => c.isBone);
    const p = rig.getBoneWorldPosition(bone);
    const end = kid ? kid.getWorldPosition(new V3()) : p.clone().add(new V3(0, 0.2, 0).applyQuaternion(rig.getBoneWorldQuaternion(bone)));
    ring.position.copy(p).lerp(end, at);
    ring.quaternion.copy(rig.getBoneWorldQuaternion(bone));
    ring.material.color.set(S.sel?.type === 'bone' && S.sel.name === bone ? 0xff5a36 : 0xffd34d);
  }
}
function twistBone(bn, d) {
  rig.setBoneDeltaQuat(bn, rig.getBoneDeltaQuat(bn).multiply(new Q().setFromAxisAngle(new V3(0, 1, 0), d)));
  if (bn === 'spine') applyPins();
  followHandLock({ name: bn });
  edited(); syncGizmo(); refreshSliders();
}
function bindRings(pane) {
  const { el: canvas, camera } = pane;
  const ang = (e) => Math.atan2(-(e.clientY - ringDrag.cy), e.clientX - ringDrag.cx);
  canvas.addEventListener('pointerdown', (e) => {
    if ((!rings.visible && !weaponRing.visible) || ringDrag || arcDrag || e.target.closest('button')) return;
    aimRay(e, pane);
    const bn = raycaster.intersectObjects([...(rings.visible ? ringHits : []), ...(weaponRing.visible ? [weaponRingHit] : [])], false)[0]?.object.userData.bone;
    if (!bn) return;
    e.stopImmediatePropagation();
    const wp = bn === '@weapon';
    if (!wp && lowerLocked({ type: 'bone', name: bn })) return;
    if (S.playing) togglePlay();
    canvas.setPointerCapture(e.pointerId);
    if (wp) select({ type: 'weapon' }); else selectBone(bn);
    const ring = wp ? weaponRing : rings.children.find((x) => x.userData.bone === bn);
    const r = canvas.getBoundingClientRect(); const c = ring.position.clone().project(camera);
    const axis = new V3(0, 1, 0).applyQuaternion(ring.quaternion);
    const dot = axis.dot(ring.position.clone().sub(camera.position).normalize());
    // nhìn vòng từ cạnh thì vẽ vòng không ra hướng: kéo ngang để vặn
    ringDrag = { id: e.pointerId, bn, cx: r.left + ((c.x + 1) / 2) * r.width, cy: r.top + ((1 - c.y) / 2) * r.height, sgn: -Math.sign(dot) || 1, edge: Math.abs(dot) < 0.3, x: e.clientX };
    ringDrag.a = ang(e);
  }, true);
  canvas.addEventListener('pointermove', (e) => {
    if (ringDrag?.id !== e.pointerId) return;
    e.stopImmediatePropagation();
    let d;
    if (ringDrag.edge) { d = (e.clientX - ringDrag.x) * 0.012; ringDrag.x = e.clientX; }
    else { const a = ang(e); d = Math.atan2(Math.sin(a - ringDrag.a), Math.cos(a - ringDrag.a)) * ringDrag.sgn; ringDrag.a = a; }
    if (d) { if (ringDrag.bn === '@weapon') rollWeapon(d); else twistBone(ringDrag.bn, d); }
  }, true);
  for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, (e) => {
    if (ringDrag?.id !== e.pointerId) return;
    e.stopImmediatePropagation();
    ringDrag = null;
    S.lastDragEnd = performance.now();
    if (S.dirty) commitEdit();
  }, true);
}
panes.forEach(bindRings);
const weightTool = createWeightTool({
  scene, panes, toast, isTabOn: () => $('#tab-weight').classList.contains('on'),
  pickJoint: (rc) => overlay?.pickJoint(rc), restoreMaterial: () => { if (S.model) mats.apply(S.model, S.matMode); },
});

// ---------------- nạp mô hình / dữ liệu ----------------
const gltfLoader = new GLTFLoader();
function setupModel(gltf, name = 'anime_hero.glb') {
  weightTool.setOn(false);
  if (S.model) scene.remove(S.model);
  if (overlay) { scene.remove(overlay.lines); scene.remove(overlay.segGroup); }
  onion?.dispose(scene);
  eachTc((tc) => tc.detach());
  const model = gltf.scene;
  model.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  scene.add(model);
  S.model = model;
  // Dựng rig + ghost ngay khi còn dáng rest (NguoiRigController coi dáng lúc nạp là rest)
  rig = new NguoiRigController(model, S.meta);
  rig.enforceLimits = $('#chkLimits').checked;
  onion = new OnionSkinManager(scene, model, S.meta);
  onion.setEnabled(S.onion !== 'off');
  overlay = new SkeletonOverlay(rig, scene);
  syncBones();
  overlay.setShowFingers($('#chkFingers').checked);
  mats.apply(model, S.matMode);
  if (S.xray) applyXray();
  if (!mats.hasGlowMask(model)) toast('GLB không có thuộc tính color_1 — chế độ Silhouette sẽ dùng 16 màu', true);
  pt = new PlaytestController({
    rig, charRoot: model, getClip: findClip,
    onHud: updateHud,
  });
  weightTool.setModel(model, gltf.parser?.json, name);
  pt.onWeapon = (k) => $$('#wpBtns button').forEach((b) => b.classList.toggle('on', b.dataset.w === k));
}

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function init() {
  buildBodySvg(); buildSliders(); buildVgSliders(); buildVfx(); buildHand(); buildArcUi(); buildFloorUi(); setCellW(S.cellW);
  fillSelect($('#kfEase'), EASING_OPTIONS.map((o) => [o.id, o.label]));
  for (const id of ['#twEase', '#brEase']) { fillSelect($(id), EASING_OPTIONS.map((o) => [o.id, id === '#twEase' && o.id === 'linear' ? 'Tự động: liền mạch qua các mốc (nên dùng)' : o.label])); $(id).value = id === '#twEase' ? 'linear' : 'easeInOut'; }
  buildPaceUi(); setSplit(S.split);
  S.userDoc = { version: 1, fps: 24, rig: 'Nguoi_rig', clips: [] };
  S.baseDoc = { version: 1, fps: 30, rig: 'Nguoi_rig', clips: [] };
  try {
    const [meta, base, gltf] = await Promise.all([
      fetchJson('assets/nguoi_rig_meta.json'), fetchJson('assets/nguoi_base_clips.json'), gltfLoader.loadAsync('assets/anime_hero.glb').catch((err) => {
        console.warn('anime_hero.glb lỗi, dùng nguoi_16color.glb', err);
        return gltfLoader.loadAsync('assets/nguoi_16color.glb');
      }),
    ]);
    S.meta = meta;
    S.baseDoc = prepareDoc(base);
    S.originals = {};
    for (const c of S.baseDoc.clips) S.originals[c.name] = structuredClone(c);
    setupModel(gltf);
  } catch (e) {
    toast(`Không nạp được tài nguyên: ${e.message}. Chạy bằng serve.py (không mở trực tiếp tệp).`, true);
    console.error(e);
    return;
  }
  try {
    S.draftDoc = prepareDoc(await fetchJson('/api/clips/sword_3hits_draft.json'));
    for (const c of S.draftDoc.clips) S.originals[c.name] = structuredClone(c);
  } catch { S.draftDoc = null; }
  let loadedFinal = false;
  try {
    const fin = prepareDoc(await fetchJson('/api/clips/sword_3hits_final.json'));
    if (fin.clips.length) {
      S.userDoc = fin;
      if (S.draftDoc) {
        const have = new Set(S.userDoc.clips.map((c) => c.name));
        for (const c of S.draftDoc.clips) if (!have.has(c.name)) S.userDoc.clips.push(structuredClone(c));
      }
      loadedFinal = true;
    }
  } catch { /* chưa có bản final, dùng draft */ }
  if (!loadedFinal) {
    if (S.draftDoc) S.userDoc = structuredClone(S.draftDoc);
    else toast('Chưa nạp được tệp clip mẫu — dùng "📂 Mở" để chọn tệp.', true);
  }
  try {
    const models = (await fetchJson('/api/models')).models || [];
    const labelOf = (m) => m.name === 'anime_hero.glb' ? 'Anime Hero Hi3DGen 21k — Mặc định (70 xương)'
      : m.name === 'anime_hero_m1_hi3dgen.glb' ? 'Cách 1: Hi3DGen 21k (70 xương)'
      : m.name === 'anime_hero_m1_slim.glb' ? 'Cách 1 thon đầu + tay (70 xương)'
      : m.name === 'anime_hero_m3_hybrid.glb' ? 'Cách 3: Lai All-Quad (70 xương)'
      : m.name === 'nguoi_16color.glb' ? 'Người gốc (40 xương)' : m.name;
    fillSelect($('#modelSel'), models.length ? models.map((m) => [m.url, `${labelOf(m)} — ${m.name}`]) : [['assets/anime_hero.glb', 'Anime Hero Hi3DGen 21k (70 xương)']]);
    $('#modelSel').value = 'assets/anime_hero.glb';
  } catch {
    fillSelect($('#modelSel'), [['assets/anime_hero.glb', 'Anime Hero CC0 (70 xương)'], ['assets/nguoi_16color.glb', 'Người gốc (40 xương)']]);
  }
  $('#modelSel').onchange = async (e) => {
    const url = e.target.value;
    if (!url) return;
    try {
      const gltf = await gltfLoader.loadAsync(`${url}?t=${Date.now()}`);
      setupModel(gltf, url.split('/').pop()); select(null); applyFrame();
      toast(`Đã đổi nhân vật: ${url.split('/').pop()} (${rig.boneNames.length} xương)`);
    } catch (err) { toast(`Không nạp được ${url}: ${err.message}`, true); }
  };
  try { S.videos = (await fetchJson('/api/videos')).videos; } catch { S.videos = []; }
  fillSelect($('#vgSel'), S.videos.length ? S.videos.map((v) => [v.name, v.name]) : [['', '(không có video)']]);
  addAttackTemplates();
  if (idlePose('kiem')) { rig.modelRoot.updateWorldMatrix(true, true); headFront = rig.getBoneWorldQuaternion('spine.006'); }
  setOnion(S.onion);
  S.clipName = findClip('f_kiem_1')?.name || S.userDoc.clips[0]?.name || S.baseDoc.clips[0]?.name;
  selectClip(S.clipName);
  pushHistory();
  const narrow = matchMedia('(max-width: 899px)').matches;
  document.body.classList.toggle('panel-closed', narrow);
  if (matchMedia('(pointer: coarse)').matches || narrow) { $('#ptTouch').checked = true; document.body.classList.add('touch-on'); }
  resize();
  const hash = location.hash; // liên kết nhanh: #sil, #play, #panel
  if (hash.includes('sil')) { setMatMode('silhouette'); S.vfxSys = 'hoa'; $('#vfxSys').value = 'hoa'; mats.setVfx('hoa', 5); }
  if (hash.includes('panel')) document.body.classList.remove('panel-closed');
  if (hash.includes('play')) $('#modePlay').click();
  requestAnimationFrame(loop);
}

// ---------------- chế độ hiển thị ----------------
function buildVfx() {
  fillSelect($('#vfxSys'), VFX_SYSTEMS.map((s) => [s.id, s.label]));
  const upd = () => { mats.setVfx(S.vfxSys, S.vfxLevel); trail.setColorHex(rgbHex(VFX_SYSTEMS.find((x) => x.id === S.vfxSys).b)); };
  $('#vfxSys').addEventListener('change', (e) => { S.vfxSys = e.target.value; upd(); });
  sl.vfx = mkSlider($('#vfxSliders'), 'Cấp 1–7', 1, 7, 1, (v) => { S.vfxLevel = v; upd(); });
  sl.vfx.set(S.vfxLevel);
  upd();
  $$('#viewMode button').forEach((b) => b.addEventListener('click', () => setMatMode(b.dataset.m)));
}
const rgbHex = ([r, g, b]) => (Math.round(Math.min(1, r) * 255) << 16) | (Math.round(Math.min(1, g) * 255) << 8) | Math.round(Math.min(1, b) * 255);
function setMatMode(m) {
  S.matMode = m;
  const xr = S.xray; if (xr) { S.xray = false; applyXray(); }
  mats.apply(S.model, m);
  if (xr) { S.xray = true; applyXray(); }
  renderer.toneMapping = m === 'silhouette' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  mats.parts16.needsUpdate = true; mats.silhouette.needsUpdate = true;
  document.body.classList.toggle('sil', m === 'silhouette');
  document.body.classList.toggle('lightbg', m === 'black');
  const neutral = m === 'clay'; // đèn màu làm clay ngả xanh
  hemi.color.set(neutral ? 0xffffff : 0xcfe3ff); hemi.groundColor.set(neutral ? 0x2a2a2a : 0x1a2030);
  rimL.color.set(neutral ? 0xffffff : 0x88aaff); fill.color.set(neutral ? 0xffffff : 0xffd9b0);
  $$('#viewMode button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
}

function buildVgSliders() {
  const box = $('#vgSliders');
  const mk = (id, label, min, max, step, val, dg = 0) => {
    const s = mkSlider(box, label, min, max, step, () => videoStyle(), null, dg);
    const inp = box.lastElementChild.querySelector('input');
    inp.id = id; s.set(val);
  };
  mk('vgOpacity', 'Độ mờ %', 0, 85, 1, 40);
  mk('vgScale', 'Phóng to', 0.3, 2.5, 0.01, 1, 2);
  mk('vgW', 'Rộng X %', 50, 200, 1, 100);
  mk('vgH', 'Cao Y %', 50, 200, 1, 100);
  mk('vgDx', 'Dịch X %', -60, 60, 0.5, 0, 1);
  mk('vgDy', 'Dịch Y %', -60, 60, 0.5, 0, 1);
  const r = mkSlider($('#vgRateBox'), 'Tỉ lệ co giãn tốc độ', 0.2, 3, 0.05, () => { if (rig && curClip()) applyFrame(); }, null, 2);
  r.el.id = 'vgRate'; r.set(1); r.el.parentElement.classList.add('big');
  videoStyle();
}

// ---------------- chơi thử ----------------
const PHASE_TXT = { startup: 'VÀO THẾ', active: 'ĐÁNH', recovery: 'THU THẾ' };
const STATE_TXT = { idle: 'ĐỨNG YÊN', run: 'CHẠY', jump: 'NHẢY', guard: 'ĐỠ', dodge: 'NÉ', attack: 'ĐÒN', skill: 'KỸ NĂNG' };
let lastHud = '';
function updateHud(h) {
  const key = JSON.stringify(h);
  if (key === lastHud) return;
  lastHud = key;
  const b = $('#hudPhase');
  b.textContent = h.phase ? PHASE_TXT[h.phase] : STATE_TXT[h.state];
  b.className = `badge${h.phase ? ` p-${h.phase}` : ''}${h.hitstop ? ' stop' : ''}`;
  $('#hudCombo').textContent = `Combo ×${h.combo}`;
  $('#hudInfo').textContent = `${WEAPON_NAMES[h.weapon]} · ${h.clip} · khung ${h.frame}/${Math.max(0, h.total - 1)}${h.hz60 ? ' · 60Hz' : ''}`;
}

function enterPlay() {
  if (S.dirty) commitEdit();
  $('#openPop').hidden = true; $('#videoPop').hidden = true;
  $('#btnTopOpen')?.classList.remove('on'); $('#btnTopVideo')?.classList.remove('on');
  S.playing = false; syncPlayBtn();
  S.mode = 'play';
  rings.visible = weaponRing.visible = false;
  document.activeElement?.blur?.();
  document.body.classList.replace('mode-edit', 'mode-play');
  eachTc((tc) => tc.detach());
  hideArc();
  S.altDown = false; S.xrayLatch = false; setXray();
  S.savedCam = { p: camera.position.clone(), t: orbit.target.clone() };
  syncBones();
  onion?.setEnabled(false);
  vid.style.display = 'none';
  pt.reset();
  pt.setWeapon('kiem');
  pt.setWeapon(comboOf(S.clipName) || curClip().weapon); // vũ khí không có combo thì bỏ qua
  unbindKeys = pt.bindKeyboard(window);
  trail.enabled = $('#pt60').checked;
  S.camX = 0;
  if (matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 899px)').matches) {
    $('#ptTouch').checked = true;
    document.body.classList.add('touch-on');
  }
  setCamMode();
  setTimeout(resize, 0);
}
function leavePlay() {
  S.mode = 'edit';
  document.body.classList.replace('mode-play', 'mode-edit');
  unbindKeys?.(); unbindKeys = null;
  trail.enabled = false; trail.clear();
  S.model.position.set(0, 0, 0); S.model.rotation.set(0, 0, 0);
  camera.position.copy(S.savedCam.p); orbit.target.copy(S.savedCam.t);
  for (const p of panes) p.orbit.enabled = true;
  syncBones();
  onion?.setEnabled(S.onion !== 'off');
  applyFrame();
  attachGizmo();
  updateArcPreview();
  setTimeout(resize, 0);
}
function setCamMode() {
  const side = $('#ptCam').checked;
  orbit.enabled = !side;
  if (side) { camera.position.set(S.camX, 1.25, 6.2); orbit.target.set(S.camX, 1.0, 0); camera.lookAt(orbit.target); }
  else { camera.position.set(S.camX + 2.2, 1.6, 3.6); orbit.target.set(S.camX, 1.0, 0); }
  orbit.update();
}

// ---------------- vòng lặp ----------------
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  mats.tick(now / 1000);
  if (S.mode === 'edit') {
    if (S.playing) {
      const c = curClip();
      S.frameF += dt * (c.fps || 24) * S.playSpeed;
      const [lo, hi] = playSpan();
      if (S.frameF >= hi) {
        if (S.loop || S.playAB) S.frameF = lo + ((S.frameF - lo) % Math.max(1, hi - lo)); else { S.frameF = hi; S.playing = false; syncPlayBtn(); }
      }
      S.frame = Math.round(S.frameF);
      applyFrame();
    }
    if (!S.dragging) for (const [id, on] of Object.entries(S.ik)) if (on && !(S.sel?.type === 'ik' && S.sel.name === id)) ikHandles[id].position.copy(rig.getBoneWorldPosition(IK_CHAINS[id].end));
    overlay?.update();
    updateRings();
    updateFloor();
  } else {
    const pose = pt.update(dt);
    placeWeapon(pose.weapon || defaultWeapon(), pt.weapon);
    trail.update(pt.paused ? 0 : dt * pt.timeScale, weapons[pt.weapon], pt.trailOn, pt.hitstopping ? 2 : 1);
    const dx = pt.x - (S.camX ?? 0);
    S.camX = (S.camX ?? 0) + dx * Math.min(1, dt * 6);
    if ($('#ptCam').checked) {
      camera.position.set(S.camX, 1.25, 6.2);
      orbit.target.set(S.camX, 1.0, 0);
      camera.lookAt(orbit.target);
    } else {
      const d = S.camX - orbit.target.x;
      orbit.target.x += d; camera.position.x += d;
    }
  }
  for (const p of panes) p.orbit.update();
  renderPanes();
  requestAnimationFrame(loop);
}

// ---------------- bàn tay & cung tween ----------------
const FG_LABEL = { thumb: 'Cái', index: 'Trỏ', middle: 'Giữa', ring: 'Áp út', pinky: 'Út' };
function buildFingerGrid() {
  const side = S.hand.side === 'both' ? 'R' : S.hand.side;
  $('#fingerGrid').innerHTML = FINGERS.map((f) => `<span>${FG_LABEL[f]}</span>${[1, 2, 3].map((j) => `<button data-bone="${f}.0${j}.${side}">Đốt ${j}</button>`).join('')}`).join('');
}
const HAND_NAME = { thumb: 'cái', index: 'trỏ', middle: 'giữa', ring: 'áp út', pinky: 'út' };
const handSide = () => (S.hand.side === 'both' ? 'R' : S.hand.side);
const fingerSel = () => (S.sel?.type === 'bone' && FINGER_RE.test(S.sel.name) ? S.sel.name : null);
/** Đồng bộ thanh trượt cụm ngón (getHandControls) + khung xoay đốt đang chọn. cluster=false: chỉ khung đốt. */
function refreshHandUi(cluster = true) {
  if (!rig || !sl.curl4) return;
  if (cluster) {
    const c = rig.getHandControls(handSide());
    sl.curl4.set(c.curl4 * 100); sl.splay4.set(c.splay4 * 100); sl.thumb.set(c.thumbCurl * 100);
  }
  const bn = fingerSel();
  const m = bn && /^(\w+)[.]0(\d)[.]([RL])$/.exec(bn);
  $('#fgSelName').textContent = m ? `Xoay đốt đang chọn: Ngón ${HAND_NAME[m[1]]} ${m[2]} ${m[3] === 'R' ? 'phải' : 'trái'}` : 'Xoay đốt đang chọn: (chưa chọn đốt ngón)';
  const e = bn ? rig.getBoneEulerDeg(bn) : [0, 0, 0];
  const lim = bn && rig.enforceLimits ? getBoneLimits(bn) : null;
  ['x', 'y', 'z'].forEach((ax, i) => {
    const r = lim ? lim[ax] : [-180, 180];
    sl.fg[i].setRange(r[0], r[1]); sl.fg[i].set(e[i]);
    sl.fg[i].setDisabled(!bn || (!!lim && r[0] === 0 && r[1] === 0), bn ? 'Khóa' : '—');
  });
}
function buildHandSliders() {
  const box = $('#hdFingerSliders');
  const end = () => { if (S.dirty) commitEdit(); };
  const after = () => { edited(); syncGizmo(); refreshHandUi(false); };
  const big = (x) => { x.el.parentElement.classList.add('big'); return x; };
  sl.curl4 = big(mkSlider(box, 'Co / Duỗi 4 ngón (đường cung 3 đốt)', 0, 100, 1, (v) => { rig.applyFourFingerCurl(S.hand.side, v / 100); after(); }, end));
  sl.splay4 = big(mkSlider(box, 'Giãn / Ép sát 4 ngón (−ép · 0 · +xòe)', -100, 100, 1, (v) => { rig.applyFourFingerSplay(S.hand.side, v / 100); after(); }, end));
  sl.thumb = big(mkSlider(box, 'Co / Duỗi ngón cái (3 đốt)', 0, 100, 1, (v) => { rig.applyThumbCurl(S.hand.side, v / 100); after(); }, end));
  const onFg = () => {
    const bn = fingerSel();
    if (!bn) return;
    const v = sl.fg.map((x) => +x.el.value);
    rig.setBoneEulerDeg(bn, v[0], v[1], v[2]);
    edited(); syncGizmo(); refreshSliders();
  };
  sl.fg = ['X', 'Y', 'Z'].map((a) => mkSlider($('#fgRotSliders'), `Xoay ${a}`, -180, 180, 1, onFg, end));
}
function applyHand(commit) {
  if (!S.hand.preset) return toast('Chọn một dáng tay trước', true);
  rig.applyHandPreset(S.hand.side, S.hand.preset, +sl.hand.el.value / 100);
  edited();
  if (commit) commitEdit();
  syncGizmo(); refreshSliders();
}
function buildHand() {
  sl.hand = mkSlider($('#hdSliders'), 'Độ nắm %', 0, 100, 1, () => applyHand(false), () => { if (S.dirty) commitEdit(); });
  sl.hand.set(100);
  buildHandSliders();
  $$('#hdSide button').forEach((b) => b.addEventListener('click', () => {
    S.hand.side = b.dataset.s;
    $$('#hdSide button').forEach((x) => x.classList.toggle('on', x === b));
    buildFingerGrid();
    refreshHandUi();
  }));
  $$('#hdPresets button').forEach((b) => b.addEventListener('click', () => {
    S.hand.preset = b.dataset.p;
    $$('#hdPresets button').forEach((x) => x.classList.toggle('on', x === b));
    applyHand(true);
  }));
  $('#chkFingers').onchange = (e) => overlay?.setShowFingers(e.target.checked);
  $('#fingerGrid').addEventListener('click', (e) => { const b = e.target.dataset?.bone; if (b) selectBone(b); });
  buildFingerGrid();
}
const FLOOR_IDS = [['leg.L', 'Chân Trái'], ['leg.R', 'Chân Phải'], ['arm.L', 'Tay Trái'], ['arm.R', 'Tay Phải']];
let floorT = 0;
let floorKey = '';
function buildFloorUi() {
  const t = $('#floorTable');
  t.innerHTML = FLOOR_IDS.map(([id, l]) => `<div class="frow" data-id="${id}"><b>${l}</b><span class="fst">—</span><div class="fbtn"><button data-fl="ground">⤓ Chạm sàn</button><button data-fl="pin">📌 Giữ sàn</button></div></div>`).join('');
  t.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fl]');
    if (!b || !rig) return;
    const id = b.closest('.frow').dataset.id;
    if (b.dataset.fl === 'ground') { const p = groundLimbToFloor(rig, id, 0); if (S.pins[id]) S.pins[id] = p.clone(); }
    else if (S.pins[id]) S.pins[id] = null;
    else S.pins[id] = groundLimbToFloor(rig, id, 0).clone();
    edited(); commitEdit(); syncGizmo(); refreshSliders(); updateFloor(true);
  });
  $('#btnPushAll').onclick = () => {
    if (!rig) return;
    const r = checkFloorContacts(rig, 0);
    let n = 0;
    for (const [id] of FLOOR_IDS) if (r[id].status === 'penetrating') { const p = groundLimbToFloor(rig, id, 0); if (S.pins[id]) S.pins[id] = p.clone(); n++; }
    if (n) { edited(); commitEdit(); syncGizmo(); refreshSliders(); }
    updateFloor(true);
    toast(n ? `Đã đẩy ${n} chi lên sàn` : 'Không có chi nào xuyên sàn');
  };
}
function updateFloor(force = false) {
  if (!rig || S.mode !== 'edit') return;
  const now = performance.now();
  if (!force && now - floorT < 150) return;
  floorT = now;
  const r = checkFloorContacts(rig, 0);
  const cm = (c) => (Math.round(c.clearanceCm * 10) / 10 + 0).toFixed(1);
  const txt = { grounded: (c) => `✅ Chạm sàn (${cm(c)} cm)`, penetrating: (c) => `⛔ XUYÊN SÀN (${cm(c)} cm)`, airborne: (c) => `⬆ +${cm(c)} cm` };
  const bad = [];
  let key = '';
  for (const [id, label] of FLOOR_IDS) {
    const c = r[id];
    key += `${txt[c.status](c)}${S.pins[id] ? 1 : 0}|`;
    if (c.status === 'penetrating') bad.push(label);
  }
  if (key === floorKey) return;
  floorKey = key;
  for (const [id] of FLOOR_IDS) {
    const row = $(`#floorTable .frow[data-id="${id}"]`);
    const st = $('.fst', row);
    st.textContent = txt[r[id].status](r[id]);
    st.className = `fst ${r[id].status}`;
    $('[data-fl="pin"]', row).classList.toggle('on', !!S.pins[id]);
  }
  const wb = $('#floorWarnBadge');
  wb.hidden = !bad.length;
  wb.textContent = `⛔ Xuyên sàn: ${bad.join(', ')}`;
}
function buildArcUi() {
  fillSelect($('#arcMode'), ARC_OPTIONS.map((o) => [o.id, o.label]));
  fillSelect($('#specSel'), Object.entries(ATTACK_SPECS).map(([k, v]) => [k, `${v.label} — ${v.totalFrames}f`]));
  sl.arc = mkSlider($('#arcSliders'), 'Cong (m)', 0, 1.2, 0.01, updateArcPreview, null, 2);
  sl.arc.set(0.35);
}

// ---------------- sự kiện giao diện ----------------
function bindUi() {
  // chế độ
  $('#modeEdit').onclick = () => { if (S.mode === 'edit') return; $('#modeEdit').classList.add('on'); $('#modePlay').classList.remove('on'); leavePlay(); };
  $('#modePlay').onclick = () => { if (S.mode === 'play') return; $('#modePlay').classList.add('on'); $('#modeEdit').classList.remove('on'); enterPlay(); };
  $('#btnPanel').onclick = () => { document.body.classList.toggle('panel-closed'); setTimeout(resize, 0); };
  $$('#ptabs button').forEach((b) => b.addEventListener('click', () => {
    $$('#ptabs button').forEach((x) => x.classList.toggle('on', x === b));
    $$('.tabpane').forEach((p) => p.classList.toggle('on', p.id === `tab-${b.dataset.tab}`));
    updateArcPreview();
  }));
  // góc nhìn
  $('#btnSplit').onclick = () => setSplit(!S.split);
  $('#gizmoMode').onclick = () => setGizmoMode(S.gizmoMode === 'translate' ? 'rotate' : 'translate');
  $('#btnWholeBody').onclick = () => setWholeBody(!(S.wholeBody && S.sel?.type === 'body'));
  $('#btnWholeBody2').onclick = () => setWholeBody(!(S.wholeBody && S.sel?.type === 'body'));
  $('#btnLockLower').onclick = () => {
    if (S.dirty) commitEdit();
    S.lockLower = !S.lockLower;
    $('#btnLockLower').classList.toggle('on', S.lockLower);
    select(S.sel);
  };
  $('#btnLockHead').onclick = () => {
    if (S.dirty) commitEdit();
    S.lockHead = !S.lockHead;
    $('#btnLockHead').classList.toggle('on', S.lockHead);
    if (S.lockHead) toast('Đầu sẽ giữ hướng nhìn trước mỗi khi bạn chỉnh khớp khác');
  };
  $('#btnGroundBody').onclick = groundWholeBody;
  $('#btnGroundBody2').onclick = groundWholeBody;
  $('#btnTouchMode').onclick = () => setTouchMode(S.touchMode === 'ik' ? 'fk' : 'ik');
  $('#btnModeIK').onclick = () => setTouchMode('ik');
  $('#btnModeFK').onclick = () => setTouchMode('fk');
  $('#btnHideBones').onclick = (e) => {
    S.hideBones = !S.hideBones;
    e.currentTarget.classList.toggle('on', S.hideBones);
    if (S.hideBones) select(null);
    syncBones();
  };
  $('#btnRings').onclick = (e) => { S.rings = !S.rings; e.currentTarget.classList.toggle('on', S.rings); };
  $('#btnXray').onclick = () => { S.xrayLatch = !S.xrayLatch; setXray(); $('#btnXray').classList.toggle('on', S.xrayLatch); };
  $$('#axisBtns button').forEach((b) => b.addEventListener('click', () => setAxis(b.dataset.ax)));
  $$('[data-yaw]').forEach((b) => b.addEventListener('click', () => {
    if (!rig || lowerLocked({ type: 'body' })) return;
    const v = b.dataset.yaw;
    if (v.startsWith('d')) rig.rotateStandingYaw(+v.slice(1)); else rig.setStandingYaw(+v);
    edited(); commitEdit(); syncGizmo(); refreshSliders();
  }));
  $('#chkLimits').onchange = (e) => { rig.enforceLimits = e.target.checked; refreshSliders(); };
  $('#selLabel').onclick = () => {};

  // timeline
  $('#clipSel').onchange = (e) => selectClip(e.target.value);
  $('#btnPlay').onclick = () => togglePlay(false);
  $('#btnPlayAB').onclick = () => togglePlay(true);
  $('#btnPrevF').onclick = () => gotoFrame(S.frame - 1);
  $('#btnNextF').onclick = () => gotoFrame(S.frame + 1);
  $('#btnOnion').onclick = () => setOnion({ off: 'near', near: 'key', key: 'off' }[S.onion]);
  $('#onionMode').onchange = (e) => setOnion(e.target.value);
  $('#btnPasteIdle').onclick = pasteIdle;
  $('#btnCombo').onclick = rebuildCombo;
  $('#btnDraw').onclick = () => setDraw(!S.draw);
  $('#btnPace').onclick = () => {
    document.body.classList.remove('panel-closed'); setTimeout(resize, 0);
    $('#ptabs [data-tab="tween"]').click();
    $('#paceSvg').scrollIntoView({ block: 'center' });
  };
  $('#btnLoop').onclick = () => { S.loop = !S.loop; $('#btnLoop').classList.toggle('on', S.loop); };
  $('#playSpeed').onchange = (e) => { S.playSpeed = +e.target.value; };
  $('#frameStrip').addEventListener('pointermove', (e) => { // giữ chuột kéo ngang = tua; cảm ứng thì để dành cho cuộn dãy
    const b = e.buttons === 1 && e.pointerType !== 'touch' && e.target.closest('.fcell');
    if (b && +b.dataset.f !== S.frame) gotoFrame(+b.dataset.f);
  });
  $('#frameStrip').addEventListener('click', (e) => {
    const b = e.target.closest('.fcell');
    if (!b) return;
    gotoFrame(+b.dataset.f);
    if (e.shiftKey) setMark('B');
  });
  $('#fzMinus').onclick = () => setCellW(S.cellW - 4);
  $('#fzPlus').onclick = () => setCellW(S.cellW + 4);
  $('#btnAddKf').onclick = () => { commitEdit(); toast(`Đã đặt keyframe ở khung ${S.frame}`); };
  $('#btnDelKf').onclick = () => {
    const c = ownClip();
    if (c.keyframes.length <= 1) return toast('Clip cần ít nhất 1 keyframe', true);
    if (!deleteKeyframe(c, S.frame)) return toast('Khung này chưa có keyframe', true);
    refreshTimeline(); pushHistory(); applyFrame();
  };
  $('#btnNewClip').onclick = () => {
    const n = prompt('Tên clip mới', 'Clip_Moi');
    if (!n) return;
    const c = createEmptyClip(uniqueName(n.trim()), curClip()?.weapon || 'kiem', 30);
    c.fps = S.userDoc.fps;
    const p = idlePose(c.weapon); // eo + chân đang khóa nên clip mới phải có sẵn thế đứng, không để chân T-pose
    if (p) { c.keyframes = []; upsertKeyframe(c, p, 0); }
    S.userDoc.clips.push(c);
    selectClip(c.name); pushHistory();
  };
  $('#btnDupClip').onclick = () => {
    const c = structuredClone(curClip());
    c.name = uniqueName(`${c.name}_copy`);
    S.userDoc.clips.push(c);
    selectClip(c.name); pushHistory();
  };
  $('#btnSetTotal').onclick = () => {
    const n = Math.max(1, Math.min(600, Math.round(+$('#inTotal').value) || 1));
    const c = ownClip();
    c.totalFrames = n;
    c.keyframes = c.keyframes.filter((k) => k.frame < n);
    if (!c.keyframes.length) upsertKeyframe(c, createEmptyPose(), 0);
    if (c.landmarks) for (const k of Object.keys(c.landmarks)) c.landmarks[k] = Math.min(c.landmarks[k], n - 1);
    S.frameF = Math.min(S.frameF, n - 1); S.frame = Math.round(S.frameF);
    refreshTimeline(); pushHistory(); applyFrame();
  };
  const lmIds = { '#lmStartup': 'startupEnd', '#lmAS': 'activeStart', '#lmAE': 'activeEnd', '#lmRec': 'recoveryEnd' };
  for (const [id, k] of Object.entries(lmIds)) {
    $(id).addEventListener('change', () => {
      const c = ownClip();
      c.landmarks = c.landmarks || { startupEnd: 0, activeStart: 0, activeEnd: 0, recoveryEnd: c.totalFrames - 1 };
      c.landmarks[k] = Math.min(c.totalFrames - 1, Math.max(0, Math.round(+$(id).value) || 0));
      refreshTimeline(); pushHistory();
    });
  }
  const outDoc = () => ({ version: 1, fps: S.userDoc.fps, rig: 'Nguoi_rig', model: S.meta.body, ...(S.userDoc.sourceVideo ? { sourceVideo: S.userDoc.sourceVideo } : {}), clips: S.userDoc.clips });
  const syncTopVideoBtn = () => $('#btnTopVideo')?.classList.toggle('on', S.ghostOn || !$('#videoPop').hidden);
  const closePops = () => { $('#openPop').hidden = true; $('#videoPop').hidden = true; $('#btnTopOpen')?.classList.remove('on'); syncTopVideoBtn(); };
  const togglePop = (id, force) => {
    const el = $(id);
    const open = force !== undefined ? !!force : el.hidden;
    closePops();
    el.hidden = !open;
    if (id === '#openPop') { $('#btnTopOpen')?.classList.toggle('on', open); if (open) loadServerClipsList(); }
    syncTopVideoBtn();
  };
  async function saveAllClips() {
    if (S.dirty) commitEdit();
    const name = $('#saveName').value.trim() || 'sword_3hits_final.json';
    if (!/^[\w\-. ()]+\.json$/.test(name)) return toast('Tên tệp phải kết thúc .json, chỉ chữ/số/_-.', true);
    try {
      const r = await fetch(`/api/clips/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(outDoc()), headers: { 'Content-Type': 'application/json' } });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || r.status);
      toast(`Đã lưu tất cả → ${j.file} (${(j.bytes / 1024).toFixed(0)} KB)`);
    } catch (e) { toast(`Lưu lỗi: ${e.message}. Dùng "Tải JSON" để giữ bản.`, true); }
  }
  async function saveSingleClip() {
    if (S.dirty) commitEdit();
    const clip = structuredClone(curClip());
    if (!clip) return toast('Chưa chọn clip nào', true);
    const safeFile = `${clip.name.replace(/[^\w\-. ()]+/g, '_')}.json`;
    const singleDoc = { version: 1, fps: clip.fps || S.userDoc.fps, rig: 'Nguoi_rig', model: S.meta.body, ...(clip.sourceVideo ? { sourceVideo: clip.sourceVideo } : {}), clips: [clip] };
    try {
      const r1 = await fetch(`/api/clips/${encodeURIComponent(safeFile)}`, { method: 'POST', body: JSON.stringify(singleDoc), headers: { 'Content-Type': 'application/json' } });
      const j1 = await r1.json();
      if (!r1.ok || !j1.ok) throw new Error(j1.error || r1.status);
      // Cập nhật an toàn duy nhất clip này vào tệp tổng sword_3hits_final.json (không ghi đè clip khác)
      const mainName = $('#saveName').value.trim() || 'sword_3hits_final.json';
      let mainDoc = null;
      try { mainDoc = prepareDoc(await fetchJson(`/api/clips/${encodeURIComponent(mainName)}`)); } catch { mainDoc = { version: 1, fps: S.userDoc.fps, rig: 'Nguoi_rig', clips: S.draftDoc ? structuredClone(S.draftDoc.clips) : [] }; }
      const idx = mainDoc.clips.findIndex((x) => x.name === clip.name);
      if (idx >= 0) mainDoc.clips[idx] = clip; else mainDoc.clips.push(clip);
      const r2 = await fetch(`/api/clips/${encodeURIComponent(mainName)}`, { method: 'POST', body: JSON.stringify(mainDoc), headers: { 'Content-Type': 'application/json' } });
      const j2 = await r2.json();
      if (!r2.ok || !j2.ok) throw new Error(j2.error || r2.status);
      toast(`Đã lưu riêng "${clip.name}" → ${j1.file} (${(j1.bytes / 1024).toFixed(0)} KB)`);
    } catch (e) { toast(`Lưu clip lỗi: ${e.message}`, true); }
  }
  async function openServerClipFile(fname, mergeOnly = false) {
    try {
      const doc = prepareDoc(await fetchJson(`/api/clips/${encodeURIComponent(fname)}`));
      if (!doc.clips.length) throw new Error('Tệp không có clip');
      if (mergeOnly) {
        for (const c of doc.clips) {
          const i = S.userDoc.clips.findIndex((x) => x.name === c.name);
          if (i >= 0) S.userDoc.clips[i] = c; else S.userDoc.clips.push(c);
        }
        selectClip(doc.clips[0].name); pushHistory();
        toast(`Đã nạp ${doc.clips.length} clip từ ${fname}`);
      } else {
        S.userDoc = doc;
        S.history = new HistoryStack(200);
        selectClip(S.userDoc.clips[0].name); pushHistory();
        toast(`Đã mở ${fname} (${doc.clips.length} clip)`);
      }
      closePops();
    } catch (err) { toast(`Mở lỗi: ${err.message}`, true); }
  }
  async function loadServerClipsList() {
    const box = $('#serverClipsList');
    box.innerHTML = '<span class="hint">Đang tải danh sách...</span>';
    try {
      const { clips } = await fetchJson('/api/clips');
      if (!clips.length) { box.innerHTML = '<span class="hint">Chưa có tệp nào được lưu.</span>'; return; }
      box.innerHTML = clips.map((it) => {
        const kb = Math.max(1, Math.round(it.size / 1024));
        return `<div class="clip-item" data-fn="${it.name}"><div class="ci-info"><div class="ci-name">${it.name}</div><div class="ci-meta">${kb} KB</div></div><button data-op="merge" title="Chỉ nạp/cập nhật clip từ tệp này, giữ nguyên clip khác">Nạp clip</button><button data-op="open" title="Thay toàn bộ phiên bằng tệp này">Mở hết</button></div>`;
      }).join('');
    } catch (e) { box.innerHTML = `<span class="hint">Không đọc được danh sách: ${e.message}</span>`; }
  }
  $('#serverClipsList').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-op]');
    if (!b) return;
    openServerClipFile(b.closest('.clip-item').dataset.fn, b.dataset.op === 'merge');
  });
  $('#btnTopSaveClip').onclick = saveSingleClip;
  $('#btnTopSaveAll').onclick = saveAllClips;
  $('#btnTopOpen').onclick = () => togglePop('#openPop');
  $('#btnTopVideo').onclick = () => togglePop('#videoPop');
  $('#btnOpenVideoPop').onclick = () => togglePop('#videoPop', true);
  $$('[data-close-pop]').forEach((b) => b.addEventListener('click', closePops));
  document.addEventListener('pointerdown', (e) => {
    if ($('#openPop').hidden && $('#videoPop').hidden) return;
    if (e.target.closest('.pop, #btnTopOpen, #btnTopVideo, #btnOpenVideoPop')) return;
    closePops();
  });
  $('#btnSave').onclick = saveAllClips;
  $('#btnDownload').onclick = () => {
    if (S.dirty) commitEdit();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(outDoc())], { type: 'application/json' }));
    a.download = $('#saveName').value.trim() || 'clips.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('#btnPopSaveAll').onclick = () => { closePops(); saveAllClips(); };
  $('#btnPopDownload').onclick = () => { closePops(); $('#btnDownload').click(); };
  $('#btnOpenJson').onclick = () => $('#fileJson').click();
  $('#btnPopOpenJson').onclick = () => { closePops(); $('#fileJson').click(); };
  $('#btnOpenGlb').onclick = () => $('#fileGlb').click();
  $('#btnPopOpenGlb').onclick = () => { closePops(); $('#fileGlb').click(); };
  $('#btnRevertClip').onclick = () => {
    const orig = S.originals[S.clipName];
    if (!orig) return toast('Clip này do bạn tạo mới, không có bản gốc', true);
    if (!confirm(`Đưa riêng động tác "${S.clipName}" về bản gốc ban đầu?\n(Các động tác khác giữ nguyên và bạn vẫn có thể bấm Undo)`)) return;
    const isBase = S.baseDoc.clips.some((c) => c.name === S.clipName);
    const idx = S.userDoc.clips.findIndex((c) => c.name === S.clipName);
    if (isBase) {
      if (idx >= 0) S.userDoc.clips.splice(idx, 1);
    } else if (idx >= 0) {
      S.userDoc.clips[idx] = structuredClone(orig);
    } else {
      S.userDoc.clips.push(structuredClone(orig));
    }
    S.dirty = false;
    delete S.manualUnlocked[S.clipName];
    pushHistory();
    selectClip(S.clipName, true);
    toast(`Đã đưa "${S.clipName}" về hoạt ảnh gốc (bấm Undo nếu đổi ý)`);
  };
  $('#fileJson').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      S.userDoc = prepareDoc(await f.text());
      if (!S.userDoc.clips.length) throw new Error('Tệp không có clip');
      S.history = new HistoryStack(200);
      selectClip(S.userDoc.clips[0].name); pushHistory();
      toast(`Đã mở ${f.name}`);
    } catch (err) { toast(`JSON lỗi: ${err.message}`, true); }
  };
  $('#fileGlb').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const gltf = await gltfLoader.parseAsync(await f.arrayBuffer(), '');
      setupModel(gltf, f.name); select(null); applyFrame();
      toast(`Đã nạp ${f.name}`);
    } catch (err) { toast(`GLB lỗi: ${err.message}`, true); }
  };

  // khớp
  $('#btnSelBody').onclick = () => select({ type: 'body' });
  $('#btnResetBone').onclick = () => {
    if (!S.sel || S.sel.type === 'weapon') return toast('Chọn một khớp trước', true);
    rig.setBoneDeltaQuat(rotBoneOf(S.sel), new Q()); commitEdit(); syncGizmo(); refreshSliders();
  };
  $('#btnIdleBone').onclick = () => {
    const p = findClip('Idle_Loop') && sampleClipPose(findClip('Idle_Loop'), 0);
    if (!p) return toast('Không có clip Idle_Loop', true);
    if (!S.sel || S.sel.type === 'weapon') return toast('Chọn một khớp trước', true);
    const bn = rotBoneOf(S.sel);
    if (p.bones[bn] || !FINGER_RE.test(bn)) rig.setIdlePose(p, bn); else rig.applyHandPreset(bn.endsWith('.L') ? 'L' : 'R', 'relaxed', 1);
    commitEdit(); syncGizmo(); refreshSliders();
  };
  $('#btnIdleAll').onclick = pasteIdle;
  $('#btnTPose').onclick = () => { rig.resetToRestPose(); S.weaponState = defaultWeapon(); placeWeapon(S.weaponState, curClip().weapon); commitEdit(); syncGizmo(); refreshSliders(); };
  const copyPose = () => { S.clipboard = rig.extractPose(S.weaponState); toast('Đã copy pose'); };
  const pastePose = () => {
    if (!S.clipboard) return toast('Chưa copy pose nào', true);
    const p = structuredClone(S.clipboard);
    rig.applyPose(p); S.weaponState = p.weapon || defaultWeapon(); ensureFreeForLocks(); placeWeapon(S.weaponState, curClip().weapon);
    commitEdit(); syncGizmo(); refreshSliders(); toast(`Đã paste vào khung ${S.frame}`);
  };
  const ACT = { copy: copyPose, paste: pastePose, markA: () => setMark('A'), markB: () => setMark('B'), tween: doTween };
  $$('#timeline [data-act], #panel [data-act]').forEach((b) => b.addEventListener('click', () => ACT[b.dataset.act]()));
  $('#btnMirror').onclick = () => {
    const p = rig.mirrorPose(rig.extractPose(S.weaponState));
    rig.applyPose(p); S.weaponState = p.weapon || defaultWeapon(); placeWeapon(S.weaponState, curClip().weapon);
    commitEdit(); syncGizmo(); refreshSliders();
  };
  const restore = (st) => {
    if (!st) return;
    S.userDoc.clips = st.clips;
    S.clipName = findClip(st.clipName) ? st.clipName : (S.userDoc.clips[0]?.name || S.baseDoc.clips[0].name);
    S.dirty = false;
    const c = curClip();
    S.frameF = Math.min(S.frameF, c.totalFrames - 1); S.frame = Math.round(S.frameF);
    fillClipSelect(); refreshTimeline(); applyFrame(); syncHistoryUi();
  };
  const undo = () => { if (S.dirty) { S.dirty = false; applyFrame(); syncHistoryUi(); return; } if (S.history.canUndo()) restore(S.history.undo()); else toast('Không còn gì để Undo'); };
  const redo = () => { if (S.history.canRedo()) restore(S.history.redo()); else toast('Không còn gì để Redo'); };
  $('#btnUndo').onclick = undo;
  $('#btnTlUndo').onclick = undo;
  $('#btnRedo').onclick = redo;

  // IK & sàn
  $$('#ikToggles button').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.ik;
    S.ik[id] = !S.ik[id];
    b.classList.toggle('on', S.ik[id]);
    syncBones();
    if (S.ik[id]) { ikHandles[id].position.copy(rig.getBoneWorldPosition(IK_CHAINS[id].end)); select({ type: 'ik', name: id }); }
    else if (S.sel?.type === 'ik' && S.sel.name === id) select(null);
  }));
  $('#btnSnap').onclick = () => { if (lowerLocked({ type: 'body' })) return; snapFeetToFloor(rig, 0); commitEdit(); syncGizmo(); refreshSliders(); toast('Đã ghim chân xuống sàn'); };

  // vũ khí
  $$('#wpKind button').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.k;
    ownClip().weapon = k;
    delete S.manualUnlocked[S.clipName];
    if (ARMED.includes(k)) {
      S.weaponLocks.R = null;
      applyDefaultWeaponLock(true);
    } else {
      S.weaponLocks = { R: null, L: null }; syncLockUi();
      placeWeapon(S.weaponState, k);
    }
    refreshSliders(); pushHistory(); syncGizmo();
  }));
  $$('#wpAttach button').forEach((b) => b.addEventListener('click', () => {
    const cw = curClip().weapon;
    const t = rig.computeWeaponWorldTransform(S.weaponState);
    if (b.dataset.a !== 'free') { S.weaponLocks = { R: null, L: null }; syncLockUi(); }
    S.weaponState.attach = b.dataset.a;
    setWeaponFromWorld(t.position, t.quaternion); // giữ nguyên vị trí nhìn thấy khi đổi tay
    placeWeapon(S.weaponState, cw); edited(); commitEdit(); refreshSliders(); syncGizmo();
  }));
  $('#lockR').onclick = () => setLocks({ R: !S.weaponLocks.R });
  $('#lockL').onclick = () => setLocks({ L: !S.weaponLocks.L });
  $('#lockBoth').onclick = () => setLocks({ R: true, L: true });
  $('#unlockBoth').onclick = () => setLocks({ R: false, L: false });
  $('#btnSelWeapon').onclick = () => { if (curClip().weapon === 'none') return toast('Clip đang không có vũ khí', true); select({ type: 'weapon' }); };
  $('#btnResetWeapon').onclick = () => { S.weaponState.pos = [0, 0, 0]; S.weaponState.rot = [0, 0, 0, 1]; placeWeapon(S.weaponState, curClip().weapon); commitEdit(); syncGizmo(); refreshSliders(); };

  // tween
  $('#kfEase').onchange = (e) => {
    const c = ownClip(); const kf = getKeyframeAt(c, S.frame);
    if (!kf) return;
    kf.easing = e.target.value; pushHistory(); applyFrame();
  };
  $('#btnTween').onclick = doTween;
  $('#btnSpecApply').onclick = () => retimeTo($('#specSel').value);
  $('#tlRetime').onclick = () => retimeTo(specKeyOf(curClip()));
  for (const id of ['#twA', '#twB']) {
    $(id).addEventListener('change', () => {
      const mx = Math.max(0, curClip().totalFrames - 1);
      S.markA = Math.min(mx, Math.max(0, Math.round(+$('#twA').value) || 0));
      S.markB = Math.min(mx, Math.max(0, Math.round(+$('#twB').value) || 0));
      syncMarkInputs(); refreshTimeline();
    });
  }
  $('#twMarks').addEventListener('change', (e) => {
    const mx = Math.max(0, curClip().totalFrames - 1);
    const fs = [...new Set((e.target.value.match(/\d+/g) || []).map((x) => Math.min(mx, +x)))].sort((a, b) => a - b);
    if (fs.length < 2) toast('Nhập ít nhất hai khung, ví dụ 0-10-28-41', true);
    else { S.markA = fs[0]; S.markB = fs[fs.length - 1]; S.marks = fs.slice(1, -1); }
    syncMarkInputs(); refreshTimeline();
  });
  for (const id of ['#twN', '#twEase', '#arcMode', '#arcR', '#arcL', '#arcW', '#keepStrike']) $(id).addEventListener('change', updateArcPreview);
  $('#btnBridge').onclick = () => {
    const from = findClip($('#brFrom').value); const to = findClip($('#brTo').value);
    if (!from || !to) return;
    const n = Math.max(4, Math.min(12, Math.round(+$('#brN').value) || 6));
    const out = bridgeClipsSmooth(from, to, n, $('#brEase').value);
    out.name = uniqueName(`${from.name}_to_${to.name}`);
    out.fps = to.fps;
    S.userDoc.clips.push(out);
    selectClip(out.name); pushHistory(); toast(`Đã tạo ${out.name}`);
  };
  $('#btnSimplify').onclick = () => {
    if (S.dirty) commitEdit();
    const c = ownClip();
    const out = simplifyKeyframes(c, Math.max(0.1, +$('#simThr').value || 2.5));
    S.userDoc.clips[S.userDoc.clips.indexOf(c)] = out;
    toast(`Rút gọn ${c.keyframes.length} → ${out.keyframes.length} keyframe`);
    refreshTimeline(); pushHistory(); applyFrame();
  };

  // video ghost & onion
  $('#vgOn').onchange = (e) => { S.ghostOn = e.target.checked; if (S.ghostOn) setVideo($('#vgSel').value); syncTopVideoBtn(); applyFrame(); };
  $('#vgSel').onchange = (e) => { setVideo(e.target.value); applyFrame(); };
  $('#btnAddVideo').onclick = () => $('#fileVideo').click();
  $('#fileVideo').onchange = (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let name = f.name; let i = 2;
    while (S.videos.some((v) => v.name === name)) name = `${i++}_${f.name}`;
    localVideoUrls[name] = URL.createObjectURL(f);
    S.videos.push({ name });
    fillSelect($('#vgSel'), S.videos.map((v) => [v.name, v.name]));
    $('#vgSel').value = name;
    $('#vgOn').checked = true; S.ghostOn = true; $('#vgStretch').checked = true; syncTopVideoBtn();
    setVideo(name); applyFrame(); toast(`Đã thêm video ${name}`);
  };
  for (const id of ['#vgFps', '#vgStart', '#vgEnd', '#vgStretch']) $(id).addEventListener('change', () => applyFrame());
  $('#vgFlipX').onchange = videoStyle;
  vid.addEventListener('loadedmetadata', () => { $('#vgStart').value = 0; $('#vgEnd').value = Math.round(vid.duration * (vgNum('#vgFps', 24) || 24)); applyFrame(); });
  $('#vgOffset').onchange = (e) => { ownClip().videoFrameOffset = Math.round(+e.target.value) || 0; pushHistory(); applyFrame(); };
  vid.addEventListener('loadeddata', () => applyFrame());

  // chơi thử
  $$('#wpBtns button').forEach((b) => b.addEventListener('click', () => pt.setWeapon(b.dataset.w)));
  $$('#spdBtns button').forEach((b) => b.addEventListener('click', () => {
    pt.timeScale = +b.dataset.s;
    $$('#spdBtns button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  $('#ptPause').onclick = () => { pt.paused = !pt.paused; $('#ptPause').textContent = pt.paused ? '▶ Tiếp tục' : '⏸ Tạm dừng'; };
  const step = (d) => { if (!pt.paused) $('#ptPause').click(); pt.stepFrame(d); };
  $('#ptPrev').onclick = () => step(-1);
  $('#ptNext').onclick = () => step(1);
  $('#pt60').onchange = (e) => { pt.sync60 = e.target.checked; trail.enabled = e.target.checked; if (!e.target.checked) trail.clear(); };
  $('#ptCam').onchange = setCamMode;
  $('#ptTouch').onchange = (e) => document.body.classList.toggle('touch-on', e.target.checked);
  const held = new Set(['left', 'right', 'guard']);
  $$('#touchPad button').forEach((b) => {
    const act = b.dataset.act;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('down'); pt.setInput(act, true); });
    const release = () => { b.classList.remove('down'); if (held.has(act)) pt.setInput(act, false); };
    b.addEventListener('pointerup', release);
    b.addEventListener('pointercancel', release);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  // phím tắt chỉnh sửa
  window.addEventListener('keydown', (e) => {
    if (S.mode !== 'edit' || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (ctrl && e.code === 'KeyY') { e.preventDefault(); redo(); }
    else if (e.code === 'Space') { e.preventDefault(); if (e.target.tagName === 'BUTTON') e.target.blur(); togglePlay(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); gotoFrame(S.frame - 1); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); gotoFrame(S.frame + 1); }
    else if (e.code === 'KeyK' && !ctrl) { e.preventDefault(); $('#btnAddKf').click(); }
    else if (ctrl && e.code === 'KeyC') { e.preventDefault(); ACT.copy(); }
    else if (ctrl && e.code === 'KeyV') { e.preventDefault(); ACT.paste(); }
    else if (ctrl || e.altKey || e.repeat) return;
    else if (e.code === 'KeyX') setAxis('x');
    else if (e.code === 'KeyC') setAxis('y');
    else if (e.code === 'KeyZ') setAxis('z');
    else if (e.code === 'KeyG') setGizmoMode('translate');
    else if (e.code === 'KeyR') setGizmoMode('rotate');
    else if (e.code === 'Escape') { if (!$('#openPop').hidden || !$('#videoPop').hidden) closePops(); else setAxis('xyz'); }
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Alt' && S.mode === 'edit') { e.preventDefault(); S.altDown = true; setXray(); } });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') { S.altDown = false; setXray(); } });
  window.addEventListener('blur', () => { S.altDown = false; setXray(); });
  window.addEventListener('beforeunload', (e) => { if (S.dirty) e.preventDefault(); });
}

bindUi();
init();
window.studio = { S, scene, camera, panes, THREE, curClip, get rig() { return rig; } };
