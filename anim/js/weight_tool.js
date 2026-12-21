// Tab "Weight" của Anim Studio: tô weight da lên lưới đang xem, thấy ngay khi phát clip / chỉnh dáng.
// Lõi tính toán ở weight_paint.js (có test). Lưu: POST /api/clips/weights_<model>.json (serve.py → ArtSource/anime-hero/weights, web → Drive).
import * as THREE from 'three';
import { MAX_INF, dab, smoothRow, limitTop, lostOnMobile, mirrorName, falloff, posKey, toJson } from './weight_paint.js';

const $ = (s) => document.querySelector(s);
const WARN = 0.05;   // phần weight bị bỏ ở mức Mobile (2 xương / đỉnh) coi là đáng kể

export function createWeightTool({ scene, panes, toast, isTabOn, pickJoint, restoreMaterial }) {
  const T = { on: false, op: 'add', radius: 0.04, strength: 0.3, target: 0.5, mirror: true, warn: false, bone: -1 };
  let M = null;   // dữ liệu của lưới đang nạp
  const undo = [], redo = [];
  let stroke = null;
  const rc = new THREE.Raycaster();
  const cursor = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.35, depthTest: false }));
  cursor.renderOrder = 998; cursor.visible = false; scene.add(cursor);
  const heatMat = new THREE.MeshLambertMaterial({ vertexColors: true });

  // ---------- nạp lưới ----------
  function setModel(model, gltfJson, modelName) {
    M = null; undo.length = redo.length = 0; stroke = null;
    let mesh = null;
    model.traverse((o) => { if (o.isSkinnedMesh && !mesh) mesh = o; });
    if (!mesh) return;
    const g = mesh.geometry, n = g.attributes.position.count, nb = mesh.skeleton.bones.length;
    const skin = gltfJson?.skins?.[0];
    const names = skin ? skin.joints.map((i) => gltfJson.nodes[i].name) : mesh.skeleton.bones.map((b) => b.name);
    // gộp đỉnh trùng vị trí (đường nối UV): tô một lần cho cả nhóm, không thì da hở ở đường nối
    const P = g.attributes.position.array, rep = new Int32Array(n), first = new Map(), members = [];
    for (let i = 0; i < n; i++) {
      const k = posKey(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], 1e-6);
      let r = first.get(k);
      if (r === undefined) { r = members.length; first.set(k, r); members.push([]); }
      rep[i] = r; members[r].push(i);
    }
    const R = members.length, W = new Float32Array(R * nb), pos = new Float32Array(R * 3);
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    for (let r = 0; r < R; r++) {
      const i = members[r][0];
      pos.set([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], r * 3);
      for (let k = 0; k < 4; k++) W[r * nb + si.getComponent(i, k)] += sw.getComponent(i, k);
    }
    const nbr = Array.from({ length: R }, () => new Set());
    const idx = g.index ? g.index.array : null;
    const tri = idx ? idx.length : n;
    for (let t = 0; t < tri; t += 3) {
      const a = rep[idx ? idx[t] : t], b = rep[idx ? idx[t + 1] : t + 1], c = rep[idx ? idx[t + 2] : t + 2];
      nbr[a].add(b).add(c); nbr[b].add(a).add(c); nbr[c].add(a).add(b);
    }
    // lưới ô 5 mm để tìm đỉnh gần nhất (đối xứng, nạp tệp)
    const cell = 0.005, grid = new Map(), ck = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (let r = 0; r < R; r++) { const k = ck(pos[r * 3], pos[r * 3 + 1], pos[r * 3 + 2]); (grid.get(k) || grid.set(k, []).get(k)).push(r); }
    const nearest = (x, y, z, tol) => {
      let best = -1, bd = tol * tol;
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const r of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) || []) {
          const d = (pos[r * 3] - x) ** 2 + (pos[r * 3 + 1] - y) ** 2 + (pos[r * 3 + 2] - z) ** 2;
          if (d < bd) { bd = d; best = r; }
        }
      }
      return best;
    };
    const mirror = new Int32Array(R);
    let noMirror = 0;
    for (let r = 0; r < R; r++) { mirror[r] = nearest(-pos[r * 3], pos[r * 3 + 1], pos[r * 3 + 2], 0.003); if (mirror[r] < 0) noMirror++; }
    const byName = new Map(names.map((nm, i) => [nm, i]));
    const mirrorBone = names.map((nm) => byName.get(mirrorName(nm)) ?? -1);
    const deform = new Set();
    for (let r = 0; r < R; r++) for (let b = 0; b < nb; b++) if (W[r * nb + b] > 0) deform.add(b);
    // phần thiếu khi bớt hết weight dồn về xương cha gần nhất có da
    const parentOf = names.map((_, b) => {
      for (let o = mesh.skeleton.bones[b].parent; o?.isBone; o = o.parent) { const p = mesh.skeleton.bones.indexOf(o); if (deform.has(p)) return p; }
      return -1;
    });
    const heat = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    M = { mesh, g, n, nb, names, rep, members, R, W, pos, nbr, nearest, mirror, mirrorBone, deform, parentOf, heat, edited: new Set(), model: modelName, origColor: g.attributes.color, origMat: mesh.material, wp: new Float32Array(R * 3) };
    fillBones();
    if (T.bone < 0 || !deform.has(T.bone)) T.bone = byName.get('upper_arm.L') ?? [...deform][0];
    $('#wpBone').value = T.bone;
    if (noMirror) console.warn(`weight: ${noMirror} đỉnh không tìm được đỉnh đối xứng (lệch > 3 mm)`);
    if (T.on) { T.on = false; setOn(true); }
    status();
  }

  function fillBones() {
    const opts = [...M.deform].sort((a, b) => a - b).map((b) => `<option value="${b}">${M.names[b]}</option>`);
    $('#wpBone').innerHTML = opts.join('');
  }

  // ---------- hiển thị ----------
  const rowOf = (r) => M.W.subarray(r * M.nb, r * M.nb + M.nb);
  const tmp = new Float32Array(512);
  function writeRep(r) {
    const row = tmp.subarray(0, M.nb); row.set(rowOf(r));
    const top = limitTop(row, MAX_INF);
    const si = M.g.attributes.skinIndex, sw = M.g.attributes.skinWeight;
    const col = color(r);
    for (const i of M.members[r]) {
      for (let k = 0; k < 4; k++) { si.setComponent(i, k, top[k] ? top[k][0] : 0); sw.setComponent(i, k, top[k] ? top[k][1] : 0); }
      M.heat.setXYZ(i, col[0], col[1], col[2]);
    }
  }
  const c3 = new THREE.Color();
  function color(r) {
    const row = rowOf(r);
    if (T.warn) {
      const lost = lostOnMobile(row);
      if (lost < WARN) return [0.35, 0.37, 0.42];
      const t = Math.min(1, lost / 0.3);
      return [0.6 + 0.4 * t, 0.2 * (1 - t), 0.6 + 0.3 * t];
    }
    const w = row[T.bone] || 0;
    if (w <= 0) return [0.05, 0.05, 0.35];
    c3.setHSL((1 - w) * 0.6667, 1, 0.5);   // xanh lam 0 → lục 0,5 → đỏ 1, như Blender
    return [c3.r, c3.g, c3.b];
  }
  function flush(all) {
    if (all) for (let r = 0; r < M.R; r++) writeRep(r);
    M.g.attributes.skinIndex.needsUpdate = M.g.attributes.skinWeight.needsUpdate = true;
    M.heat.needsUpdate = true;
  }
  function setOn(on) {
    if (!M || on === T.on) return;
    T.on = on;
    if (on) { M.origColor = M.g.attributes.color; M.origMat = M.mesh.material; M.g.setAttribute('color', M.heat); M.mesh.material = heatMat; flush(true); }
    else {
      if (M.origColor) M.g.setAttribute('color', M.origColor); else M.g.deleteAttribute('color');
      M.mesh.material = M.origMat; restoreMaterial?.(); cursor.visible = false;
    }
    $('#wpOn').checked = on;
  }
  function status() {
    if (!M) return;
    let cnt = 0, worst = 0;
    for (let r = 0; r < M.R; r++) { const l = lostOnMobile(rowOf(r)); if (l >= WARN) cnt++; worst = Math.max(worst, l); }
    $('#wpStatus').textContent = `Xương: ${M.names[T.bone]} · đỉnh đã sửa: ${M.edited.size} · ` +
      `Mobile (2 xương/đỉnh) bỏ ≥ ${WARN * 100}%: ${cnt} đỉnh, nhiều nhất ${Math.round(worst * 100)}%`;
    $('#wpUndo').disabled = !undo.length; $('#wpRedo').disabled = !redo.length;
  }

  // ---------- cọ ----------
  const v = new THREE.Vector3();
  function skinnedWorld() {
    M.mesh.updateMatrixWorld(); M.mesh.skeleton.update();
    for (let r = 0; r < M.R; r++) {
      M.mesh.getVertexPosition(M.members[r][0], v); v.applyMatrix4(M.mesh.matrixWorld);
      M.wp[r * 3] = v.x; M.wp[r * 3 + 1] = v.y; M.wp[r * 3 + 2] = v.z;
    }
  }
  function hitOf(e, pane) {
    const b = pane.el.getBoundingClientRect();
    rc.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), pane.camera);
    return rc.intersectObject(M.mesh, false)[0] || null;
  }
  function touch(r) {
    if (stroke.before.has(r)) return;
    stroke.before.set(r, rowOf(r).slice());
  }
  function paintAt(p, f0) {
    const r2 = T.radius * T.radius, hits = [];
    for (let r = 0; r < M.R; r++) {
      const d = (M.wp[r * 3] - p.x) ** 2 + (M.wp[r * 3 + 1] - p.y) ** 2 + (M.wp[r * 3 + 2] - p.z) ** 2;
      if (d < r2) hits.push([r, falloff(Math.sqrt(d), T.radius) * f0]);
    }
    const apply = (r, bone, f) => {
      touch(r);
      if (T.op === 'smooth') smoothRow(rowOf(r), [...M.nbr[r]].map(rowOf), f);
      else dab(rowOf(r), T.op, bone, f, T.target, M.parentOf[bone]);
      M.edited.add(r); writeRep(r);
    };
    for (const [r, f] of hits) {
      apply(r, T.bone, f);
      const m = M.mirror[r], mb = M.mirrorBone[T.bone];
      if (T.mirror && m >= 0 && m !== r && mb >= 0) apply(m, mb, f);
    }
    flush(false);
  }
  function endStroke() {
    if (!stroke) return;
    const after = new Map();
    for (const r of stroke.before.keys()) { limitTop(rowOf(r), MAX_INF); writeRep(r); after.set(r, rowOf(r).slice()); }
    flush(false);
    if (after.size) { undo.push({ before: stroke.before, after }); redo.length = 0; if (undo.length > 60) undo.shift(); }
    stroke = null; status();
  }
  function swap(from, to, key) {
    const s = from.pop(); if (!s) return;
    for (const [r, row] of s[key]) { rowOf(r).set(row); writeRep(r); }
    flush(false); to.push(s); status();
  }
  function pick(hit, e, pane) {
    const b = pane.el.getBoundingClientRect();
    rc.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), pane.camera);
    const j = pickJoint?.(rc);
    let bone = j ? M.names.indexOf(j) : -1;
    let info = '';
    if (hit) {
      // đỉnh gần điểm chạm nhất trong tam giác
      const f = hit.face; let best = f.a, bd = Infinity;
      for (const i of [f.a, f.b, f.c]) { M.mesh.getVertexPosition(i, v); v.applyMatrix4(M.mesh.matrixWorld); const d = v.distanceToSquared(hit.point); if (d < bd) { bd = d; best = i; } }
      const row = rowOf(M.rep[best]);
      const ws = [...row.keys()].filter((k) => row[k] > 1e-4).sort((a, c) => row[c] - row[a]);
      info = ws.map((k) => `${M.names[k]} ${Math.round(row[k] * 100)}%`).join(' · ');
      if (bone < 0) bone = ws[0];
    }
    if (bone >= 0 && M.deform.has(bone)) selectBone(bone);
    $('#wpInfo').textContent = info ? `Đỉnh chạm: ${info}` : '';
  }
  function selectBone(b) { T.bone = +b; $('#wpBone').value = T.bone; if (T.on) flush(true); status(); }

  for (const pane of panes) {
    const el = pane.el;
    el.addEventListener('pointerdown', (e) => {
      if (!M || !T.on || !isTabOn() || e.button > 0 || e.target.closest('button')) return;
      const hit = hitOf(e, pane);
      if (T.op === 'pick') { if (hit || pickJoint) { pick(hit, e, pane); if (hit) e.stopImmediatePropagation(); } return; }
      if (!hit) return;   // chạm ra ngoài lưới = xoay camera như thường
      e.stopImmediatePropagation();
      el.setPointerCapture(e.pointerId);
      skinnedWorld();
      stroke = { id: e.pointerId, pane, before: new Map(), last: hit.point.clone() };
      paintAt(hit.point, T.strength);
    }, true);
    el.addEventListener('pointermove', (e) => {
      if (!M || !T.on || !isTabOn()) { cursor.visible = false; return; }
      if (stroke?.id === e.pointerId) e.stopImmediatePropagation();
      const hit = hitOf(e, pane);
      cursor.visible = !!hit;
      if (!hit) return;
      cursor.position.copy(hit.point); cursor.scale.setScalar(T.radius);
      if (stroke?.id !== e.pointerId || hit.point.distanceTo(stroke.last) < T.radius * 0.25) return;
      stroke.last.copy(hit.point);
      paintAt(hit.point, T.strength);
    }, true);
    for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, (e) => {
      if (stroke?.id !== e.pointerId) return;
      e.stopImmediatePropagation(); endStroke();
    }, true);
    el.addEventListener('pointerleave', () => { cursor.visible = false; });
  }

  // ---------- lưu / nạp ----------
  const fileName = () => `weights_${(M.model || 'model').replace(/\.glb$/i, '').replace(/[^\w.-]/g, '_')}.json`;
  const doc = () => toJson({ model: M.model, bones: M.names, pos: M.pos, W: M.W, nb: M.nb, ids: $('#wpAll').checked ? [...Array(M.R).keys()] : [...M.edited].sort((a, b) => a - b) });
  async function save() {
    if (!M) return;
    const d = doc();
    if (!d.v.length) return toast('Chưa sửa đỉnh nào (muốn lưu cả lưới thì tích "Lưu toàn bộ").', true);
    try {
      const r = await fetch(`/api/clips/${fileName()}`, { method: 'POST', body: JSON.stringify(d), headers: { 'Content-Type': 'application/json' } });
      const j = await r.json();
      if (!r.ok || j.ok === false) throw new Error(j.error || r.status);
      toast(`Đã lưu weight: ${j.file} (${d.v.length} đỉnh, ${Math.round(j.bytes / 1024)} KB)`);
    } catch (err) { toast(`Lưu weight lỗi: ${err.message}`, true); }
  }
  function apply(d) {
    if (d?.kind !== 'weights' || !Array.isArray(d.v)) throw new Error('không phải tệp weight');
    const map = d.bones.map((nm) => M.names.indexOf(nm));
    const lostBones = d.bones.filter((_, i) => map[i] < 0);
    const before = new Map(); let miss = 0;
    for (const e of d.v) {
      const r = M.nearest(e[0], e[1], e[2], 0.001);
      if (r < 0) { miss++; continue; }
      if (!before.has(r)) before.set(r, rowOf(r).slice());
      const row = rowOf(r); row.fill(0);
      for (let k = 3; k + 1 < e.length; k += 2) if (map[e[k]] >= 0) row[map[e[k]]] += e[k + 1];
      limitTop(row, MAX_INF); M.edited.add(r); writeRep(r);
    }
    const after = new Map([...before.keys()].map((r) => [r, rowOf(r).slice()]));
    undo.push({ before, after }); redo.length = 0;
    flush(false); status();
    toast(`Đã nạp weight: ${before.size} đỉnh${miss ? `, ${miss} đỉnh không khớp lưới này` : ''}${lostBones.length ? `, bỏ xương lạ: ${lostBones.join(', ')}` : ''}`, !!(miss || lostBones.length));
  }
  async function load() {
    if (!M) return;
    try {
      const r = await fetch(`/api/clips/${fileName()}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? `chưa có ${fileName()}` : r.status);
      apply(await r.json());
    } catch (err) { toast(`Nạp weight lỗi: ${err.message}`, true); }
  }
  function download() {
    if (!M) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(doc())], { type: 'application/json' }));
    a.download = fileName(); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- giao diện ----------
  $('#wpOn').onchange = (e) => setOn(e.target.checked);
  $('#wpBone').onchange = (e) => selectBone(e.target.value);
  $('#wpMirrorBone').onclick = () => { const m = M?.mirrorBone[T.bone]; if (m >= 0) selectBone(m); };
  for (const b of document.querySelectorAll('#wpOps button')) b.onclick = () => {
    T.op = b.dataset.op; document.querySelectorAll('#wpOps button').forEach((x) => x.classList.toggle('on', x === b));
  };
  const rng = (id, key, k, fmt) => { const el = $(id); const out = $(`${id}V`); const upd = () => { T[key] = el.value * k; out.textContent = fmt(T[key]); }; el.oninput = upd; upd(); };
  rng('#wpRadius', 'radius', 0.01, (x) => `${Math.round(x * 100)} cm`);
  rng('#wpStrength', 'strength', 0.01, (x) => `${Math.round(x * 100)}%`);
  rng('#wpTarget', 'target', 0.01, (x) => `${Math.round(x * 100)}%`);
  $('#wpMirror').onchange = (e) => { T.mirror = e.target.checked; };
  $('#wpWarn').onchange = (e) => { T.warn = e.target.checked; if (T.on) flush(true); };
  $('#wpUndo').onclick = () => swap(undo, redo, 'before');
  $('#wpRedo').onclick = () => swap(redo, undo, 'after');
  $('#wpSave').onclick = save;
  $('#wpLoad').onclick = load;
  $('#wpDown').onclick = download;
  $('#wpOpen').onclick = () => $('#wpFile').click();
  $('#wpFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) try { apply(JSON.parse(await f.text())); } catch (err) { toast(`Tệp weight lỗi: ${err.message}`, true); } };

  return { setModel, setOn, get on() { return T.on; }, state: T, _m: () => M };
}
