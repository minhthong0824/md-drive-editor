// Clip khung của các đòn: thêm nếu thiếu; sinh lại theo nhịp mới (vào thế 20 + đánh 8) CHỈ khi chắc chắn người dùng chưa sửa.
// "Chưa sửa" = clip khớp từng khung với clip mà công thức CŨ (LEGACY_ATTACK_SPECS) sinh ra. Không chắc thì giữ nguyên.
import { ATTACK_SPECS, LEGACY_ATTACK_SPECS, COMBO_CLIPS, clonePose } from './clip_schema.js';
import { attackTemplate, composeCombo } from './tween_engine.js';

const EPS = 1e-4; // serve.py làm tròn 5 chữ số thập phân khi lưu
const same = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= EPS;
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ks = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => a[k] !== undefined || b[k] !== undefined));
    return [...ks].every((k) => same(a[k], b[k]));
  }
  return false;
};
const sameClip = (a, b) => ['totalFrames', 'landmarks', 'segments', 'keyframes'].every((k) => same(a[k], b[k]));
const srcOf = (name, find) => { const m = /^f_kiem_([1-4])$/.exec(name); return m ? find(`Sword_Combo${m[1]}`) : null; };

/** Clip khung đòn `name` còn y nguyên bản công thức cũ sinh ra? (dáng idle lấy từ chính khung cuối của clip). */
export function isUntouchedLegacy(clip, name, find) {
  const spec = LEGACY_ATTACK_SPECS[name];
  const lastKf = clip.keyframes.find((k) => k.frame === spec.totalFrames - 1);
  if (!lastKf) return false;
  return sameClip(attackTemplate(name, spec, clonePose(lastKf), srcOf(name, find)), clip);
}

const onNewSpec = (c, spec) => c.totalFrames === spec.totalFrames && same(c.landmarks, spec.landmarks);

/**
 * clips: mảng clip của người dùng (sửa tại chỗ). find(name): tìm clip (cả bộ gốc). idleFor(weapon): dáng idle cho clip mới.
 * onSet(clip): gọi với mỗi clip được thêm / sinh lại. Trả { added, regenerated, combos } (tên clip).
 */
export function refreshAttackTemplates(clips, { find, idleFor, onSet = () => {} }) {
  const out = { added: [], regenerated: [], combos: [] };
  const get = (n) => clips.find((c) => c.name === n);
  const setClip = (c) => { const i = clips.findIndex((x) => x.name === c.name); if (i >= 0) clips[i] = c; else clips.push(c); onSet(c); };
  // combo chưa sửa = khớp bản ghép từ các đòn lẻ hiện tại: xác định TRƯỚC khi đổi đòn lẻ
  const comboFree = {};
  for (const [w, names] of Object.entries(COMBO_CLIPS)) {
    const cur = get(`f_${w}_combo`);
    const singles = names.map(find);
    comboFree[w] = !!cur && singles.every((c) => c?.landmarks) && sameClip(composeCombo(singles, cur.name), cur);
  }
  for (const [name, spec] of Object.entries(ATTACK_SPECS)) {
    const cur = get(name);
    if (!cur) { setClip(attackTemplate(name, spec, idleFor(spec.weapon), srcOf(name, find))); out.added.push(name); continue; }
    if (onNewSpec(cur, spec) || !isUntouchedLegacy(cur, name, find)) continue;
    setClip(attackTemplate(name, spec, idleFor(spec.weapon), srcOf(name, find)));
    out.regenerated.push(name);
  }
  for (const [w, names] of Object.entries(COMBO_CLIPS)) {
    const n = `f_${w}_combo`;
    const redo = names.some((x) => out.regenerated.includes(x) || out.added.includes(x));
    if (!get(n)) { setClip(composeCombo(names.map(find), n)); out.combos.push(n); continue; }
    // chỉ ghép lại khi combo chưa sửa và mọi đòn lẻ đã ở nhịp mới (có đòn đã sửa còn nhịp cũ thì giữ nguyên combo)
    if (redo && comboFree[w] && names.every((x) => onNewSpec(find(x), ATTACK_SPECS[x]))) { setClip(composeCombo(names.map(find), n)); out.combos.push(n); }
  }
  return out;
}
