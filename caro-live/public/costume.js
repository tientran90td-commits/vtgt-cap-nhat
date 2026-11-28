/*
 * TRANG PHỤC PHỦ LÊN NHÂN VẬT: kimono (Nhật) và áo dài (Việt Nam). Dựng bằng hình khối đơn giản bám theo xương
 * (thân, đai obi + nơ, váy dài, tay áo + vạt tay áo rủ xuống), tô hoa văn, vẽ kiểu hoạt hình.
 * Không sửa model gốc: chỉ phủ thêm lên. Gọi update() mỗi khung sau khi xương đã đặt xong (character.js).
 * Muốn thêm bảng màu: thêm 1 mục vào PALETTES. Muốn thêm trang phục: thêm 1 mục vào KINDS.
 */
import * as THREE from './vendor/three.module.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

// kind: kimono | aodai. base = màu chính, trim = màu viền cổ, obi = đai (kimono), pat = hoa văn
const PALETTES = {
  kimono: [
    { base: '#b3263e', trim: '#fff4ea', obi: '#23305e', pat: 'sakura', ink: '#ffd7e1' },
    { base: '#27407a', trim: '#f4f1e6', obi: '#c9a13a', pat: 'wave', ink: '#9db4e6' },
    { base: '#e9a6bd', trim: '#fffdf8', obi: '#5a2a4a', pat: 'sakura', ink: '#ffffff' },
    { base: '#2d6b52', trim: '#f7f2e0', obi: '#a8342f', pat: 'wave', ink: '#a8e0c4' },
    { base: '#f2e8d5', trim: '#ffffff', obi: '#b3263e', pat: 'sakura', ink: '#e9a6bd' },
    { base: '#5a3a86', trim: '#f6eefc', obi: '#e8b94a', pat: 'stripe', ink: '#cdb4f0' },
    { base: '#1f2530', trim: '#f2f2f2', obi: '#8a2a2a', pat: 'wave', ink: '#6c7a94' },
  ],
  aodai: [
    { base: '#f6f4ee', trim: '#d9b25a', pat: 'lotus', ink: '#e7c9d4' },
    { base: '#d63a46', trim: '#ffd77a', pat: 'lotus', ink: '#ffb3b8' },
    { base: '#f2c94c', trim: '#c2641f', pat: 'plain', ink: '#ffe9a0' },
    { base: '#7b5cc7', trim: '#f4eaff', pat: 'lotus', ink: '#c9b6f2' },
    { base: '#2f8f9d', trim: '#e9fbff', pat: 'plain', ink: '#a7e3ea' },
  ],
};

const KINDS = {
  kimono: { sleeveW: 0.2, sleeveHang: 0.55, skirtBottom: 1.7, obi: true, collar: true },
  aodai: { sleeveW: 0.085, sleeveHang: 0, skirtBottom: 1.25, obi: false, collar: true },
};
export const COSTUME_KINDS = Object.keys(KINDS);

let _grad = null;
function gradient() {
  if (!_grad) {
    const d = new Uint8Array([175, 230, 255]);
    _grad = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
    _grad.minFilter = _grad.magFilter = THREE.NearestFilter;
    _grad.needsUpdate = true;
  }
  return _grad;
}

function patternTexture(pal) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = pal.base;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = pal.ink;
  g.fillStyle = pal.ink;
  g.globalAlpha = 0.85;
  if (pal.pat === 'sakura') {
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const r = 7 + Math.random() * 7;
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + i;
        g.beginPath();
        g.ellipse(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, r * 0.5, r * 0.32, a, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else if (pal.pat === 'wave') {
    g.lineWidth = 3;
    for (let row = 0; row < 8; row++) {
      for (let col = -1; col < 9; col++) {
        const x = col * 32 + (row % 2) * 16;
        const y = row * 32 + 24;
        for (const rr of [14, 9, 4]) {
          g.beginPath();
          g.arc(x, y, rr, Math.PI, 0);
          g.stroke();
        }
      }
    }
  } else if (pal.pat === 'stripe') {
    g.lineWidth = 6;
    for (let x = 0; x < 256; x += 32) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 256);
      g.stroke();
    }
  } else if (pal.pat === 'lotus') {
    for (let i = 0; i < 14; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      for (let k = -2; k <= 2; k++) {
        g.beginPath();
        g.ellipse(x + k * 5, y - Math.abs(k) * 1.5, 3.5, 9, k * 0.3, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  return t;
}

const toon = (opt) => new THREE.MeshToonMaterial({ gradientMap: gradient(), side: THREE.DoubleSide, ...opt });

export class Costume {
  /** ch: Character đã gắn model có xương (ch.rig.bones). kind: 'kimono' | 'aodai'. */
  constructor(ch, kind, palIndex) {
    this.ch = ch;
    this.kind = KINDS[kind] ? kind : 'kimono';
    this.cfg = KINDS[this.kind];
    const list = PALETTES[this.kind];
    this.pal = list[(palIndex === undefined ? Math.floor(Math.random() * list.length) : palIndex) % list.length];
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    const tex = patternTexture(this.pal);
    const cloth = toon({ map: tex, color: 0xffffff });
    const trim = toon({ color: new THREE.Color(this.pal.trim) });
    const obi = toon({ color: new THREE.Color(this.pal.obi || this.pal.trim) });
    const mesh = (geo, mat) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    const cyl = (a, b) => new THREE.CylinderGeometry(a, b, 1, 24, 1, true);
    this.torso = mesh(cyl(1, 0.84), cloth);
    this.skirt = mesh(cyl(0.6, 1), cloth); // váy loe dần xuống dưới
    this.hem = mesh(new THREE.TorusGeometry(1, 0.035, 8, 32), trim); // viền gấu váy
    this.hem.rotation.x = Math.PI / 2;
    this.collarR = mesh(new THREE.BoxGeometry(0.07, 1, 0.025), trim);
    this.collarL = mesh(new THREE.BoxGeometry(0.07, 1, 0.025), trim);
    this.neckBand = mesh(cyl(1, 1), trim);
    if (this.cfg.obi) {
      this.obi = mesh(cyl(1, 1), obi);
      this.bow = mesh(new THREE.BoxGeometry(1, 1, 0.1), obi);
      this.bowTail = mesh(new THREE.BoxGeometry(1, 1, 0.06), obi);
    }
    this.sleeves = [0, 1].map(() => ({
      upper: mesh(cyl(1, 1), cloth),
      fore: mesh(cyl(1, 1), cloth),
      cuff: mesh(cyl(1, 1), trim),
      panel: this.cfg.sleeveHang ? mesh(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), cloth) : null,
    }));
    ch.world.add(this.group);
    this.sway = Math.random() * 6;
  }

  setVisible(v) {
    this.group.visible = v;
  }

  dispose() {
    this.ch.world.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
  }

  update(dt, time) {
    const ch = this.ch;
    const bones = ch.rig && ch.rig.bones;
    if (!bones || !bones.hips || !bones.armL || !bones.armR) return;
    this.group.visible = ch.root.visible;
    if (!this.group.visible) return;
    const H = bones.hips.getWorldPosition(V());
    const neckB = bones.neck || bones.head;
    const N = neckB.getWorldPosition(V());
    const SL = bones.armL.getWorldPosition(V());
    const SR = bones.armR.getWorldPosition(V());
    const up = N.clone().sub(H);
    const len = up.length();
    const dirY = up.clone().normalize();
    const fwd = V(0, 0, 1).applyQuaternion(ch.root.getWorldQuaternion(new THREE.Quaternion()));
    const Zb = fwd.clone().sub(dirY.clone().multiplyScalar(fwd.dot(dirY))).normalize();
    const Xb = dirY.clone().cross(Zb).normalize();
    const basis = new THREE.Matrix4().makeBasis(Xb, dirY, Zb);
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    const sw = SL.distanceTo(SR);
    const rx = sw * 0.5;
    const rz = rx * 0.7;
    const set = (m, pos, quat, scale) => {
      m.position.copy(pos);
      m.quaternion.copy(quat);
      m.scale.copy(scale);
    };
    const at = (u, vz = 0, vx = 0) => H.clone().addScaledVector(dirY, len * u).addScaledVector(Zb, vz).addScaledVector(Xb, vx);

    // thân
    set(this.torso, at(0.5), q, V(rx, len * 1.03, rz));
    // cổ áo chữ V + viền cổ
    set(this.neckBand, at(0.97), q, V(rx * 0.36, len * 0.07, rz * 0.5));
    const ang = 0.42;
    for (const [m, s] of [[this.collarR, 1], [this.collarL, -1]]) {
      const qq = q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, s * ang)));
      set(m, at(0.8, rz * 1.04, -s * rx * 0.14), qq, V(1, len * 0.42, 1));
    }

    // váy
    const sit = 1 - Math.max(0, Math.min(1, ch.walkLegsK || 0)); // 1 = đang ngồi, 0 = đứng
    const floorY = ch.floorY !== undefined ? ch.floorY : -1.95;
    const topY = H.y + 0.02;
    const bottomY = Math.max(floorY + 0.02, H.y - this.cfg.skirtBottom);
    const h = Math.max(0.06, topY - bottomY);
    const yawQ = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(fwd.x, fwd.z));
    const sk = H.clone().addScaledVector(fwd, 0.3 * sit);
    sk.y = bottomY + h / 2;
    const flare = (this.kind === 'kimono' ? 1.5 : 1.2) + sit * (this.kind === 'kimono' ? 1.25 : 0.7);
    this.skirt.position.copy(sk);
    this.skirt.quaternion.copy(yawQ);
    this.skirt.scale.set(rx * flare * 0.78, h, rz * flare * 0.78 * (1 + sit * 0.9));
    const hemPos = sk.clone();
    hemPos.y = bottomY + 0.02;
    this.hem.position.copy(hemPos);
    this.hem.quaternion.copy(yawQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2)));
    this.hem.scale.set(this.skirt.scale.x, this.skirt.scale.z, 1);

    // đai obi + nơ sau lưng
    if (this.obi) {
      set(this.obi, at(0.2), q, V(rx * 0.9, len * 0.2, rz * 0.9));
      set(this.bow, at(0.2, -rz * 0.95 - 0.06), q, V(rx * 1.15, len * 0.2, 1));
      const tq = q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.16)));
      set(this.bowTail, at(0.02, -rz * 0.95 - 0.09), tq, V(rx * 0.55, len * 0.28, 1));
    }

    // tay áo
    const k = this.cfg.sleeveW;
    const hang = this.cfg.sleeveHang;
    for (let i = 0; i < 2; i++) {
      const S = (i === 0 ? SL : SR).clone();
      const E = ch.elbow[i];
      const W = ch.wrist[i];
      const sl = this.sleeves[i];
      const tube = (m, a, b, ra, rb) => {
        const d = a.clone().sub(b);
        const l = Math.max(0.01, d.length());
        d.normalize();
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(UP, d);
        m.scale.set(1, l, 1);
        // bán kính trên / dưới đổi qua scale ngang (trung bình) vì hình trụ có bán kính cố định
        const r = (ra + rb) / 2;
        m.scale.x = r;
        m.scale.z = r;
      };
      tube(sl.upper, S, E, k * 0.62, k * 0.78);
      tube(sl.fore, E, W, k * 0.85, k * 1.0);
      tube(sl.cuff, W.clone().addScaledVector(W.clone().sub(E).normalize(), 0.0), W.clone().addScaledVector(E.clone().sub(W).normalize(), 0.06), k * 1.05, k * 1.05);
      if (sl.panel) {
        const fdir = W.clone().sub(E);
        fdir.y = 0;
        if (fdir.lengthSq() < 0.0004) fdir.copy(Xb);
        fdir.normalize();
        const Zp = fdir.clone().cross(UP).normalize();
        const bp = new THREE.Matrix4().makeBasis(fdir, UP, Zp);
        const mid = E.clone().add(W).multiplyScalar(0.5);
        const drop = Math.max(0.05, Math.min(hang, mid.y - 0.03));
        const swing = Math.sin(time * 2.1 + this.sway + i) * 0.06;
        sl.panel.position.copy(mid);
        sl.panel.quaternion.setFromRotationMatrix(bp).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), swing));
        sl.panel.scale.set(0.62, drop, 1);
      }
    }
  }
}

export const COSTUME_PALETTE_COUNT = Object.fromEntries(Object.entries(PALETTES).map(([k, v]) => [k, v.length]));
