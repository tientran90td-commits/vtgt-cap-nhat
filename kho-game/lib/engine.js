'use strict';
/*
 * ĐỘNG CƠ CHẠY GAME (chép từ app Caro/Cờ Vua LIVE, làm chung cho mọi game):
 * chạy máy chủ của game như tiến trình con, đọc nhật ký, tự mở lại khi game tự cập nhật (mã 3) hoặc khi lỗi.
 * Mỗi lúc chỉ chạy 1 game (các game dùng chung cổng 3000).
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { EventEmitter } = require('events');

class Engine extends EventEmitter {
  constructor(execPath, electronMode) {
    super();
    this.execPath = execPath;
    this.electronMode = !!electronMode;
    this.game = null; // mục game đang chạy (trong danh sách)
    this.dir = '';
    this.proc = null;
    this.want = false;
    this.mode = 'tiktok';
    this.logs = [];
    this.state = 'off'; // off | starting | on | crashed
    this.crashes = 0;
    this.timer = null;
    this.side = []; // chương trình phụ (cửa sổ game 3D của Live Bar)
  }

  log(line) {
    const s = String(line).replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
    if (!s) return;
    this.logs.push(s);
    if (this.logs.length > 300) this.logs.shift();
    this.emit('log', s);
  }

  setState(s) {
    this.state = s;
    this.emit('state', this.info());
  }

  info() {
    return { state: this.state, mode: this.mode, game: this.game ? this.game.id : null };
  }

  /** Thư mục chứa ten-tiktok.txt của game (Live Bar: trong TikTokBridge). */
  idFile(game, dir) {
    return path.join(dir, game.cwd || '', 'ten-tiktok.txt');
  }

  start(game, dir, mode, tiktokId) {
    if (this.proc) return;
    this.game = game;
    this.dir = dir;
    this.mode = mode;
    this.logs = [];
    if (mode !== 'demo') fs.writeFileSync(this.idFile(game, dir), tiktokId || '');
    this.prepare(game, dir);
    this.want = true;
    this.crashes = 0;
    this.spawn();
  }

  /**
   * Chép file game cần vào chỗ cố định trước khi chạy (vd Live Bar: game 3D chỉ đọc ảnh nền ở D:\\TIKTOK_LIVE_BAR\\LiveAssets).
   * Ổ đĩa đích không có thì bỏ qua và báo trong nhật ký.
   */
  prepare(game, dir) {
    if (process.platform !== 'win32') return;
    for (const p of game.prepare || []) {
      const from = path.join(dir, p.from);
      const to = path.normalize(p.to);
      try {
        if (!fs.existsSync(from)) continue;
        if (!fs.existsSync(path.parse(to).root)) {
          this.log(`⚠️ Máy không có ổ ${path.parse(to).root} nên không chép được ${p.note || p.from}.`);
          continue;
        }
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      } catch (e) {
        this.log(`⚠️ Không chép được ${p.note || p.from}: ${e.message}`);
      }
    }
  }

  spawn() {
    const g = this.game;
    const cwd = path.join(this.dir, g.cwd || '');
    const args = [g.server, ...((g.modes && g.modes[this.mode]) || [])];
    const env = { ...process.env };
    if (this.electronMode) {
      env.ELECTRON_RUN_AS_NODE = '1';
      // Node bên trong Electron (bản 20) cần cờ này mới nạp được thư viện TikTok mới (tiktok-live-connector 2.x là ES Module)
      args.unshift('--experimental-require-module', '--no-warnings');
    }
    this.setState('starting');
    this.log(`Đang mở ${g.name}…`);
    const p = cp.spawn(this.execPath, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = p;
    const feed = (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        this.log(line);
        if (this.state === 'starting' && /localhost:\d+|127\.0\.0\.1:\d+|Đang chạy|dang chay/i.test(line)) this.setState('on');
      }
    };
    p.stdout.on('data', feed);
    p.stderr.on('data', feed);
    p.on('error', (e) => this.log('Không chạy được game: ' + e.message));
    p.on('exit', (code) => {
      this.proc = null;
      if (!this.want) return this.setState('off');
      if (code === 3) {
        this.log('Game vừa tự cập nhật xong, đang mở lại…');
        this.crashes = 0;
        return setTimeout(() => this.want && this.spawn(), 1500);
      }
      this.crashes++;
      if (this.crashes >= 10) {
        this.want = false;
        this.log('Game lỗi liên tục, đã dừng. Xem nhật ký ở trên.');
        return this.setState('crashed');
      }
      this.log(`Game gặp lỗi (mã ${code}), tự mở lại sau 5 giây (lần ${this.crashes}/10).`);
      this.setState('starting');
      this.timer = setTimeout(() => this.want && this.spawn(), 5000);
    });
  }

  /** Mở chương trình phụ của game (vd cửa sổ sàn nhảy 3D của Live Bar). */
  openExe(rel) {
    const exe = path.join(this.dir, rel);
    if (!fs.existsSync(exe)) return { ok: false, error: 'Không thấy file ' + rel + ' (chỉ chạy được trên Windows).' };
    const p = cp.spawn(exe, [], { cwd: path.dirname(exe), detached: false, stdio: 'ignore' });
    p.on('error', (e) => this.log('Không mở được cửa sổ game: ' + e.message));
    p.on('exit', () => (this.side = this.side.filter((x) => x !== p)));
    this.side.push(p);
    return { ok: true };
  }

  clearResume() {
    try {
      fs.unlinkSync(path.join(this.dir, 'data', 'dang-choi.json'));
    } catch (err) {
      /* không có thì thôi */
    }
  }

  stop() {
    this.want = false;
    clearTimeout(this.timer);
    this.crashes = 0;
    for (const p of this.side) {
      try {
        p.kill();
      } catch (e) {
        /* đã tắt */
      }
    }
    this.side = [];
    if (this.proc) {
      const p = this.proc;
      p.once('exit', () => this.clearResume());
      try {
        p.kill();
      } catch (e) {
        /* đã tắt */
      }
    } else {
      if (this.dir) this.clearResume();
      this.setState('off');
    }
  }

  /** Đợi game tắt hẳn (tối đa 8 giây). */
  stopAndWait() {
    return new Promise((res) => {
      if (!this.proc) {
        this.stop();
        return res();
      }
      const t = setTimeout(res, 8000);
      this.proc.once('exit', () => {
        clearTimeout(t);
        setTimeout(res, 300);
      });
      this.stop();
    });
  }
}

module.exports = { Engine };
