/*
 * NHẠC NỀN CHILL / LOFI TẬP TRUNG - tự tạo bằng Web Audio, không dùng file nên KHÔNG dính bản quyền.
 * Nhạc cụ: đàn Rhodes (hợp âm 7, 9, 11), bass êm, trống lofi (kick, snare, hi-hat đánh swing), pad, đàn gảy nhẹ (giai điệu thưa),
 * tiếng đĩa than xào xạc, tiếng mưa. Không có nốt gắt nên nghe lâu không mệt, hợp nhạc nền khi cần tập trung.
 *
 * Mỗi BÀI có độ dài hữu hạn (khoảng 2 - 3 phút): vào đầu (2 ô nhịp), lặp vòng hợp âm, rồi kết bằng 1 hợp âm ngân dài và nhạc dịu dần.
 * Hết bài thì TỰ CHUYỂN sang bài khác (xoay vòng ngẫu nhiên, không lặp bài vừa nghe). Muốn đổi ngay: nextPiece() (nút "Đổi bài").
 * Muốn thêm bài: thêm 1 mục vào PIECES.
 *
 * Dùng: const e = new ChillEngine(audioCtx, busGain, dryGain);  mỗi ~100ms gọi e.schedule(audioCtx.currentTime).
 *   bus = đường có vang (đàn, pad); dry = đường khô (trống, bass). e.name = tên bài đang phát. e.onTrack = (piece) => {...} khi sang bài.
 */
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const TYPES = {
  maj9: [0, 4, 7, 11, 14],
  maj7: [0, 4, 7, 11],
  min9: [0, 3, 7, 10, 14],
  min7: [0, 3, 7, 10],
  min11: [0, 3, 7, 10, 17],
  dom9: [0, 4, 7, 10, 14],
  dom13: [0, 4, 10, 14, 21],
  add9: [0, 4, 7, 14],
  m6: [0, 3, 7, 9, 14],
};
const PENT = { maj: [0, 2, 4, 7, 9], min: [0, 3, 5, 7, 10] };

// root: tên nốt chủ (0=C ... 11=B); prog: [nốt gốc, loại hợp âm] mỗi hợp âm 1 ô nhịp; drums/melody/pad/rain/crackle: mức 0..1
const PIECES = [
  { name: 'Tập trung sâu', vol: 1.3, root: 0, mode: 'maj', bpm: 72, swing: 0.1, prog: [[0, 'maj9'], [9, 'min9'], [5, 'maj9'], [7, 'dom13']], drums: 1, melody: 0.55, pad: 0.5, crackle: 0.6, rain: 0, comp: ['hold', 'stab', 'stab', 'arp'] },
  { name: 'Mưa bên cửa sổ', vol: 1.3, root: 2, mode: 'min', bpm: 66, swing: 0.12, prog: [[2, 'min9'], [7, 'dom13'], [0, 'maj9'], [9, 'min7']], drums: 0.55, melody: 0.5, pad: 0.7, crackle: 0.25, rain: 1, comp: ['hold', 'arp', 'stab'] },
  { name: 'Cà phê buổi sáng', vol: 1.3, root: 5, mode: 'maj', bpm: 80, swing: 0.1, prog: [[5, 'maj9'], [4, 'min7'], [9, 'min9'], [2, 'min9']], drums: 1, melody: 0.65, pad: 0.35, crackle: 0.5, rain: 0, comp: ['stab', 'stab', 'arp', 'hold'] },
  { name: 'Đêm khuya làm việc', vol: 1.3, root: 9, mode: 'min', bpm: 68, swing: 0.11, prog: [[9, 'min9'], [2, 'min11'], [7, 'dom9'], [0, 'maj7']], drums: 0.9, melody: 0.5, pad: 0.6, crackle: 0.7, rain: 0.35, comp: ['hold', 'stab', 'arp'] },
  { name: 'Thư viện yên tĩnh', vol: 1.3, root: 7, mode: 'maj', bpm: 60, swing: 0.06, prog: [[7, 'maj9'], [4, 'min9'], [0, 'maj9'], [2, 'dom13']], drums: 0, melody: 0.75, pad: 1, crackle: 0.3, rain: 0, comp: ['arp', 'hold', 'arp'] },
  { name: 'Hoàng hôn', vol: 1.3, root: 3, mode: 'maj', bpm: 76, swing: 0.1, prog: [[3, 'maj9'], [0, 'min9'], [8, 'maj7'], [10, 'dom9']], drums: 0.85, melody: 0.6, pad: 0.55, crackle: 0.45, rain: 0, comp: ['stab', 'hold', 'stab', 'arp'] },
];
export const CHILL_PIECES = PIECES.map((p) => p.name);

const INTRO = 2; // số ô nhịp mở bài (chỉ đàn + pad)
const GAP = 1.4; // giây im lặng giữa 2 bài

export class ChillEngine {
  constructor(ctx, bus, dry) {
    this.c = ctx;
    this.onTrack = null;
    this.compH = ctx.createDynamicsCompressor(); // nén nhẹ nhóm hợp âm / giai điệu
    this.compH.threshold.value = -22;
    this.compH.ratio.value = 3;
    this.compH.attack.value = 0.006;
    this.compH.release.value = 0.3;
    this.compH.connect(bus);
    this.compD = ctx.createDynamicsCompressor(); // nén nhóm trống / bass (đi đường khô, không vang)
    this.compD.threshold.value = -18;
    this.compD.ratio.value = 3;
    this.compD.attack.value = 0.005;
    this.compD.release.value = 0.2;
    this.compD.connect(dry || bus);
    this.t = ctx.currentTime + 0.3;
    this.noise = null;
    this.crack = null;
    this.rainBuf = null;
    this.bag = [];
    this.last = -1;
    this.pending = null;
    this.track = null;
    this.name = '';
    this.trackNo = 0;
    this.startTrack(this.takeNext(), this.t);
  }

  /** Bài kế tiếp: xáo trộn cả danh sách rồi đi lần lượt, bài nào cũng được nghe trước khi lặp lại. */
  takeNext() {
    if (this.pending !== null) {
      const p = this.pending;
      this.pending = null;
      return p;
    }
    if (!this.bag.length) {
      this.bag = PIECES.map((_, i) => i).sort(() => Math.random() - 0.5);
      if (this.bag[this.bag.length - 1] === this.last && this.bag.length > 1) this.bag.reverse(); // bài đầu của lượt mới khác bài vừa rồi
    }
    return this.bag.pop();
  }

  /** Bấm "Đổi bài": nhạc cũ nhỏ dần rất nhanh rồi bài mới vào ngay. */
  nextPiece() {
    const c = this.c;
    const now = c.currentTime;
    this.fadeOut(now, 0.4);
    this.startTrack(this.takeNext(), now + 0.55);
  }

  fadeOut(now, sec) {
    const tr = this.track;
    if (!tr) return;
    for (const g of [tr.hg, tr.dg]) {
      try {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0.0001, now + sec);
      } catch (e) {
        /* bỏ qua */
      }
    }
    for (const s of tr.loops) {
      try {
        s.stop(now + sec + 0.05);
      } catch (e) {
        /* bỏ qua */
      }
    }
    tr.dead = true;
  }

  // ---------------------------------------------------------------- bắt đầu một bài
  startTrack(pi, t0) {
    const c = this.c;
    const P = PIECES[pi];
    this.last = pi;
    this.pi = pi;
    this.name = P.name;
    this.trackNo++;
    const hg = c.createGain();
    const dg = c.createGain();
    hg.gain.value = P.vol;
    dg.gain.value = P.vol;
    hg.connect(this.compH);
    dg.connect(this.compD);
    const beat = 60 / P.bpm;
    const bar = beat * 4;
    const secs = rnd(120, 180);
    const loops = Math.max(3, Math.round((secs - INTRO * bar - bar * 1.5) / (bar * 4)));
    const total = INTRO + loops * 4 + 1;
    this.t = t0;
    this.track = { P, hg, dg, beat, bar, total, i: 0, motif: null, loops: [], dead: false, endT: t0 + total * bar + bar * 0.5 };
    this.h = hg; // nơi các nhạc cụ nối vào
    this.d = dg;
    this.startLoops(this.track, t0);
    if (this.onTrack) this.onTrack(P);
  }

  /** Tiếng đĩa than xào xạc + tiếng mưa: chạy vòng suốt cả bài, tắt khi bài kết. */
  startLoops(tr, t0) {
    const c = this.c;
    const P = tr.P;
    const stopAt = tr.endT + 1;
    if (P.crackle > 0) {
      const s = c.createBufferSource();
      s.buffer = this.crackBuf();
      s.loop = true;
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 900;
      const g = c.createGain();
      g.gain.value = 0.05 * P.crackle;
      s.connect(hp);
      hp.connect(g);
      g.connect(tr.dg);
      s.start(t0);
      s.stop(stopAt);
      tr.loops.push(s);
    }
    if (P.rain > 0) {
      const s = c.createBufferSource();
      s.buffer = this.noiseBuf();
      s.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 0.35;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3800;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.06 * P.rain, t0 + 4); // mưa nhỏ dần vào
      s.connect(bp);
      bp.connect(lp);
      lp.connect(g);
      g.connect(tr.dg);
      s.start(t0, Math.random() * 1.5);
      s.stop(stopAt);
      tr.loops.push(s);
    }
  }

  noiseBuf() {
    if (!this.noise) {
      const c = this.c;
      const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = b;
    }
    return this.noise;
  }

  /** Đĩa than: vài tiếng "tách" thưa + hơi xào xạc rất nhẹ. */
  crackBuf() {
    if (!this.crack) {
      const c = this.c;
      const sr = c.sampleRate;
      const b = c.createBuffer(1, sr * 4, sr);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.03;
      const pops = 4 * 12;
      for (let k = 0; k < pops; k++) {
        const at = Math.floor(Math.random() * (d.length - 200));
        const a = Math.pow(Math.random(), 3) * 1.2 + 0.1;
        const sgn = Math.random() < 0.5 ? 1 : -1;
        for (let j = 0; j < 60; j++) d[at + j] += sgn * a * Math.exp(-j / 7) * (j % 2 ? -0.7 : 1);
      }
      this.crack = b;
    }
    return this.crack;
  }

  // ---------------------------------------------------------------- nhạc cụ
  /** Đàn Rhodes: thân + hoạ âm bậc 2 tắt nhanh + tiếng "ting" lúc búa gõ, hai dây lệch nhẹ cho ấm, lọc mềm. */
  rhodes(freq, t, dur, vel = 1) {
    const c = this.c;
    const out = c.createGain();
    out.gain.value = 0.085 * vel;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(3600, 900 + freq * 3.2);
    lp.Q.value = 0.4;
    lp.connect(out);
    out.connect(this.h);
    const life = Math.max(0.5, dur) + 0.8;
    const parts = [
      [1, 1, life, 'sine'],
      [1.004, 0.55, life * 0.9, 'sine'],
      [2, 0.3, life * 0.45, 'sine'],
      [4.01, 0.1, 0.22, 'sine'], // ting
      [0.5, 0.18, life * 0.8, 'sine'],
    ];
    for (const [m, a, l, type] of parts) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.value = freq * m;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(a, t + 0.007);
      g.gain.exponentialRampToValueAtTime(a * 0.4, t + Math.min(0.5, l * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t + l);
      o.connect(g);
      g.connect(lp);
      o.start(t);
      o.stop(t + l + 0.05);
    }
  }

  /** Đàn gảy nhẹ cho giai điệu (như kalimba / glass pluck, rất dịu). */
  glass(freq, t, dur, vel = 1) {
    const c = this.c;
    const out = c.createGain();
    out.gain.value = 0.07 * vel;
    out.connect(this.h);
    [[1, 1, 1.4], [2, 0.22, 0.6], [3.01, 0.07, 0.25]].forEach(([m, a, l]) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = freq * m;
      const life = l * Math.max(0.7, Math.min(1.8, dur));
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(a, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + life);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + life + 0.05);
    });
  }

  padNote(freq, t, dur, gain) {
    const c = this.c;
    for (const det of [0.996, 1.004]) {
      const o = c.createOscillator();
      const g = c.createGain();
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1100;
      o.type = 'triangle';
      o.frequency.value = freq * det;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain, t + dur * 0.4);
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.6);
      o.connect(lp);
      lp.connect(g);
      g.connect(this.h);
      o.start(t);
      o.stop(t + dur + 0.7);
    }
  }

  bass(freq, t, dur, vel = 1) {
    const c = this.c;
    const g = c.createGain();
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.3 * vel, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g);
    g.connect(this.d);
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const o2 = c.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq;
    const g2 = c.createGain();
    g2.gain.value = 0.35;
    o.connect(lp);
    o2.connect(g2);
    g2.connect(lp);
    for (const s of [o, o2]) {
      s.start(t);
      s.stop(t + dur + 0.05);
    }
  }

  kick(t, vel = 1) {
    const c = this.c;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(118, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.14);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.42 * vel, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    o.connect(g);
    g.connect(this.d);
    o.start(t);
    o.stop(t + 0.38);
  }

  snare(t, vel = 1) {
    const c = this.c;
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf();
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2100;
    bp.Q.value = 0.8;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5200;
    const g = c.createGain();
    g.gain.setValueAtTime(0.2 * vel, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    n.connect(bp);
    bp.connect(lp);
    lp.connect(g);
    g.connect(this.d);
    n.start(t, Math.random() * 1.5, 0.2);
    const o = c.createOscillator();
    const og = c.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(205, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.13 * vel, t + 0.004);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    o.connect(og);
    og.connect(this.d);
    o.start(t);
    o.stop(t + 0.15);
  }

  hat(t, vel = 1, open = false) {
    const c = this.c;
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf();
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7200;
    const g = c.createGain();
    const len = open ? 0.2 : 0.04;
    g.gain.setValueAtTime(0.05 * vel, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    n.connect(hp);
    hp.connect(g);
    g.connect(this.d);
    n.start(t, Math.random() * 1.5, len + 0.02);
  }

  // ---------------------------------------------------------------- hợp âm và giai điệu
  /** Xếp hợp âm quanh khoảng nốt 54-76 cho gọn, không nhảy xa. */
  voicing(rootPc, type) {
    const iv = TYPES[type].slice(1);
    const notes = iv.map((i) => {
      let n = 48 + rootPc + i;
      while (n > 76) n -= 12;
      while (n < 55) n += 12;
      return n;
    });
    return [...new Set(notes)].sort((a, b) => a - b);
  }

  melodyNote(P, step) {
    const sc = PENT[P.mode];
    const n = sc.length;
    const oct = Math.floor(step / n);
    return 72 + P.root + sc[((step % n) + n) % n] + 12 * oct - (P.root > 6 ? 12 : 0);
  }

  makeMotif() {
    const tr = this.track;
    if (tr.motif && Math.random() < 0.6) {
      const m = tr.motif.map((e) => ({ ...e }));
      const i = Math.floor(Math.random() * m.length);
      m[i].s = Math.max(-2, Math.min(7, m[i].s + pick([-1, 1, 2, -2])));
      return (tr.motif = m);
    }
    const slots = [0.5, 1, 1.5, 2, 2.5, 3, 3.5];
    const n = pick([3, 4, 4, 5]);
    const at = [...slots].sort(() => Math.random() - 0.5).slice(0, n).sort((a, b) => a - b);
    let s = pick([2, 3, 4, 5]);
    const m = at.map((b, k) => {
      s = Math.max(-2, Math.min(7, s + pick([-2, -1, -1, 0, 1, 1, 2])));
      const next = at[k + 1] !== undefined ? at[k + 1] : 4.5;
      return { b, s, d: Math.min(2.5, next - b) };
    });
    return (tr.motif = m);
  }

  // thời điểm của phách b (có thể lẻ nửa phách) trong ô nhịp bắt đầu lúc t0: nửa phách lẻ bị "lê" nhẹ = swing
  at(t0, b, tr) {
    const whole = Math.floor(b);
    const off = b - whole;
    const swung = off === 0.5 ? whole + 0.5 + tr.P.swing : b;
    return t0 + swung * tr.beat + (Math.random() - 0.5) * 0.012; // lệch tay người chơi vài mili-giây
  }

  /** Xếp lịch một ô nhịp. */
  bar() {
    const tr = this.track;
    const P = tr.P;
    const i = tr.i;
    const t0 = this.t;
    const beat = tr.beat;
    const last = i === tr.total - 1;
    const body = i >= INTRO && !last;
    const L = P.prog.length;
    // mở bài đi bằng 2 hợp âm cuối của vòng để vào vòng chính cho mượt; kết bài về hợp âm chủ
    const [rp, type] = last ? P.prog[0] : P.prog[i < INTRO ? L - INTRO + i : (i - INTRO) % L];
    const v = this.voicing(rp, type);
    const bassNote = 36 + rp + (rp > 6 ? -12 : 0);

    if (last) {
      // kết bài: hợp âm chủ ngân dài rồi tắt dần
      v.forEach((n, k) => this.rhodes(mtof(n), t0 + k * 0.03, beat * 6, 0.9));
      this.bass(mtof(bassNote), t0, beat * 4, 0.9);
      if (P.pad > 0) for (const n of v.slice(0, 3)) this.padNote(mtof(n - 12), t0, beat * 6, 0.025 * P.pad);
      this.glass(mtof(this.melodyNote(P, 4)), t0 + beat * 0.5, 2, 0.8);
      const endGain = tr.hg.gain;
      endGain.setValueAtTime(P.vol, t0 + beat * 1.5);
      endGain.linearRampToValueAtTime(0.0001, t0 + beat * 7);
      tr.dg.gain.setValueAtTime(P.vol, t0 + beat * 1.5);
      tr.dg.gain.linearRampToValueAtTime(0.0001, t0 + beat * 5);
      this.t = t0 + beat * 7 + GAP;
      tr.i++;
      return;
    }

    // hợp âm
    const style = i < INTRO ? 'hold' : pick(P.comp);
    const strum = (arr, base, dur, vel) => arr.forEach((n, k) => this.rhodes(mtof(n), base + k * 0.014 + Math.random() * 0.006, dur, vel * rnd(0.85, 1)));
    if (style === 'hold') {
      strum(v, this.at(t0, 0, tr), beat * 3.6, 0.95);
    } else if (style === 'stab') {
      strum(v, this.at(t0, 0, tr), beat * 1.6, 1);
      strum(v.slice(1), this.at(t0, 2.5, tr), beat * 1.3, 0.72);
      if (Math.random() < 0.4) strum(v.slice(0, 3), this.at(t0, 3.5, tr), beat * 0.9, 0.55);
    } else {
      // rải nốt đi lên rồi đi xuống
      const seq = [...v, ...v.slice(1, -1).reverse()];
      seq.slice(0, 8).forEach((n, k) => this.rhodes(mtof(n), this.at(t0, k * 0.5, tr), beat * 1.6, k % 2 ? 0.6 : 0.85));
    }
    // pad ngân dài phía dưới hợp âm
    if (P.pad > 0 && i % 2 === 0) for (const n of v.slice(0, 3)) this.padNote(mtof(n - 12), t0, beat * 8, 0.022 * P.pad);
    // bass
    this.bass(mtof(bassNote), this.at(t0, 0, tr), beat * 1.9, 1);
    if (body || i >= 1) {
      if (Math.random() < 0.7) this.bass(mtof(bassNote + (Math.random() < 0.3 ? 7 : 0)), this.at(t0, 2.5, tr), beat * 1.1, 0.75);
      if (Math.random() < 0.25) this.bass(mtof(bassNote + 12), this.at(t0, 3.5, tr), beat * 0.5, 0.5);
    }
    // trống lofi: kick, snare ở phách 2 và 4, hi-hat đánh nửa phách (có swing)
    if (P.drums > 0 && i >= INTRO) {
      const dv = P.drums;
      {
        this.kick(this.at(t0, 0, tr), dv);
        if (Math.random() < 0.8) this.kick(this.at(t0, 2.5, tr), dv * 0.8);
        if (Math.random() < 0.3) this.kick(this.at(t0, 1.75, tr), dv * 0.5);
        this.snare(this.at(t0, 1, tr), dv * rnd(0.85, 1));
        this.snare(this.at(t0, 3, tr), dv * rnd(0.85, 1));
        if (Math.random() < 0.2) this.snare(this.at(t0, 3.75, tr), dv * 0.3); // nốt ghost
        for (let k = 0; k < 8; k++) {
          const vel = (k % 2 === 0 ? 0.85 : 0.5) * rnd(0.7, 1) * dv;
          if (k === 7 && Math.random() < 0.4) this.hat(this.at(t0, k * 0.5, tr), vel, true);
          else if (Math.random() < 0.92) this.hat(this.at(t0, k * 0.5, tr), vel);
        }
      }
    }
    // giai điệu thưa: chỉ ở ô nhịp thứ 2 và thứ 4 của mỗi vòng, và không phải lúc nào cũng chơi
    const k4 = (i - INTRO) % 4;
    if (body && P.melody > 0 && (k4 === 1 || k4 === 3) && Math.random() < 0.35 + P.melody * 0.6) {
      const m = this.makeMotif();
      const vel = rnd(0.8, 1);
      for (const e of m) {
        const tt = this.at(t0, e.b, tr);
        this.glass(mtof(this.melodyNote(P, e.s)), tt, e.d * beat * 1.6, vel);
        if (Math.random() < 0.12) this.glass(mtof(this.melodyNote(P, e.s) + 12), tt + 0.01, e.d * beat, vel * 0.4);
      }
    }
    this.t = t0 + beat * 4;
    tr.i++;
  }

  /** Gọi thường xuyên (~100ms): xếp lịch nhạc trước ~0.8 giây. Hết bài thì tự sang bài khác. */
  schedule(now) {
    if (this.t < now - 1) this.t = now + 0.1; // trình duyệt tạm dừng lâu: bắt đầu lại, không dồn nốt
    let guard = 0;
    while (this.t < now + 0.8 && guard++ < 8) {
      if (this.track.i >= this.track.total) this.startTrack(this.takeNext(), this.t); // hết bài -> bài khác
      this.bar();
    }
  }
}
