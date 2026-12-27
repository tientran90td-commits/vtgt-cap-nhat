'use strict';
const { Reminder } = require('./reminder');
/*
 * TRẠM ĐIỀU PHỐI: nhận sự kiện (bình luận, tim, quà, chia sẻ, follow) từ TikTok hoặc chế độ demo,
 * rồi chuyển đến đúng nơi: tính điểm tương tác + diễn biến trận đấu.
 * Cũng nhận lệnh từ bảng điều khiển (ván mới, bắt đầu ngay, đổi cài đặt...).
 */
const path = require('path');
const { Interaction } = require('./interaction');
const { Stats } = require('./stats');
const { GiftBoard } = require('./gift-board'); // bảng top tặng quà + quà ván này
const { FairPlay } = require('./fairplay'); // chống gian lận (chỉ báo riêng cho chủ phòng)
const { Match } = require('./match');
const { Namer } = require('./names');
const { Commentator } = require('./commentator');
const { Settings } = require('./settings');
const { Script, SAMPLE, VAR_HELP } = require('./script');
const { checkAnnouncement } = require('./safety');
const { parseChessMove, parseCommand } = require('./commands');
const { OrderNhac } = require('./order-nhac'); // order nhạc bằng bình luận "ms: tên bài + tác giả" (thư mục order-nhac/)
const { McAo } = require('./mc-ao'); // MC ảo: nhân vật Live2D + AI trò chuyện + bình luận ván cờ (thư mục mc-ao/)

class Hub {
  constructor(cfg) {
    this.cfg = cfg;
    const dataDir = path.join(__dirname, '..', 'data');
    this.settings = new Settings(cfg, path.join(dataDir, 'cai-dat.json'));
    this.interaction = new Interaction(cfg.points);
    this.stats = new Stats(path.join(dataDir, 'thanh-tich.json'));
    this.gifts = new GiftBoard(path.join(dataDir, 'top-qua.json'));
    this.fair = new FairPlay(dataDir, (t) => console.log(t));
    this.namer = new Namer(path.join(dataDir, 'cach-doc-ten.json'));
    this.script = new Script(path.join(dataDir, 'thoai.json'));
    this.commentator = new Commentator(cfg, this.namer, this.script);
    this.commentator.phaseOf = () => (this.match ? this.match.phase : 'lobby');
    this.match = new Match(cfg, this.interaction, this.stats, this.commentator);
    this.match.settingsView = () => this.settings.snapshot();
    this.match.onPromo = (kind, text, now) => {
      this.promo = { id: now, kind, text, until: now + 11000 };
    };
    this.match.applySettings();
    this.mcAo = new McAo(this, dataDir, (t) => console.log(t));
    this.nhac = new OrderNhac(this, dataDir, (t) => console.log(t));
    this.commentator.thanksInMatch = () => !!(this.mcAo && this.mcAo.s.on); // MC ảo bật: cảm ơn quà ngay cả trong trận
    this.match.onMovePlayed = (e) => {
      this.fair.onMove(e);
      this.mcAo.onMove(e);
    };
    this.match.onGameOver = (e) => {
      this.fair.endGame(e);
      this.mcAo.onGameOver(e);
    };
    this.fair.setOn(this.cfg.antiCheatOn !== false);
    this.chatLog = [];
    this.chatSeq = 0;
    this.notice = null; // thông báo cho bảng điều khiển
    this.reminder = new Reminder(cfg);
    this.promo = null; // khung nhắc follow/chia sẻ đang hiện trên màn hình live
    this.giftCues = new Map();
    this.musicGiftKeys = new Set(); // quà order nhạc: không cộng điểm lên sàn
    this.demo = null; // bộ điều khiển chế độ thử (demo.js)
  }

  onComment(user, text, now = Date.now()) {
    const m = this.match;
    const before = m.game.moves.length;
    const phaseBefore = m.phase;
    this.interaction.addComment(user, now);
    const firstTime = !!user && !this.commentator.seen.has(user.id);
    if (!this.commentator.greet(user, now) && firstTime) this.commentator.noteNewcomer(user); // chưa kịp chào riêng: chào chung lúc nhắc follow
    let isOrder = false;
    try {
      isOrder = this.nhac.onComment(user, text, now); // "ms: tên bài" -> order nhạc, không phải nước cờ
    } catch (e) {
      /* order nhạc lỗi không được làm hỏng game */
    }
    if (isOrder) {
      this.chatLog.push({ id: ++this.chatSeq, name: user.name, text: String(text).slice(0, 70), move: null, mark: m.markOf(user.id), status: null });
      if (this.chatLog.length > 14) this.chatLog.shift();
      return;
    }
    m.onComment(user, text, now);

    const mark = m.markOf(user.id);
    const moved = m.game.moves.length > before;
    let label = null;
    if (moved) {
      const lm = m.game.moves[m.game.moves.length - 1];
      label = lm.san;
    } else if (mark && phaseBefore === 'playing') {
      const sel = m.sel[mark];
      const pr = parseChessMove(text, m.game, sel);
      if (pr.reason === 'select') label = pr.from;
      else if (pr.reason !== 'none') label = String(text).trim().slice(0, 8);
    }
    let status = null;
    if (label) {
      status = moved ? 'moved' : mark && phaseBefore === 'playing' ? 'ignored' : 'seen';
    }
    this.chatLog.push({
      id: ++this.chatSeq,
      name: user.name,
      text: String(text).slice(0, 70),
      move: label,
      mark,
      status,
    });
    if (this.chatLog.length > 14) this.chatLog.shift();
    // MC ảo: nhớ người xem + trả lời bình luận thường (bỏ qua nước cờ, lệnh game)
    try {
      this.mcAo.onJoin(user, now);
      const chessLike = !!label || !!parseCommand(text) || parseChessMove(text, m.game, null).reason !== 'none';
      if (!chessLike) this.mcAo.onChat(user, text, now);
    } catch (e) {
      /* MC ảo lỗi không được làm hỏng game */
    }
  }

  /** Người vào phòng LIVE (chưa bình luận gì): ghi nhận để chào cả nhóm lúc nhắc follow / chia sẻ, MC ảo nhớ người quen. */
  onMember(user, now = Date.now()) {
    if (!user || !user.id || this.match.isHost(user)) return;
    this.commentator.noteNewcomer(user);
    try {
      this.mcAo.onJoin(user, now);
    } catch (e) {
      /* bỏ qua */
    }
  }

  /** Tim đến nhưng TikTok không cho biết ai thả: đếm lại, cứ 1 phút báo 1 lần trong dòng tin để chủ phòng biết. */
  onLikeIgnored() {
    this.likeIgnored = (this.likeIgnored || 0) + 1;
  }

  onLike(user, count, now = Date.now()) {
    this.interaction.addLike(user, count, now);
    this.match.onLike(user, now); // pha xác nhận: người được chọn thả tim -> ghi nhận
  }

  onGift(user, gift, now = Date.now()) {
    try {
      this.mcAo.onGift(user, gift);
    } catch (e) {
      /* bỏ qua */
    }
    try {
      this.nhac.onGift(user, gift, now); // quà đã ghim trong "Ý muốn của người xem" của TikTok -> order nhạc
    } catch (e) {
      /* bỏ qua */
    }
    // giftPoints = false: quà chỉ để cảm ơn, KHÔNG cộng điểm chọn người chơi (an toàn nhất với quy định quà tặng của TikTok)
    const banking = this.interaction.frozen; // đang trong ván: điểm quà được giữ lại, hết ván mới cộng
    // quà dùng để order nhạc (Ý muốn của người xem) KHÔNG cộng điểm lên sàn
    let forMusic = false;
    try {
      forMusic = this.nhac.s.on && this.nhac.s.giftMode !== 'tat' && this.nhac.isOrderGift(gift);
    } catch (e) {
      /* bỏ qua */
    }
    if (forMusic && gift.key) {
      if (this.musicGiftKeys.size > 200) this.musicGiftKeys.clear();
      this.musicGiftKeys.add(gift.key); // combo của quà này cũng không cộng điểm
    }
    const pts = this.cfg.giftPoints !== false && !forMusic ? this.interaction.addGift(user, Number(gift.diamonds) || 0, Number(gift.count) || 1) : 0;
    this.gifts.add(this.interaction.users.get(user.id) || user, (Number(gift.diamonds) || 0) * (Number(gift.count) || 1));
    // khán giả (không phải người chơi) tặng quà -> màn hình live zoom vào nhân vật đứng ngoài của họ
    const gu = this.interaction.users.get(user.id);
    if (gu && !this.match.seated(gu.id)) {
      this.giftSeq = (this.giftSeq || 0) + 1;
      this.giftSpot = { id: now * 100 + (this.giftSeq % 100), userId: gu.id, name: gu.name, avatar: gu.avatar || '', gift: String(gift.name || 'Quà'), count: Number(gift.count) || 1, until: now + 7000 };
    }
    if (gift.announce !== false) {
      const n = Number(gift.count) || 1;
      const pt = pts ? (banking ? ` (+${pts} điểm, cộng khi hết ván)` : ` (+${pts} điểm)`) : '';
      this.match.feed(`🎁 ${user.name} tặng ${gift.name}${n > 1 ? ' x' + n : ''}${pt}`, 'gift');
      const cue = this.commentator.giftThanks(user, gift, now);
      if (cue && gift.key) {
        if (this.giftCues.size > 60) this.giftCues.clear();
        this.giftCues.set(gift.key, cue);
      }
    }
  }

  /** Quà liên tiếp (combo): chỉ cộng thêm điểm, không đăng thêm dòng thông báo. */
  onGiftPoints(user, unitDiamonds, delta, key, totalCount) {
    if (this.musicGiftKeys.has(key)) {
      try {
        this.nhac.addGifts(user, delta); // quà order nhạc tặng liên tiếp: cộng thêm độ ưu tiên
      } catch (e) {
        /* bỏ qua */
      }
    } else if (this.cfg.giftPoints !== false) this.interaction.addGift(user, unitDiamonds, delta);
    this.gifts.add(this.interaction.users.get(user.id) || user, (Number(unitDiamonds) || 0) * (Number(delta) || 0));
    if (key && this.giftCues.has(key)) this.commentator.updateGiftThanks(this.giftCues.get(key), totalCount);
  }

  onShare(user, now = Date.now()) {
    const p = this.interaction.addShare(user);
    if (p) {
      this.match.feed(`🔁 ${user.name} đã chia sẻ LIVE, cảm ơn!`, 'gift');
      this.commentator.shareThanks(user, now);
    }
  }

  onFollow(user, now = Date.now()) {
    const p = this.interaction.addFollow(user);
    if (p) {
      this.match.feed(`➕ ${user.name} đã follow, chào mừng!`, 'gift');
      this.commentator.followThanks(user, now);
    }
  }

  /** Thông báo của chủ phòng: hiện bảng nhỏ trên màn hình live + MC đọc lên. */
  announce(text, seconds, now = Date.now(), opt = {}) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!t) return { ok: false, msg: 'Chưa gõ nội dung thông báo.' };
    const chk = checkAnnouncement(t); // không cho dẫn người xem ra ngoài TikTok / từ thô tục
    if (!chk.ok) return chk;
    let secs = Number(seconds);
    if (!(secs > 0)) secs = Math.min(30, Math.max(8, 5 + t.length * 0.1)); // tự tính theo độ dài chữ
    secs = Math.min(120, Math.max(3, secs));
    this.announcement = { id: now, text: t, until: now + secs * 1000 };
    // lặp lại: cứ sau `every` giây (tính từ lúc bắt đầu hiện) thì hiện lại. 0/bỏ trống = chỉ hiện 1 lần.
    let every = Number(opt.every) || 0;
    this.annRepeat = null;
    if (every > 0) {
      every = Math.min(7200, Math.max(10, Math.round(every)));
      if (every < secs + 3) every = Math.ceil(secs + 3); // không cho chồng lên nhau
      this.annRepeat = { text: t, secs, every, nextAt: now + every * 1000, speak: !!opt.speakRepeat };
    }
    const cue = this.match.voice.push('mc', 'Thông báo từ chủ phòng. ' + t, { at: now, prio: 3 });
    if (cue) cue.noCaption = true;
    return { ok: true };
  }

  setConnection(status, text) {
    this.match.connection = { status, text };
  }

  /** Lệnh từ bảng điều khiển. Trả về { ok, msg }. */
  command(msg, now = Date.now()) {
    const m = this.match;
    const done = (r) => {
      if (r && r.ok === false) this.notice = { id: Date.now(), text: r.msg || 'Không thực hiện được', kind: 'warn' };
      return r || { ok: true };
    };
    switch (msg && msg.cmd) {
      case 'reset':
        m.hardReset(now);
        return done({ ok: true });
      case 'tourStart':
        return done(m.startTour(msg.size, now));
      case 'tourCancel':
        return done(m.cancelTour(now));
      case 'startNow':
        return done(m.startNow(now));
      case 'skipTurn':
        return done(m.skipTurn(now));
      case 'addTime':
        return done(m.extendTurn(msg.seconds, now));
      case 'skipConfirm':
        return done(m.skipConfirm(now));
      case 'pick':
        return done(m.pickPlayers(msg.ids, { force: !!msg.force, confirmLike: !!msg.confirmLike, streaks: msg.streaks }, now));
      case 'forfeit':
        return done(m.forfeitPlayer(msg.mark === 'O' ? 'O' : 'X', now));
      case 'settings': {
        const changed = this.settings.apply(msg.patch);
        m.applySettings();
        return done({ ok: true, changed });
      }
      case 'script': {
        const ok = this.script.set(String(msg.key), { text: msg.text, enabled: msg.enabled });
        return done(ok ? { ok: true } : { ok: false, msg: 'Không tìm thấy câu thoại này.' });
      }
      case 'announce':
        return done(this.announce(msg.text, msg.seconds, now, { every: msg.every, speakRepeat: !!msg.speakRepeat }));
      case 'book':
        return done(m.bookNext(msg.ids, { confirmLike: !!msg.confirmLike, streaks: msg.streaks }, now));
      case 'bookClear':
        return done(m.cancelBooked());
      case 'announceClear':
        this.announcement = null;
        this.annRepeat = null;
        return done({ ok: true });
      case 'scriptReset':
        if (msg.key === '*') this.script.resetAll();
        else this.script.reset(String(msg.key));
        return done({ ok: true });
      case 'mcAo': {
        const r = this.mcAo.command(msg);
        if (r && r.ok === false) this.notice = { id: Date.now(), text: r.error || 'MC ảo: không thực hiện được', kind: 'warn' };
        else if (msg.act === 'key') this.notice = { id: Date.now(), text: msg.key ? 'Đã lưu khóa Gemini cho MC ảo' : 'Đã xoá khóa Gemini', kind: 'ok' };
        return r || { ok: true };
      }
      case 'nhac': {
        const r = this.nhac.command(msg, now);
        if (r && r.ok === false) this.notice = { id: Date.now(), text: r.error || 'Order nhạc: không thực hiện được', kind: 'warn' };
        return r || { ok: true };
      }
      case 'fairClear':
        this.fair.clear(msg.id ? String(msg.id) : null);
        return done({ ok: true });
      case 'giftTopReset':
        this.gifts.reset();
        this.notice = { id: Date.now(), text: 'Đã xóa bảng top tặng quà.', kind: 'info' };
        return done({ ok: true });
      case 'demo': {
        if (msg.on && !this.demo) {
          m.hardReset(now);
          this.demo = require('./demo').startDemo(this, this.cfg);
          this.cfg.demo = true;
          this.notice = { id: Date.now(), text: 'Đã bật chế độ thử (khán giả ảo).', kind: 'info' };
        } else if (!msg.on && this.demo) {
          this.demo.stop();
          this.demo = null;
          this.cfg.demo = false;
          m.hardReset(now);
          this.interaction.purge('demo:');
          this.gifts.purge('demo:');
          this.notice = { id: Date.now(), text: 'Đã tắt chế độ thử.', kind: 'info' };
        }
        return done({ ok: true });
      }
      case 'test': {
        if (!this.cfg.testApi) return done({ ok: false, msg: 'Chức năng gõ thử đang tắt.' });
        const id = String(msg.user || 'tester').toLowerCase().slice(0, 30) || 'tester';
        const nm = String(msg.name || id).slice(0, 30);
        const user = { id, uniqueId: id, name: nm, avatar: '/demo-avatar?n=' + encodeURIComponent(nm) };
        if (msg.kind === 'gift') {
          this.onGift(user, { name: String(msg.gift || 'Quà thử'), diamonds: Number(msg.diamonds) || 1, count: 1 });
        } else if (msg.kind === 'like') {
          this.onLike(user, Number(msg.count) || 15);
        } else {
          this.onComment(user, String(msg.text || ''));
        }
        return done({ ok: true });
      }
      default:
        return done({ ok: false, msg: 'Lệnh không hợp lệ' });
    }
  }

  /** Danh sách tất cả người đã tương tác (cho bảng điều khiển chọn người solo). */
  viewers() {
    const m = this.match;
    return [...this.interaction.users.values()]
      .sort((a, b) => b.points - a.points || b.diamonds - a.diamonds || a.order - b.order)
      .slice(0, 500)
      .map((u) => ({
        id: u.id,
        name: u.name,
        uniqueId: u.uniqueId,
        avatar: u.avatar,
        points: u.points,
        diamonds: u.diamonds,
        mark: m.markOf(u.id),
        host: m.isHost(u),
      }));
  }

  /** Khán giả đang xem (không phải người chơi) để vẽ nhân vật đứng quanh phòng: tên + ảnh đại diện. */
  crowd(now = Date.now()) {
    const max = Number.isFinite(this.cfg.crowdMax) ? this.cfg.crowdMax : 10;
    if (max <= 0) return [];
    const m = this.match;
    const sp = this.giftSpot && now < this.giftSpot.until ? this.giftSpot.userId : null; // người vừa tặng quà luôn có mặt
    return [...this.interaction.users.values()]
      .filter((u) => u.seenAt && now - u.seenAt < 15 * 60000 && !m.seated(u.id))
      .sort((a, b) => (b.id === sp) - (a.id === sp) || b.seenAt - a.seenAt)
      .slice(0, max)
      .map((u) => ({ id: u.id, name: u.name, avatar: u.avatar || '' }));
  }

  tick(now = Date.now()) {
    this.match.tick(now);
    try {
      this.mcAo.tick(now);
    } catch (e) {
      /* bỏ qua */
    }
    try {
      this.nhac.tick(now);
    } catch (e) {
      /* bỏ qua */
    }
    this.fair.setOn(this.cfg.antiCheatOn !== false); // nút bật/tắt chống gian lận
    // bảng "quà ván này": bắt đầu ghi từ lúc tung đồng xu / vào đánh, thôi ghi khi hết ván
    const ph = this.match.phase;
    if ((ph === 'coin' || ph === 'playing') && !this.gifts.roundOn) this.gifts.startRound();
    else if ((ph === 'finished' || ph === 'lobby') && this.gifts.roundOn) this.gifts.endRound();
    if (this.likeIgnored && now - (this.likeIgnoredAt || 0) > 60000) {
      this.match.feed(`ℹ ${this.likeIgnored} lượt tim trong 1 phút qua không rõ người thả (TikTok không gửi tên) nên không tính điểm được`, 'info');
      this.likeIgnored = 0;
      this.likeIgnoredAt = now;
    }
    this.commentator.flushDeferred(now);
    const ar = this.annRepeat;
    if (ar && now >= ar.nextAt) {
      ar.nextAt = now + ar.every * 1000;
      this.announcement = { id: now, text: ar.text, until: now + ar.secs * 1000 };
      if (ar.speak) {
        const cue = this.match.voice.push('mc', 'Thông báo từ chủ phòng. ' + ar.text, { at: now, prio: 3 });
        if (cue) cue.noCaption = true;
      }
    }
    const kind = this.reminder.tick(now, this.match.phase);
    if (kind) {
      const cue = this.match.voice.remind(kind, now);
      if (cue) this.promo = { id: now, kind, text: cue.text, until: now + 11000 };
    }
  }

  getState(now = Date.now()) {
    const s = this.match.getState(now);
    s.rev = require('./updater').rev(); // số hiệu bản giao diện: đổi thì màn hình LIVE tự tải lại (live.js)
    s.recent = this.chatLog;
    s.demo = !!this.cfg.demo; // đang chạy chế độ thử (khán giả ảo)
    s.crowd = this.crowd(now);
    s.mcAo = this.mcAo.view(); // MC ảo (public/mc-ao/)
    s.nhac = this.nhac.view(); // order nhạc (public/order-nhac*.js)
    if (s.sign && s.nhac.on && Array.isArray(s.sign.lines)) s.sign = { ...s.sign, lines: [...s.sign.lines, '🎵 Gõ ms: tên bài + ca sĩ để order nhạc'] }; // ô "Cần biết"
    s.fairplay = this.fair.view(); // chỉ bảng điều khiển hiện (màn hình LIVE bỏ qua)
    s.fairLive = this.cfg.fairShowLive === false ? null : this.fair.liveView(); // dòng 🛡 dưới tên người chơi
    s.gifts = this.cfg.giftBoardsOn === false ? null : this.gifts.view(Number(this.cfg.giftTopN) || 5, Number(this.cfg.giftRoundN) || 5);
    s.giftSpot = this.giftSpot && now < this.giftSpot.until && !this.match.seated(this.giftSpot.userId) ? this.giftSpot : null;
    s.notice = this.notice;
    s.announce = this.announcement && now < this.announcement.until ? { id: this.announcement.id, text: this.announcement.text, until: this.announcement.until } : null;
    s.announceRepeat = this.annRepeat ? { every: this.annRepeat.every, text: this.annRepeat.text } : null;
    s.promo = this.promo && now < this.promo.until ? this.promo : null;
    s.demo = !!this.demo;
    s.script = this.script.list();
    s.scriptSample = SAMPLE;
    s.scriptVars = VAR_HELP;
    s.testApi = !!this.cfg.testApi;
    return s;
  }
}

module.exports = { Hub };
