'use strict';
/*
 * GIỌNG MC VIENEU (chạy trên máy, clone được giọng): nói chuyện với chương trình "Giọng MC VieNeu"
 * (gói riêng GiongMC-VieNeu, Python + VieNeu-TTS v3 Turbo) ở cổng 7862.
 *  - Tự tìm thư mục GiongMC-VieNeu cạnh Kho Game LIVE và tự bật khi MC ảo cần giọng VieNeu.
 *  - tts(text, voice) -> Buffer WAV; clone(name, wav) ; remove(name) ; status()
 * Giọng VieNeu trong cài đặt MC ảo được viết "vn:<tên giọng>".
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const PORT = 7862;
const BASE = `http://127.0.0.1:${PORT}`;

function candidates() {
  const game = path.join(__dirname, '..', '..'); // thư mục game Cờ Vua
  const out = [];
  if (process.env.GIONG_MC_DIR) out.push(process.env.GIONG_MC_DIR);
  for (const up of [path.join(game, '..', '..'), path.join(game, '..'), game, path.join(game, '..', '..', '..')]) {
    out.push(path.join(up, 'GiongMC-VieNeu'));
    out.push(path.join(up, 'GiongMC-VieNeu-Windows', 'GiongMC-VieNeu'));
    out.push(path.join(up, 'GiongMC-VieNeu', 'GiongMC-VieNeu'));
  }
  return out;
}

class VieNeu {
  constructor(log) {
    this.log = log || (() => {});
    this.proc = null;
    this.dir = null;
    this.st = { ready: false, error: null, voices: [], reachable: false };
    this.lastPoll = 0;
    this.wanted = false;
    this.manualUntil = 0;
    this.startedAt = 0;
    process.on('exit', () => this.stop());
  }

  findDir() {
    for (const d of candidates()) {
      try {
        if (fs.existsSync(path.join(d, 'server.py')) && fs.existsSync(path.join(d, 'python', 'python.exe'))) return path.resolve(d);
      } catch (e) {
        /* bỏ qua */
      }
    }
    return null;
  }

  async call(p, { method = 'GET', body = null, type = 'application/json', timeoutMs = 8000, raw = false } = {}) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(BASE + p, { method, body, headers: body ? { 'Content-Type': type } : {}, signal: ac.signal });
      if (raw) {
        if (!res.ok) {
          let msg = `Giọng VieNeu báo lỗi ${res.status}`;
          try {
            msg = (await res.json()).error || msg;
          } catch (e) {
            /* bỏ qua */
          }
          throw new Error(msg);
        }
        return Buffer.from(await res.arrayBuffer());
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Giọng VieNeu báo lỗi ${res.status}`);
      return j;
    } finally {
      clearTimeout(t);
    }
  }

  /** Cập nhật trạng thái (gọi đều đặn khi đang dùng giọng VieNeu). */
  async poll(force = false) {
    const now = Date.now();
    if (!force && now - this.lastPoll < 4000) return this.st;
    this.lastPoll = now;
    try {
      const j = await this.call('/status', { timeoutMs: 3000 });
      this.st = { ready: !!j.ready, error: j.error || null, voices: j.voices || [], reachable: true };
      // bản do game bật bị lỗi nạp (vd lúc bật thì gói giọng chưa chép xong): tắt đi để lần sau bật lại
      if (j.error && !j.ready && this.proc && Date.now() - this.startedAt > 30000) {
        this.log('MC ảo: Giọng MC VieNeu lỗi (' + j.error + '), tắt để bật lại.');
        this.stop();
        this.startedAt = 0;
      }
    } catch (e) {
      this.st = { ...this.st, ready: false, reachable: false };
      if (this.wanted) this.ensureRunning();
    }
    return this.st;
  }

  /** Bật chương trình Giọng MC nếu chưa chạy (chỉ trên Windows, khi tìm thấy thư mục). */
  ensureRunning() {
    if (this.proc || process.platform !== 'win32') return;
    if (Date.now() - this.startedAt < 60000) return; // vừa bật: chờ nạp mô hình
    this.dir = this.findDir();
    if (!this.dir) return;
    this.startedAt = Date.now();
    try {
      const env = { ...process.env, HF_HOME: path.join(this.dir, 'mo-hinh'), HF_HUB_OFFLINE: '1', PYTHONIOENCODING: 'utf-8' };
      const p = cp.spawn(path.join(this.dir, 'python', 'python.exe'), ['server.py'], { cwd: this.dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.proc = p;
      const feed = (d) => {
        for (const line of String(d).split(/\r?\n/)) if (line.trim()) this.log('[Giọng MC] ' + line.trim());
      };
      p.stdout.on('data', feed);
      p.stderr.on('data', feed);
      p.on('exit', () => {
        this.proc = null;
      });
      this.log('MC ảo: đang bật Giọng MC VieNeu ở ' + this.dir);
    } catch (e) {
      this.log('MC ảo: không bật được Giọng MC VieNeu: ' + e.message);
    }
  }

  stop() {
    try {
      if (this.proc) this.proc.kill();
    } catch (e) {
      /* bỏ qua */
    }
    this.proc = null;
  }

  async tts(text, voice) {
    return this.call('/tts', { method: 'POST', body: JSON.stringify({ text, voice }), timeoutMs: 60000, raw: true });
  }

  async clone(name, wav) {
    const j = await this.call('/clone?name=' + encodeURIComponent(name), { method: 'POST', body: wav, type: 'audio/wav', timeoutMs: 120000 });
    this.lastPoll = 0;
    return j;
  }

  async remove(name) {
    const j = await this.call('/remove?name=' + encodeURIComponent(name), { method: 'POST', body: Buffer.alloc(0), type: 'application/octet-stream' });
    this.lastPoll = 0;
    return j;
  }

  view() {
    if (!this.dir) this.dir = this.findDir();
    return { found: !!this.dir || this.st.reachable, dir: this.dir, running: this.st.reachable, ready: this.st.ready, error: this.st.error, voices: this.st.voices };
  }
}

module.exports = { VieNeu, PORT };
