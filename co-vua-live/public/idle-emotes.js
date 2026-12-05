/*
 * CỬ CHỈ LÚC CHỜ: nhân vật đang ngồi chờ đối thủ thỉnh thoảng làm một cử chỉ khác nhau
 * (vẫy tay, vươn vai, nhìn quanh, vỗ tay, gãi đầu, ngáp, lắc lư, tạo dáng, gõ bàn).
 * Character.update (default case) gọi IdleEmotes.step() rồi applyEmote(). Muốn thêm cử chỉ: thêm 1 mục vào EMOTES.
 * Toạ độ tay dùng ch.rel(x, y, z): x ngang (+ = tay trái nhân vật), y cao, z ra phía trước.
 */
import * as THREE from './vendor/three.module.js';

const EMOTES = {
  wave: { dur: 2.6, fn: (ch, t, e, o) => { o.goals[0] = ch.rel(0.85 + Math.sin(t * 9) * 0.16, 1.45, 0.35); o.speeds[0] = 9; o.head.z = 0.1 * e; o.head.y = 0.15; o.mouth = 'smile'; } },
  stretch: { dur: 3.0, fn: (ch, t, e, o) => { o.goals[0] = ch.rel(0.5, 2.05, 0.05); o.goals[1] = ch.rel(-0.5, 2.05, 0.05); o.speeds = [4, 4]; o.lean = -0.13 * e; o.head.x = -0.28 * e; o.mouth = 'oh'; } },
  look: { dur: 3.4, fn: (ch, t, e, o) => { o.head.y = Math.sin(t * 1.5) * 0.75 * e; o.head.x = 0.02; o.mouth = 'flat'; } },
  clap: { dur: 2.4, fn: (ch, t, e, o) => { const a = Math.abs(Math.sin(t * 8)) * 0.12; o.goals[0] = ch.rel(0.1 + a, 0.7, 0.8); o.goals[1] = ch.rel(-0.1 - a, 0.7, 0.8); o.speeds = [14, 14]; o.mouth = 'smile'; o.jump = Math.abs(Math.sin(t * 4)) * 0.03; } },
  scratch: { dur: 2.6, fn: (ch, t, e, o) => { o.goals[0] = ch.rel(0.36, 1.62 + Math.sin(t * 11) * 0.04, 0.3); o.speeds[0] = 8; o.head.z = -0.1 * e; o.head.x = 0.1; o.mouth = 'flat'; } },
  yawn: { dur: 2.8, fn: (ch, t, e, o) => { o.goals[0] = ch.head.localToWorld(new THREE.Vector3(0.12, 0.02, 0.55)); o.speeds[0] = 6; o.head.x = -0.22 * e; o.lean = -0.06 * e; o.mouth = 'oh'; o.browRaise = 0.05; } },
  sway: { dur: 4.0, fn: (ch, t, e, o) => { o.lean = 0.1 + Math.sin(t * 1.8) * 0.07 * e; o.head.z = Math.sin(t * 1.8) * 0.14 * e; o.head.y = Math.sin(t * 0.9) * 0.2; o.mouth = 'smile'; } },
  pose: { dur: 2.8, fn: (ch, t, e, o) => { o.goals[0] = ch.rel(0.7, 1.25, 0.5); o.speeds[0] = 8; o.head.z = 0.18 * e; o.head.x = -0.05; o.mouth = 'smile'; o.squint = 0.4 * e; } },
  // ---- cử chỉ riêng cho lúc NGỒI CHỜ đối thủ nghĩ nước
  nod: { dur: 2.2, fn: (ch, t, e, o) => { o.head.x = 0.05 + Math.max(0, Math.sin(t * 5)) * 0.2 * e; o.head.y = 0.12 * e; o.mouth = 'smile'; } },
  watch: { dur: 3.6, fn: (ch, t, e, o) => { o.lean = 0.28 * e; o.head.x = 0.42 * e; o.head.y = Math.sin(t * 1.1) * 0.22 * e; o.mouth = 'flat'; o.browRaise = 0.03 * e; } },
  chin: { dur: 3.8, fn: (ch, t, e, o) => { o.goals[0] = ch.head.localToWorld(new THREE.Vector3(-0.12, 0.02, 0.55)); o.speeds[0] = 6; o.head.z = 0.1 * e; o.head.x = 0.1; o.head.y = Math.sin(t * 0.9) * 0.18 * e; o.mouth = 'flat'; } },
  arms: { dur: 3.6, fn: (ch, t, e, o) => { o.goals[0] = ch.rel(-0.28, 0.62, 0.72); o.goals[1] = ch.rel(0.28, 0.64, 0.8); o.speeds = [6, 6]; o.lean = -0.03 * e; o.head.y = Math.sin(t * 1.3) * 0.25 * e; o.head.z = 0.05 * e; o.mouth = 'smile'; } },
  tap: { dur: 3.0, fn: (ch, t, e, o) => { o.goals[1] = ch.rel(-0.55, 0.075 + Math.max(0, Math.sin(t * 9)) * 0.06, 0.7); o.speeds[1] = 14; o.head.x = 0.12 * e; o.head.y = Math.sin(t * 1.2) * 0.2 * e; o.mouth = 'flat'; } },
  hair: { dur: 2.8, fn: (ch, t, e, o) => { o.goals[1] = ch.rel(-0.34, 1.55 + Math.sin(t * 6) * 0.03, 0.12); o.speeds[1] = 8; o.head.z = 0.14 * e; o.head.y = -0.1 * e; o.mouth = 'smile'; o.squint = 0.25 * e; } },
  drum: { dur: 3.0, fn: (ch, t, e, o) => { o.goals[0] = ch.rel(0.5, 0.075 + Math.max(0, Math.sin(t * 11)) * 0.07, 0.78); o.goals[1] = ch.rel(-0.5, 0.075 + Math.max(0, Math.sin(t * 11 + Math.PI)) * 0.07, 0.78); o.speeds = [16, 16]; o.head.z = Math.sin(t * 5.5) * 0.07; o.mouth = 'smile'; } },
};
export const EMOTE_NAMES = Object.keys(EMOTES);

export class IdleEmotes {
  constructor() {
    this.cur = null; // { name, t }
    this.wait = 2 + Math.random() * 5; // giây chờ trước cử chỉ kế tiếp
    this.last = '';
    this.tempo = 'calm'; // 'busy' = đang ngồi chờ đối thủ nghĩ nước: cử chỉ dày hơn (director.js đặt)
  }

  /** Gọi mỗi khung khi nhân vật ở trạng thái chờ. Trả về cử chỉ đang diễn { name, t, k } hoặc null. */
  step(dt) {
    if (!this.cur) {
      this.wait -= dt;
      if (this.wait > 0) return null;
      const names = EMOTE_NAMES.filter((n) => n !== this.last);
      const name = names[Math.floor(Math.random() * names.length)];
      this.cur = { name, t: 0 };
      this.last = name;
    }
    const c = this.cur;
    c.t += dt;
    const dur = EMOTES[c.name].dur;
    if (c.t >= dur) {
      this.cur = null;
      this.wait = this.tempo === 'busy' ? 0.6 + Math.random() * 2.2 : 5 + Math.random() * 9;
      return null;
    }
    const p = c.t / dur;
    c.k = Math.min(1, Math.sin(Math.PI * p) * 2.2); // vào / ra mượt
    return c;
  }

  /** Dừng ngay (khi chuyển sang trạng thái khác như nghĩ nước đi). */
  reset() {
    this.cur = null;
    this.wait = Math.max(this.wait, 2);
  }

  /** Vào lượt chờ đối thủ: nếu còn phải đợi lâu thì rút ngắn lại để nhân vật động đậy sớm. */
  hurry() {
    if (this.tempo === 'busy' && !this.cur && this.wait > 2.2) this.wait = 0.8 + Math.random() * 1.4;
  }
}

/** Áp cử chỉ lên mục tiêu tay / đầu của khung hiện tại. o = { goals, speeds, head, lean, mouth, jump, browRaise, squint } */
export function applyEmote(ch, e, time, o) {
  const def = EMOTES[e.name];
  if (def) def.fn(ch, time, e.k, o);
}
