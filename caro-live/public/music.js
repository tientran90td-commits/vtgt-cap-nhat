/*
 * NHẠC NỀN.
 *  - Nếu có file nhạc trong thư mục  public/music  (mp3, ogg, wav, m4a): phát lần lượt các bài đó (hết bài tự sang bài khác).
 *  - Nếu không có: tự tạo nhạc chill / lofi tập trung ngay trong trình duyệt (music-chill.js) - không dính bản quyền.
 *    Mỗi bài dài khoảng 2-3 phút, hết bài tự chuyển bài khác. Nút "Đổi bài" trong bảng điều khiển gọi nextPiece().
 *  - Tự hạ nhỏ tiếng khi điều phối viên / trọng tài đang nói.
 */
import { ChillEngine } from './music-chill.js';

export class Music {
  constructor() {
    this.opt = { on: true, volume: 0.3 };
    this.forceMute = false;
    this.ducked = false;
    this.ctx = null;
    this.master = null;
    this.mode = null; // 'synth' | 'files'
    this.files = [];
    this.audio = null;
    this.order = [];
    this.timer = null;
    this.cur = 0;
    this.started = false;
    this.chill = null;
  }

  /** Đổi bài ngay (nút "Đổi bài"). Nhạc tự tạo: bài cũ nhỏ dần, bài mới vào. Nhạc file: nhảy sang file kế. */
  nextPiece() {
    if (this.mode === 'files' && this.audio) {
      // file dài (bản mix cả tiếng): "Đổi bài" nhảy tới đoạn sau khoảng 4-6 phút thay vì phát lại từ đầu
      const d = this.audio.duration;
      if (d > 1200 && isFinite(d)) {
        const t = this.audio.currentTime + 240 + Math.random() * 120;
        this.audio.currentTime = t < d - 30 ? t : 0;
        return;
      }
      this.nextTrack();
    } else if (this.chill) this.chill.nextPiece();
  }

  /** Tên bài đang phát (nhạc tự tạo) - để hiện / kiểm tra. */
  get trackName() {
    if (this.mode === 'files') return this.nowFile || '';
    return this.chill ? this.chill.name : '';
  }

  setOptions(o) {
    if (o) this.opt = { ...this.opt, ...o };
    this.apply(true);
  }

  duck(b) {
    this.ducked = !!b;
  }

  target() {
    return this.opt.on && !this.forceMute ? Math.min(1, Math.max(0, this.opt.volume)) * (this.ducked ? 0.35 : 1) : 0;
  }

  apply(now) {
    const t = this.target();
    this.cur = now ? t : this.cur + (t - this.cur) * 0.2;
    if (this.master) this.master.gain.value = this.cur * 0.9;
    if (this.audio) this.audio.volume = Math.min(1, this.cur);
  }

  needsGesture() {
    if (!this.opt.on || this.forceMute) return false;
    if (this.mode === 'files') return !!this.audio && this.audio.paused && this.blocked;
    return !this.ctx || this.ctx.state !== 'running';
  }

  /** Gọi khi người dùng bấm chuột/phím (trình duyệt chỉ cho phát tiếng sau thao tác này). */
  unlock() {
    if (!this.started) {
      this.started = true;
      this.start();
    } else {
      this.resume();
    }
  }

  resume() {
    try {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      if (this.audio && this.audio.paused) this.audio.play().then(() => (this.blocked = false)).catch(() => (this.blocked = true));
    } catch (e) {
      /* bỏ qua */
    }
  }

  async start() {
    try {
      const r = await fetch('/music-list', { cache: 'no-store' });
      this.files = r.ok ? await r.json() : [];
    } catch (e) {
      this.files = [];
    }
    if (this.files.length) this.startFiles();
    else this.startSynth();
    if (!this.timer) this.timer = setInterval(() => this.apply(false), 100);
  }

  // ---------------------------------------------------------------- phát file nhạc của bạn
  startFiles() {
    this.mode = 'files';
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.onended = () => this.nextTrack();
    this.audio.onerror = () => setTimeout(() => this.nextTrack(), 500);
    this.nextTrack();
  }

  nextTrack() {
    if (!this.order.length) {
      this.order = [...this.files].sort(() => Math.random() - 0.5);
      // bài đầu của lượt mới không được trùng bài vừa phát
      const top = this.order.length - 1;
      if (this.order.length > 1 && this.order[top] + '' === this.nowFileRaw) [this.order[0], this.order[top]] = [this.order[top], this.order[0]];
    }
    const f = this.order.pop();
    this.nowFileRaw = f;
    this.nowFile = f.replace(/\.[^.]+$/, '');
    this.audio.src = '/music/' + encodeURIComponent(f);
    this.apply(true);
    this.audio.play().then(() => (this.blocked = false)).catch(() => (this.blocked = true));
  }

  // ---------------------------------------------------------------- tự tạo nhạc nền (chill / lofi)
  startSynth() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.mode = 'synth';
    const c = (this.ctx = new AC());
    this.master = c.createGain();
    this.master.gain.value = 0;
    // vang nhẹ (echo) cho đàn; trống và bass đi đường khô nên không bị vang
    const delay = (this.delay = c.createDelay(1));
    delay.delayTime.value = 0.5;
    const fb = c.createGain();
    fb.gain.value = 0.3;
    const wet = c.createGain();
    wet.gain.value = 0.35;
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    this.bus = c.createGain();
    this.bus.connect(this.master);
    this.bus.connect(delay);
    wet.connect(this.master);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7000;
    this.master.connect(lp);
    lp.connect(c.destination);
    if (c.state === 'suspended') c.resume();
    this.lp = lp;
    this.chill = new ChillEngine(c, this.bus, this.master);
    // echo chạy theo nhịp của từng bài (nốt chấm lửng)
    this.chill.onTrack = (P) => this.delay.delayTime.setTargetAtTime(Math.min(0.9, (60 / P.bpm) * 0.75), c.currentTime, 0.4);
    this.chill.onTrack(this.chill.track.P);
    this.apply(true);
    this.sched = setInterval(() => this.schedule(), 100);
  }

  schedule() {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.chill) return;
    this.chill.schedule(c.currentTime);
  }
}
