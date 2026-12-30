'use strict';
/*
 * ORDER NHẠC (module riêng, không đụng tới phần chơi cờ).
 *  - Người xem bình luận:  ms: tên bài + tác giả   (vd: "ms: Nơi này có anh + Sơn Tùng", "ms: Hoa nở không màu remix")
 *  - Bài vào hàng chờ, hiện trên màn hình LIVE (góc phải). Tới lượt thì máy tự mở bài trong app nghe nhạc (TBrowser...).
 *  - Order bằng BÌNH LUẬN, không liên quan tới quà.
 * Cài đặt lưu ở data/order-nhac.json. Mở app: mo-nhac.js. Đường dẫn web chỉ cho máy này: http.js.
 */
const fs = require('fs');
const path = require('path');
const { norm } = require('../safety');
const mo = require('./mo-nhac');
const tim = require('./tim-nhac'); // tự tìm video + lời
const loc = require('./loc-noi-dung'); // lọc bài 18+
const { KhopLoi } = require('./khop-loi'); // AI nghe tiếng hát để lời chạy khớp
const { HoiTheLoai, chanTheoLoai, loaiDuocMo, doan: doanLoai } = require('./hoi-the-loai'); // hỏi AI bài thuộc thể loại gì (AI lỗi thì đoán)

const LENH = /^\s*(?:ms|nhac|nhạc|music)\s*[:：]\s*(.+)$/iu;
const BAD = /(?<![\p{L}\d])(địt|đụ|đéo|cặc|lồn|buồi|cứt|đĩ|đm+|dmm+|dcm|dkm|vcl|vkl|đcm|đkm|fuck\w*|shit\w*|bitch\w*|porn\w*|sex|xxx)(?![\p{L}\d])/iu;
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|vn|net|org|me|ly|io|xyz|club|top|info|tv|app)\b|t\.me\/|bit\.ly/i;
const PHONE = /(?:\+?84|0)\d{9,10}/;

const MAC_DINH = {
  on: true, // nhận order
  choMo: '', // thêm ca sĩ / bài LUÔN cho mở (ngoài CHO_MO bên dưới) (bỏ qua chặn thể loại rap, chỉ nhạc Việt...; vẫn chặn 18+), cách nhau dấu phẩy
  khopGPU: false, // khớp lời bằng card đồ họa (nhanh nhưng giành card với game / LIVE); mặc định dùng CPU nhẹ
  khopLoi: true, // AI nghe tiếng hát của video để lời chạy khớp (gói KhopLoi tự tải về 1 lần)
  perUser: 1, // mỗi người được chờ tối đa mấy bài
  max: 15, // hàng chờ dài nhất
  auto: true, // tới lượt thì tự mở bài
  autoNext: 0, // tự chuyển bài sau mấy phút (0 = bấm "Bài tiếp" bằng tay)
  readOut: true, // MC đọc "bài tiếp theo... theo yêu cầu của..."
  hushBgm: true, // tắt nhạc nền game khi đang phát bài order
  showLive: true, // hiện bảng order trên màn hình LIVE
  lyricOn: true, // ô lời bài hát trên cùng màn hình LIVE (thay chữ "CỜ VUA LIVE")
  lyricSec: 4, // mấy giây đổi dòng lời (lời không có mốc thời gian)
  autoVideo: true, // tự tìm video trên YouTube và mở thẳng vào bài
  autoLyric: true, // tự tìm lời bài hát
  autoLen: true, // hết bài (theo độ dài video) thì tự chuyển bài tiếp
  lyricDelay: 4, // mở bài xong chờ mấy giây thì lời bắt đầu chạy (thời gian app tải video)
  // Quà đã ghim trong mục "Ý muốn của người xem" (TikTok LIVE Studio) để order nhạc.
  // TikTok tự hiện ô "quà -> order nhạc" cho người xem, game chỉ nhận biết quà đó, KHÔNG tự ghi chữ xin quà lên màn hình.
  locOn: true, // lọc bài 18+: nặng thì không mở (nhắc chọn bài khác), hơi hơi vẫn mở bình thường
  autoGoiY: true, // hết hàng chờ thì tự phát bài YouTube đề xuất
  viOnly: true, // chỉ mở nhạc Việt
  nheOnly: true, // chỉ mở nhạc nhẹ (chặn remix, EDM, vinahouse, nonstop, DJ, rock...)
  chan: loc.CHAN_MAC_DINH, // thể loại / ca sĩ không mở (mặc định: nhạc rap), cách nhau bằng dấu phẩy
  duckVol: 25, // MC đang nói: nhạc nhỏ lại còn bao nhiêu % (trang phát nhạc)
  playerMode: 'trang', // 'trang': phát trong 1 trang nhạc riêng của game (1 tab, tự chuyển bài, lời khớp giây) | 'app': mở từng video trong app
  giftMode: 'uu-tien', // 'uu-tien': ai cũng order bằng bình luận, người tặng quà này được phát trước | 'chi-qua': chỉ người tặng quà này mới order được | 'tat'
  giftName: 'Nhạc tự do, Freestyle', // tên quà, nhiều tên cách nhau dấu phẩy (TikTok gửi về tên tiếng Anh: "Nhạc tự do" = "Freestyle")
  giftId: '', // mã quà (chính xác nhất, lấy từ danh sách "quà vừa nhận" trong bảng điều khiển)
  appName: 'tbrowser', // tên app để tự tìm
  appPath: '', // đường dẫn app mở nhạc (trống = trình duyệt mặc định)
  urlTpl: 'https://www.youtube.com/results?search_query={q}', // trang tìm bài ({q} = tên bài)
};

function clampInt(v, lo, hi, d) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}

// ca sĩ chủ phòng cho mở hết nhạc (bỏ qua chặn thể loại rap, chỉ nhạc Việt...; vẫn chặn 18+)
const CHO_MO = 'dangrangto, thanh hưng, hngle';
// tài khoản TikTok của CHỦ PHÒNG (tên đăng nhập @..., không theo tên hiển thị vì ai cũng đổi được tên hiển thị):
// order bài nào cũng mở, không giới hạn số bài, không lọc
const CHU_PHONG = ['tranvantienk24'];
const GIU_HANG_CHO = 3; // giờ: mở lại game trong khoảng này thì còn nguyên hàng chờ nhạc

function key(s) {
  return norm(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}

class OrderNhac {
  constructor(hub, dataDir, log = () => {}) {
    this.hub = hub;
    this.log = log;
    this.file = path.join(dataDir, 'order-nhac.json');
    this.s = { ...MAC_DINH };
    try {
      Object.assign(this.s, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (e) {
      /* chưa có file */
    }
    this.queue = [];
    this.playing = null;
    this.seq = 0;
    this.last = null; // lần mở app gần nhất { ok, msg, at }
    this.playerAt = 0; // lần cuối trang phát nhạc (nhac.html) báo còn mở
    this.credits = new Map(); // người đã tặng quà order nhưng chưa gõ tên bài: uid -> { n, until }
    this.recentGifts = []; // quà vừa nhận (để chọn quà order trong bảng điều khiển)
    // GIỮ HÀNG CHỜ NHẠC: lưu liên tục (mỗi lần đổi, kiểm tra 5 giây 1 lần) chứ không chỉ lúc thoát, để game bị tắt ngang
    // (bấm tắt / mở lại game, cập nhật, máy treo, mất điện) vẫn còn danh sách bài người xem đã order.
    // Mở lại game trong vòng GIU_HANG_CHO giờ thì nạp lại hàng chờ + bài đang phát.
    this.queueFile = path.join(dataDir, 'hang-cho-nhac.json');
    try {
      const q = JSON.parse(fs.readFileSync(this.queueFile, 'utf8'));
      if (q && Date.now() - q.at < GIU_HANG_CHO * 3600000) {
        this.queue = q.queue || [];
        this.playing = q.playing || null;
        this.seq = q.seq || 0;
        this.played = q.played || [];
        this.lastVid = q.lastVid || null;
        for (const [u, c] of q.credits || []) this.credits.set(u, c);
      }
    } catch (e) {
      /* không có */
    }
    this.daLuu = '';
    for (const q of [this.playing, ...this.queue]) if (q) delete q.khopDang; // việc khớp lời dở dang trước khi tắt: làm lại
    this.khop = new KhopLoi(dataDir, log);
    this.theLoai = new HoiTheLoai(dataDir, log);
    this.locFile = path.join(dataDir, 'bai-bi-loc.json'); // nhật ký bài bị lọc (để xem vì sao không mở)
    if (this.s.khopLoi !== false) setTimeout(() => this.khop.caiGoi(), 20000).unref();
    // bài nạp lại từ hàng chờ (sau khi mở lại game / cập nhật): xin khớp lời luôn, bài đang phát trước
    setTimeout(() => this.khopTiep(), 5000).unref();
    // canh im lặng: không có bài đang phát + hàng chờ trống quá 45 giây -> tự phát bài đề xuất (kể cả khi lần trước tìm hỏng)
    const canh = setInterval(() => this.canhGoiY(), 15000);
    if (canh.unref) canh.unref();
    process.on('exit', () => this.saveQueue());
    const hen = setInterval(() => this.saveQueue(), 5000);
    if (hen.unref) hen.unref();
    // lời bài hát chủ phòng tự dán vào (nhớ theo tên bài, lần sau có người order lại bài đó thì tự hiện)
    this.lyricFile = path.join(dataDir, 'loi-bai-hat.json');
    this.lyrics = {};
    try {
      this.lyrics = JSON.parse(fs.readFileSync(this.lyricFile, 'utf8')) || {};
    } catch (e) {
      /* chưa có */
    }
  }

  saveQueue() {
    try {
      const clean = (q) => (q ? { ...q, prep: undefined } : null);
      const body = JSON.stringify({ queue: this.queue.map(clean), playing: clean(this.playing), seq: this.seq, played: this.played || [], lastVid: this.lastVid || null, credits: [...this.credits] });
      // chỉ ghi khi có thay đổi (hàng chờ trống cũng ghi, để lần mở sau không nạp lại bài đã phát xong)
      if (body === this.daLuu && Date.now() - (this.luuLuc || 0) < 10 * 60000) return; // 10 phút ghi lại mốc giờ 1 lần
      const tmp = this.queueFile + '.tmp';
      fs.writeFileSync(tmp, body.replace(/^\{/, `{"at":${Date.now()},`));
      fs.renameSync(tmp, this.queueFile); // ghi file tạm rồi đổi tên: đang ghi mà tắt ngang cũng không hỏng file cũ
      this.daLuu = body;
      this.luuLuc = Date.now();
    } catch (e) {
      /* bỏ qua */
    }
  }

  saveLyrics() {
    try {
      fs.writeFileSync(this.lyricFile, JSON.stringify(this.lyrics, null, 1));
    } catch (e) {
      this.log('Order nhạc: không lưu được lời bài hát: ' + e.message);
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.s, null, 2));
    } catch (e) {
      this.log('Order nhạc: không lưu được cài đặt: ' + e.message);
    }
  }

  /** Bình luận là lệnh order? Trả về true nếu đã xử lý (để game không coi là nước cờ / MC không trả lời). */
  onComment(user, text, now = Date.now()) {
    const m = LENH.exec(String(text || ''));
    if (!m) return false;
    if (!this.s.on) return true;
    let song = norm(m[1]).replace(/\s*\+\s*/g, ' - ').replace(/\s{2,}/g, ' ').slice(0, 80);
    if (song.length < 2) return true;
    const who = (user && user.name) || 'Khán giả';
    const feed = (t) => this.hub.match.feed(t, 'info');
    if (BAD.test(song) || LINK.test(song) || PHONE.test(song.replace(/[\s.\-]/g, ''))) {
      feed(`🎵 ${who}: tên bài không hợp lệ, không nhận order`);
      return true;
    }
    const uid = String((user && user.id) || who);
    const cr = this.credits.get(uid);
    const paid = !!(cr && cr.n > 0 && now < cr.until && this.s.giftMode !== 'tat');
    if (this.s.giftMode === 'chi-qua' && !paid) return true; // chế độ chỉ nhận order kèm quà: bỏ qua lặng lẽ
    const chu = CHU_PHONG.includes(uid.toLowerCase().replace(/^@/, '')); // chủ phòng: không giới hạn, không lọc
    const mine = this.queue.filter((q) => q.uid === uid).length;
    if (!paid && !chu && mine >= this.s.perUser) {
      feed(`🎵 ${who} đã có bài đang chờ, đợi tới lượt rồi order tiếp nhé`);
      return true;
    }
    const k = key(song);
    if ((this.playing && this.playing.k === k) || this.queue.some((q) => q.k === k)) {
      feed(`🎵 Bài "${song}" đã có trong danh sách rồi`);
      return true;
    }
    if (!chu && this.queue.length >= this.s.max) {
      feed('🎵 Hàng chờ order nhạc đã đầy, lát nữa order lại nhé');
      return true;
    }
    const cam = paid || chu ? '' : loc.chuBiChan(song, this.s.chan) || (this.s.nheOnly !== false ? loc.chuBiChan(song, loc.NHAC_MANH) : ''); // có quà order nhạc: không xét danh sách chặn / nhạc Việt / nhạc nhẹ
    if (cam) {
      // vd nhạc rap: không nhận, nhắc chọn bài khác (quà order nếu có vẫn giữ lại cho bài khác)
      this.tuChoi({ song, name: who }, `có chữ bị chặn: ${cam}`, now);
      return true;
    }
    const item = { id: ++this.seq, uid, name: who, avatar: (user && user.avatar) || '', song, k, at: now };
    if (chu) item.allowed = true; // bài chủ phòng order: mở luôn, không lọc
    this.dungTay = false;
    this.queue.push(item);
    if (paid) {
      this.credits.delete(uid); // toàn bộ quà đã tặng tính cho bài này
      this.addGiftsTo(item, cr.n, cr.at || now);
    }
    // tìm trước video + lời để lọc bài 18+ ngay (bài không hợp lệ bị bỏ khỏi hàng chờ, nhắc chọn bài khác)
    this.prepare(item).then(() => this.checkItem(item)).catch(() => {});
    // đang phát bài đề xuất của YouTube: nhường ngay cho bài người xem order
    if (this.playing && this.playing.isAuto && this.s.auto) this.next(now);
    feed(`🎵 ${who} order: ${song} (thứ ${this.queue.indexOf(item) + 1 + (this.playing ? 1 : 0)})`);
    if (!this.playing && this.s.auto) this.next(now);
    return true;
  }

  /**
   * Xếp lại hàng chờ: bài có quà order nhạc lên trước, NHIỀU QUÀ HƠN đứng trước, bằng nhau thì ai tặng trước đứng trước;
   * bài không quà giữ nguyên thứ tự order. (Chỉ xếp lại, màn LIVE không ghi gì về quà.)
   */
  sortQueue() {
    const prio = this.queue.filter((q) => q.gifts > 0).sort((a, b) => b.gifts - a.gifts || a.prioAt - b.prioAt);
    const rest = this.queue.filter((q) => !(q.gifts > 0));
    this.queue = [...prio, ...rest];
  }

  addGiftsTo(item, n, now) {
    item.gifts = (item.gifts || 0) + n;
    item.prio = true;
    if (!item.prioAt) item.prioAt = now;
    this.sortQueue();
  }

  /** Quà có phải quà order nhạc đã chọn không. */
  isOrderGift(gift) {
    const s = this.s;
    if (s.giftId && gift.id && String(gift.id) === String(s.giftId)) return true;
    const a = key(gift.name || '');
    return !!a && String(s.giftName || '').split(',').some((n) => key(n) === a);
  }

  onGift(user, gift, now = Date.now()) {
    if (!user || !gift) return;
    this.recentGifts = [{ name: String(gift.name || '').slice(0, 40), id: String(gift.id || ''), user: user.name, at: now }, ...this.recentGifts.filter((g) => !(g.name === gift.name && g.id === String(gift.id || '')))].slice(0, 8);
    try {
      // ghi ra file để dễ kiểm tra tên / mã quà TikTok gửi về (data/qua-gan-day.json)
      fs.writeFileSync(path.join(path.dirname(this.file), 'qua-gan-day.json'), JSON.stringify(this.recentGifts, null, 1));
    } catch (e) {
      /* bỏ qua */
    }
    if (!this.s.on || this.s.giftMode === 'tat' || !this.isOrderGift(gift)) return;
    this.addGifts(user, Number(gift.count) || 1, now);
  }

  /** Cộng quà order nhạc của 1 người (cả quà combo tặng liên tiếp). */
  addGifts(user, count, now = Date.now()) {
    const uid = String(user.id || user.name);
    const n = Math.max(1, Math.min(999, Number(count) || 1));
    // đã có bài đang chờ: dồn quà vào bài đó (bài mới nhất của người này)
    const mine = [...this.queue].reverse().find((q) => q.uid === uid);
    if (mine) {
      this.addGiftsTo(mine, n, now);
      if (!this.playing && this.s.auto) this.next(now);
      return;
    }
    // chưa có bài: giữ quà 10 phút chờ người đó gõ "ms: tên bài"
    const cr = this.credits.get(uid) || { n: 0, until: 0, at: now };
    cr.n += n;
    cr.until = now + 10 * 60000;
    this.credits.set(uid, cr);
  }

  /** Tìm trước video + lời cho 1 bài (chạy nền, lỗi thì thôi). */
  prepare(item) {
    if (item.prep) return item.prep;
    // 1) độ dài bản gốc từ kho lời -> 2) chọn video bản gốc (đúng độ dài) -> 3) lời khớp video đó
    const durs = tim.loiDurations(item.song).catch(() => []);
    const video = this.s.autoVideo && item.video === undefined
      ? durs.then((d) => tim.timVideo(item.song, d)).then((v) => (item.video = v || null)).catch((e) => {
          item.video = null;
          this.log('Order nhạc: không tìm được video: ' + e.message);
        })
      : Promise.resolve();
    const needLyric = this.s.autoLyric && !this.lyrics[item.k] && item.auto === undefined;
    if (needLyric) item.finding = true;
    item.prep = video
      // thông tin video (thẻ, mô tả, giới hạn tuổi) để lọc bài
      .then(() => (item.video && item.vinfo === undefined ? tim.timThongTin(item.video.id).then((i) => (item.vinfo = i || null)).catch(() => (item.vinfo = null)) : null))
      .then(() => {
        if (!needLyric) return;
        // 1) video có phụ đề tiếng Việt do kênh tự làm: khớp đúng video đang phát -> dùng luôn
        // 2) không có: lời kho (đúng tên bài + đúng ca sĩ của video + đúng độ dài)
        const phuDeKenh = item.video ? tim.timPhuDe(item.video.id, true).catch(() => null) : Promise.resolve(null);
        return phuDeKenh
          .then((pd) => pd || tim.timLoi(item.song, (item.video && item.video.sec) || 0, item.video))
          .then((l) => (item.auto = l || null))
          .catch((e) => {
            item.auto = null;
            this.log('Order nhạc: không tìm được lời: ' + e.message);
          })
          .then(() => {
            // kho lời không có (hay gặp với bài Việt): tìm bản nhạc khác của bài này có phụ đề lời (khớp giây)
            // -> đổi sang phát bản đó để nhạc và lời đi cùng nhau
            // chỉ có lời không mốc giây (không khớp được tiếng hát) cũng thử tìm bản có phụ đề khớp giây
            // kho lời không có lời khớp giây: thử phụ đề lời có sẵn trong CHÍNH video đang mở (không đổi sang video khác)
            if ((item.auto && item.auto.synced) || !item.video || item.syncStart) return;
            return tim.timPhuDe(item.video.id).then((l) => {
              if (l) item.auto = l;
            }).catch((e) => this.log('Order nhạc: không lấy được phụ đề: ' + e.message));
          });
      })
      .then(() => this.hoiLoai(item))
      .finally(() => {
        item.finding = false;
        item.prep = null;
        if (item === this.playing || item === this.queue[0]) this.xepKhop(item, item === this.playing);
      });
    return item.prep;
  }

  /** Mở bài trong app (gọi mo-nhac.js): có video thì mở thẳng video, không thì mở trang tìm bài. */
  open(item, now = Date.now()) {
    if (!item) return { ok: false, error: 'Chưa có bài nào' };
    this.daPhat(item);
    if (this.s.playerMode !== 'app' && item.video) {
      // trang phát nhạc riêng: đang mở thì tự nạp bài theo trạng thái, chưa mở thì mở nó trong app
      item.syncStart = now + (Number(this.s.lyricDelay) || 0) * 1000; // tạm, trang phát sẽ báo giây chính xác
      if (this.playerOn(now)) return { ok: true };
      const r = mo.openUrl(`http://localhost:${(this.hub.cfg && this.hub.cfg.port) || 3000}/nhac.html`, this.s);
      this.last = { ...r, at: now };
      if (!r.ok) this.hub.notice = { id: now, text: 'Order nhạc: ' + r.msg, kind: 'warn' };
      return r.ok ? { ok: true } : { ok: false, error: r.msg };
    }
    const r = item.video ? mo.openUrl('https://www.youtube.com/watch?v=' + item.video.id, this.s) : mo.openSong(item.song, this.s);
    this.last = { ...r, at: now };
    item.syncStart = now + (Number(this.s.lyricDelay) || 0) * 1000; // lời chạy từ lúc này
    if (!r.ok) this.hub.notice = { id: now, text: 'Order nhạc: ' + r.msg, kind: 'warn' };
    return r.ok ? { ok: true } : { ok: false, error: r.msg };
  }

  /** Ghi bài đã phát (để bài đề xuất không lặp lại). */
  daPhat(item) {
    this.played = this.played || [];
    if (item.video && !this.played.includes(item.video.id)) this.played.push(item.video.id);
    if (this.played.length > 60) this.played.shift();
  }

  /** Đang im (không phát, không chờ) đủ lâu mà không ai bấm dừng -> tự tìm bài đề xuất. */
  canhGoiY(now = Date.now()) {
    if (!this.s.on || this.s.autoGoiY === false || !this.s.auto || this.dungTay) return;
    if (this.playing || this.queue.length || this.dangGoiY) {
      this.imTu = 0;
      return;
    }
    if (!this.imTu) this.imTu = now;
    if (now - this.imTu < 45000 || now - (this.goiYLuc || 0) < 45000) return;
    this.goiY(now, 0);
  }

  /** Bài đề xuất hợp lệ để phát không (lọc theo cài đặt: nhạc Việt, nhạc nhẹ, danh sách chặn, 18+). */
  goiYHop(v, played) {
    if (!v || !v.id || played.has(v.id) || (v.sec && (v.sec < 60 || v.sec > 10 * 60))) return false;
    if (tim.khongPhaiBanGoc(v.title)) return false;
    if (loc.chuBiChan(v.title, this.s.chan) || loc.chuBiChan(v.title, loc.CHAN_CO_DINH) || loc.chuBiChan(v.title, loc.TEN_BAI_CHAN)) return false;
    if (this.s.nheOnly !== false && loc.chuBiChan(v.title, loc.NHAC_MANH)) return false;
    if (this.s.viOnly !== false && !loc.laNhacViet({ title: v.title })) return false;
    if (loc.cham({ title: v.title }).muc === 'nang') return false;
    return true;
  }

  /**
   * Tìm bài YouTube đề xuất từ bài vừa phát rồi phát. YouTube hay đề xuất lại các bài đã phát (sau vài giờ là hết bài mới),
   * nên không có bài mới thì tìm thêm theo vài từ khóa nhạc trẻ. Lần tìm hỏng được ghi vào data/bai-bi-loc.json.
   */
  async goiY(now = Date.now(), lan = 0) {
    if (this.dangGoiY || lan > 6) return;
    this.dangGoiY = true;
    this.goiYLuc = now;
    let pick = null;
    let lyDo = '';
    try {
      const played = new Set([...(this.played || []), ...(this.boGoiY || [])]);
      const list = this.lastVid ? await tim.timGoiY(this.lastVid).catch(() => []) : [];
      pick = list.find((v) => this.goiYHop(v, played));
      if (!pick) {
        const TU = ['nhạc trẻ ballad hay', 'nhạc trẻ buồn tâm trạng', 'vpop hay nhất', 'nhạc trẻ chill nhẹ nhàng', 'ballad việt hay', 'nhạc trẻ hot'];
        for (let i = 0; i < 3 && !pick; i++) {
          const q = TU[(Math.floor(now / 60000) + lan + i) % TU.length];
          const l2 = await tim.videoList(q).catch(() => []);
          pick = l2.find((v) => this.goiYHop(v, played));
          if (!pick) lyDo = `đề xuất (${list.length} bài) và tìm "${q}" (${l2.length} bài) đều không có bài mới hợp lệ`;
        }
      }
    } catch (e) {
      lyDo = 'lỗi: ' + e.message;
      this.log('Order nhạc: không lấy được bài đề xuất: ' + e.message);
    }
    this.dangGoiY = false;
    if (!pick && now - (this.goiYGhi || 0) > 10 * 60000) {
      this.goiYGhi = now; // 10 phút ghi 1 lần, không lấp nhật ký
      this.ghiLoc({ song: '(tự phát bài đề xuất)', name: 'Gợi ý YouTube' }, lyDo || 'không tìm được bài', now);
    }
    if (!pick || this.playing || this.queue.length) return; // có người order trong lúc tìm -> thôi
    const song = tim.tenBaiTuVideo(pick.title) || pick.title;
    const item = { id: ++this.seq, uid: 'goi-y', name: 'Gợi ý YouTube', avatar: '', song, k: key(song), at: Date.now(), isAuto: true, video: { ...pick, alts: [] }, lan };
    (this.played = this.played || []).push(pick.id);
    this.playing = item;
    item.startedAt = Date.now();
    if (this.s.readOut) {
      try {
        const cue = this.hub.match.voice.push('mc', `Mời mọi người nghe tiếp bài ${song}.`, { at: Date.now(), prio: 1 });
        if (cue) cue.noCaption = true;
      } catch (e) {
        /* bỏ qua */
      }
    }
    this.play(item);
  }

  /** Hỏi AI (Gemini của MC ảo) bài thuộc thể loại gì, trước khi nhận bài. Lỗi / không có khóa thì thôi (lọc theo chữ như cũ). */
  hoiLoai(item) {
    if (item.theLoai !== undefined || item.allowed || this.s.hoiTheLoai === false) return;
    const mc = this.hub && this.hub.mcAo;
    const a = item.auto;
    const loiMau = [this.lyrics[item.k] || '', a ? a.plain || (a.synced || []).map((x) => x[1]).join('\n') : '']
      .join('\n').split('\n').filter(Boolean).slice(0, 12).join('\n');
    return this.theLoai
      .hoi(mc && mc.ai, { model: mc && mc.s && mc.s.aiModel, baseUrl: mc && mc.s && mc.s.aiUrl }, item, loiMau)
      .then((tl) => (item.theLoai = tl || doanLoai(item, a && a.synced) || null))
      .catch(() => (item.theLoai = doanLoai(item, a && a.synced) || null));
  }

  /** Lọc bài 18+. Trả về true nếu được phát. Bài bị từ chối: bỏ khỏi hàng chờ (hoặc chuyển bài nếu đang phát) và nhắc chọn bài khác. */
  checkItem(item, now = Date.now()) {
    if (!this.s.locOn || item.allowed) return true;
    if (item.verdict !== undefined) return item.verdict; // đã chấm rồi (tránh nhắc 2 lần)
    const a = item.auto;
    const lyrics = [this.lyrics[item.k] || '', a ? a.plain || '' : '', a ? (a.synced || []).map((x) => x[1]).join('\n') : ''].join('\n');
    const gifted = item.gifts > 0;
    // ca sĩ / bài chủ phòng cho mở hết (vd dangrangto): không xét thể loại, danh sách chặn, chỉ nhạc Việt (vẫn chặn 18+)
    const choMo = loc.chuBiChan(`${item.song} ${(item.video && item.video.title) || ''} ${(item.video && item.video.kenh) || ''}`, CHO_MO + ', ' + (this.s.choMo || ''));
    const tuDo = gifted || !!choMo;
    // trùng bài: cùng 1 video với bài đang phát / đang chờ (vd "khỉ" và "tag khỉ")
    const vid = item.video && item.video.id;
    const tk = item.video ? key(tim.tenBaiTuVideo(item.video.title)) : '';
    const dup = vid && [this.playing, ...this.queue].find((q) => q && q !== item && q.video && (q.video.id === vid || (tk && key(tim.tenBaiTuVideo(q.video.title)) === tk)));
    if (dup) {
      item.verdict = false;
      const i = this.queue.indexOf(item);
      if (i >= 0) this.queue.splice(i, 1);
      if (gifted) this.addGiftsTo(dup, item.gifts, now); // quà dồn sang bài trùng đang chờ
      if (!item.isAuto) this.hub.match.feed(`🎵 Bài "${item.song}" đã có trong danh sách rồi`, 'info');
      if (this.playing === item) {
        this.playing = null;
        this.next(now);
      }
      return false;
    }
    const vi = item.vinfo || null;
    let r = loc.cham({ song: item.song, title: (item.video && item.video.title) || '', lyrics });
    // người có tặng quà order nhạc: chỉ chặn bài 18+ nặng, không xét danh sách chặn (rap...) và "chỉ nhạc Việt"
    const ten = `${item.song} ${(item.video && item.video.title) || ''}`;
    // danh sách chặn chủ phòng sửa được + danh sách luôn chặn (nhạc xưa / dân gian, nhạc thiếu nhi) + bài thiếu nhi quen thuộc
    const cam = tuDo ? '' : loc.chuBiChan(ten, this.s.chan) || loc.chuBiChan(ten, loc.CHAN_CO_DINH) || loc.chuBiChan(ten, loc.TEN_BAI_CHAN) || (this.s.nheOnly !== false ? loc.chuBiChan(ten, loc.NHAC_MANH) : '');
    // thể loại do AI xác định (hỏi trước khi nhận bài): rap, bolero, thiếu nhi, remix sôi động, nhạc nước ngoài -> không mở
    const tl = item.theLoai || null;
    const camLoai = tuDo ? '' : chanTheoLoai(tl, this.s);
    const duocMo = loaiDuocMo(tl); // AI chắc là nhạc trẻ / ballad / pop... -> không chặn vì chữ lạc trong thẻ, mô tả video
    if (vi && (!vi.familySafe || vi.ageLimit)) r = { muc: 'nang', ly_do: 'YouTube đánh dấu video không hợp gia đình / giới hạn tuổi' };
    else if (cam) r = { muc: 'nang', ly_do: `có chữ bị chặn: ${cam}` };
    else if (camLoai) r = { muc: 'nang', ly_do: `${camLoai} (AI: ${tl.ly_do || tl.ca_si || ''})` };
    // thẻ + mô tả video: KHÔNG dò chữ "rap" ở đây nữa (mô tả hay ghi người rap 1 đoạn, "Rap: ...", nên chặn nhầm cả bài ballad / pop);
    // rap xét bằng tên bài / tên video / ca sĩ chính / tốc độ lời / AI. Chỉ còn dò dòng nhạc xưa, thiếu nhi (cần nhiều dấu hiệu).
    else if (!tuDo && !duocMo && vi && loc.xuaTrongThe(vi.text)) r = { muc: 'nang', ly_do: `thẻ / mô tả video ghi dòng nhạc bị chặn: ${loc.xuaTrongThe(vi.text)}` };
    else if (!tuDo && !duocMo && this.s.viOnly !== false && item.video) {
      const khoLoi = a && a.name !== 'Phụ đề YouTube' ? [a.plain || '', (a.synced || []).map((x) => x[1]).join('\n')].join('\n') : this.lyrics[item.k] || '';
      if (!loc.laNhacViet({ title: item.video.title || '', song: item.song, lyrics: khoLoi })) r = { muc: 'nang', ly_do: 'không phải nhạc Việt' };
    }
    item.rating = r;
    if (r.muc !== 'nang') return (item.verdict = true); // bình thường + hơi hơi: mở bình thường
    item.verdict = false;
    if (item.isAuto) {
      // bài đề xuất không hợp (lời 18+...): lặng lẽ bỏ (ghi nhật ký), tìm bài đề xuất khác
      this.ghiLoc(item, r.ly_do || 'không hợp', now);
      (this.boGoiY = this.boGoiY || []).push(item.video && item.video.id);
      if (this.boGoiY.length > 200) this.boGoiY.shift();
      if (this.playing === item) {
        this.playing = null;
        this.goiY(now, (item.lan || 0) + 1);
      }
      return false;
    }
    // từ chối
    const inQueue = this.queue.indexOf(item);
    if (inQueue >= 0) this.queue.splice(inQueue, 1);
    if (gifted) {
      // quà đã tặng giữ lại cho bài khác người đó order sau (10 phút)
      const cr = this.credits.get(item.uid) || { n: 0, until: 0, at: now };
      cr.n += item.gifts;
      cr.until = now + 10 * 60000;
      this.credits.set(item.uid, cr);
    }
    this.tuChoi(item, r.ly_do, now);
    if (this.playing === item) {
      this.playing = null;
      this.next(now);
    }
    return false;
  }

  /** Báo bài không mở: ghi lý do cho bảng điều khiển, MC nhắc chọn bài khác (không nói lý do trên LIVE). */
  /** Ghi nhật ký bài bị lọc / tự phát hỏng (data/bai-bi-loc.json, 60 dòng gần nhất) để xem vì sao. */
  ghiLoc(item, why, now = Date.now()) {
    try {
      let nk = [];
      try {
        nk = JSON.parse(fs.readFileSync(this.locFile, 'utf8')) || [];
      } catch (e) {
        /* chưa có */
      }
      nk.unshift({ at: now, song: item.song, name: item.name, why, video: item.video ? item.video.title : '', theLoai: item.theLoai || null });
      fs.writeFileSync(this.locFile, JSON.stringify(nk.slice(0, 60), null, 1));
    } catch (e) {
      /* bỏ qua */
    }
  }

  tuChoi(item, why, now = Date.now()) {
    this.rejected = [{ song: item.song, name: item.name, why, at: now }, ...(this.rejected || [])].slice(0, 6);
    this.ghiLoc(item, why, now);
    const say = `Bài ${item.song} không mở trên LIVE này được, ${item.name} chọn bài khác nhé.`;
    this.hub.match.feed('🎵 ' + say, 'info');
    try {
      const cue = this.hub.match.voice.push('mc', say, { at: now, prio: 1 });
      if (cue) cue.noCaption = true;
    } catch (e) {
      /* bỏ qua */
    }
  }

  playerOn(now = Date.now()) {
    return now - this.playerAt < 8000;
  }

  /** Tìm video + lời rồi mở bài. */
  play(item) {
    if (!item) return { ok: false, error: 'Chưa có bài nào' };
    this.prepare(item).then(() => {
      if (this.playing !== item) return;
      if (!this.checkItem(item)) return; // bài 18+ -> đã bỏ và chuyển bài
      this.open(item, Date.now());
    });
    return { ok: true };
  }

  next(now = Date.now(), opt = {}) {
    const prev = this.playing;
    if (prev && prev.video) this.lastVid = prev.video.id;
    this.playing = this.queue.shift() || null;
    if (!this.playing) {
      // hết hàng chờ: tự phát bài YouTube đề xuất (giống YouTube tự phát tiếp)
      if (this.s.autoGoiY !== false && this.s.auto && !opt.manualStop && this.lastVid) this.goiY(now);
      return { ok: true };
    }
    this.playing.startedAt = now;
    this.khopTiep();
    if (this.s.readOut) {
      try {
        const cue = this.hub.match.voice.push('mc', `Bài tiếp theo: ${this.playing.song}, theo yêu cầu của ${this.playing.name}.`, { at: now, prio: 1 });
        if (cue) cue.noCaption = true;
      } catch (e) {
        /* bỏ qua */
      }
    }
    if (this.s.auto) return this.play(this.playing);
    this.prepare(this.playing);
    return { ok: true };
  }

  tick(now = Date.now()) {
    const p = this.playing;
    // trang phát nhạc đang mở: phát HẾT bài mới sang bài khác (trang tự báo khi hết bài), bỏ qua hẹn giờ
    const mins = this.playerOn(now) ? 0 : Number(this.s.autoNext) || 0;
    if (mins > 0 && p && now - p.startedAt > mins * 60000) return this.next(now);
    // hết bài theo độ dài video -> bài tiếp
    if (this.s.autoLen && !this.playerOn(now) && p && p.video && p.video.sec > 20 && p.syncStart && now > p.syncStart + (p.video.sec + 3) * 1000) return this.next(now);
    for (const [u, c] of this.credits) if (now > c.until) this.credits.delete(u); // quá 10 phút không gõ tên bài
    // tìm trước bài kế tiếp cho nhanh
    const q = this.queue[0];
    if (q && !q.prefetched) {
      q.prefetched = true;
      this.prepare(q);
    }
  }

  /** Lệnh từ bảng điều khiển: { act: 'next'|'open'|'stop'|'remove'|'up'|'clear'|'set', id, patch } */
  command(msg, now = Date.now()) {
    switch (msg && msg.act) {
      case 'next':
        this.dungTay = false;
        return this.next(now);
      case 'open':
        return this.play(this.playing);
      case 'lyricShift': { // lời chạy lệch: + là chờ lâu hơn (lời chậm lại), - là cho lời chạy nhanh lên
        const d = Math.max(-10000, Math.min(10000, Number(msg.ms) || 0));
        if (this.playing) this.playing.shift = (this.playing.shift || 0) + d;
        if (this.playing && this.playing.syncStart) this.playing.syncStart += d;
        return { ok: true };
      }
      // ----- trang phát nhạc (public/nhac.html) báo về -----
      case 'player':
        this.playerAt = now;
        return { ok: true };
      case 'pos': { // đang phát tới giây t của bài id -> lời khớp đúng tiếng hát
        this.playerAt = now;
        const p = this.playing;
        const t = Number(msg.t);
        if (p && p.id === Number(msg.id) && Number.isFinite(t) && t >= 0) {
          const st = now - t * 1000 + (p.shift || 0);
          if (!p.syncStart || Math.abs(st - p.syncStart) > 350) p.syncStart = st;
        }
        return { ok: true };
      }
      case 'duck': // màn LIVE báo MC / giọng đọc đang nói -> trang phát nhạc vặn nhỏ nhạc
        this.duck = !!msg.on;
        this.duckAt = now;
        return { ok: true };
      case 'ended': // hết bài / không phát được -> bài tiếp
        this.playerAt = now;
        if (this.playing && this.playing.id === Number(msg.id)) return this.next(now);
        return { ok: true };
      case 'lyricRestart':
        if (this.playing) this.playing.syncStart = now;
        return { ok: true };
      case 'stop':
        this.playing = null;
        this.dungTay = true; // chủ phòng bấm dừng: không tự phát bài đề xuất nữa cho tới khi có order / bấm bài tiếp
        return { ok: true };
      case 'remove':
        this.queue = this.queue.filter((q) => q.id !== Number(msg.id));
        return { ok: true };
      case 'up': {
        const i = this.queue.findIndex((q) => q.id === Number(msg.id));
        if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
        return { ok: true };
      }
      case 'clear':
        this.queue = [];
        return { ok: true };
      case 'lyrics': {
        if (!this.playing) return { ok: false, error: 'Chưa có bài nào đang phát để gắn lời.' };
        const t = String((msg && msg.text) || '').replace(/\r/g, '').split('\n').map((l) => norm(l)).filter(Boolean).join('\n').slice(0, 5000);
        if (LINK.test(t) || PHONE.test(t.replace(/[\s.\-]/g, ''))) return { ok: false, error: 'Lời bài hát không được có link / số điện thoại.' };
        if (t) this.lyrics[this.playing.k] = t;
        else delete this.lyrics[this.playing.k];
        this.playing.lyricAt = now;
        this.saveLyrics();
        this.xepKhop(this.playing, true);
        return { ok: true };
      }
      case 'set': {
        const p = (msg && msg.patch) || {};
        const s = this.s;
        for (const k of ['on', 'auto', 'readOut', 'hushBgm', 'showLive', 'lyricOn', 'autoVideo', 'autoLyric', 'autoLen']) if (p[k] !== undefined) s[k] = !!p[k];
        if (p.lyricDelay !== undefined) s.lyricDelay = clampInt(p.lyricDelay, 0, 20, 4);
        if (p.locOn !== undefined) s.locOn = !!p.locOn;
        if (p.viOnly !== undefined) s.viOnly = !!p.viOnly;
        if (p.autoGoiY !== undefined) s.autoGoiY = !!p.autoGoiY;
        if (p.nheOnly !== undefined) s.nheOnly = !!p.nheOnly;
        if (p.chan !== undefined) s.chan = String(p.chan).slice(0, 2000);
        if (p.choMo !== undefined) s.choMo = String(p.choMo).slice(0, 1000);
        if (p.duckVol !== undefined) s.duckVol = clampInt(p.duckVol, 0, 100, 25);
        if (p.playerMode !== undefined && ['trang', 'app'].includes(p.playerMode)) s.playerMode = p.playerMode;
        if (p.giftMode !== undefined && ['uu-tien', 'chi-qua', 'tat'].includes(p.giftMode)) s.giftMode = p.giftMode;
        if (p.giftName !== undefined) s.giftName = norm(p.giftName).slice(0, 40);
        if (p.giftId !== undefined) s.giftId = String(p.giftId).replace(/[^\w-]/g, '').slice(0, 30);
        if (p.lyricSec !== undefined) s.lyricSec = clampInt(p.lyricSec, 2, 15, 4);
        if (p.perUser !== undefined) s.perUser = clampInt(p.perUser, 1, 5, 1);
        if (p.max !== undefined) s.max = clampInt(p.max, 1, 50, 15);
        if (p.autoNext !== undefined) s.autoNext = clampInt(p.autoNext, 0, 15, 0);
        if (p.urlTpl !== undefined) {
          const t = String(p.urlTpl).trim();
          if (!/^https:\/\/[^\s"'<>]+$/i.test(t) || !t.includes('{q}')) return { ok: false, error: 'Trang tìm bài phải bắt đầu bằng https:// và có chữ {q} (chỗ điền tên bài).' };
          s.urlTpl = t.slice(0, 300);
        }
        // đường dẫn app chỉ đổi được từ chính máy này (http.js), không đổi qua đây
        this.save();
        return { ok: true };
      }
      default:
        return { ok: false, error: 'Lệnh order nhạc không hợp lệ' };
    }
  }

  /** Đổi app mở nhạc (chỉ gọi từ http.js - trang trên chính máy này). */
  setApp(p) {
    const r = mo.checkApp(p);
    if (!r.ok) return r;
    this.s.appPath = r.path;
    this.save();
    return { ok: true, path: r.path };
  }

  /** Lời đang dùng cho bài (để khớp): lời dán tay > lời tự tìm. Trả về { lines, nguon } hoặc null. */
  loiDeKhop(item) {
    const hand = this.lyrics[item.k] || '';
    const a = item.auto;
    if (hand) return { lines: hand.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => [null, x]), nguon: 'tay:' + hand.length + ':' + hand.slice(0, 40) };
    if (!a || a.name === 'Phụ đề YouTube') return null; // phụ đề của chính video: đã khớp sẵn
    const lines = a.synced ? a.synced.map(([t, x]) => [t, x]) : String(a.plain || '').split('\n').filter(Boolean).map((x) => [null, x]);
    return { lines, nguon: 'auto:' + (a.name || '') };
  }

  /** Cho nhẹ máy: chỉ khớp lời bài đang phát + 1 bài kế tiếp (không nghe trước cả hàng chờ). */
  khopTiep() {
    this.khop.dungCard = this.s.khopGPU === true;
    if (this.playing) this.xepKhop(this.playing, true);
    if (this.queue[0]) this.xepKhop(this.queue[0], false);
  }

  /** Xin AI nghe tiếng hát của video để khớp lời (chạy ngầm, bài đang phát làm trước). */
  xepKhop(item, uuTien = false) {
    if (this.s.khopLoi === false || !item || !item.video || item.khopDang) return;
    const l = this.loiDeKhop(item);
    if (!l || l.lines.length < 3) return;
    if (item.khop && item.khop.nguon === l.nguon) return; // đã khớp đúng lời này
    item.khopDang = true;
    item.khopTT = '🎧 Đang chờ AI nghe bài để khớp lời…';
    this.khop.yeuCau(item.video.id, item.song, l.lines, uuTien).then((r) => {
      item.khopDang = false;
      if (r && r.synced) {
        item.khop = { synced: r.synced, nguon: l.nguon };
        item.khopTT = `🎧 Lời đã khớp theo tiếng hát (AI nghe ra ${Math.round(r.tiLe * 100)}% chữ, chạy bằng ${r.may})`;
      } else item.khopTT = '🎧 Chưa khớp được: ' + ((r && r.loi) || 'lỗi') + ' (giữ lời cũ)';
    });
  }

  playingView(base) {
    const p = this.playing;
    const hand = this.lyrics[p.k] || ''; // lời chủ phòng tự dán: ưu tiên
    const auto = !hand && p.auto ? p.auto : null;
    const l = p.khop ? this.loiDeKhop(p) : null;
    const kh = l && p.khop.nguon === l.nguon ? p.khop : null; // lời đã khớp theo tiếng hát (đúng lời đang dùng)
    return {
      ...base,
      startedAt: p.startedAt,
      lyricAt: p.lyricAt || p.startedAt,
      lyrics: kh ? '' : hand || (auto && !auto.synced ? auto.plain : ''),
      synced: kh ? kh.synced : auto && auto.synced ? auto.synced : null,
      khop: !!kh,
      theLoai: p.theLoai ? `${p.theLoai.nguon === 'doan' ? 'đoán: ' : ''}${p.theLoai.ten}${p.theLoai.rap === 'mot_doan' ? ' (có 1 đoạn rap)' : ''}${p.theLoai.nguon === 'doan' ? ' - ' + p.theLoai.ly_do : ''}` : '',
      khopTT: p.khopTT || '',
      lyricSrc: hand ? 'tay' : auto ? 'tu-dong' : '',
      lyricNote: auto && auto.note ? auto.note : '',
      lyricName: auto && auto.name ? auto.name : '', // lời lấy từ đâu (tên bài - ca sĩ trong kho lời / Phụ đề YouTube)
      finding: !!p.finding,
      syncStart: p.syncStart || 0,
      video: p.video ? { id: p.video.id, title: p.video.title, sec: p.video.sec, alts: (p.video.alts || []).map((a) => a.id) } : null,
      prepared: !p.prep, // đã tìm xong video + lời
    };
  }

  view() {
    const s = this.s;
    const it = (q) => ({ id: q.id, name: q.name, avatar: q.avatar, song: q.song, prio: !!q.prio, gifts: q.gifts || 0 });
    return {
      on: s.on, perUser: s.perUser, max: s.max, auto: s.auto, autoNext: s.autoNext, readOut: s.readOut, hushBgm: s.hushBgm, showLive: s.showLive,
      playerMode: s.playerMode || 'trang', playerOn: this.playerOn(),
      autoGoiY: s.autoGoiY !== false,
      locOn: s.locOn !== false, viOnly: s.viOnly !== false, nheOnly: s.nheOnly !== false, rejected: this.rejected || [], chan: s.chan == null ? loc.CHAN_MAC_DINH : s.chan,
      duck: !!this.duck && Date.now() - (this.duckAt || 0) < 60000, duckVol: s.duckVol == null ? 25 : s.duckVol,
      giftMode: s.giftMode, giftName: s.giftName, giftId: s.giftId, recentGifts: this.recentGifts,
      credits: [...this.credits.values()].filter((c) => c.n > 0).length,
      lyricOn: s.lyricOn !== false, lyricSec: s.lyricSec || 4, autoVideo: s.autoVideo !== false, autoLyric: s.autoLyric !== false, autoLen: s.autoLen !== false, lyricDelay: s.lyricDelay,
      appName: s.appName, appPath: s.appPath, urlTpl: s.urlTpl,
      khopLoi: s.khopLoi !== false, khopTT: this.khop.trangThai().tt,
      loiAI: this.theLoai.loiAI || '', // AI hỏi thể loại đang lỗi (vd hết token) -> đang đoán không cần AI
      playing: this.playing ? this.playingView(it(this.playing)) : null,
      queue: this.queue.map(it),
      last: this.last,
    };
  }
}

module.exports = { OrderNhac, LENH };
