'use strict';
/*
 * DIỄN BIẾN TRẬN ĐẤU (máy trạng thái):
 *   lobby (đua tương tác)  ->  confirm (2 người được chọn THẢ TIM xác nhận)  ->  coin (tung đồng xu)
 *   ->  playing (đánh cờ)  ->  finished (kết quả)  ->  lobby ...
 * Người chơi đi cờ vua bằng cách bình luận nước đi: số ô đi rồi số ô đến (vd 53 37, xem square-numbers.js), hoặc e2 e4, mã f3. X = quân trắng, O = quân đen.
 */
const crypto = require('crypto');
const { ChessGame, PIECE_VN } = require('./game');
const { parseChessMove, parseCommand } = require('./commands');
const T = require('./tournament'); // giải đấu loại trực tiếp (tournament.js)
const sqn = require('./square-numbers');
const { rankInfo } = require('./rank');

const other = (m) => (m === 'X' ? 'O' : 'X');
const brief = (u) => ({
  id: u.id,
  uniqueId: u.uniqueId || '',
  name: u.name || u.uniqueId || 'Ẩn danh',
  avatar: u.avatar || '',
});

const COIN_FLIP_MS = 3400; // khớp với hiệu ứng đồng xu ở giao diện
// Tung đồng xu (giống Caro): đồng xu bay/quay (chưa ai biết kết quả) -> hết COIN_DRAW_MS mới BỐC mặt ngửa/sấp
// -> đồng xu rơi và dừng trong COIN_LAND_MS -> lúc đó mới công bố ai cầm Trắng (đi trước). Khớp với public/coin.js.
const COIN_DRAW_MS = 2600;
const COIN_LAND_MS = 1500;

class Match {
  constructor(cfg, interaction, stats, commentator) {
    this.cfg = cfg;
    this.interaction = interaction;
    this.stats = stats;
    this.voice = commentator;
    this.game = new ChessGame();

    this.connection = { status: 'starting', text: '' };
    this.feedList = [];
    this.feedSeq = 0;
    this.softNotes = new Map();

    this.gameNo = 0;
    this.champion = null; // { ...player, streak }
    this.excludeNext = new Set();
    this.booked = null; // cặp đã HẸN TRƯỚC cho ván kế tiếp: { ids:[a,b], confirmLike, streaks }
    this.entering = {}; // chuỗi thắng của từng người LÚC VÀO ván hiện tại: { id: số ván } (ghép tay có thể tự đặt)
    this.tour = null; // giải đấu đang chạy (tournament.js) hoặc null
    this.tourQueued = 0; // chủ phòng bấm mở giải khi đang có ván: mở ngay sau ván đó
    this.coinPlayers = null; // 2 người đang tung đồng xu (chưa chia Trắng / Đen)
    this.coinSeats = null;
    this.firstLobby = true;
    this.confirm = null; // { slots:[{user,done}], round, warned } trong pha xác nhận thả tim
    this.confirmFailed = new Set();
    this.lastCommentAt = { X: 0, O: 0 };
    this.extraUsed = { X: 0, O: 0 }; // số lần đã xin thêm giờ trong ván
    this.sel = { X: null, O: null }; // quân đang chọn dở (gõ "e2" rồi "e4")
    this.hinted = false;
    this.signPulseUntil = 0;
    this.onPromo = null; // (dự phòng) hub gắn vào: hiện khung nhắc trên màn hình live

    this.enterLobby(Date.now());
  }

  // ---------- tiện ích ----------
  isHost(user) {
    if (!user || !user.uniqueId) return false;
    const u = user.uniqueId.toLowerCase();
    return (!!this.cfg.tiktokUsername && u === this.cfg.tiktokUsername.toLowerCase()) ||
      (!!this.cfg.demo && u === 'host');
  }

  feed(text, kind = 'info', mark = null) {
    this.feedList.push({ id: ++this.feedSeq, kind, text, mark });
    if (this.feedList.length > 10) this.feedList.shift();
  }

  softNote(key, text, ms, kind = 'warn') {
    const now = Date.now();
    if ((this.softNotes.get(key) || 0) + ms > now) return false;
    this.softNotes.set(key, now);
    if (this.softNotes.size > 500) this.softNotes.clear();
    this.feed(text, kind);
    return true;
  }

  markOf(userId) {
    if (this.players.X && this.players.X.id === userId) return 'X';
    if (this.players.O && this.players.O.id === userId) return 'O';
    return null;
  }

  rulesText() {
    return 'Cờ vua chuẩn: chiếu hết là thắng';
  }

  // ---------- chọn người chơi ----------
  eligible(u) {
    return !(this.isHost(u) && !this.cfg.hostCanPlay) && !(this.champion && u.id === this.champion.id);
  }

  /** Cặp chủ phòng đã hẹn trước (nếu cả 2 vẫn còn trong danh sách người xem). */
  bookedList() {
    if (!this.booked) return null;
    const list = this.booked.ids.map((id) => this.interaction.users.get(id)).filter(Boolean);
    return list.length === 2 ? list : null;
  }

  /** Hẹn trước: hết ván hiện tại, ván kế tiếp sẽ là 2 người này (không cần đủ điểm, không tính chuỗi thắng). */
  bookNext(ids, opt = {}, now = Date.now()) {
    const uniq = [...new Set(Array.isArray(ids) ? ids.map(String) : [])];
    const list = uniq.map((id) => this.interaction.users.get(id)).filter(Boolean);
    if (uniq.length !== 2 || list.length !== 2) return { ok: false, msg: 'Cần chọn đúng 2 người (người này phải đã tương tác trong live).' };
    this.booked = { ids: uniq, confirmLike: !!opt.confirmLike, streaks: this.cleanStreaks(uniq, opt.streaks) };
    this.feed(`📌 Đã hẹn trước: ${list[0].name} và ${list[1].name} sẽ đấu ván kế tiếp${this.streakNote(list, this.booked.streaks)}`, 'info');
    return { ok: true };
  }

  cancelBooked() {
    if (!this.booked) return { ok: true };
    this.booked = null;
    this.feed('📌 Chủ phòng đã huỷ lịch hẹn trước', 'info');
    return { ok: true };
  }

  chooseCandidates() {
    const bl = this.bookedList();
    if (bl) return { need: 2, list: bl, ok: true, booked: true };
    const need = this.champion ? 1 : 2;
    const min = this.cfg.minPointsToPlay;
    const base = (u) => this.eligible(u);
    // TẮT "thắng đánh tiếp" + đang CÀY ĐIỂM: ai cày lên top là được đấu, kể cả người vừa đánh xong
    // (bật "thắng đánh tiếp" hoặc không cày điểm thì vẫn nhường lượt người vừa đánh như cũ)
    const byFarm = !this.cfg.winnerStays && !!this.cfg.farmOn;
    let list = this.interaction
      .top(20, { min, filter: (u) => base(u) && (byFarm || !this.excludeNext.has(u.id)) })
      .slice(0, need);
    if (list.length < need) {
      const ids = new Set(list.map((u) => u.id));
      const more = this.interaction
        .top(20, { min, filter: (u) => base(u) && !ids.has(u.id) })
        .slice(0, need - list.length);
      list = list.concat(more);
    }
    return { need, list, ok: list.length >= need };
  }

  // ---------- chuyển pha ----------
  enterLobby(now, next = false) {
    // ---- GIẢI ĐẤU (tournament.js)
    if (this.tour && this.tour.stage === 'done') this.tour = null; // giải vừa xong: quay lại chơi thường
    if (this.tourQueued) {
      this.tour = T.create(this.tourQueued);
      this.tourQueued = 0;
      this.champion = null;
      this.booked = null;
      this.excludeNext.clear();
      this.entering = {};
    }
    const tourSignup = !!(this.tour && this.tour.stage === 'signup');
    if (this.tour && this.tour.stage === 'running') return this.tourBreak(now);
    // next = vừa hết ván: tự sang ván kế tiếp với vòng chờ ngắn hơn
    const farm = !!this.cfg.farmOn || tourSignup; // chế độ "cày điểm" (chép từ Caro): vòng chờ = khoảng cày điểm, xóa điểm cũ, tính lại từ 0
    const secs = tourSignup ? Math.max(15, Number(this.cfg.tourSignupSeconds) || 60) : farm ? Math.max(10, Number(this.cfg.farmSeconds) || 60) : next && this.cfg.autoNextGame !== false ? this.cfg.nextLobbySeconds : this.cfg.lobbySeconds;
    this.lobbySecs = secs;
    this.farmRound = farm;
    if (farm) this.interaction.resetPoints();
    this.interaction.frozen = false;
    const banked = this.interaction.releaseBank(); // quà tặng trong ván vừa rồi: giờ mới cộng điểm chọn người
    if (banked.length) this.feed(`🎁 Đã cộng điểm quà tặng trong ván vừa rồi: ${banked.slice(0, 4).map((b) => b.name).join(', ')}${banked.length > 4 ? '…' : ''}`, 'gift');
    this.phase = 'lobby';
    this.players = { X: null, O: null };
    this.game.reset();
    this.gameSeq = (this.gameSeq || 0) + 1; // số thứ tự ván (chống gian lận biết ván mới)
    this.result = null;
    this.coin = null;
    this.waiting = false;
    this.confirm = null;
    this.confirmFailed = new Set();
    this.lobbyWarned = false;
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + secs * 1000;
    this.turn = 'X';
    this.turnStartedAt = now;
    this.turnEndsAt = now;
    if (tourSignup) {
      this.feed(`🏆 GIẢI ĐẤU ${this.tour.size} NGƯỜI! ${secs} giây cày điểm: ${this.tour.size} người nhiều điểm nhất vào giải`, 'info');
      this.voice.tourOpen(this.tour.size, secs, now);
    } else if (farm) {
      this.feed(`⏱ BẮT ĐẦU CÀY ĐIỂM! ${secs} giây: bình luận, thả tim, chia sẻ để lên bảng, người dẫn đầu sẽ lên bàn`, 'info');
      this.voice.farmStart(this.firstLobby, now, secs);
    } else this.voice.lobbyStart(this.firstLobby, now, secs);
    if (secs >= 18 && !tourSignup) this.voice.howTo(now, 10000);
    this.firstLobby = false;
  }

  /** Chọn xong người chơi: nếu bật xác nhận thì sang pha "thả tim", không thì tung đồng xu luôn. */
  beginSelection(c, now) {
    if (this.cfg.farmOn) this.interaction.frozen = true; // hết khoảng cày điểm: ngưng tính điểm cho tới sau trận
    let confirmLike = this.cfg.confirmSeconds > 0;
    if (c.booked) {
      // tới lượt cặp đã hẹn: bỏ chuỗi thắng cũ, dùng lịch hẹn một lần
      confirmLike = !!(this.booked && this.booked.confirmLike) && this.cfg.confirmSeconds > 0;
      c.entering = this.makeEntering(c.list, this.booked && this.booked.streaks); // tính TRƯỚC khi bỏ người giữ bàn cũ
      this.champion = null;
      this.excludeNext.clear();
      this.booked = null;
      this.feed(`📌 Tới lượt cặp đã hẹn trước: ${c.list[0].name} gặp ${c.list[1].name}`, 'info');
    }
    if (confirmLike) this.startConfirm(c, now);
    else this.startCoin(c, now);
  }

  startConfirm(c, now) {
    const secs = this.cfg.confirmSeconds;
    this.phase = 'confirm';
    this.waiting = false;
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + secs * 1000;
    const slots = c.list.map((u) => ({ user: u, done: this.isHost(u) })); // chủ phòng không cần thả tim
    // ván mới: NGƯỜI GIỮ BÀN cũng phải thả tim xác nhận (không thả thì mất bàn, người khác vào thay)
    if (this.champion && !c.list.some((u) => u.id === this.champion.id)) {
      const cu = this.interaction.users.get(this.champion.id) || this.champion;
      slots.unshift({ user: cu, done: this.isHost(cu), champion: true });
    }
    this.confirm = {
      slots,
      round: 1,
      warned: false,
      entering: c.entering || null,
    };
    const pending = this.confirm.slots.filter((x) => !x.done).map((x) => x.user);
    const names = c.list.map((u) => u.name).join(' và ');
    this.feed(`❤ ${names}: hãy THẢ TIM để xác nhận tham gia (${secs}s)`, 'info');
    this.voice.confirmAsk(pending, secs, now);
    this.checkConfirmed(now);
  }

  /** Người được chọn thả tim -> ghi nhận. */
  onLike(user, now = Date.now()) {
    if (this.phase !== 'confirm' || !this.confirm) return;
    const slot = this.confirm.slots.find((x) => x.user.id === user.id || (user.rawId && x.user.rawId && x.user.rawId === user.rawId));
    if (!slot || slot.done) return;
    slot.done = true;
    this.feed(`❤ ${slot.user.name} đã thả tim, sẵn sàng!`, 'gift');
    if (this.confirm.slots.every((x) => x.done)) this.checkConfirmed(now);
    else this.voice.confirmOk(slot.user, now);
  }

  checkConfirmed(now) {
    if (this.phase !== 'confirm' || !this.confirm) return;
    if (!this.confirm.slots.every((x) => x.done)) return;
    // người giữ bàn đã thả tim: giữ nguyên cách ghép cũ (người giữ bàn + 1 người mới), startCoin tự thêm người giữ bàn
    const list = this.confirm.slots.filter((x) => !(x.champion && this.champion && x.user.id === this.champion.id)).map((x) => x.user);
    const entering = this.confirm.entering || undefined;
    this.confirm = null;
    this.startCoin({ list, entering }, now);
  }

  /** Hết giờ xác nhận: người chưa thả tim mất suất, mời người kế tiếp thay. */
  confirmTimeout(now) {
    const cf = this.confirm;
    const failed = cf.slots.filter((x) => !x.done);
    for (const f of failed) {
      if (f.champion && this.champion && f.user.id === this.champion.id) {
        // người giữ bàn không thả tim: mất bàn, chuỗi thắng về 0, người khác vào thay ô này
        this.feed(`⏰ Người giữ bàn ${f.user.name} không thả tim nên nhường bàn`, 'warn');
        this.champion = null;
        f.champion = false;
      }
      this.confirmFailed.add(f.user.id);
      this.interaction.zero(f.user.id); // phải tương tác lại từ đầu mới được chọn
    }
    const used = new Set(cf.slots.map((x) => x.user.id));
    const min = this.cfg.minPointsToPlay;
    for (const f of failed) {
      const rep = this.interaction.top(20, {
        min,
        filter: (u) => this.eligible(u) && !this.confirmFailed.has(u.id) && !used.has(u.id),
      })[0];
      if (!rep) {
        this.feed(`⏰ ${f.user.name} không thả tim, không còn ai thay thế. Chọn lại người chơi!`, 'warn');
        this.voice.confirmFail(f.user, null, now);
        this.confirm = null;
        this.enterLobby(now);
        return;
      }
      used.add(rep.id);
      const old = f.user;
      f.user = rep;
      f.done = this.isHost(rep);
      this.feed(`⏰ ${old.name} không thả tim. Mời ${rep.name} thay thế, hãy thả tim!`, 'warn');
      this.voice.confirmFail(old, rep, now);
    }
    cf.round += 1;
    cf.warned = false;
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + this.cfg.confirmSeconds * 1000;
    this.checkConfirmed(now);
  }

  /** Chủ phòng bấm "Bỏ qua xác nhận". */
  skipConfirm(now = Date.now()) {
    if (this.phase !== 'confirm' || !this.confirm) return { ok: false, msg: 'Chỉ bấm được khi đang chờ xác nhận thả tim.' };
    for (const x of this.confirm.slots) x.done = true;
    this.checkConfirmed(now);
    return { ok: true };
  }


  // ---------- GIẢI ĐẤU ----------
  /** Chủ phòng mở giải (4/6/8 người). Đang có ván thì mở ngay sau ván đó. */
  startTour(size, now) {
    if (this.tour) return { ok: false, error: 'Đang có giải đấu, hãy hủy giải cũ trước' };
    const n = [4, 6, 8].includes(Number(size)) ? Number(size) : 6;
    if (this.phase === 'playing' || this.phase === 'coin') {
      this.tourQueued = n;
      this.feed(`🏆 Giải đấu ${n} người sẽ mở ngay sau ván này!`, 'info');
      return { ok: true, queued: true };
    }
    this.tourQueued = n;
    this.enterLobby(now);
    return { ok: true };
  }

  cancelTour(now) {
    if (!this.tour && !this.tourQueued) return { ok: false, error: 'Không có giải đấu nào' };
    this.tour = null;
    this.tourQueued = 0;
    this.feed('🏆 Chủ phòng đã hủy giải đấu', 'info');
    if (this.phase === 'lobby' || this.phase === 'confirm') this.enterLobby(now);
    return { ok: true };
  }

  /** Hết giờ cày điểm của giải: lấy N người nhiều điểm nhất, xếp nhánh. */
  tourSeed(now) {
    const min = this.cfg.minPointsToPlay;
    const list = this.interaction.top(this.tour.size, { min, filter: (u) => !(this.isHost(u) && !this.cfg.hostCanPlay) });
    if (!T.seed(this.tour, list)) {
      this.waiting = true; // chưa đủ 2 người: chờ thêm
      return;
    }
    const t = this.tour;
    this.feed(`🏆 Danh sách giải đấu (${t.seeds.length} người): ${t.seeds.map((u) => '#' + u.seed + ' ' + u.name).join(', ')}`, 'info');
    this.voice.tourBracket(t.seeds, now);
    this.tourBreak(now);
  }

  /** Nghỉ giữa các trận: màn hình hiện sơ đồ nhánh ~12 giây rồi đánh trận kế. */
  tourBreak(now) {
    const nx = T.next(this.tour);
    if (!nx) {
      this.tour = null;
      return this.enterLobby(now);
    }
    T.begin(this.tour, nx.r, nx.i);
    const name = T.matchName(this.tour, nx.r, nx.i);
    const secs = Math.max(6, Number(this.cfg.tourBreakSeconds) || 12);
    this.lobbySecs = secs;
    this.farmRound = false;
    this.interaction.frozen = true;
    this.phase = 'lobby';
    this.players = { X: null, O: null };
    this.game.reset();
    this.gameSeq = (this.gameSeq || 0) + 1; // số thứ tự ván (chống gian lận biết ván mới)
    this.result = null;
    this.coin = null;
    this.waiting = false;
    this.confirm = null;
    this.lobbyWarned = true;
    this.champion = null;
    this.entering = {};
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + secs * 1000;
    this.turnStartedAt = now;
    this.turnEndsAt = now;
    this.feed(`🏆 ${name}: ${nx.a.name} gặp ${nx.b.name}`, 'info');
    this.voice.tourNext(name, nx.a, nx.b, now);
  }

  /** Hết giờ nghỉ: vào trận (bỏ qua thả tim, tung đồng xu chọn bên đi trước). */
  tourPlay(now) {
    const c = this.tour.cur;
    const m = c && this.tour.rounds[c.r][c.i];
    if (!m) return this.tourBreak(now);
    const find = (u) => this.interaction.users.get(u.id) || u;
    this.startCoin({ list: [find(m.a), find(m.b)], entering: {} }, now);
  }

  /** Ván trong giải vừa xong: ghi kết quả vào nhánh. winner = người thắng, null = hòa. */
  tourResult(winner, now) {
    const c = this.tour && this.tour.cur;
    if (!c) return;
    const name = T.matchName(this.tour, c.r, c.i);
    const r = T.record(this.tour, winner ? winner.id : null);
    this.champion = null;
    this.excludeNext.clear();
    if (this.result) this.result.streak = 0;
    if (r.replay) {
      T.begin(this.tour, c.r, c.i);
      this.feed(`🏆 ${name} hòa: đánh lại 1 ván (hòa tiếp thì hạt giống cao hơn đi tiếp)`, 'info');
      if (this.result) this.result.note = 'Hòa: đánh lại 1 ván';
      return;
    }
    if (!r.done) return;
    if (this.tour.stage === 'done') {
      const ch = this.tour.champion;
      if (this.result) {
        this.result.note = `👑 ${ch.name} VÔ ĐỊCH GIẢI ĐẤU!`;
        this.result.tourChampion = { name: ch.name, avatar: ch.avatar };
      }
      this.feed(`👑 ${ch.name} VÔ ĐỊCH GIẢI ĐẤU ${this.tour.size} NGƯỜI!`, 'win');
      this.voice.tourChampion(ch, now);
    } else {
      if (this.result) this.result.note = `${r.winner.name} vào vòng trong${r.byDraw ? ' (hòa 2 ván, hạt giống cao hơn đi tiếp)' : ''}, ${r.loser.name} bị loại`;
      this.feed(`🏆 ${name}: ${r.winner.name} đi tiếp, ${r.loser.name} bị loại`, 'info');
    }
  }

  startCoin(c, now) {
    const chosen = c.list;
    let p1;
    let p2;
    if (c.entering) {
      // ghép tay / hẹn trước: đủ 2 người, chuỗi thắng do chủ phòng đặt (hoặc giữ nguyên của người đang giữ bàn)
      p1 = chosen[0];
      p2 = chosen[1];
      this.entering = { ...c.entering };
    } else if (this.champion) {
      p1 = this.champion;
      p2 = chosen[0];
      this.entering = { [this.champion.id]: this.champion.streak };
    } else {
      p1 = chosen[0];
      p2 = chosen[1];
      this.entering = {};
    }
    if (!this.tour) this.voice.picked(this.champion, chosen, now); // giải đấu đã đọc "trận tiếp: A gặp B" rồi

    this.gameNo += 1;
    this.game.reset();
    this.gameSeq = (this.gameSeq || 0) + 1; // số thứ tự ván (chống gian lận biết ván mới)
    this.result = null;
    // CHƯA chia X/O: kết quả đồng xu được bốc ngẫu nhiên ở drawCoin() sau khi đồng xu đã bay một lúc
    this.players = { X: null, O: null };
    this.coinPlayers = [p1, p2];
    this.coinSeats = null;
    const drawMs = Math.max(1200, Math.min(COIN_DRAW_MS, this.cfg.coinSeconds * 1000 - COIN_LAND_MS - 700));
    this.coin = {
      face: null, // 'heads' | 'tails' - có sau drawMs
      first: null, // { mark: 'X', name } - có sau revealMs
      revealed: false,
      heads: brief(p1),
      tails: brief(p2),
      drawMs,
      revealMs: drawMs + COIN_LAND_MS,
    };
    if (c.entering) {
      // hiện "chuỗi thắng" trên màn hình cho người đang có chuỗi cao nhất
      const best = [p1, p2].sort((a, b) => (this.entering[b.id] || 0) - (this.entering[a.id] || 0))[0];
      const n = this.entering[best.id] || 0;
      this.champion = n > 0 ? { ...brief(best), streak: n } : null;
      const note = this.streakNote([p1, p2], this.entering);
      if (note && this.cfg.winnerStays) this.feed(`🔥 Chuỗi thắng giữ nguyên${note}`, 'info');
    }
    this.interaction.resetPoints();
    this.excludeNext.clear();
    this.stats.recordGame(p1);
    this.stats.recordGame(p2);

    this.phase = 'coin';
    this.phaseStartedAt = now;
    this.phaseEndsAt = now + this.cfg.coinSeconds * 1000;
    this.voice.coinToss(now);
  }
  /** Bốc ngẫu nhiên mặt đồng xu (ngửa = người thứ nhất đi trước, sấp = người thứ hai). Chỉ gọi khi đồng xu đã bay xong phần quay. */
  drawCoin() {
    const c = this.coin;
    if (!c || c.face !== null || !this.coinPlayers) return;
    const [p1, p2] = this.coinPlayers;
    const heads = crypto.randomInt(2) === 0;
    c.face = heads ? 'heads' : 'tails';
    this.coinSeats = heads ? [p1, p2] : [p2, p1];
  }
  /** Đồng xu đã dừng hẳn: bây giờ mới chia X/O và công bố. */
  revealCoin(now) {
    const c = this.coin;
    if (!c || c.revealed || c.face === null || !this.coinSeats) return;
    const [xp, op] = this.coinSeats;
    this.players = { X: brief(xp), O: brief(op) };
    c.first = { mark: 'X', name: this.players.X.name };
    c.revealed = true;
    this.feed(`🪙 Tung đồng xu: ${this.players.X.name} cầm quân TRẮNG (đi trước)`, 'info');
    this.voice.coinResult(this.players.X, this.players.O, now);
  }
  /** Bốc + công bố ngay (hết giờ pha tung xu, hoặc kiểm thử). */
  settleCoin(now = Date.now()) {
    this.drawCoin();
    this.revealCoin(now);
  }
  /** Đã ngồi vào bàn (hoặc đang tung đồng xu giành quyền đi trước) - dùng để không vẽ họ lẫn vào khán giả. */
  seated(userId) {
    return this.markOf(userId) || (this.coinPlayers && this.coinPlayers.some((u) => u.id === userId) && this.phase === 'coin' ? 'X' : null);
  }
  /** Chuỗi thắng lúc vào ván: số chủ phòng đặt; không đặt thì GIỮ NGUYÊN chuỗi hiện có (người đang giữ bàn). */
  makeEntering(list, preset) {
    const out = {};
    for (const u of list) {
      const n = preset && preset[u.id] !== undefined ? preset[u.id] : this.champion && this.champion.id === u.id ? this.champion.streak : 0;
      if (n > 0) out[u.id] = n;
    }
    return out;
  }
  /** Làm sạch số ván thắng liên tiếp do chủ phòng nhập: chỉ giữ người trong cặp, số nguyên 0-50. Bỏ trống = tự động. */
  cleanStreaks(ids, raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const id of ids) {
      const v = raw[id];
      if (v === undefined || v === null || v === '') continue;
      const n = Math.floor(Number(v));
      if (Number.isFinite(n)) out[id] = Math.max(0, Math.min(50, n));
    }
    return out;
  }
  streakNote(list, preset) {
    const ent = this.makeEntering(list, preset);
    const parts = list.filter((u) => ent[u.id] > 0).map((u) => `${u.name} đang thắng ${ent[u.id]} ván liên tiếp`);
    return parts.length ? ` (${parts.join('; ')})` : '';
  }

  startPlaying(now) {
    this.phase = 'playing';
    this.phaseStartedAt = now;
    this.gameStartedAt = now; // đồng hồ tổng: ván đã đánh bao lâu
    this.gameEndedAt = 0;
    this.timeouts = { X: 0, O: 0 };
    this.extraUsed = { X: 0, O: 0 };
    this.beginTurn('X', now);
    this.feed(sqn.getSquareNumbers() ? '▶ Bắt đầu! Gõ số ô có quân rồi số ô muốn đến, vd 53 37' : '▶ Bắt đầu! Gõ nước đi như e2 e4 hoặc mã f3', 'info');
    this.voice.start(this.players.X, now);
  }

  beginTurn(mark, now) {
    this.turn = mark;
    this.turnStartedAt = now;
    this.turnEndsAt = now + this.cfg.turnSeconds * 1000;
    this.warned = false;
    this.hinted = false;
    // chọn quân dở được giữ qua lượt kế (20 giây) nếu cùng người; reset ở tryMove
  }

  /** Người đang đến lượt xin thêm giờ ("!them", "thêm giờ"). */
  requestExtra(mark, now) {
    const secs = Number(this.cfg.extraTimeSeconds) || 0;
    const max = Number(this.cfg.extraTimesPerGame) || 0;
    if (!(max > 0) || !(secs > 0)) return;
    const player = this.players[mark];
    if (mark !== this.turn) {
      this.softNote(`turn:${player.id}`, `${player.name}: chưa tới lượt của bạn`, 7000);
      return;
    }
    if (this.extraUsed[mark] >= max) {
      this.softNote(`extra:${player.id}`, `${player.name}: bạn đã dùng hết lượt xin thêm giờ`, 8000);
      return;
    }
    this.extraUsed[mark] += 1;
    this.addTime(secs, now);
    this.feed(`⏳ ${player.name} xin thêm ${secs} giây`, 'info', mark);
    this.voice.extraTime(player, secs, now);
  }

  /** Cộng thêm giờ cho lượt hiện tại (người chơi xin hoặc chủ phòng bấm nút). */
  addTime(secs, now) {
    this.turnEndsAt += secs * 1000;
    if (this.turnEndsAt - now > 10000) this.warned = false; // cho phép cảnh báo "còn 10 giây" lần nữa
  }

  extendTurn(secs, now = Date.now()) {
    if (this.phase !== 'playing') return { ok: false, msg: 'Chưa trong ván đấu.' };
    const n = Math.max(1, Math.min(120, Math.round(Number(secs) || 15)));
    this.addTime(n, now);
    this.feed(`⏳ Chủ phòng cộng thêm ${n} giây cho ${this.players[this.turn].name}`, 'info', this.turn);
    return { ok: true };
  }

  /** Khán giả gõ !diem: báo hạng + điểm của họ trong bảng top tương tác (hiện chữ, không đọc thành tiếng). */
  showRank(user) {
    const list = this.interaction.top(100000, { min: 1, filter: (u) => this.cfg.hostCanPlay || !this.isHost(u) });
    const i = list.findIndex((u) => u.id === user.id);
    const name = user.name || user.uniqueId || 'Bạn';
    let text;
    if (i < 0) {
      text = `📊 ${name}: bạn chưa có điểm. Bình luận, thả tim hoặc chia sẻ để lên top!`;
    } else {
      const need = this.chooseCandidates().need;
      const me = list[i];
      text = `📊 ${name}: hạng ${i + 1}/${list.length} • ${me.points} điểm`;
      if (i >= need && list[need - 1]) text += ` • cần hơn ${list[need - 1].points - me.points} điểm nữa để vào top ${need}`;
      else text += ` • đang trong top ${need} được chọn đấu!`;
    }
    const rec = this.stats.record && this.stats.record(user.id);
    if (rec) text += ` • 🔥 chuỗi thắng ${rec.streak} (kỷ lục ${rec.best}) • Elo ${rec.elo} (${rec.w}/${rec.g} ván thắng)`;
    this.softNote(`rank:${user.id}`, text, 12000, 'info');
  }

  // ---------- nhận bình luận ----------
  onComment(user, text, now = Date.now()) {
    const cmd = parseCommand(text);
    if (cmd === 'reset' && this.isHost(user)) {
      this.hardReset(now);
      return;
    }
    if (cmd === 'rank') {
      this.showRank(user);
      return;
    }
    if (this.phase !== 'playing') return;
    const mark = this.markOf(user.id);
    if (!mark) return; // khán giả: chỉ được tính điểm tương tác
    this.lastCommentAt[mark] = now; // người chơi vẫn đang tương tác (bình luận hiện được)

    if (cmd === 'surrender') {
      this.finishForfeit(mark, 'đã đầu hàng', now);
      return;
    }
    if (cmd === 'extend') {
      this.requestExtra(mark, now);
      return;
    }

    if (mark !== this.turn) {
      // chưa tới lượt: chỉ nhắc khi bình luận trông giống nước đi
      const peek = parseChessMove(text, this.game, null);
      if (peek.reason !== 'none') this.softNote(`turn:${user.id}`, `${this.players[mark].name}: chưa tới lượt của bạn`, 7000);
      return;
    }
    const sel = this.sel[mark] && now - this.sel[mark].at <= 20000 ? this.sel[mark] : null;
    const mv = parseChessMove(text, this.game, sel);
    const name = this.players[mark].name;
    if (mv.ok) {
      this.sel[mark] = null;
      this.tryMove(mark, mv.move, now);
      return;
    }
    switch (mv.reason) {
      case 'select':
        this.sel[mark] = { from: mv.from, targets: mv.targets, at: now };
        this.feed(`${name} chọn ${sqn.getSquareNumbers() ? 'ô ' : ''}${sqn.label(mv.from)}`, 'info', mark);
        break;
      case 'ambiguous':
        this.softNote(`amb:${user.id}`, `${name}: ${sqn.label(mv.to)} có ${mv.options.length} quân đi được - gõ \`${mv.options.map((o) => (sqn.getSquareNumbers() ? sqn.label(o.from) + ' ' + sqn.label(o.to) : o.say)).join('\` hoặc \`')}\``, 9000);
        break;
      case 'illegal':
        this.softNote(`ill:${user.id}`, `${name}: "${sqn.getSquareNumbers() ? String(text).replace(/@+/g, '').trim().slice(0, 20) : mv.text}" không đi được${this.game.inCheck() ? ' (vua đang bị chiếu!)' : ''}`, 6000);
        break;
      case 'empty':
        this.softNote(`emp:${user.id}`, `${name}: không có quân nào của bạn đi được tới ${sqn.getSquareNumbers() ? 'ô ' : ''}${sqn.label(mv.sq)}`, 6000);
        break;
      case 'stuck':
        this.softNote(`stk:${user.id}`, `${name}: quân ở ${sqn.getSquareNumbers() ? 'ô ' : ''}${sqn.label(mv.sq)} chưa đi được, chọn quân khác`, 6000);
        break;
      default:
        break;
    }
  }

  tryMove(mark, move, now) {
    const player = this.players[mark];
    const fenBefore = this.game.chess.fen(); // cho máy chấm chống gian lận (src/fairplay)
    const legal = this.onMovePlayed ? this.game.legalMoves().length : 0;
    const r = this.game.play(move);
    if (!r.ok) return;
    if (this.onMovePlayed) {
      try {
        this.onMovePlayed({ seq: this.gameSeq || 0, mark, user: player, fenBefore, fenAfter: this.game.chess.fen(), uci: r.move.from + r.move.to + (r.move.promo || ''), legal, ms: Math.max(0, now - (this.turnStartedAt || now)), ply: this.game.moves.length, elo: this.stats.eloOf ? this.stats.eloOf(player.id) : 1200 });
      } catch (e) {
        /* máy chấm lỗi không được làm hỏng ván */
      }
    }
    this.timeouts[mark] = 0;
    this.sel.X = null;
    this.sel.O = null;
    this.feed(`${player.name} đi ${this.moveText(r.move)}`, 'move', mark);
    this.afterMove(mark, r, now);
  }

  /** Mô tả nước đi bằng tiếng Việt: "mã g1 → f3" */
  moveText(m) {
    const verb = m.castle ? (m.castle === 'k' ? 'nhập thành ngắn' : 'nhập thành dài') : `${PIECE_VN[m.piece]} ${sqn.label(m.from)} → ${sqn.label(m.to)}`;
    const cap = m.captured ? ` (ăn ${PIECE_VN[m.captured]})` : '';
    const promo = m.promo ? ` phong ${PIECE_VN[m.promo]}` : '';
    return `${verb}${cap}${promo}${m.mate ? ' ♚ chiếu hết' : m.check ? ' + chiếu' : ''}`;
  }

  afterMove(mark, r, now) {
    const n = this.game.moves.length;
    const next = other(mark);
    const over = r.over;
    if (over && over.type === 'checkmate') {
      this.voice.move(this.players[mark], mark, r.move, null, n, now);
      this.finishWin(mark, null, now);
    } else if (over) {
      this.voice.move(this.players[mark], mark, r.move, null, n, now);
      this.finishDraw(now, over.text);
    } else {
      this.voice.move(this.players[mark], mark, r.move, this.players[next], n, now);
      if (r.move.check) this.feed(`⚠ Vua ${next === 'X' ? 'trắng' : 'đen'} đang bị chiếu!`, 'warn', next);
      this.beginTurn(next, now);
    }
  }

  onTurnTimeout(now) {
    const mark = this.turn;
    const player = this.players[mark];
    this.timeouts[mark] += 1;
    if (this.timeouts[mark] >= this.cfg.maxTimeouts) {
      this.finishForfeit(mark, 'hết giờ quá nhiều lần và bị xử thua', now);
      return;
    }
    const pick = this.game.suggestMove();
    if (!pick) {
      this.finishDraw(now, 'hết nước đi');
      return;
    }
    const r = this.game.play(pick);
    this.feed(
      `⏰ ${player.name} hết giờ! Tự động đi ${this.moveText(r.move)} (${this.timeouts[mark]}/${this.cfg.maxTimeouts})`,
      'warn',
      mark
    );
    this.voice.timeoutAuto(player, r.move, this.game.moves.length, now);
    this.sel.X = null;
    this.sel.O = null;
    if (r.over && r.over.type === 'checkmate') this.finishWin(mark, null, now);
    else if (r.over) this.finishDraw(now, r.over.text);
    else this.beginTurn(other(mark), now);
  }

  // ---------- lệnh từ bảng điều khiển ----------
  applySettings() {}

  /** Bắt đầu ván ngay, không đợi hết giờ "đua tương tác". */
  /**
   * Chủ phòng tự chọn 2 người xem cho đấu với nhau (từ bảng điều khiển).
   * opt.force: cho phép dừng ván đang chơi; opt.confirmLike: bắt 2 người thả tim xác nhận như bình thường.
   */
  pickPlayers(ids, opt = {}, now = Date.now()) {
    const uniq = [...new Set(Array.isArray(ids) ? ids.map(String) : [])];
    const list = uniq.map((id) => this.interaction.users.get(id)).filter(Boolean);
    if (uniq.length !== 2 || list.length !== 2) return { ok: false, msg: 'Cần chọn đúng 2 người (người này phải đã tương tác trong live).' };
    if ((this.phase === 'playing' || this.phase === 'coin') && !opt.force) return { ok: false, msg: 'Đang có ván. Hãy xác nhận dừng ván trước khi chọn người mới.' };
    const entering = this.makeEntering(list, this.cleanStreaks(uniq, opt.streaks)); // tính trước khi bỏ người giữ bàn cũ
    this.champion = null;
    this.excludeNext.clear();
    this.enterLobby(now);
    this.feed(`🎯 Chủ phòng chọn ${list[0].name} và ${list[1].name} đấu với nhau${this.streakNote(list, entering)}`, 'info');
    if (opt.confirmLike && this.cfg.confirmSeconds > 0) this.startConfirm({ list, entering }, now);
    else this.startCoin({ list, entering }, now);
    return { ok: true };
  }

  startNow(now = Date.now()) {
    if (this.phase === 'finished') {
      this.enterLobby(now);
    }
    if (this.phase !== 'lobby') return { ok: false, msg: 'Chỉ bấm được khi đang chờ chọn người chơi.' };
    const c = this.chooseCandidates();
    if (!c.ok) return { ok: false, msg: `Chưa đủ người (cần ${c.need} người có điểm tương tác).` };
    this.beginSelection(c, now);
    return { ok: true };
  }

  /** Đánh thay cho người đang đến lượt (không tính lỗi hết giờ). */
  skipTurn(now = Date.now()) {
    if (this.phase !== 'playing') return { ok: false, msg: 'Chưa trong ván đấu.' };
    this.timeouts[this.turn] = Math.max(0, this.timeouts[this.turn] - 1);
    this.onTurnTimeout(now);
    this.timeouts.X = Math.max(0, this.timeouts.X);
    this.timeouts.O = Math.max(0, this.timeouts.O);
    return { ok: true };
  }

  forfeitPlayer(mark, now = Date.now()) {
    if (this.phase !== 'playing' || !this.players[mark]) return { ok: false, msg: 'Chưa trong ván đấu.' };
    this.finishForfeit(mark, 'bị chủ phòng xử thua', now);
    return { ok: true };
  }

  // ---------- kết thúc ván ----------
  finishCommon(now) {
    if (this.onGameOver && this.result && this.phase === 'playing') {
      try {
        this.onGameOver({ seq: this.gameSeq || 0, result: this.result.winner || 'draw', reason: this.result.text || '' });
      } catch (e) {
        /* bỏ qua */
      }
    }
    this.phase = 'finished';
    if (this.gameStartedAt && !this.gameEndedAt) this.gameEndedAt = now || Date.now(); // dừng đồng hồ tổng
    this.phaseStartedAt = now;
    let secs = this.cfg.resultSeconds;
    // có video ăn mừng: giữ màn hình kết quả đủ lâu để video chạy hết rồi mới sang bước kế
    if (this.cfg.celebrateOn && this.result && this.result.winner) secs = Math.max(secs, this.cfg.celebrateMinSeconds || 0);
    // có bảng "đột phá": cộng thêm thời gian để hiện sau video ăn mừng (~8 giây)
    const ru = this.result && this.result.rankUp ? 1 : 0;
    const rd = this.result && this.result.rankDown ? 1 : 0;
    if (ru || rd) {
      if (this.cfg.celebrateOn) secs += ru * 7 + rd * 6;
      else secs = Math.max(secs, ru * 9 + rd * 8);
    }
    this.phaseEndsAt = now + secs * 1000;
  }

  settleWinner(winMark, now, result) {
    const winner = this.players[winMark];
    const loser = this.players[other(winMark)];
    const steps = this.cfg.rankWins;
    const before = this.rankOf(winner);
    const beforeL = this.rankOf(loser);
    this.stats.recordWin(winner);
    this.stats.breakStreak(loser);
    const elo = this.stats.updateElo(winner, loser, 1);
    result.elo = { [winner.id]: elo.a, [loser.id]: elo.b };
    if (this.cfg.showRecords !== false) this.feed(`📈 Elo: ${winner.name} ${elo.a[1]} (+${elo.a[1] - elo.a[0]}) • ${loser.name} ${elo.b[1]} (${elo.b[1] - elo.b[0]})`, 'info');
    // thắng: +1 điểm đạo hạnh; vừa lên cảnh giới mới thì tặng thêm điểm bảo hộ
    let pw = before.pts + 1;
    if (rankInfo(pw, steps).tier > before.tier) pw += Math.max(0, Math.floor(Number(this.cfg.rankPromoBonus) || 0));
    this.stats.setRp(winner, pw);
    const after = this.rankOf(winner);
    if (after.tier > before.tier) {
      result.rankUp = { name: winner.name, avatar: winner.avatar || '', tier: after.tier, tierName: after.name, fromTier: before.tier, fromName: before.name };
      this.rankUpInfo = result.rankUp;
    }
    // thua = "độ kiếp thất bại": mặc định mất HẾT điểm của cảnh giới đang đứng (giữ cảnh giới, về 0 điểm).
    // rankLossPenalty: 'tier' | 'all' (mất sạch về Phàm Nhân) | số điểm cố định | 0 (không mất)
    const cfgPen = this.cfg.rankLossPenalty;
    const mode = cfgPen === 'all' || cfgPen === Infinity ? 'all' : cfgPen === 'tier' ? 'tier' : 'num';
    const pen = mode === 'all' ? Infinity : mode === 'tier' ? beforeL.into : Math.max(0, Math.floor(Number(cfgPen) || 0));
    if (pen > 0 && loser && beforeL.pts > 0) {
      this.stats.setRp(loser, Math.max(0, beforeL.pts - pen));
      const afterL = this.rankOf(loser);
      result.rankDown = {
        name: loser.name, avatar: loser.avatar || '',
        tier: afterL.tier, tierName: afterL.name, fromTier: beforeL.tier, fromName: beforeL.name,
        lost: beforeL.pts - afterL.pts, fromPts: beforeL.into, toPts: afterL.into, all: mode === 'all',
      };
      this.rankDownInfo = result.rankDown;
    }
    let streak = 1;
    let steppedDown = false;
    if (this.cfg.winnerStays) {
      streak = (this.entering[winner.id] || 0) + 1; // chuỗi lúc vào ván (kể cả do chủ phòng đặt) + ván vừa thắng
      if (this.cfg.maxWinStreak > 0 && streak >= this.cfg.maxWinStreak) {
        steppedDown = true;
        this.champion = null;
        this.excludeNext = new Set([winner.id, loser.id]);
        result.note = `${winner.name} thắng ${streak} ván liên tiếp, nhường chỗ cho người khác!`;
      } else {
        this.champion = { ...winner, streak };
        this.excludeNext = new Set([loser.id]);
        if (streak >= 2) result.note = `Chuỗi thắng: ${streak} ván`;
      }
    } else {
      this.champion = null;
      this.excludeNext = new Set([winner.id, loser.id]);
    }
    result.streak = streak;
    return { winner, loser, streak, steppedDown };
  }

  rankOf(u) {
    return rankInfo(u && this.stats.rpOf ? this.stats.rpOf(u.id) : 0, this.cfg.rankWins);
  }

  /** Thành tích (stats.record) của những người đang hiện ở thẻ người chơi: 2 người đấu, người dẫn đầu, người tung xu, người xác nhận. */
  visibleRecords(lead = []) {
    const ids = new Set();
    for (const k of ['X', 'O']) if (this.players[k]) ids.add(this.players[k].id);
    if (this.coin) for (const u of this.coinPlayers || []) if (u) ids.add(u.id);
    if (this.confirm) for (const x of this.confirm.slots || []) if (x.user) ids.add(x.user.id);
    for (const u of lead) if (u) ids.add(u.id);
    if (this.champion) ids.add(this.champion.id);
    const out = {};
    for (const id of ids) {
      const r = this.stats.record && this.stats.record(id);
      if (r) out[id] = r;
    }
    return out;
  }

  rankBoard() {
    if (!this.stats.ranked) return [];
    if (!this._rb || this._rb.rev !== this.stats.rev || this._rb.n !== this.cfg.rankBoardRows) {
      const n = Math.max(1, Math.min(8, Number(this.cfg.rankBoardRows) || 4));
      this._rb = { rev: this.stats.rev, n: this.cfg.rankBoardRows, list: this.stats.ranked(n).map((e) => ({ ...e, rank: rankInfo(e.rp, this.cfg.rankWins) })) };
    }
    return this._rb.list;
  }

  finishWin(mark, line, now) {
    this.result = { type: 'win', winner: mark, text: `🏆 ${this.players[mark].name} thắng! (chiếu hết)`, note: '', line };
    const s = this.settleWinner(mark, now, this.result);
    this.feed(this.result.text, 'win', mark);
    this.voice.win(s.winner, s.loser, { type: 'win', streak: s.streak, steppedDown: s.steppedDown, rankDown: !!this.result.rankDown }, now);
    this.announceRankUp(now);
    if (this.tour) this.tourResult(s.winner, now);
    this.finishCommon(now);
  }

  finishForfeit(loserMark, why, now) {
    const winMark = other(loserMark);
    this.result = {
      type: 'forfeit',
      winner: winMark,
      text: `🏆 ${this.players[winMark].name} thắng! (${this.players[loserMark].name} ${why})`,
      note: '',
      line: null,
    };
    const s = this.settleWinner(winMark, now, this.result);
    this.feed(this.result.text, 'win', winMark);
    this.voice.win(
      s.winner,
      s.loser,
      { type: 'forfeit', why, streak: s.streak, steppedDown: s.steppedDown },
      now
    );
    this.announceRankUp(now);
    if (this.tour) this.tourResult(s.winner, now);
    this.finishCommon(now);
  }

  /** Người thắng vừa lên cảnh giới mới: ghi vào dòng tin + MC chúc mừng đột phá. */
  announceRankUp(now) {
    const r = this.rankUpInfo;
    this.rankUpInfo = null;
    if (r) {
      this.feed(`⚡ Đạo hữu ${r.name} đột phá lên ${r.tierName}!`, 'win');
      if (this.voice.rankUp) this.voice.rankUp(r.name, r.tierName, now);
    }
    const d = this.rankDownInfo;
    this.rankDownInfo = null;
    if (d) {
      this.feed(`🌧️ Đạo hữu ${d.name} độ kiếp thất bại, mất ${d.lost} điểm đạo hạnh${d.tier < d.fromTier ? ', rớt xuống ' + d.tierName : ''}!`, 'info');
      if (this.voice.rankDown) this.voice.rankDown(d.name, d.tierName, now, d.lost);
    }
  }

  finishDraw(now, why = '') {
    this.result = { type: 'draw', winner: null, text: `🤝 Hòa!${why ? ' (' + why + ')' : ''}`, note: '', line: null };
    this.champion = null;
    this.excludeNext = new Set([this.players.X.id, this.players.O.id]);
    this.stats.breakStreak(this.players.X);
    this.stats.breakStreak(this.players.O);
    const elo = this.stats.updateElo(this.players.X, this.players.O, 0.5);
    this.result.elo = { [this.players.X.id]: elo.a, [this.players.O.id]: elo.b };
    const sg = (d) => (d >= 0 ? '+' + d : String(d));
    if (this.cfg.showRecords !== false) this.feed(`📈 Elo: ${this.players.X.name} ${elo.a[1]} (${sg(elo.a[1] - elo.a[0])}) • ${this.players.O.name} ${elo.b[1]} (${sg(elo.b[1] - elo.b[0])})`, 'info');
    this.feed(this.result.text, 'win');
    this.voice.draw(now);
    if (this.tour) this.tourResult(null, now);
    this.finishCommon(now);
  }

  hardReset(now) {
    this.champion = null;
    this.entering = {};
    this.excludeNext.clear();
    this.gameNo += 1;
    this.feed('♻ Chủ phòng đã làm mới trận đấu', 'info');
    this.voice.hostReset(now);
    this.enterLobby(now);
  }

  // ---------- nhịp thời gian ----------
  tick(now = Date.now()) {
    this.interaction.frozen = (!!this.cfg.farmOn || !!this.tour) && !(this.phase === 'lobby' && (!this.tour || this.tour.stage === 'signup')); // cày điểm / giải đấu: chỉ tính điểm lúc cày
    switch (this.phase) {
      case 'lobby': {
        const left = this.phaseEndsAt - now;
        if (!this.lobbyWarned && left <= 10000 && this.lobbySecs >= 15) {
          this.lobbyWarned = true;
          this.voice.lobbyWarning(this.chooseCandidates().list, now);
        }
        if (left <= 0) {
          if (this.tour && this.tour.stage === 'signup') {
            this.tourSeed(now);
            break;
          }
          if (this.tour && this.tour.stage === 'running') {
            this.tourPlay(now);
            break;
          }
          const c = this.chooseCandidates();
          if (c.ok) this.beginSelection(c, now);
          else this.waiting = true;
        }
        break;
      }
      case 'confirm': {
        if (!this.confirm) break;
        const left = this.phaseEndsAt - now;
        if (!this.confirm.warned && left > 0 && left <= 8000 && this.cfg.confirmSeconds >= 12) {
          this.confirm.warned = true;
          const pending = this.confirm.slots.filter((x) => !x.done).map((x) => x.user);
          if (pending.length) this.voice.confirmWarn(pending, Math.ceil(left / 1000), now);
        }
        if (left <= 0) this.confirmTimeout(now);
        break;
      }
      case 'coin': {
        const c = this.coin;
        if (c && c.revealed === false) {
          // (revealed === undefined là ván cũ lưu từ bản trước: đã chia Trắng/Đen sẵn, không cần làm gì)
          if (c.face === null && now >= this.phaseStartedAt + c.drawMs) this.drawCoin();
          if (c.face !== null && now >= this.phaseStartedAt + c.revealMs) this.revealCoin(now);
        }
        if (now >= this.phaseEndsAt) {
          if (c && c.revealed === false) this.settleCoin(now);
          this.startPlaying(now);
        }
        break;
      }
      case 'playing':
        if (!this.warned && this.cfg.turnSeconds >= 15 && this.turnEndsAt - now <= 10000) {
          this.warned = true;
          this.voice.warn10(this.players[this.turn], now);
        }
        this.idleCheck(now);
        if (now >= this.turnEndsAt) this.onTurnTimeout(now);
        break;
      case 'finished':
        if (now >= this.phaseEndsAt) this.enterLobby(now, true);
        break;
      default:
    }
  }

  /** Người đang đến lượt im lặng quá lâu -> nhắc (có thể bình luận của họ bị TikTok ẩn: thêm @ phía trước). */
  idleCheck(now) {
    const wait = Number(this.cfg.idleHintSeconds) * 1000;
    if (!(wait > 0) || this.hinted || this.warned) return;
    if (now - this.turnStartedAt < wait || this.turnEndsAt - now <= 4000) return;
    if ((this.lastCommentAt[this.turn] || 0) >= this.turnStartedAt) return;
    const p = this.players[this.turn];
    if (!p) return;
    this.hinted = true;
    this.signPulseUntil = now + 12000; // biển báo ở góc màn hình nhấp nháy (không nói thành tiếng)
    this.feed(`💬 ${p.name}: bình luận không hiện? Thêm @ hoặc @@ trước nước đi (vd ${sqn.getSquareNumbers() ? '@@53 37' : '@@e2 e4'})`, 'warn', this.turn);
  }

  /** Nội dung biển báo nhỏ ở góc màn hình live. */
  signView(now) {
    if (this.cfg.showSign === false) return null;
    if (this.phase === 'confirm') return { lines: ['❤ Thả tim để xác nhận tham gia'], pulse: false };
    if (this.phase !== 'playing') return null;
    const lines = [sqn.getSquareNumbers() ? '⌨ Gõ số ô có quân rồi số ô muốn đến, vd 53 37' : '⌨ Gõ nước đi: e2 e4 · mã f3', sqn.getSquareNumbers() ? '👻 Bình luận không hiện? Thêm @@ phía trước (vd @@53 37)' : '👻 Bình luận không hiện? Thêm @ hoặc @@ trước (vd @@e2 e4)'];
    if (this.game.inCheck()) lines.unshift('⚠ Vua đang bị chiếu!');
    if ((Number(this.cfg.extraTimesPerGame) || 0) > 0) lines.push('⏳ Gõ !them để xin thêm giờ');
    lines.push('📊 Gõ !diem để xem hạng của bạn');
    return { lines, pulse: now < (this.signPulseUntil || 0) };
  }

  /** Quân đang được chọn của người đến lượt (để tô sáng các ô đi được) */
  selectionView(now) {
    if (this.phase !== 'playing') return null;
    const s = this.sel[this.turn];
    if (!s || now - s.at > 20000) return null;
    return { from: s.from, targets: s.targets, mark: this.turn };
  }

  // ---------- gửi cho giao diện ----------
  confirmView() {
    const slots = [];
    for (const x of this.confirm.slots) slots.push({ ...brief(x.user), done: x.done, champion: !!x.champion });
    return { slots, round: this.confirm.round };
  }

  getState(now = Date.now()) {
    const c = this.chooseCandidates();
    const hostFilter = (u) => this.cfg.hostCanPlay || !this.isHost(u);
    const top = this.interaction.top(8, { min: 1, filter: hostFilter }).map((u) => ({
      id: u.id,
      name: u.name,
      avatar: u.avatar,
      points: u.points,
      diamonds: u.diamonds,
      mark: this.markOf(u.id),
    }));
    const preview = [];
    if (this.champion && !c.booked) preview.push({ ...this.champion, champion: true });
    for (const u of c.list) preview.push(brief(u));

    return {
      serverNow: now,
      phase: this.phase,
      gameNo: this.gameNo,
      size: 8,
      rules: this.rulesText(),
      host: this.cfg.tiktokUsername || '',
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      phaseTotalMs: this.phaseEndsAt - this.phaseStartedAt,
      turn: this.turn,
      turnEndsAt: this.turnEndsAt,
      turnTotalMs: this.cfg.turnSeconds * 1000,
      gameStartedAt: this.gameStartedAt || (this.phase === 'playing' ? (this.gameStartedAt = Date.now()) : 0), // ván khôi phục sau khi mở lại game: tính từ lúc mở lại
      gameEndedAt: this.gameEndedAt || 0,
      players: { X: this.players.X && { ...this.players.X, rank: this.rankOf(this.players.X) }, O: this.players.O && { ...this.players.O, rank: this.rankOf(this.players.O) } },
      records: this.cfg.showRecords === false ? null : this.visibleRecords(c.list), // chuỗi thắng + tỷ lệ thắng của những người đang hiện trên màn hình
      rankBoard: this.rankBoard(),
      coin: this.coin,
      moves: this.game.moves.map((m) => ({
        n: m.n, m: m.mark, from: m.from, to: m.to, p: m.piece, cap: m.captured, promo: m.promo, ep: m.ep,
        castle: m.castle, rook: m.rook || null, check: m.check, mate: m.mate, san: m.san,
      })),
      select: this.selectionView(now),
      inCheck: this.phase === 'playing' ? this.game.inCheck() : false,
      turnColor: this.game.turn,
      result: this.result,
      champion: this.champion ? { name: this.champion.name, streak: this.champion.streak } : null,
      booked: this.bookedList() ? this.bookedList().map((u) => u.name) : null,
      lobby: { need: c.need, waiting: this.waiting, preview },
      confirm: this.phase === 'confirm' && this.confirm ? this.confirmView() : null,
      sign: this.signView(now),
      top,
      wins: this.stats.top(3),
      feed: this.feedList,
      cues: this.voice.cues,
      connection: this.connection,
      settings: this.settingsView ? this.settingsView() : null,
      farm: this.cfg.farmOn || (this.tour && this.tour.stage === 'signup') ? { on: true, active: this.phase === 'lobby' && !(this.tour && this.tour.stage !== 'signup'), secs: this.lobbySecs, tour: this.tour && this.tour.stage === 'signup' ? this.tour.size : 0 } : null,
      tour: T.view(this.tour),
      tourQueued: this.tourQueued || 0,
    };
  }
}

module.exports = { Match };
