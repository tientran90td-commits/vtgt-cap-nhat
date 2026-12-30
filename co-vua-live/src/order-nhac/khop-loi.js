'use strict';
/*
 * KHỚP LỜI THEO TIẾNG HÁT (module riêng của Order nhạc).
 *  - Gói "KhopLoi" (AI nghe giọng whisper.cpp + công cụ tải tiếng yt-dlp + ffmpeg) tự tải về 1 lần, đặt cạnh Kho Game LIVE
 *    (vd D:\KhoGameLIVE-Windows\KhopLoi, khoảng 500MB). Tải ở Releases bản "khop-loi".
 *  - Bài có trong hàng chờ: tải phần tiếng của video -> AI nghe xem chữ nào hát ở giây nào -> gióng với lời
 *    (khop-thuat-toan.js) -> lời chạy đúng tiếng hát của CHÍNH video đang phát.
 *  - Chạy ngầm, ưu tiên thấp, từng bài một (bài đang phát trước). Kết quả nghe nhớ theo mã video (data/khop-loi/),
 *    bài order lại không phải nghe lại.
 *  - Ưu tiên card đồ họa (bản Vulkan), không chạy được thì dùng CPU.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const { khop } = require('./khop-thuat-toan');

const GOI_URL = 'https://github.com/tientran90td-commits/vtgt-cap-nhat/releases/download/khop-loi/KhopLoi-Windows.zip';
const MODEL = 'ggml-small-q5_1.bin';
const BAN_NGHE = 2; // đổi cách đọc kết quả nghe thì tăng số này để nghe lại

const GAME = path.join(__dirname, '..', '..'); // thư mục game Cờ Vua
function timGoi() {
  const list = [];
  if (process.env.KHOP_LOI_DIR) list.push(process.env.KHOP_LOI_DIR);
  for (const up of [path.join(GAME, '..', '..'), path.join(GAME, '..'), GAME]) list.push(path.join(up, 'KhopLoi'));
  return list.find((d) => fs.existsSync(path.join(d, 'models', MODEL)) && fs.existsSync(path.join(d, 'bin', 'yt-dlp.exe'))) || null;
}
/** Chỗ cài gói: cạnh Kho Game LIVE (thư mục có "games"), không thì cạnh game. */
function noiCai() {
  const kho = path.join(GAME, '..', '..');
  return fs.existsSync(path.join(kho, 'games')) ? kho : path.join(GAME, '..');
}

/** Chạy 1 chương trình, ưu tiên thấp, có giới hạn giờ. */
function chay(exe, args, { timeout = 300000, cwd, env, uuTien = os.constants.priority.PRIORITY_LOW } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let p;
    try {
      p = cp.spawn(exe, args, { cwd, env: env || process.env, windowsHide: true });
    } catch (e) {
      return resolve({ code: -1, out, err: e.message });
    }
    try {
      os.setPriority(p.pid, uuTien); // mặc định: chỉ chạy khi máy rảnh, không giành máy với game / LIVE
    } catch (e) {
      /* bỏ qua */
    }
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch (e) {
        /* đã tắt */
      }
      err += ' (quá giờ)';
    }, timeout);
    p.stdout.on('data', (d) => (out = (out + d).slice(-20000)));
    p.stderr.on('data', (d) => (err = (err + d).slice(-20000)));
    p.on('error', (e) => (err += ' ' + e.message));
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

/** Tải phần tiếng của video YouTube -> file wav 16kHz 1 kênh (để AI nghe). */
async function taiAm(goc, videoId, tmp) {
  const bin = path.join(goc, 'bin');
  const env = { ...process.env, PATH: bin + path.delimiter + (process.env.PATH || '') }; // yt-dlp tìm deno (chạy JS của YouTube) ở đây
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('am.')) fs.rmSync(path.join(tmp, f), { force: true });
  const r = await chay(path.join(bin, 'yt-dlp.exe'), ['--no-playlist', '--no-warnings', '--no-progress', '-f', 'bestaudio[ext=m4a]/bestaudio', '--ffmpeg-location', bin, '-o', path.join(tmp, 'am.%(ext)s'), 'https://www.youtube.com/watch?v=' + videoId], { timeout: 180000, env });
  const f = fs.readdirSync(tmp).find((x) => x.startsWith('am.') && !x.endsWith('.part') && !x.endsWith('.wav'));
  if (!f) throw new Error('không tải được tiếng: ' + (r.err || r.out).trim().split('\n').pop());
  const wav = path.join(tmp, 'am.wav');
  const r2 = await chay(path.join(bin, 'ffmpeg.exe'), ['-y', '-v', 'error', '-i', path.join(tmp, f), '-vn', '-ac', '1', '-ar', '16000', '-af', 'highpass=f=120,lowpass=f=5000', '-c:a', 'pcm_s16le', wav], { timeout: 120000 });
  if (!fs.existsSync(wav)) throw new Error('không đổi được tiếng: ' + r2.err.trim().split('\n').pop());
  return wav;
}

/**
 * Đọc kết quả whisper (-ojf, có giờ từng mẩu chữ theo DTW) -> [{ t0, t1, w }] từng chữ (ms).
 * Mẩu chữ tiếng Việt có thể cắt giữa 1 ký tự có dấu, nên đọc file theo từng byte rồi mới ghép thành chữ.
 */
function docKetQua(file) {
  const raw = fs.readFileSync(file);
  const j = JSON.parse(raw.toString('latin1')); // đọc theo byte: mẩu chữ có thể cắt giữa 1 ký tự có dấu
  const utf = (b) => Buffer.from(b, 'latin1').toString('utf8');
  const words = [];
  for (const seg of j.transcription || []) {
    // gom các mẩu chữ thành từng chữ (mẩu bắt đầu bằng dấu cách = chữ mới), giờ chữ = giờ mẩu đầu tiên
    const nhom = [];
    let cur = null;
    for (const tk of seg.tokens || []) {
      const b = String(tk.text || '');
      if (/^\[_.*\]$/.test(b)) continue; // mã đặc biệt của whisper
      const t = Number.isFinite(tk.t_dtw) && tk.t_dtw >= 0 ? tk.t_dtw * 10 : tk.offsets ? tk.offsets.from : null;
      if (t == null) continue;
      if (!cur || b.startsWith(' ')) {
        if (cur) nhom.push(cur);
        cur = { b, t0: t, t1: t };
      } else {
        cur.b += b;
        cur.t1 = t;
      }
    }
    if (cur) nhom.push(cur);
    const g = nhom.map((x) => ({ ...x, w: utf(x.b).trim() })).filter((x) => x.w);
    // chữ lấy từ câu đầy đủ của đoạn (không bị lỗi ký tự có dấu) nếu số chữ khớp với số nhóm
    const cau = utf(String(seg.text || '')).trim().split(/\s+/).filter(Boolean);
    const dung = cau.length === g.length;
    g.forEach((x, i) => words.push({ t0: x.t0, t1: x.t1, w: dung ? cau[i] : x.w }));
  }
  return words;
}

/** AI nghe giọng: trả về { words: [{ t0, t1, w }] (ms), may }. Thử bản card đồ họa trước, lỗi thì dùng CPU. */
async function ngheChu(goc, wav, goiY = '', dungCard = false) {
  const model = path.join(goc, 'models', MODEL);
  const ra = wav.replace(/\.wav$/, '');
  const threads = dungCard ? '4' : '2'; // CPU: chỉ 2 luồng cho nhẹ máy khi đang LIVE
  // -dtw small: giờ từng chữ chính xác hơn (gióng theo sự chú ý của mô hình), -ojf: ghi giờ từng mẩu chữ
  // -nfa: tắt flash attention (bật thì whisper tự bỏ DTW)
  const args = ['-m', model, '-f', wav, '-l', 'vi', '-t', threads, '-nfa', '-dtw', 'small', '-ojf', '-of', ra, '-np'];
  if (goiY) args.push('--prompt', goiY.slice(0, 180));
  let loi = '';
  // mặc định nghe bằng CPU (2 luồng, ưu tiên thấp): card đồ họa để dành cho game + phát LIVE. Bật khopGPU thì dùng card trước.
  const ds = [path.join(goc, 'whisper-cpu', 'whisper-cli.exe')];
  if (dungCard) ds.unshift(path.join(goc, 'whisper-gpu', 'whisper-cli.exe'));
  for (const exe of ds) {
    if (!fs.existsSync(exe)) continue;
    try {
      fs.rmSync(ra + '.json', { force: true });
    } catch (e) {
      /* bỏ qua */
    }
    const r = await chay(exe, args, { timeout: 600000, cwd: path.dirname(exe) });
    let words;
    try {
      words = docKetQua(ra + '.json');
    } catch (e) {
      loi = (r.err || '').trim().split('\n').pop() || 'không có kết quả';
      continue;
    }
    if (words.length >= 8) return { words, may: exe.includes('gpu') ? 'card đồ họa' : 'CPU', ghiChu: (r.err.match(/.*(dtw|flash|DTW).*/g) || []).slice(0, 3).join(' | ') };
    loi = 'AI không nghe ra chữ';
  }
  throw new Error('AI nghe giọng lỗi: ' + loi);
}

class KhopLoi {
  constructor(dataDir, log = () => {}) {
    this.log = log;
    this.dir = path.join(dataDir, 'khop-loi'); // nhớ kết quả nghe theo mã video
    this.tmp = path.join(os.tmpdir(), 'covua-khop-loi');
    this.goc = timGoi();
    this.tt = this.goc ? 'Sẵn sàng' : process.platform === 'win32' ? 'Chưa có gói' : 'Chỉ chạy trên Windows';
    this.viec = []; // [{ id, lines, goiY, xong }]
    this.dangLam = null;
    this.dangTai = false;
  }

  trangThai() {
    return { tt: this.tt, coGoi: !!this.goc, dangLam: this.dangLam ? this.dangLam.ten : '', cho: this.viec.length };
  }

  /** Tải + giải nén gói (1 lần, chạy ngầm). */
  async caiGoi() {
    if (this.goc || this.dangTai || process.platform !== 'win32') return;
    this.dangTai = true;
    const noi = noiCai();
    const zip = path.join(noi, 'KhopLoi-tai.zip');
    try {
      this.tt = 'Đang tải gói khớp lời (khoảng 400MB)…';
      const r = await fetch(GOI_URL, { headers: { 'User-Agent': 'CoVuaLIVE' } });
      if (!r.ok || !r.body) throw new Error('tải gói lỗi ' + r.status);
      const tong = Number(r.headers.get('content-length')) || 0;
      const f = fs.createWriteStream(zip);
      let da = 0;
      for await (const chunk of r.body) {
        da += chunk.length;
        if (!f.write(chunk)) await new Promise((res) => f.once('drain', res));
        if (tong) this.tt = `Đang tải gói khớp lời ${Math.floor((da * 100) / tong)}%…`;
      }
      await new Promise((res, rej) => f.end((e) => (e ? rej(e) : res())));
      this.tt = 'Đang giải nén gói khớp lời…';
      const x = await chay('tar', ['-xf', zip, '-C', noi], { timeout: 600000 });
      if (x.code !== 0) throw new Error('giải nén lỗi: ' + x.err.trim().split('\n').pop());
      fs.rmSync(zip, { force: true });
      this.goc = timGoi();
      if (!this.goc) throw new Error('gói thiếu tệp');
      this.tt = 'Sẵn sàng';
      this.log('Khớp lời: đã cài gói ở ' + this.goc);
      this.chayTiep();
    } catch (e) {
      this.tt = 'Cài gói lỗi: ' + e.message + ' (sẽ thử lại sau)';
      this.log('Khớp lời: ' + this.tt);
      try {
        fs.rmSync(zip, { force: true });
      } catch (e2) {
        /* bỏ qua */
      }
      setTimeout(() => this.caiGoi(), 15 * 60000).unref();
    } finally {
      this.dangTai = false;
    }
  }

  /**
   * Xin khớp lời cho 1 bài. lines: [[ms|null, câu]...]. uuTien: bài đang phát (làm trước).
   * Trả về Promise { synced, tiLe, moc, may } hoặc { loi }.
   */
  yeuCau(videoId, ten, lines, uuTien = false) {
    if (!/^[\w-]{11}$/.test(String(videoId || '')) || !lines || lines.length < 3) return Promise.resolve({ loi: 'thiếu video / lời' });
    const cu = this.viec.find((v) => v.id === videoId);
    if (cu) {
      cu.lines = lines;
      if (uuTien) this.viec = [cu, ...this.viec.filter((v) => v !== cu)];
      return cu.p;
    }
    if (this.dangLam && this.dangLam.id === videoId) return this.dangLam.p.then(() => this.yeuCau(videoId, ten, lines, uuTien));
    const v = { id: videoId, ten, lines };
    v.p = new Promise((res) => (v.xong = res));
    if (uuTien) this.viec.unshift(v);
    else this.viec.push(v);
    if (!this.goc) this.caiGoi();
    this.chayTiep();
    return v.p;
  }

  async chayTiep() {
    if (this.dangLam || !this.goc || !this.viec.length) return;
    const v = this.viec.shift();
    this.dangLam = v;
    let kq;
    try {
      const words = await this.nghe(v);
      const r = khop(v.lines, words.words);
      kq = r && r.synced ? { ...r, may: words.may } : { loi: `nghe được ${Math.round(((r && r.tiLe) || 0) * 100)}% chữ, chưa đủ để khớp`, tiLe: r && r.tiLe };
    } catch (e) {
      kq = { loi: e.message };
      this.log('Khớp lời "' + v.ten + '": ' + e.message);
    }
    this.dangLam = null;
    v.xong(kq);
    setImmediate(() => this.chayTiep());
  }

  /** Kết quả AI nghe 1 video (có nhớ sẵn thì dùng lại). */
  async nghe(v) {
    const f = path.join(this.dir, v.id + '.json');
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (c && c.ban === BAN_NGHE && Array.isArray(c.words)) return c;
    } catch (e) {
      /* chưa nghe */
    }
    this.tt = `Đang nghe bài "${v.ten}"…`;
    const tmp = path.join(this.tmp, v.id);
    try {
      const wav = await taiAm(this.goc, v.id, tmp);
      const goiY = v.lines.map((x) => x[1]).join(', ');
      const r = await ngheChu(this.goc, wav, goiY, !!this.dungCard);
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ ban: BAN_NGHE, at: Date.now(), may: r.may, words: r.words }));
      // chỉ nhớ 300 bài gần nhất
      const all = fs.readdirSync(this.dir).map((x) => ({ x, t: fs.statSync(path.join(this.dir, x)).mtimeMs })).sort((a, b) => b.t - a.t);
      for (const o of all.slice(300)) fs.rmSync(path.join(this.dir, o.x), { force: true });
      return r;
    } finally {
      this.tt = 'Sẵn sàng';
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch (e) {
        /* bỏ qua */
      }
    }
  }
}

module.exports = { KhopLoi, taiAm, ngheChu, docKetQua, timGoi, MODEL, GOI_URL };
