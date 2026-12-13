'use strict';
/*
 * GIỌNG ĐỌC CỦA MC ẢO: giọng tiếng Việt của Microsoft Edge (miễn phí, cần mạng), thư viện msedge-tts (MIT).
 *  - doc(text, voice) -> Buffer mp3 (có bộ nhớ đệm: câu lặp lại không phải tải lại)
 *  - đọc lần lượt từng câu (1 kết nối mỗi giọng), lỗi thì báo cho bảng điều khiển; màn hình LIVE tự dùng giọng máy cũ thay thế
 */
const crypto = require('crypto');

const VOICES = {
  'vi-VN-HoaiMyNeural': 'Hoài My (nữ)',
  'vi-VN-NamMinhNeural': 'Nam Minh (nam)',
};
// Giọng đổi theo cảm xúc (tốc độ / cao độ), cho nghe giống người thật hơn
const PROSODY = {
  vui: { rate: '+8%', pitch: '+6%' },
  ngac_nhien: { rate: '+6%', pitch: '+12%' },
  buon: { rate: '-8%', pitch: '-6%' },
  ngai: { rate: '-4%', pitch: '+5%' },
  gian: { rate: '+6%', pitch: '-4%' },
};

/** Chữ hiện trên màn hình -> chữ cho giọng đọc: "hahaha" đọc thành tiếng cười, bỏ ký hiệu lạ. */
function speakable(t) {
  return String(t)
    .replace(/\b(?:ha){2,}\b/gi, (m) => 'ha '.repeat(Math.min(3, m.length / 2)).trim())
    .replace(/\b(?:hi){2,}\b/gi, 'hi hi')
    .replace(/\b(?:he){2,}\b/gi, 'he he')
    .replace(/\bk{3,}\b/gi, 'khà khà')
    .replace(/[~^*_#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MAX_CACHE = 160;
const MAX_TEXT = 300;

function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
}

class Giong {
  constructor(log) {
    this.log = log || (() => {});
    this.cache = new Map(); // khóa -> Promise<Buffer>
    this.conns = new Map(); // giọng -> { tts, chain }
    this.lastError = null;
    this.lastOkAt = 0;
    this.lib = null;
  }

  loadLib() {
    if (this.lib) return this.lib;
    this.lib = require('msedge-tts');
    return this.lib;
  }

  key(text, voice, face) {
    return crypto.createHash('sha1').update(voice + '|' + (face || '') + '|' + text).digest('hex');
  }

  /**
   * Lấy file tiếng của 1 câu: mp3 (giọng Edge) hoặc WAV (giọng VieNeu "vn:<tên>", chạy trên máy - vieneu.js).
   * Giọng VieNeu lỗi / chưa bật -> tự đọc bằng giọng Edge Hoài My để MC không bị câm.
   */
  doc(text, voice = 'vi-VN-HoaiMyNeural', face = null) {
    text = speakable(String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT));
    if (!PROSODY[face]) face = null;
    if (!text) return Promise.reject(new Error('Câu trống'));
    if (typeof voice === 'string' && voice.startsWith('vn:') && this.vn) return this.docVieNeu(text, voice.slice(3), face);
    if (!VOICES[voice]) voice = 'vi-VN-HoaiMyNeural';
    const k = this.key(text, voice, face);
    if (this.cache.has(k)) {
      const p = this.cache.get(k);
      this.cache.delete(k); // đưa lên cuối (mới dùng)
      this.cache.set(k, p);
      return p;
    }
    const p = this.enqueue(voice, () => this.synth(voice, text, face));
    this.cache.set(k, p);
    p.catch(() => this.cache.delete(k));
    while (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value);
    return p;
  }

  docVieNeu(text, name, face) {
    const k = this.key(text, 'vn:' + name, ''); // VieNeu không đổi tốc độ / cao độ theo cảm xúc
    if (this.cache.has(k)) return this.cache.get(k);
    const p = this.enqueue('vn', async () => {
      try {
        const buf = await this.vn.tts(text, name);
        this.vnError = null;
        this.lastOkAt = Date.now();
        return buf;
      } catch (e) {
        const msg = (e && e.message) || String(e);
        if (this.vnError !== msg) this.log('MC ảo: giọng VieNeu chưa dùng được (' + msg + '), tạm đọc bằng giọng Edge.');
        this.vnError = msg;
        return this.synth('vi-VN-HoaiMyNeural', text, face);
      }
    });
    this.cache.set(k, p);
    p.catch(() => this.cache.delete(k));
    while (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value);
    return p;
  }

  enqueue(voice, job) {
    let c = this.conns.get(voice);
    if (!c) {
      c = { tts: null, ready: null, chain: Promise.resolve() };
      this.conns.set(voice, c);
    }
    const run = c.chain.then(job, job);
    c.chain = run.catch(() => {});
    return run;
  }

  async connect(voice) {
    const c = this.conns.get(voice);
    if (c.tts && c.ready) return c.tts;
    const { MsEdgeTTS, OUTPUT_FORMAT } = this.loadLib();
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 10000, synthesisTimeoutMs: 20000 });
    c.ready = tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    c.tts = tts;
    try {
      await c.ready;
    } catch (e) {
      c.tts = null;
      c.ready = null;
      throw e;
    }
    return tts;
  }

  async synth(voice, text, face, retried = false) {
    let tts;
    try {
      tts = await this.connect(voice);
      const pr = PROSODY[face];
      const opts = pr ? { rate: pr.rate, pitch: pr.pitch, volume: '+0%' } : undefined;
      const { audioStream } = tts.toStream(escapeXml(text), opts);
      const buf = await new Promise((resolve, reject) => {
        const parts = [];
        audioStream.on('data', (d) => parts.push(d));
        audioStream.on('error', reject);
        audioStream.on('close', () => resolve(Buffer.concat(parts)));
      });
      if (!buf.length) throw new Error('Máy chủ giọng đọc không trả tiếng');
      this.lastError = null;
      this.lastOkAt = Date.now();
      return buf;
    } catch (e) {
      // kết nối hỏng: bỏ kết nối cũ, thử lại 1 lần với kết nối mới
      const c = this.conns.get(voice);
      if (c) {
        try {
          if (c.tts && c.tts.close) c.tts.close();
        } catch (e2) {
          /* bỏ qua */
        }
        c.tts = null;
        c.ready = null;
      }
      if (!retried) return this.synth(voice, text, face, true);
      const msg = (e && e.message) || String(e);
      if (this.lastError !== msg) this.log('MC ảo: chưa lấy được giọng Edge (' + msg + '). Màn hình LIVE sẽ dùng giọng máy thay thế.');
      this.lastError = msg;
      throw e;
    }
  }

  status() {
    return { ok: !this.lastError, error: this.lastError, vnError: this.vnError || null, lastOkAt: this.lastOkAt };
  }
}

module.exports = { Giong, VOICES, speakable };
