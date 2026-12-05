/*
 * HIỆU ỨNG 3D KHI ĐẶT QUÂN / THẮNG: mỗi nước đi một kiểu khác nhau (tia sáng, cánh hoa, sao, đom đóm, khói tròn, sóng đôi).
 * Dùng một bể hạt dùng chung (không tạo mới liên tục) nên nhẹ máy. Muốn thêm kiểu: thêm 1 mục vào STYLES.
 */
import * as THREE from './vendor/three.module.js';

const MAX = 480;

// n hạt; speed: tốc độ bắn ra; up: bay lên; g: trọng lực; life: giây; size: cỡ; spread: độ xòe ngang
const STYLES = {
  spark: { n: 26, speed: 1.5, up: 1.6, g: 3.6, life: 0.7, size: 0.075, spread: 1, tint: null },
  petal: { n: 18, speed: 0.7, up: 0.9, g: 0.9, life: 1.5, size: 0.11, spread: 1, tint: [1, 0.75, 0.85] },
  star: { n: 14, speed: 0.5, up: 1.7, g: -0.3, life: 1.2, size: 0.13, spread: 0.6, tint: [1, 0.9, 0.5] },
  firefly: { n: 16, speed: 0.8, up: 0.5, g: -0.35, life: 1.6, size: 0.09, spread: 1, tint: [0.9, 1, 0.5] },
  puff: { n: 12, speed: 0.9, up: 0.25, g: -0.2, life: 0.9, size: 0.2, spread: 1, tint: [0.92, 0.92, 0.98] },
};
export const FX3D_STYLES = Object.keys(STYLES).concat(['ring2', 'plain']);

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Bursts {
  constructor(scene) {
    this.scene = scene;
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX); // còn lại (giây); <= 0: hạt rảnh
    this.max = new Float32Array(MAX);
    this.grav = new Float32Array(MAX);
    this.base = new Float32Array(MAX * 3);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -50;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo = geo;
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 0.2, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true })
    );
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.cursor = 0;
    this.last = '';
    this.active = 0;
  }

  /** Chọn kiểu ngẫu nhiên (khác kiểu vừa dùng). */
  pickStyle() {
    const names = FX3D_STYLES.filter((n) => n !== this.last);
    this.last = names[Math.floor(Math.random() * names.length)];
    return this.last;
  }

  /** Bắn hạt tại (x, y, z), màu cơ bản color (số 0xRRGGBB). */
  emit(style, x, y, z, color, scale = 1) {
    const st = STYLES[style];
    if (!st) return;
    const c = new THREE.Color(color);
    const tint = st.tint || [c.r, c.g, c.b];
    const n = Math.round(st.n * scale);
    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX;
      const a = Math.random() * Math.PI * 2;
      const sp = st.speed * (0.4 + Math.random() * 0.8) * st.spread;
      this.pos[i * 3] = x + (Math.random() - 0.5) * 0.06;
      this.pos[i * 3 + 1] = y;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.06;
      this.vel[i * 3] = Math.cos(a) * sp;
      this.vel[i * 3 + 1] = st.up * (0.5 + Math.random() * 0.7);
      this.vel[i * 3 + 2] = Math.sin(a) * sp;
      this.grav[i] = st.g;
      this.max[i] = this.life[i] = st.life * (0.7 + Math.random() * 0.6);
      this.base[i * 3] = tint[0];
      this.base[i * 3 + 1] = tint[1];
      this.base[i * 3 + 2] = tint[2];
    }
    this.points.material.size = 0.2;
    this.active = 1;
  }

  update(dt) {
    if (!this.active) return;
    let any = 0;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        if (this.col[i * 3] !== 0 || this.col[i * 3 + 1] !== 0 || this.col[i * 3 + 2] !== 0) {
          this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
          this.pos[i * 3 + 1] = -50;
        }
        continue;
      }
      any = 1;
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const f = Math.max(0, this.life[i] / this.max[i]);
      this.col[i * 3] = this.base[i * 3] * f;
      this.col[i * 3 + 1] = this.base[i * 3 + 1] * f;
      this.col[i * 3 + 2] = this.base[i * 3 + 2] * f;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.active = any;
  }
}
