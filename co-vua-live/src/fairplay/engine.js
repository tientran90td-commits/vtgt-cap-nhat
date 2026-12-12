'use strict';
/*
 * MÁY CHẤM CỜ: chạy Stockfish 19 bản nhẹ (vendor/stockfish, giấy phép GPL v3) như 1 chương trình riêng, nói chuyện qua UCI.
 * Dùng chính Node đang chạy game (kể cả Node bên trong app Windows), không cần mạng, không cần cài gì thêm.
 * analyse(fen, { ms, multipv }) -> { depth, lines: [{ move, cp }] }  (cp: điểm theo phía ĐANG ĐI, chiếu hết quy ra ±10000).
 * Mỗi lúc chấm 1 thế cờ (xếp hàng), máy lỗi thì tự mở lại.
 */
const cp = require('child_process');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'vendor', 'stockfish', 'stockfish-19-lite-single.js');

class Engine {
  constructor(log) {
    this.log = log || (() => {});
    this.proc = null;
    this.state = 'off'; // off | starting | ready | error
    this.queue = [];
    this.busy = null;
    this.buf = '';
    this.fails = 0;
  }

  start() {
    if (this.proc) return;
    this.state = 'starting';
    let p;
    try {
      p = cp.spawn(process.execPath, [FILE], { cwd: path.dirname(FILE), env: process.env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch (e) {
      this.state = 'error';
      this.log('Máy chấm cờ không mở được: ' + e.message);
      return;
    }
    this.proc = p;
    p.stdout.on('data', (d) => this.onData(String(d)));
    p.on('error', () => {});
    p.on('exit', () => {
      this.proc = null;
      const job = this.busy;
      this.busy = null;
      if (job) job.reject(new Error('máy chấm bị tắt'));
      if (this.state === 'off') return;
      this.state = 'error';
      if (++this.fails <= 5) setTimeout(() => this.start(), 3000);
    });
    this.send('uci');
    this.send('setoption name Hash value 16');
    this.send('isready');
  }

  send(s) {
    try {
      if (this.proc) this.proc.stdin.write(s + '\n');
    } catch (e) {
      /* máy chấm vừa tắt */
    }
  }

  onData(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line === 'readyok') {
        this.state = 'ready';
        this.fails = 0;
        this.next();
      } else if (this.busy) this.onLine(line);
    }
  }

  onLine(line) {
    const job = this.busy;
    if (line.startsWith('info ') && line.includes(' pv ')) {
      const t = line.split(' ');
      const at = (k) => t.indexOf(k);
      const pv = Number(t[at('multipv') + 1]) || 1;
      const depth = Number(t[at('depth') + 1]) || 0;
      let score = 0;
      const si = at('score');
      if (si >= 0) {
        const v = Number(t[si + 2]) || 0;
        score = t[si + 1] === 'mate' ? (v > 0 ? 10000 - v * 10 : -10000 - v * 10) : v;
      }
      const move = t[at('pv') + 1];
      if (depth >= (job.lines[pv - 1] ? job.lines[pv - 1].depth : 0)) job.lines[pv - 1] = { move, cp: score, depth };
    } else if (line.startsWith('bestmove')) {
      clearTimeout(job.timer);
      this.busy = null;
      const lines = job.lines.filter(Boolean);
      job.resolve({ depth: lines[0] ? lines[0].depth : 0, lines });
      this.next();
    }
  }

  /** Chấm 1 thế cờ (FEN). */
  analyse(fen, { ms = 300, multipv = 1 } = {}) {
    return new Promise((resolve, reject) => {
      this.queue.push({ fen, ms, multipv, resolve, reject, lines: [] });
      if (!this.proc) this.start();
      this.next();
    });
  }

  next() {
    if (this.busy || this.state !== 'ready' || !this.queue.length) return;
    const job = (this.busy = this.queue.shift());
    this.send(`setoption name MultiPV value ${job.multipv}`);
    this.send(`position fen ${job.fen}`);
    this.send(`go movetime ${job.ms}`);
    job.timer = setTimeout(() => this.send('stop'), job.ms + 4000); // chống treo
  }

  stop() {
    this.state = 'off';
    this.queue.splice(0).forEach((j) => j.reject(new Error('tắt')));
    if (this.proc) {
      this.send('quit');
      const p = this.proc;
      setTimeout(() => {
        try {
          p.kill();
        } catch (e) {
          /* đã tắt */
        }
      }, 500);
    }
  }
}

module.exports = { Engine };
