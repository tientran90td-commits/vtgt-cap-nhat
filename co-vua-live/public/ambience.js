/*
 * NỀN ĐỘNG THEO TỪNG VÁN: hạt bay trong phòng 3D (hoa anh đào, tuyết, đom đóm, tàn lửa, lá thu, bong bóng, sao, đèn trời).
 * Mỗi ván đổi một kiểu (không lặp kiểu vừa rồi), chuyển cảnh mờ dần. Tắt bằng ô "Nền động" trong bảng điều khiển.
 * Muốn thêm kiểu mới: thêm 1 mục vào KINDS.
 */
import * as THREE from './vendor/three.module.js';

const SPAN = 9; // phạm vi x, z
const Y0 = -1.8;
const Y1 = 6.5;

// fall > 0: rơi xuống, < 0: bay lên. sway: lắc ngang. glow: cộng sáng (additive) + lấp lánh. shape: dạng hạt
const KINDS = {
  sakura: { n: 170, size: 0.3, fall: 0.5, sway: 0.7, color: [1, 0.72, 0.82], shape: 'petal' },
  snow: { n: 240, size: 0.2, fall: 0.38, sway: 0.3, color: [1, 1, 1], shape: 'dot' },
  firefly: { n: 80, size: 0.3, fall: 0, sway: 0.6, color: [1, 0.94, 0.45], shape: 'dot', glow: true, wander: true, ymin: -1.2, ymax: 3.2 },
  ember: { n: 100, size: 0.18, fall: -0.7, sway: 0.4, color: [1, 0.6, 0.25], shape: 'dot', glow: true },
  leaf: { n: 100, size: 0.32, fall: 0.62, sway: 0.95, color: [0.93, 0.52, 0.16], shape: 'petal' },
  bubble: { n: 70, size: 0.34, fall: -0.32, sway: 0.35, color: [0.62, 0.9, 1], shape: 'ring', glow: true },
  star: { n: 160, size: 0.2, fall: 0, sway: 0, color: [0.82, 0.88, 1], shape: 'dot', glow: true, still: true, ymin: 2.2, ymax: 7 },
  lantern: { n: 16, size: 0.9, fall: -0.22, sway: 0.25, color: [1, 0.7, 0.35], shape: 'dot', glow: true },
};
export const AMBIENCE_KINDS = Object.keys(KINDS);

function sprite(shape) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (shape === 'petal') {
    g.translate(32, 32);
    g.rotate(-0.6);
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(0, 0, 11, 24, 0, 0, Math.PI * 2);
    g.fill();
  } else if (shape === 'ring') {
    const r = g.createRadialGradient(32, 32, 14, 32, 32, 30);
    r.addColorStop(0, 'rgba(255,255,255,0.08)');
    r.addColorStop(0.8, 'rgba(255,255,255,0.9)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  } else {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.6)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class System {
  constructor(scene, name, cfg, tex) {
    this.name = name;
    this.cfg = cfg;
    const n = cfg.n;
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.ph = new Float32Array(n * 3);
    this.ymin = cfg.ymin !== undefined ? cfg.ymin : Y0;
    this.ymax = cfg.ymax !== undefined ? cfg.ymax : Y1;
    for (let i = 0; i < n; i++) {
      this.pos[i * 3] = (Math.random() * 2 - 1) * SPAN;
      this.pos[i * 3 + 1] = this.ymin + Math.random() * (this.ymax - this.ymin);
      this.pos[i * 3 + 2] = (Math.random() * 2 - 1) * SPAN;
      this.ph[i * 3] = Math.random() * 6.28;
      this.ph[i * 3 + 1] = 0.6 + Math.random() * 1.4;
      this.ph[i * 3 + 2] = 0.6 + Math.random() * 0.8; // hệ số tốc độ riêng của từng hạt
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.PointsMaterial({
      size: cfg.size,
      map: tex,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
      blending: cfg.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.geo = geo;
    scene.add(this.points);
    this.fade = 0;
    this.target = 1;
  }

  update(dt, t) {
    const c = this.cfg;
    const p = this.pos;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const ph = this.ph[k];
      const sp = this.ph[k + 2];
      if (!c.still) {
        p[k + 1] -= c.fall * sp * dt;
        if (c.wander) {
          p[k] += Math.sin(t * 0.5 * sp + ph) * c.sway * dt;
          p[k + 1] += Math.cos(t * 0.4 * sp + ph * 1.3) * 0.35 * dt;
          p[k + 2] += Math.cos(t * 0.45 * sp + ph * 0.7) * c.sway * dt;
        } else {
          p[k] += Math.sin(t * this.ph[k + 1] + ph) * c.sway * dt;
          p[k + 2] += Math.cos(t * this.ph[k + 1] * 0.8 + ph) * c.sway * 0.6 * dt;
        }
        if (p[k + 1] < this.ymin) p[k + 1] = this.ymax;
        else if (p[k + 1] > this.ymax) p[k + 1] = this.ymin;
      }
      // sáng tối lấp lánh (additive: tối = ẩn)
      const tw = c.glow ? 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (1.2 + sp * 1.5) + ph * 3)) : 1;
      this.col[k] = c.color[0] * tw;
      this.col[k + 1] = c.color[1] * tw;
      this.col[k + 2] = c.color[2] * tw;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    const goal = this.target;
    this.fade += (goal - this.fade) * Math.min(1, dt * 1.6);
    this.mat.opacity = this.fade * (c.glow ? 0.95 : 0.85);
  }

  dispose(scene) {
    scene.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

export class Ambience {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;
    this.cur = null;
    this.old = [];
    this.last = '';
    this.tex = {};
    this.t = 0;
  }

  /** Chọn kiểu nền cho ván mới: ngẫu nhiên, khác kiểu vừa rồi. forced = tên kiểu (dùng khi thử). */
  next(forced) {
    const names = AMBIENCE_KINDS.filter((k) => k !== this.last);
    const name = forced && KINDS[forced] ? forced : names[Math.floor(Math.random() * names.length)];
    this.set(name);
    return name;
  }

  set(name) {
    if (this.cur && this.cur.name === name) return;
    if (this.cur) {
      this.cur.target = 0;
      this.old.push(this.cur);
      this.cur = null;
    }
    if (!name || !this.enabled) return;
    const cfg = KINDS[name];
    if (!cfg) return;
    if (!this.tex[cfg.shape]) this.tex[cfg.shape] = sprite(cfg.shape);
    this.cur = new System(this.scene, name, cfg, this.tex[cfg.shape]);
    this.last = name;
  }

  setEnabled(on) {
    on = !!on;
    if (on === this.enabled) return;
    this.enabled = on;
    if (!on && this.cur) {
      this.cur.target = 0;
      this.old.push(this.cur);
      this.cur = null;
    } else if (on && !this.cur) this.next();
  }

  update(dt, time) {
    this.t = time;
    if (this.cur) this.cur.update(dt, time);
    for (let i = this.old.length - 1; i >= 0; i--) {
      const s = this.old[i];
      s.update(dt, time);
      if (s.fade < 0.02) {
        s.dispose(this.scene);
        this.old.splice(i, 1);
      }
    }
  }
}
