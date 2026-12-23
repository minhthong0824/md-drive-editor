// Lược đồ anim_clip_v1 + bảng xương Nguoi_rig. Hàm thuần, không phụ thuộc three.
// Pose = { rootPos: [x,y,z], bones: { [bn]: [qx,qy,qz,qw] }, weapon?: { attach, pos, rot } }
// Keyframe = { frame, easing, ...Pose }

// 5 ngón × 3 đốt × 2 tay (build_anime_hero.py). Trục cục bộ: +rx = gập vào lòng bàn tay, rz = dạng/khép ở .01, ry = xoắn.
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const FINGER_LABEL = { thumb: 'Ngón cái', index: 'Ngón trỏ', middle: 'Ngón giữa', ring: 'Ngón áp út', pinky: 'Ngón út' };
function FINGER_BONES_OF(side) {
  return FINGERS.flatMap((f) => ['01', '02', '03'].map((j) => `${f}.${j}.${side}`));
}

export const ALL_BONES = [
  'root', 'spine', 'spine.001', 'spine.002', 'spine.003', 'spine.004', 'spine.005', 'spine.006',
  'shoulder.L', 'upper_arm.L', 'upper_arm.L.001', 'forearm.L', 'forearm.L.001', 'hand.L', 'fingers.L', 'fingers.L.001',
  'shoulder.R', 'upper_arm.R', 'upper_arm.R.001', 'forearm.R', 'forearm.R.001', 'hand.R', 'fingers.R', 'fingers.R.001',
  'breast.L', 'breast.R', 'pelvis.L', 'pelvis.R',
  'thigh.L', 'thigh.L.001', 'shin.L', 'shin.L.001', 'foot.L', 'toe.L',
  'thigh.R', 'thigh.R.001', 'shin.R', 'shin.R.001', 'foot.R', 'toe.R',
  ...FINGER_BONES_OF('L'), ...FINGER_BONES_OF('R'),
];
const BONE_SET = new Set(ALL_BONES);

export const VALID_EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'snap', 'overshoot'];
export const WEAPON_ATTACH = ['hand.R', 'hand.L', 'free'];

// Vùng màu theo ArtSource/anime-hero/ref/anime_hero_parts_color.png (màu lấy mắt từ ảnh, nhìn chính diện).
export const PART_REGIONS = {
  head: { label: 'Đầu', color: '#e8262e' },
  neck: { label: 'Cổ', color: '#e86a6a' },
  chest: { label: 'Ngực', color: '#5a5fa8' },
  belly: { label: 'Bụng', color: '#2e9fb5' },
  hips: { label: 'Hông', color: '#5a2a7a' },
  upperArmR: { label: 'Bắp tay phải', color: '#3cc43c' },
  forearmR: { label: 'Cẳng tay phải', color: '#a8d82a' },
  handR: { label: 'Bàn tay phải', color: '#e0b020' },
  upperArmL: { label: 'Bắp tay trái', color: '#2050e0' },
  forearmL: { label: 'Cẳng tay trái', color: '#40a0e8' },
  handL: { label: 'Bàn tay trái', color: '#30e0d0' },
  thighR: { label: 'Đùi phải', color: '#f06a10' },
  shinR: { label: 'Cẳng chân phải', color: '#e8a020' },
  footR: { label: 'Bàn chân phải', color: '#f030c0' },
  thighL: { label: 'Đùi trái', color: '#6a2ae0' },
  shinL: { label: 'Cẳng chân trái', color: '#9a90f0' },
  footL: { label: 'Bàn chân trái', color: '#20208a' },
};

const B = (name, group, label, region) => ({ name, group, label, region, color: PART_REGIONS[region].color });
export const EDITABLE_BONES = [
  B('spine', 'body', 'Hông (gốc thân)', 'hips'),
  B('spine.001', 'body', 'Bụng', 'belly'),
  B('spine.002', 'body', 'Ngực dưới', 'chest'),
  B('spine.003', 'body', 'Ngực', 'chest'),
  B('spine.004', 'head', 'Cổ dưới', 'neck'),
  B('spine.005', 'head', 'Cổ trên', 'neck'),
  B('spine.006', 'head', 'Đầu', 'head'),
  B('shoulder.R', 'armR', 'Vai phải', 'chest'),
  B('upper_arm.R', 'armR', 'Bắp tay phải', 'upperArmR'),
  B('upper_arm.R.001', 'armR', 'Bắp tay phải (xoắn)', 'upperArmR'),
  B('forearm.R', 'armR', 'Cẳng tay phải', 'forearmR'),
  B('forearm.R.001', 'armR', 'Cẳng tay phải (xoắn)', 'forearmR'),
  B('hand.R', 'armR', 'Bàn tay phải', 'handR'),
  B('fingers.R', 'armR', 'Ngón tay phải', 'handR'),
  B('shoulder.L', 'armL', 'Vai trái', 'chest'),
  B('upper_arm.L', 'armL', 'Bắp tay trái', 'upperArmL'),
  B('upper_arm.L.001', 'armL', 'Bắp tay trái (xoắn)', 'upperArmL'),
  B('forearm.L', 'armL', 'Cẳng tay trái', 'forearmL'),
  B('forearm.L.001', 'armL', 'Cẳng tay trái (xoắn)', 'forearmL'),
  B('hand.L', 'armL', 'Bàn tay trái', 'handL'),
  B('fingers.L', 'armL', 'Ngón tay trái', 'handL'),
  B('thigh.R', 'legR', 'Đùi phải', 'thighR'),
  B('shin.R', 'legR', 'Cẳng chân phải', 'shinR'),
  B('foot.R', 'legR', 'Bàn chân phải', 'footR'),
  B('toe.R', 'legR', 'Ngón chân phải', 'footR'),
  B('thigh.L', 'legL', 'Đùi trái', 'thighL'),
  B('shin.L', 'legL', 'Cẳng chân trái', 'shinL'),
  B('foot.L', 'legL', 'Bàn chân trái', 'footL'),
  B('toe.L', 'legL', 'Ngón chân trái', 'footL'),
  ...['R', 'L'].flatMap((side) => FINGER_BONES_OF(side).map((bn) => {
    const [f, j] = bn.split('.');
    return B(bn, `fingers${side}`, `${FINGER_LABEL[f]} ${+j} ${side === 'R' ? 'phải' : 'trái'}`, `hand${side}`);
  })),
];
export const BONE_GROUPS = {
  body: 'Thân', head: 'Đầu & cổ', armR: 'Tay phải', armL: 'Tay trái', fingersR: 'Ngón tay phải', fingersL: 'Ngón tay trái',
  legR: 'Chân phải', legL: 'Chân trái',
};

export function mirrorBoneName(bn) {
  return bn.replace(/\.(L|R)(?=\.|$)/, (_, s) => (s === 'L' ? '.R' : '.L'));
}
export const MIRROR_BONE_MAP = Object.fromEntries(ALL_BONES.map((bn) => [bn, mirrorBoneName(bn)]));

// ---------- tạo / sao chép ----------
export function createEmptyPose() {
  return { rootPos: [0, 0, 0], bones: {}, weapon: { attach: 'hand.R', pos: [0, 0, 0], rot: [0, 0, 0, 1] } };
}

export function createEmptyClip(name = 'Clip_Moi', weapon = 'kiem', totalFrames = 30) {
  const n = Math.max(1, Math.round(totalFrames) || 1);
  const last = n - 1;
  return {
    name, weapon, totalFrames: n, loop: false,
    landmarks: {
      startupEnd: Math.round(last * 0.3), activeStart: Math.round(last * 0.3),
      activeEnd: Math.round(last * 0.5), recoveryEnd: last,
    },
    keyframes: [{ frame: 0, easing: 'linear', ...createEmptyPose() }],
  };
}

export const clonePose = (pose) => structuredClone(pose);
export const cloneClip = (clip) => structuredClone(clip);

// ---------- chuẩn hóa / kiểm tra ----------
const fin = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
const vec3 = (a) => (Array.isArray(a) ? [fin(a[0]), fin(a[1]), fin(a[2])] : [0, 0, 0]);

/** [x,y,z,w] chuẩn hóa, w >= 0; null nếu hỏng. */
export function normQuat(q) {
  if (!Array.isArray(q) || q.length !== 4 || !q.every((v) => Number.isFinite(+v))) return null;
  const [x, y, z, w] = q.map(Number);
  const L = Math.hypot(x, y, z, w);
  if (L < 1e-8) return null;
  const s = (w < 0 ? -1 : 1) / L;
  return [x * s, y * s, z * s, w * s];
}

function normWeapon(w) {
  if (!w || typeof w !== 'object') return undefined;
  return {
    attach: WEAPON_ATTACH.includes(w.attach) ? w.attach : 'hand.R',
    pos: vec3(w.pos),
    rot: normQuat(w.rot) || [0, 0, 0, 1],
  };
}

function normKeyframe(k) {
  const bones = {};
  for (const [bn, q] of Object.entries(k.bones || {})) {
    if (!BONE_SET.has(bn)) continue; // xương lạ: bỏ
    const nq = normQuat(q);
    if (nq) bones[bn] = nq;
  }
  const out = {
    frame: Math.round(k.frame),
    easing: VALID_EASINGS.includes(k.easing) ? k.easing : 'linear',
    rootPos: vec3(k.rootPos),
    bones,
  };
  const w = normWeapon(k.weapon);
  if (w) out.weapon = w;
  return out;
}

function normClip(c, i) {
  if (!c || !Array.isArray(c.keyframes)) throw new Error(`clip ${i}: thiếu keyframes`);
  const byFrame = new Map();
  for (const k of c.keyframes) {
    if (!k || !Number.isFinite(+k.frame) || +k.frame < 0) continue;
    const nk = normKeyframe(k);
    byFrame.set(nk.frame, nk); // trùng khung: bản sau thắng
  }
  const keyframes = [...byFrame.values()].sort((a, b) => a.frame - b.frame);
  const maxF = keyframes.length ? keyframes[keyframes.length - 1].frame : 0;
  const totalFrames = Math.max(maxF + 1, Math.round(fin(c.totalFrames, 1)));
  const out = {
    ...c,
    name: typeof c.name === 'string' && c.name ? c.name : `Clip_${i}`,
    weapon: typeof c.weapon === 'string' ? c.weapon : 'kiem',
    totalFrames,
    loop: !!c.loop,
    keyframes,
  };
  if (c.landmarks && typeof c.landmarks === 'object') {
    const cl = (v) => Math.min(totalFrames - 1, Math.max(0, Math.round(fin(v))));
    const l = c.landmarks;
    out.landmarks = {
      startupEnd: cl(l.startupEnd), activeStart: cl(l.activeStart),
      activeEnd: cl(l.activeEnd), recoveryEnd: cl(l.recoveryEnd),
    };
  }
  return out;
}

/** Nhận tài liệu {version:1, clips:[...]} hoặc một clip lẻ; trả tài liệu đã chuẩn hóa. Ném lỗi nếu sai lược đồ. */
export function normalizeClipDoc(raw) {
  if (typeof raw === 'string') raw = JSON.parse(raw);
  if (!raw || typeof raw !== 'object') throw new Error('Tệp clip không phải object JSON');
  if (Array.isArray(raw.keyframes)) raw = { version: 1, fps: 30, rig: 'Nguoi_rig', clips: [raw] };
  if (raw.version !== undefined && raw.version !== 1) throw new Error(`Chỉ hỗ trợ version 1 (gặp ${raw.version})`);
  if (!Array.isArray(raw.clips)) throw new Error('Thiếu mảng clips');
  if (raw.rig && raw.rig !== 'Nguoi_rig') throw new Error(`Rig ${raw.rig} không phải Nguoi_rig`);
  return { ...raw, version: 1, fps: Math.max(1, fin(raw.fps, 30)), rig: 'Nguoi_rig', clips: raw.clips.map(normClip) };
}

// ---------- thao tác keyframe (sửa trực tiếp clip) ----------
export function getKeyframeAt(clip, frame) {
  return clip.keyframes.find((k) => k.frame === frame) || null;
}

export function upsertKeyframe(clip, pose, frame, easing) {
  frame = Math.max(0, Math.round(frame));
  const old = getKeyframeAt(clip, frame);
  const p = clonePose(pose);
  const kf = {
    frame,
    easing: VALID_EASINGS.includes(easing) ? easing : old?.easing || 'linear',
    rootPos: p.rootPos ? [...p.rootPos] : [0, 0, 0],
    bones: p.bones || {},
  };
  if (p.weapon) kf.weapon = p.weapon;
  if (old) clip.keyframes[clip.keyframes.indexOf(old)] = kf;
  else {
    clip.keyframes.push(kf);
    clip.keyframes.sort((a, b) => a.frame - b.frame);
  }
  if (frame >= clip.totalFrames) clip.totalFrames = frame + 1;
  return kf;
}

export function deleteKeyframe(clip, frame) {
  const i = clip.keyframes.findIndex((k) => k.frame === frame);
  if (i < 0) return false;
  clip.keyframes.splice(i, 1);
  return true;
}

/** 'startup' | 'active' | 'recovery'; null nếu clip không có landmarks. */
export function getAttackPhase(clip, frame) {
  const l = clip.segments?.find((s) => frame >= s.start && frame <= s.end) || clip.landmarks; // clip combo: mỗi đòn một đoạn
  if (!l) return null;
  if (frame < l.activeStart) return 'startup';
  if (frame <= l.activeEnd) return 'active';
  return 'recovery';
}

// ---------- khung đòn 60Hz: 3 pha (docs/thiet-ke/khung-don-danh.md) ----------
// Người dùng chốt 23/12: mọi đòn VÀO THẾ 20 khung + ĐÁNH 8 khung (khung cuối = khung chạm, số 27) + THU THẾ = active - 1 + recovery.
// Đây là khung người dùng vẽ; game tự co giãn pha vào thế theo luật (startup) khi chạy.
export const WINDUP_FRAMES = 20;
export const STRIKE_FRAMES = 8;
export function attackPhases(startup, active, recovery) {
  return { windup: WINDUP_FRAMES, strike: STRIKE_FRAMES, recover: active - 1 + recovery };
}
/** Nhịp cũ (trước 23/12, tính từ startup): chỉ để nhận ra clip khung CHƯA sửa và sinh lại; đừng dùng cho clip mới. */
export function legacyAttackPhases(startup, active, recovery) {
  const s = Math.max(13, startup);
  const strike = Math.min(6, Math.round(s * 0.4)) + 1;
  return { windup: s + 1 - strike, strike, recover: active - 1 + recovery };
}
const MOVE = (phasesFn) => (moveId, label, weapon, startup, active, recovery) => {
  const { windup, strike, recover } = phasesFn(startup, active, recovery);
  const totalFrames = windup + strike + recover;
  return {
    moveId, label, weapon, fps: 60, startup, active, recovery, totalFrames,
    landmarks: { startupEnd: windup - 1, activeStart: windup, activeEnd: windup + strike - 1, recoveryEnd: totalFrames - 1 },
  };
};
/** Quyền, đại kiếm: khung theo docs/thiet-ke/vu-khi-uu-khuyet.md 3.3. */
const ATTACK_ROWS = [
  ['kiem_1', 'Kiếm Đòn 1', 'kiem', 8, 3, 13], ['kiem_2', 'Kiếm Đòn 2', 'kiem', 9, 3, 15], ['kiem_3', 'Kiếm Đòn 3', 'kiem', 10, 3, 16], ['kiem_4', 'Kiếm Đòn 4', 'kiem', 12, 4, 22],
  ['kiem_bo', 'Kiếm Bổ xuống', 'kiem', 14, 4, 22], ['kiem_hat', 'Kiếm Hất tung', 'kiem', 10, 4, 22], ['kiem_nhay', 'Kiếm Đánh trên không', 'kiem', 7, 4, 14],
  ['dao_1', 'Đao Đòn 1', 'dao', 13, 4, 18], ['dao_2', 'Đao Đòn 2', 'dao', 14, 4, 20], ['dao_3', 'Đao Đòn 3', 'dao', 17, 5, 26],
  ['thuong_1', 'Thương Đòn 1', 'thuong', 9, 3, 14], ['thuong_2', 'Thương Đòn 2', 'thuong', 11, 4, 16], ['thuong_3', 'Thương Đòn 3', 'thuong', 12, 4, 22],
  ['quyen_1', 'Quyền Đòn 1', 'none', 5, 2, 9], ['quyen_2', 'Quyền Đòn 2', 'none', 6, 2, 10], ['quyen_3', 'Quyền Đòn 3', 'none', 7, 3, 11], ['quyen_4', 'Quyền Đòn 4', 'none', 8, 3, 13], ['quyen_5', 'Quyền Đòn 5', 'none', 10, 4, 18],
  ['daikiem_1', 'Đại kiếm Đòn 1', 'daikiem', 18, 5, 28], ['daikiem_2', 'Đại kiếm Đòn 2', 'daikiem', 20, 5, 30], ['daikiem_3', 'Đại kiếm Đòn 3', 'daikiem', 24, 6, 36],
];
const buildSpecs = (phasesFn) => Object.fromEntries(ATTACK_ROWS.map(([id, ...a]) => [`f_${id}`, MOVE(phasesFn)(`core:f_${id}`, ...a)]));
/** Mọi đòn cần làm hoạt ảnh. Tên clip = mã đòn trong game bỏ "core:". */
export const ATTACK_SPECS = buildSpecs(attackPhases);
export const LEGACY_ATTACK_SPECS = buildSpecs(legacyAttackPhases);
/** Chuỗi đòn của từng vũ khí: ghép combo và Chơi thử cùng dùng. */
export const COMBO_CLIPS = Object.fromEntries(['kiem', 'dao', 'thuong', 'quyen', 'daikiem'].map((w) => [w, Object.keys(ATTACK_SPECS).filter((n) => new RegExp(`^f_${w}_[0-9]$`).test(n))]));
/** Vũ khí của chuỗi chứa clip này ('f_dao_2', 'f_dao_combo' → 'dao'); null nếu không thuộc chuỗi nào. */
export const comboOf = (name) => { const w = /^f_([a-z]+)_(?:[0-9]|combo)$/.exec(name)?.[1]; return COMBO_CLIPS[w] ? w : null; };

const OLD_NAMES = { Sword_Combo1: 'kiem_1', Sword_Combo2: 'kiem_2', Sword_Combo3: 'kiem_3', Sword_Combo4: 'kiem_4', Sword_Plunge: 'kiem_bo', Sword_Launch: 'kiem_hat', Sword_Air: 'kiem_nhay', Saber_Combo1: 'dao_1', Saber_Combo2: 'dao_2', Saber_Combo3: 'dao_3', Spear_Combo1: 'thuong_1', Spear_Combo2: 'thuong_2', Spear_Combo3: 'thuong_3' };
export const MOVE_FRAME_SPECS = { ...ATTACK_SPECS, ...Object.fromEntries(Object.entries(OLD_NAMES).map(([o, n]) => [o, ATTACK_SPECS[`f_${n}`]])) };
export const getMoveFrameSpec = (clipName) => MOVE_FRAME_SPECS[clipName] || null;

/**
 * Clip mới đúng số khung của spec: ánh xạ tuyến tính từng pha Startup / Active / Recovery của clip gốc
 * (theo landmarks gốc; thiếu landmarks thì co giãn đều) rồi lấy mẫu mỗi khung bằng sampleClipPoseFn(clip, frameFloat).
 */
export function retimeClipToSpec(clip, spec, sampleClipPoseFn) {
  const last = Math.max(0, clip.totalFrames - 1);
  const l = clip.landmarks;
  const sl = spec.landmarks;
  const nLast = spec.totalFrames - 1;
  const src = l ? [0, l.activeStart, l.activeEnd, last] : [0, (last * sl.activeStart) / nLast, (last * sl.activeEnd) / nLast, last];
  const dst = [0, sl.activeStart, sl.activeEnd, nLast];
  const mapFrame = (f) => {
    let i = 0;
    while (i < 2 && f > dst[i + 1]) i++;
    const t = dst[i + 1] > dst[i] ? (f - dst[i]) / (dst[i + 1] - dst[i]) : 0;
    return src[i] + (src[i + 1] - src[i]) * t;
  };
  const keyframes = [];
  for (let f = 0; f <= nLast; f++) {
    keyframes.push({ frame: f, easing: 'linear', ...clonePose(sampleClipPoseFn(clip, mapFrame(f))) });
  }
  return {
    ...cloneClip({ ...clip, keyframes: [] }),
    weapon: spec.weapon, moveId: spec.moveId, fps: spec.fps,
    totalFrames: spec.totalFrames, landmarks: { ...sl }, keyframes,
  };
}

// ---------- giới hạn giải phẫu: độ, [min,max] cho Euler 'XYZ' cục bộ của delta ----------
// Đo trục trên anime_hero.glb (+X nhân vật = trái, +Z = trước) và clip thật:
//   forearm/shin +rx = gập khuỷu/gối; thigh −rx = gập đùi ra trước, thigh.R +rz = dạng; hand rz = gập/duỗi cổ tay,
//   hand rx = nghiêng trụ/quay (lật / úp bàn tay thì forearm.001 xoay, xem rig_math._pronate); foot +rx = gập xuống; toe +rx = gập ngón lên. Khung .L = gương .R => Euler (x, −y, −z).
// shortcut: kẹp từng trục Euler không biểu diễn được nón vai/hông; cần chặn "tay xuyên lưng" thì đổi sang swing-twist.
const R3 = (x, y, z) => ({ x, y, z });
const LIMITS_R = {
  spine: R3([-180, 180], [-180, 180], [-180, 180]),
  // xoắn (Y) chia đều các đốt: thân ±25 x3 ≈ 75, cổ + đầu ±30 x3 ≈ 90 (người quay cổ ~80 mỗi phía)
  'spine.001': R3([-45, 45], [-25, 25], [-40, 40]),
  'spine.002': R3([-45, 45], [-25, 25], [-40, 40]),
  'spine.003': R3([-45, 45], [-25, 25], [-40, 40]),
  'spine.004': R3([-45, 45], [-30, 30], [-35, 35]),
  'spine.005': R3([-45, 45], [-30, 30], [-35, 35]),
  'spine.006': R3([-45, 45], [-30, 30], [-35, 35]),
  'shoulder.R': R3([-35, 35], [-35, 35], [-35, 35]),
  'upper_arm.R': R3([-180, 180], [-90, 90], [-180, 180]),
  'upper_arm.R.001': R3([0, 0], [0, 0], [0, 0]), // bắp tay, đùi, bắp chân là khối cứng: không xoắn giữa thân cơ
  'thigh.R.001': R3([0, 0], [0, 0], [0, 0]),
  'shin.R.001': R3([0, 0], [0, 0], [0, 0]),
  'forearm.R': R3([-5, 145], [0, 0], [0, 0]), // khuỷu, gối là bản lề như rig Rain: chỉ gập X; lật bàn tay đi qua forearm.001
  'forearm.R.001': R3([-5, 5], [-85, 85], [-5, 5]),
  'hand.R': R3([-35, 35], [-25, 25], [-75, 75]),
  'thigh.R': R3([-125, 35], [-45, 45], [-25, 55]),
  'shin.R': R3([-3, 145], [0, 0], [0, 0]),
  'foot.R': R3([-45, 45], [-25, 25], [-25, 25]),
  'toe.R': R3([-35, 55], [-5, 5], [-5, 5]),
  'thumb.01.R': R3([-15, 70], [-35, 45], [-40, 45]),
  'thumb.02.R': R3([-5, 75], [0, 0], [-10, 10]),
  'thumb.03.R': R3([-10, 85], [0, 0], [0, 0]),
};
for (const f of ['index', 'middle', 'ring', 'pinky']) {
  LIMITS_R[`${f}.01.R`] = R3([-15, 95], [0, 0], [-18, 18]);
  LIMITS_R[`${f}.02.R`] = R3([0, 112], [0, 0], [0, 0]);
  LIMITS_R[`${f}.03.R`] = R3([0, 85], [0, 0], [0, 0]);
}
const flipRange = ([a, b]) => [-b, -a];
export const BONE_LIMITS = {};
for (const [bn, lim] of Object.entries(LIMITS_R)) {
  BONE_LIMITS[bn] = lim;
  const m = mirrorBoneName(bn);
  if (m !== bn) BONE_LIMITS[m] = { x: [...lim.x], y: flipRange(lim.y), z: flipRange(lim.z) };
}
export const getBoneLimits = (bn) => BONE_LIMITS[bn] || null;

const clampDeg = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
/** [rx,ry,rz] (độ) đã kẹp theo BONE_LIMITS; xương không có giới hạn thì giữ nguyên. */
export function clampEulerDeg(bn, rx, ry, rz) {
  const l = BONE_LIMITS[bn];
  if (!l) return [rx, ry, rz];
  return [clampDeg(rx, l.x), clampDeg(ry, l.y), clampDeg(rz, l.z)];
}

// ---------- dáng bàn tay: Euler độ [rx,ry,rz] của đốt .01/.02/.03, viết cho tay PHẢI ----------
// Tay trái dùng cùng số, đổi dấu ry, rz (ySign = zSign = −1 cho .L; rx giữ nguyên vì +rx gập ở cả hai tay).
export const HAND_SIDE_SIGN = { R: { x: 1, y: 1, z: 1 }, L: { x: 1, y: -1, z: -1 } };
const FG = (a, b, c) => [[a, 0, 0], [b, 0, 0], [c, 0, 0]];
// fist, kiem, dao, thuong: số tính trên lưới ALexzart bằng rig_alexzart/7_the_nam.py (khép từng đốt tới khi chạm cán).
export const HAND_PRESETS = {
  open: {
    label: 'Xòe', thumb: [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
    index: [[0, 0, 6], [0, 0, 0], [0, 0, 0]], middle: FG(0, 0, 0), ring: [[0, 0, -5], [0, 0, 0], [0, 0, 0]], pinky: [[0, 0, -10], [0, 0, 0], [0, 0, 0]],
  },
  relaxed: {
    label: 'Thả lỏng', thumb: [[10, 5, 10], [10, 0, 0], [12, 0, 0]],
    index: FG(15, 20, 10), middle: FG(18, 25, 12), ring: FG(22, 30, 14), pinky: FG(26, 35, 16),
  },
  fist: {
    label: 'Nắm chặt', thumb: [[-10, -31, -6], [55, 0, 0], [54, 0, 0]],
    index: FG(70, 108, 38), middle: FG(72, 108, 38), ring: FG(72, 108, 38), pinky: FG(74, 108, 38),
  },
  kiem: {
    label: 'Cầm kiếm', thumb: [[4, -35, -8], [19, 0, 0], [18, 0, 0]],
    index: FG(40, 52, 48), middle: FG(52, 50, 74), ring: FG(46, 60, 54), pinky: FG(44, 32, 60),
  },
  dao: {
    label: 'Cầm đao', thumb: [[5, -35, -8], [16, 0, 0], [24, 0, 0]],
    index: FG(38, 52, 44), middle: FG(50, 52, 68), ring: FG(44, 60, 50), pinky: FG(42, 34, 54),
  },
  thuong: {
    label: 'Cầm thương', thumb: [[17, 10, -2], [0, 0, 0], [0, 0, 0]],
    index: FG(34, 56, 30), middle: FG(48, 52, 64), ring: FG(42, 60, 46), pinky: FG(40, 34, 54),
  },
};

HAND_PRESETS.daikiem = { ...HAND_PRESETS.kiem, label: 'Cầm đại kiếm' };

// Dáng nắm trước vòng 168 (4 ngón trỏ → út): chỉ để nhận ra trong clip cũ rồi thay bằng dáng mới.
const OLD_GRIPS = { fist: [[90, 100, 70], [92, 102, 72], [94, 104, 74], [95, 105, 75]], kiem: [[70, 90, 55], [78, 95, 60], [82, 98, 62], [86, 100, 64]], dao: [[65, 85, 50], [72, 90, 55], [78, 94, 58], [82, 96, 60]], thuong: [[60, 80, 45], [65, 85, 50], [70, 88, 52], [72, 90, 55]] };
const OLD_FINGERS = ['index', 'middle', 'ring', 'pinky'];
function quatXYZ(x, y, z) { // qx·qy·qz, cùng thứ tự Euler 'XYZ' của three.js
  const [a, b, c] = [x, y, z].map((d) => (d * Math.PI) / 360);
  const [s1, s2, s3] = [a, b, c].map(Math.sin); const [c1, c2, c3] = [a, b, c].map(Math.cos);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
}
/** Vũ khí cầm tay phải (có dáng nắm riêng). */
export const ARMED = ['kiem', 'dao', 'thuong', 'daikiem'];
/** 15 góc ngón (delta [x,y,z,w]) của một dáng tay: { 'index.01.R': [...], ... }. */
export function handPresetQuats(presetId, side, k = 1) {
  const sg = HAND_SIDE_SIGN[side]; const out = {};
  for (const f of FINGERS) HAND_PRESETS[presetId][f].forEach(([x, y, z], j) => { out[`${f}.0${j + 1}.${side}`] = quatXYZ(x * k * sg.x, y * k * sg.y, z * k * sg.z); });
  return out;
}
/** Thay dáng nắm cũ trong clip bằng dáng mới (sửa trực tiếp); tay phải cầm vũ khí mà clip không có khóa ngón thì gắn luôn dáng cầm. Chạy lại không đổi gì. Trả số khung đã đổi. */
export function regripClip(clip) {
  let n = 0;
  const armed = ARMED.includes(clip.weapon);
  const noFingers = !clip.keyframes.some((k) => Object.keys(k.bones).some((b) => /^(?:thumb|index|middle|ring|pinky)[.]\d+[.]R$/.test(b)));
  for (const k of clip.keyframes) {
    for (const side of ['R', 'L']) {
      const deg = OLD_FINGERS.flatMap((f) => [1, 2, 3].map((j) => { const q = k.bones[`${f}.0${j}.${side}`]; return q ? (2 * Math.atan2(Math.hypot(q[0], q[1], q[2]), Math.abs(q[3])) * 180) / Math.PI : 0; }));
      let put = side === 'R' && armed && noFingers ? [clip.weapon, 1] : null;
      for (const [id, g] of Object.entries(OLD_GRIPS)) {
        const want = g.flat(); const r = deg.reduce((a, v) => a + v, 0) / want.reduce((a, v) => a + v, 0);
        if (!put && r > 0.6 && want.every((v, i) => Math.abs(deg[i] - v * r) < 1)) put = side === 'R' && armed ? [clip.weapon, 1] : [id, Math.min(1, r)];
      }
      if (put) { Object.assign(k.bones, handPresetQuats(put[0], side, put[1])); n++; }
    }
  }
  return n;
}

// Bấm vào thân xương chi => kéo đầu chi bằng IK của chuỗi này.
export const SEGMENT_TO_IK_CHAIN = {};
for (const s of ['R', 'L']) {
  for (const bn of [`upper_arm.${s}`, `upper_arm.${s}.001`, `forearm.${s}`, `forearm.${s}.001`, `hand.${s}`]) SEGMENT_TO_IK_CHAIN[bn] = `arm.${s}`;
  for (const bn of [`thigh.${s}`, `thigh.${s}.001`, `shin.${s}`, `shin.${s}.001`, `foot.${s}`]) SEGMENT_TO_IK_CHAIN[bn] = `leg.${s}`;
}
