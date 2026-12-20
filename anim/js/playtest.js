// Chơi thử thời gian thực: máy trạng thái idle/run/jump/guard/dodge/attack/skill chạy trên clip đang chỉnh.
import * as THREE from 'three';
import { sampleClipPose, blendPoses } from './tween_engine.js';
import { getAttackPhase } from './clip_schema.js';

const COMBOS = {
  kiem: ['Sword_Combo1', 'Sword_Combo2', 'Sword_Combo3'],
  dao: ['Saber_Combo1', 'Saber_Combo2', 'Saber_Combo3'],
  thuong: ['Spear_Combo1', 'Spear_Combo2'],
};
const SKILL = 'Sword_Plunge';
const KEYS = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyW: 'jump', Space: 'jump', ArrowUp: 'jump', KeyJ: 'attack', KeyU: 'skill', KeyK: 'guard', KeyL: 'dodge',
};
const WEAPON_KEYS = { Digit1: 'kiem', Digit2: 'dao', Digit3: 'thuong' };
const EDGE = new Set(['jump', 'attack', 'skill', 'dodge']);
const JUMP_V = 4.4;
const GRAV = 12;
const RUN_SPEED = 3.0;
const HITSTOP = 0.045;
const HZ = 60;
// Vừa đánh / thủ vừa đi: cùng số với ModelView.ApplyMove2D (StrideMps, 0.85 / 0.7, LegCenterDeg, AnkleH, ToeH) và core:combat2d (attackMoveFactor, guardMoveFactor)
const ATTACK_MOVE = 0.6;
const GUARD_MOVE = 0.4;
const STRIDE_MPS = 2.6;
const LEG_CENTER = (17 * Math.PI) / 180;
const ANKLE_H = 0.085;
const TOE_H = 0.02;

export class PlaytestController {
  /**
   * @param {object} o { rig, charRoot, getClip(name)->clip|null, onHud(state), fallbackFps }
   */
  constructor(o) {
    this.rig = o.rig;
    this.root = o.charRoot;
    this.getClip = o.getClip;
    this.onHud = o.onHud || (() => {});
    this.weapon = 'kiem';
    this.timeScale = 1;
    this.paused = false;
    this.sync60 = false; // Ép nhịp 60Hz + Hitstop + Vệt chém
    this.held = { left: false, right: false, guard: false };
    this.buf = {};
    this.reset();
  }

  reset() {
    this.x = 0; this.y = 0; this.vy = 0;
    this.faceTarget = Math.PI / 2; this.faceY = this.faceTarget;
    this.st = 'idle';
    this.combo = -1; this.comboShow = 0; this.comboTimer = 0; this.queued = false;
    this.clip = null; this.frame = 0; this.speed = 1; this.loop = true;
    this.blendFrom = null; this.blendT = 1; this.blendDur = 0.1;
    this.lastPose = null; this.acc = 0; this.hitstop = 0; this.hitDone = false;
    this.jumpT = 0; this.jumpDur = 1; this.stepping = false; this.legK = 0;
    this.buf = {};
    this._play('Idle_Loop', { loop: true, blend: false });
  }

  // ---------- nhập lệnh ----------
  setInput(action, pressed) {
    if (EDGE.has(action)) { if (pressed) this.buf[action] = 0.2; return; }
    this.held[action] = !!pressed;
  }

  triggerAction(action) { this.setInput(action, true); }
  setWeapon(k) { if (COMBOS[k]) { this.weapon = k; this.onWeapon?.(k); } }

  bindKeyboard(target = window) {
    const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '');
    const dn = (e) => {
      if (typing(e) || e.ctrlKey || e.metaKey) return;
      if (WEAPON_KEYS[e.code]) { this.setWeapon(WEAPON_KEYS[e.code]); return; }
      const a = KEYS[e.code];
      if (!a) return;
      e.preventDefault();
      if (!e.repeat) this.setInput(a, true);
    };
    const up = (e) => { const a = KEYS[e.code]; if (a && !EDGE.has(a)) this.setInput(a, false); };
    target.addEventListener('keydown', dn);
    target.addEventListener('keyup', up);
    return () => { target.removeEventListener('keydown', dn); target.removeEventListener('keyup', up); this.held = { left: false, right: false, guard: false }; };
  }

  // ---------- phát clip ----------
  _clipOrIdle(name) {
    return this.getClip(name) || this.getClip('Idle_Loop');
  }

  _play(name, { loop = false, blend = true, speed = 1, dur = 0.1 } = {}) {
    const c = this._clipOrIdle(name);
    if (!c) return;
    this.blendFrom = blend ? this.lastPose : null;
    this.blendT = blend && this.lastPose ? 0 : 1;
    this.blendDur = dur;
    this.clip = loop ? { ...c, loop: true } : c;
    this.clipName = name;
    this.frame = 0; this.speed = speed; this.loop = loop; this.hitDone = false;
  }

  get fps() { return this.clip?.fps || 30; }
  get lm() { return this.clip?.landmarks || null; }
  get ended() { return !this.loop && this.frame >= (this.clip?.totalFrames ?? 1) - 1; }
  get attacking() { return this.st === 'attack' || this.st === 'skill'; }

  _startAttack(idx) {
    const list = COMBOS[this.weapon];
    this.combo = idx;
    this.st = 'attack';
    this.queued = false;
    this._play(list[idx], { blend: true, dur: 0.07 });
  }

  _eat(a) { if (this.buf[a] > 0) { this.buf[a] = 0; return true; } return false; }

  // ---------- mô phỏng ----------
  _logic(h) {
    for (const k of Object.keys(this.buf)) this.buf[k] = Math.max(0, this.buf[k] - h);
    const dir = (this.held.right ? 1 : 0) - (this.held.left ? 1 : 0);
    const grounded = this.y <= 0 && this.vy <= 0;
    this.stepping = !!dir && grounded && (this.attacking || (this.st === 'guard' && this.held.guard));
    if (this.stepping) this.x = Math.max(-8, Math.min(8, this.x + dir * RUN_SPEED * (this.attacking ? ATTACK_MOVE : GUARD_MOVE) * h));

    if (this.comboShow && !this.attacking) {
      this.comboTimer -= h;
      if (this.comboTimer <= 0) { this.comboShow = 0; this.combo = -1; }
    }

    if (this.attacking) {
      if (this.buf.attack > 0 && this.st === 'attack') { this.buf.attack = 0; if (this.combo + 1 < COMBOS[this.weapon].length) this.queued = true; }
      const cancelAt = this.lm ? this.lm.activeEnd : (this.clip.totalFrames - 1) * 0.5;
      if (this.queued && this.frame >= cancelAt) { this._startAttack(this.combo + 1); this.comboShow = this.combo + 1; return; }
      if (this.ended) {
        this.comboTimer = 0.6; this.comboShow = this.st === 'attack' ? this.combo + 1 : 0;
        this.st = 'idle'; this._play('Idle_Loop', { loop: true });
      }
      return;
    }
    if (this.st === 'dodge') {
      const p = Math.min(1, this.frame / Math.max(1, this.clip.totalFrames * 0.5));
      this.x += Math.sign(Math.sin(this.faceTarget)) * 4.5 * (1 - p) * h;
      if (this.ended) { this.st = 'idle'; this._play('Idle_Loop', { loop: true }); }
      return;
    }
    if (this.st === 'jump') {
      this.x += dir * 2.5 * h;
      if (dir) this.faceTarget = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.vy -= GRAV * h;
      this.y += this.vy * h;
      this.jumpT += h;
      this.frame = Math.min(this.clip.totalFrames - 1, (this.jumpT / this.jumpDur) * (this.clip.totalFrames - 1));
      if (this.y <= 0) { this.y = 0; this.vy = 0; this.st = 'idle'; this._play('Idle_Loop', { loop: true, dur: 0.12 }); }
      return;
    }

    // idle / run / guard — đứng dưới đất
    if (this._eat('dodge')) { this.st = 'dodge'; this._play('Dodge', { speed: 1.6, dur: 0.06 }); return; }
    if (this._eat('skill')) { this.st = 'skill'; this.combo = -1; this._play(SKILL, { dur: 0.08 }); return; }
    if (this._eat('attack')) { this._startAttack(0); this.comboShow = 1; return; }
    if (this._eat('jump') && grounded) {
      this.st = 'jump'; this.vy = JUMP_V; this.jumpT = 0; this.jumpDur = (2 * JUMP_V) / GRAV; this.y = 1e-4;
      this._play('Jump', { dur: 0.08 }); this.speed = 0; return;
    }
    if (this.held.guard) {
      if (this.st !== 'guard') { this.st = 'guard'; this._play('Guard_Loop', { loop: true }); }
      return;
    }
    if (dir) {
      this.x += dir * RUN_SPEED * h;
      this.faceTarget = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      if (this.st !== 'run') { this.st = 'run'; this._play('Run_Loop', { loop: true }); }
    } else if (this.st !== 'idle') { this.st = 'idle'; this._play('Idle_Loop', { loop: true }); }
    this.x = Math.max(-8, Math.min(8, this.x));
  }

  _tick(h) {
    if (this.hitstop > 0) { this.hitstop -= h; return; }
    this._logic(h);
    if (!this.clip) return;
    if (this.st !== 'jump') {
      const prev = this.frame;
      this.frame += h * this.fps * this.speed;
      if (this.loop) this.frame %= this.clip.totalFrames;
      else this.frame = Math.min(this.frame, this.clip.totalFrames - 1);
      // Hitstop một lần ở đỉnh pha Active
      if (this.sync60 && this.attacking && this.lm && !this.hitDone) {
        const mid = (this.lm.activeStart + this.lm.activeEnd) / 2;
        if (prev < mid && this.frame >= mid) { this.hitDone = true; this.hitstop = HITSTOP; }
      }
    }
    if (this.blendT < 1) this.blendT = Math.min(1, this.blendT + h / this.blendDur);
  }

  /** Gọi mỗi khung hình; trả pose đã áp lên rig. */
  update(dt) {
    dt = Math.min(dt, 0.1);
    if (!this.paused) {
      const d = dt * this.timeScale;
      if (this.sync60) {
        this.acc += d;
        const h = 1 / HZ;
        let n = 0;
        while (this.acc >= h && n++ < 12) { this._tick(h); this.acc -= h; }
        if (n >= 12) this.acc = 0;
      } else this._tick(d);
    }
    // quay mặt mượt
    let da = this.faceTarget - this.faceY;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    this.faceY += da * Math.min(1, dt * 14);

    let pose = sampleClipPose(this.clip, this.frame);
    if (this.blendFrom && this.blendT < 1) pose = blendPoses(this.blendFrom, pose, this.blendT);
    this.lastPose = pose;
    this.root.position.set(this.x, this.y, 0);
    this.root.rotation.y = this.faceY;
    if (!this.paused) this.legK = Math.max(0, Math.min(1, this.legK + (this.stepping ? 9 : -9) * dt));
    const run = this.legK > 0 && this.getClip('Run_Loop');
    if (run) pose = this._stepLegs(pose, run); else this.rig.applyPose(pose);
    this._hud();
    return pose;
  }

  /** Ghép chân chạy vào thân trên đang đánh / thủ như trong game; pha chân theo quãng đường nên lùi thì bước lùi. */
  _stepLegs(pose, run) {
    const { rig, root, legK: k } = this;
    const face = Math.sign(Math.sin(this.faceTarget)) || 1;
    const runPose = sampleClipPose({ ...run, loop: true }, ((this.x * face) / STRIDE_MPS) * (run.fps || 30));
    const out = rig.mergeLower(pose, blendPoses(pose, runPose, k * (this.attacking ? 0.85 : 0.7)));
    const fwd = new THREE.Vector3(Math.sin(this.faceY), 0, Math.cos(this.faceY));
    const swing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, -1, 0).cross(fwd), LEG_CENTER * k);
    for (const s of ['L', 'R']) rig.applyWorldDeltaToBone(`thigh.${s}`, swing, true);
    const y = (n) => Math.min(...['L', 'R'].map((s) => rig.getBoneWorldPosition(`${n}.${s}`).y));
    root.position.y += (this.y - Math.min(y('foot') - ANKLE_H, y('toe') - TOE_H)) * k;
    return out;
  }

  /** Tua từng khung (khi Pause): dir = ±1 khung của clip hiện tại. */
  stepFrame(dir) {
    if (!this.clip) return;
    const n = this.clip.totalFrames;
    this.frame = this.loop ? (this.frame + dir + n) % n : Math.min(n - 1, Math.max(0, this.frame + dir));
    this.update(0);
  }

  get phase() {
    if (!this.attacking || !this.clip?.landmarks) return null;
    return getAttackPhase(this.clip, Math.floor(this.frame));
  }

  /** Vệt chém bật khi bật 60Hz và đang ra đòn. */
  get trailOn() { return this.sync60 && this.attacking && this.phase === 'active'; }
  get hitstopping() { return this.hitstop > 0; }

  _hud() {
    const ph = this.phase;
    this.onHud({
      state: this.st, phase: ph, combo: this.comboShow, weapon: this.weapon,
      frame: Math.floor(this.frame), total: this.clip?.totalFrames ?? 0, clip: this.clipName,
      hitstop: this.hitstop > 0, hz60: this.sync60,
    });
  }
}
