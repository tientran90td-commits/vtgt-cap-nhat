/*
 * NHẠC NỀN KIỂU NHẬT TỰ TẠO (không dùng file nên KHÔNG dính bản quyền).
 * Nhạc cụ giả lập bằng Web Audio: koto (đàn tranh), shamisen, shakuhachi (sáo trúc), chuông chùa, trống taiko, mõ hyoshigi.
 * Thang âm Nhật (hirajoshi, yo, in, miyako-bushi). Mỗi bài có tốc độ + bộ nhạc cụ riêng; giai điệu được sinh ngẫu nhiên theo từng câu
 * (có mô-típ lặp lại, nghỉ giữa câu, hạ về nốt chủ) nên nghe như người chơi thật, không lặp máy móc.
 * Sang ván mới thì đổi bài (music.nextPiece()). Muốn thêm bài: thêm 1 mục vào PIECES.
 * Dùng: const wa = new WaEngine(audioCtx, busGain); mỗi ~100ms gọi wa.schedule(audioCtx.currentTime).
 */
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const SCALES = {
  hirajoshi: [0, 2, 3, 7, 8],
  yo: [0, 2, 5, 7, 9],
  insen: [0, 1, 5, 7, 10],
  miyako: [0, 1, 5, 7, 8],
};

// parts: mức độ (0..1) từng nhạc cụ. koto: giai điệu chính; shami: gảy sắc hơn; shaku: nốt dài; bell: chuông; taiko: trống; drone: nền ngân
const PIECES = [
  { name: 'Sương sớm', vol: 2.0, scale: 'hirajoshi', root: 62, bpm: 56, koto: 1, shami: 0, shaku: 0.8, bell: 0.45, taiko: 0, drone: 0.4, rest: [2, 4] },
  { name: 'Trà thất', vol: 3.2, scale: 'yo', root: 60, bpm: 68, koto: 0.8, shami: 0.9, shaku: 0.3, bell: 0.2, taiko: 0, drone: 0, rest: [1, 3] },
  { name: 'Đêm trăng', vol: 1.7, scale: 'insen', root: 57, bpm: 48, koto: 0.7, shami: 0, shaku: 1, bell: 0.6, taiko: 0, drone: 0.8, rest: [3, 5] },
  { name: 'Hội làng', vol: 2.6, scale: 'yo', root: 62, bpm: 88, koto: 0.7, shami: 1, shaku: 0.2, bell: 0, taiko: 0.7, drone: 0, rest: [1, 2] },
  { name: 'Hoa anh đào', vol: 2.4, scale: 'miyako', root: 64, bpm: 60, koto: 1, shami: 0.3, shaku: 0.5, bell: 0.3, taiko: 0, drone: 0.3, rest: [2, 4] },
];
export const WA_PIECES = PIECES.map((p) => p.name);

// mẫu nhịp cho 1 mô-típ (đơn vị: phách)
const RHYTHMS = [
  [1, 1, 2],
  [0.5, 0.5, 1, 2],
  [1, 0.5, 0.5, 1, 1],
  [2, 1, 1],
  [0.5, 0.5, 0.5, 0.5, 2],
  [1.5, 0.5, 1, 1],
  [1, 1, 1, 1],
];

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export class WaEngine {
  constructor(ctx, bus) {
    this.c = ctx;
    // đầu ra: bộ nén nhẹ (nốt gảy to đột ngột không vọt tiếng) + hệ số âm lượng riêng từng bài cho đều tiếng
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -20;
    this.comp.ratio.value = 3.5;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.25;
    this.vol = ctx.createGain();
    this.vol.connect(this.comp);
    this.comp.connect(bus);
    this.out = this.vol;
    this.t = ctx.currentTime + 0.3; // giờ của phách kế tiếp được xếp lịch
    this.pi = Math.floor(Math.random() * PIECES.length);
    this.piece = PIECES[this.pi];
    this.vol.gain.value = this.piece.vol;
    this.pending = null;
    this.motif = null;
    this.idx = 2;
    this.phraseNo = 0;
    this.pieceEnds = this.t + rnd(150, 240); // mỗi bài chạy 2.5-4 phút rồi tự đổi
    this.noise = null;
    this.drone = null;
  }

  /** Đổi sang bài khác ở cuối câu hiện tại (không lặp bài vừa rồi). */
  nextPiece() {
    const others = PIECES.map((_, i) => i).filter((i) => i !== this.pi);
    this.pending = pick(others);
  }

  scaleNote(idx) {
    const sc = SCALES[this.piece.scale];
    const n = sc.length;
    const oct = Math.floor(idx / n);
    return this.piece.root + sc[((idx % n) + n) % n] + 12 * oct;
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

  env(g, t, peak, attack, hold, rel) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + rel);
  }

  // ---------------------------------------------------------------- nhạc cụ
  /** Koto / shamisen: gảy dây = cộng các hoạ âm, hoạ âm cao tắt nhanh hơn + tiếng "tách" lúc gảy. */
  pluck(freq, t, dur, { gain = 0.14, shami = false } = {}) {
    const c = this.c;
    const parts = shami ? [1, 0.85, 0.6, 0.5, 0.32] : [1, 0.5, 0.26, 0.12];
    const out = c.createGain();
    out.gain.value = gain;
    out.connect(this.out);
    parts.forEach((a, k) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = shami && k === 0 ? 'sawtooth' : 'sine';
      o.frequency.setValueAtTime(freq * (k + 1) * 1.012, t); // gảy xong dây hơi chùng xuống
      o.frequency.exponentialRampToValueAtTime(freq * (k + 1), t + 0.05);
      const life = Math.max(0.15, dur * (shami ? 0.55 : 1) / Math.pow(k + 1, 0.85));
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(a * (shami && k === 0 ? 0.35 : 1), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + life);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + life + 0.05);
    });
    // tiếng móng gảy
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf();
    const hp = c.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = shami ? 2600 : 1800;
    hp.Q.value = 0.8;
    const ng = c.createGain();
    ng.gain.setValueAtTime(shami ? 0.5 : 0.28, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    n.connect(hp);
    hp.connect(ng);
    ng.connect(out);
    n.start(t, Math.random() * 1.5, 0.05);
  }

  /** Sáo shakuhachi: hơi gió + vibrato chậm, vào nốt từ thấp lên (meri). */
  shaku(freq, t, dur, gain = 0.1) {
    const c = this.c;
    const g = c.createGain();
    this.env(g, t, gain, 0.28, Math.max(0.1, dur - 0.7), 0.7);
    g.connect(this.out);
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq * 0.972, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.22);
    const o2 = c.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq * 2.001;
    const g2 = c.createGain();
    g2.gain.value = 0.18;
    const lfo = c.createOscillator();
    lfo.frequency.value = rnd(4.4, 5.6);
    const lg = c.createGain();
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(freq * 0.011, t + dur * 0.6); // vibrato mạnh dần
    lfo.connect(lg);
    lg.connect(o.frequency);
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf();
    n.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq * 2.2;
    bp.Q.value = 1.4;
    const ng = c.createGain();
    ng.gain.value = 0.55;
    n.connect(bp);
    bp.connect(ng);
    ng.connect(g);
    const end = t + dur + 0.1;
    for (const s of [o, o2, lfo, n]) {
      s.start(t);
      s.stop(end);
    }
  }

  bell(freq, t, gain = 0.05) {
    const c = this.c;
    [[1, 1, 5], [2.76, 0.5, 2.6], [5.4, 0.25, 1.4], [8.9, 0.12, 0.7]].forEach(([m, a, life]) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = freq * m;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain * a, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + life);
      o.connect(g);
      g.connect(this.out);
      o.start(t);
      o.stop(t + life + 0.05);
    });
  }

  taiko(t, gain = 0.32) {
    const c = this.c;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.22);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g);
    g.connect(this.out);
    o.start(t);
    o.stop(t + 0.75);
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf();
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const ng = c.createGain();
    ng.gain.setValueAtTime(gain * 0.6, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    n.connect(lp);
    lp.connect(ng);
    ng.connect(this.out);
    n.start(t, 0.2, 0.12);
  }

  clack(t, gain = 0.13) {
    const c = this.c;
    for (const dt of [0, 0.09]) {
      const n = c.createBufferSource();
      n.buffer = this.noiseBuf();
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1900;
      bp.Q.value = 3;
      const g = c.createGain();
      g.gain.setValueAtTime(gain, t + dt);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.04);
      n.connect(bp);
      bp.connect(g);
      g.connect(this.out);
      n.start(t + dt, Math.random() * 1.5, 0.06);
    }
  }

  /** Nền ngân dài (drone): hai nốt chủ + nốt 5, thở chậm. Mỗi lần xếp lịch phủ hết câu. */
  droneNote(t, dur, gain) {
    const c = this.c;
    for (const m of [this.piece.root - 24, this.piece.root - 17]) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = mtof(m);
      this.env(g, t, gain, dur * 0.35, dur * 0.3, dur * 0.35);
      o.connect(g);
      g.connect(this.out);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
  }

  // ---------------------------------------------------------------- sinh câu nhạc
  makeMotif() {
    if (this.motif && Math.random() < 0.55) {
      // lặp lại mô-típ cũ, đổi nhẹ 1 nốt hoặc dịch cao độ
      const m = this.motif.map((e) => ({ ...e }));
      const i = Math.floor(Math.random() * m.length);
      m[i].step = Math.max(-3, Math.min(9, m[i].step + pick([-1, 1, 2, -2])));
      if (Math.random() < 0.3) m.forEach((e) => (e.step += pick([-2, 2])));
      return (this.motif = m);
    }
    const rh = pick(RHYTHMS);
    let s = pick([0, 2, 3, 4, 5]);
    const m = rh.map((d) => {
      s = Math.max(-3, Math.min(9, s + pick([-2, -1, -1, 0, 1, 1, 2])));
      return { step: s, d };
    });
    return (this.motif = m);
  }

  phrase() {
    const P = this.piece;
    const beat = 60 / P.bpm;
    const t0 = this.t;
    const motif = this.makeMotif();
    const last = motif[motif.length - 1];
    // câu kết: nhiều khi hạ về nốt chủ / nốt 5
    if (Math.random() < 0.6) last.step = pick([0, 3, 5]);
    let tt = t0;
    const melodyVoice = P.shami > P.koto || (P.shami > 0 && Math.random() < 0.4) ? 'shami' : 'koto';
    for (const e of motif) {
      const f = mtof(this.scaleNote(e.step));
      if (melodyVoice === 'shami') this.pluck(f, tt, e.d * beat * 1.6, { gain: 0.1 * Math.max(0.6, P.shami), shami: true });
      else this.pluck(f, tt, e.d * beat * 2.2, { gain: 0.15 * Math.max(0.6, P.koto) });
      // koto đôi khi gảy đôi quãng 8 / 5 cho dày
      if (melodyVoice === 'koto' && Math.random() < 0.18) this.pluck(f * 1.5, tt + 0.02, e.d * beat * 1.4, { gain: 0.07 });
      tt += e.d * beat;
    }
    const len = tt - t0;
    // nốt trầm dẫn: koto trầm ở đầu câu
    if (P.koto > 0) this.pluck(mtof(this.scaleNote(-5)), t0, 3.2 * beat, { gain: 0.12 * P.koto });
    // vuốt dây (glissando) hay có ở koto
    if (P.koto > 0.5 && Math.random() < 0.3) {
      const n0 = pick([7, 8, 9]);
      for (let i = 0; i < 6; i++) this.pluck(mtof(this.scaleNote(n0 - i)), tt + i * 0.11, 1.4, { gain: 0.08 });
    }
    // sáo: 1-2 nốt dài chồng lên câu
    if (P.shaku > 0 && Math.random() < 0.45 + 0.5 * P.shaku) {
      const st = pick([2, 3, 5, 7, 0]);
      const d = rnd(3, 6) * beat;
      this.shaku(mtof(this.scaleNote(st + 5)), t0 + rnd(0, beat), d, 0.09 * P.shaku);
      if (Math.random() < 0.4) this.shaku(mtof(this.scaleNote(pick([3, 5, 2]) + 5)), t0 + d + beat, rnd(2, 4) * beat, 0.08 * P.shaku);
    }
    if (P.bell > 0 && Math.random() < 0.6 * P.bell + 0.15) this.bell(mtof(this.piece.root + 24 + pick([0, 7])), t0 + rnd(0, len), 0.05 * Math.max(0.5, P.bell));
    if (P.drone > 0 && this.phraseNo % 2 === 0) this.droneNote(t0, Math.max(len + beat * 3, 5), 0.045 * P.drone);
    // trống: nhịp nhẹ theo phách
    if (P.taiko > 0) {
      for (let b = 0; b < len / beat; b += 1) {
        if (b % 4 === 0) this.taiko(t0 + b * beat, 0.3 * P.taiko);
        else if (b % 2 === 0 && Math.random() < 0.5) this.taiko(t0 + b * beat, 0.16 * P.taiko);
      }
      if (Math.random() < 0.5) this.clack(t0 + len - beat * 0.5);
    }
    this.phraseNo++;
    const rest = rnd(P.rest[0], P.rest[1]) * beat;
    this.t = t0 + len + rest;
  }

  /** Gọi thường xuyên (~100ms): xếp lịch nhạc trước ~0.8 giây. */
  schedule(now) {
    if (this.t < now - 1) this.t = now + 0.1; // trình duyệt tạm dừng lâu: bắt đầu lại, không dồn nốt
    let guard = 0;
    while (this.t < now + 0.8 && guard++ < 8) {
      if (this.pending !== null || this.t > this.pieceEnds) {
        const to = this.pending !== null ? this.pending : (this.pi + 1 + Math.floor(Math.random() * (PIECES.length - 1))) % PIECES.length;
        this.pending = null;
        this.pi = to;
        this.piece = PIECES[to];
        this.vol.gain.setValueAtTime(this.piece.vol, Math.max(this.c.currentTime, this.t - 0.5)); // đúng lúc câu mới bắt đầu
        this.motif = null;
        this.pieceEnds = this.t + rnd(150, 240);
      }
      this.phrase();
    }
  }
}
