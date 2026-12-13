'use strict';
/*
 * SOẠN CÂU NÓI cho ĐIỀU PHỐI VIÊN (mc) và TRỌNG TÀI (ref).
 * Nội dung câu nằm trong script.js (sửa ở bảng điều khiển). File này quyết định KHI NÀO nói gì.
 * Giọng đọc thật nằm ở public/voice.js (chạy trong trình duyệt).
 *
 * Mỗi câu (cue) có:
 *  - role: 'mc' | 'ref'
 *  - at: thời điểm (giờ server) được phép đọc
 *  - gate: null | {k:'move', n} = đọc khi quân thứ n chạm bàn | {k:'result'} = đọc sau khi nước cuối đánh xong
 *  - prio: 1 = có thể bỏ nếu đang bận, 2 = bình thường, 3 = quan trọng (kết quả)
 */

// Cách đọc tên cột bằng chữ cái tiếng Việt
const sqn = require('./square-numbers');
const LETTER_SOUND = {
  A: 'a', B: 'bê', C: 'xê', D: 'đê', E: 'e', F: 'ép', G: 'gờ', H: 'hát', I: 'i', J: 'di',
  K: 'ca', L: 'lờ', M: 'mờ', N: 'nờ', O: 'o',
};
const NUM_WORD = { 3: 'ba', 4: 'bốn', 5: 'năm', 6: 'sáu' };

const DIGIT_WORD = ['', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám'];
const PIECE_SAY = { p: 'tốt', n: 'mã', b: 'tượng', r: 'xe', q: 'hậu', k: 'vua' };
/** "f3" -> "f ba" (để giọng đọc đọc đúng) */
function spellSq(sq) {
  if (sqn.getSquareNumbers()) return `ô ${sqn.numberOfSquare(sq)}`; // đang dùng số ô: đọc "ô 37"
  return `${sq[0]} ${DIGIT_WORD[Number(sq[1])] || sq[1]}`;
}
/** Nước đi dạng lời nói: "mã ăn f ba, chiếu" */
function spellMove(m) {
  if (m.castle) return m.castle === 'k' ? 'nhập thành ngắn' : 'nhập thành dài';
  let t = `${PIECE_SAY[m.piece]} ${m.captured ? 'ăn' : sqn.getSquareNumbers() ? 'tới' : 'đi'} ${spellSq(m.to)}`; // "mã tới ô 46"
  if (m.promo) t += `, phong ${PIECE_SAY[m.promo]}`;
  if (m.mate) t += ', chiếu hết';
  else if (m.check) t += ', chiếu';
  return t;
}

// MỨC ĐỘ NÓI (cài ở bảng điều khiển). Chia 2 hoàn cảnh:
//   - CHƯA VÀO TRẬN (chờ người chơi, xác nhận tim, tung xu, hết ván): nói thoải mái - chào người mới,
//     giải thích cách chơi, cảm ơn quà / follow / chia sẻ (mức Vừa trở lên).
//   - ĐANG TRONG TRẬN: nói ÍT NHẤT CÓ THỂ - chỉ đọc kết quả thắng/thua/hòa. Quà tặng trong trận được dồn lại cảm ơn sau trận.
//   quiet (0)  = chưa vào trận cũng gần như im lặng (chỉ kết quả đồng xu, thắng/thua, quà lớn)
//   normal (1) = chưa vào trận: chào, giải thích, cảm ơn; trong trận: im lặng
//   lively (2) = thêm đọc từng nước đi, cảnh báo giờ trong trận
// Các câu không được đọc vẫn hiện chữ trên màn hình (khung thông báo / biển báo).
const LEVEL = { quiet: 0, normal: 1, lively: 2 };
const QUIET_KEYS = new Set(['coinResult', 'winGame', 'winForfeit', 'draw', 'giftBig']);
const MATCH_ONLY_KEYS = new Set(['move', 'moveEnd', 'occupied', 'warn10', 'timeoutAuto', 'extraTime']);
const minLevel = (key, inMatch) => (QUIET_KEYS.has(key) ? 0 : inMatch || MATCH_ONLY_KEYS.has(key) ? 2 : 1);

class Commentator {
  constructor(cfg, namer, script) {
    this.cfg = cfg;
    this.namer = namer;
    this.script = script;
    this.cues = [];
    this.seq = 0;
    this.thanksLog = [];
    this.deferred = []; // quà tặng trong trận: cảm ơn sau trận
    this.seen = new Set(); // người đã được chào
    this.phaseOf = () => 'lobby'; // hub gắn vào: trả về pha hiện tại của trận
    this.thanksInMatch = () => false; // hub gắn vào: true khi MC ảo đang bật -> cảm ơn quà ngay cả lúc đang đánh
  }

  push(role, text, o = {}) {
    const cue = {
      id: ++this.seq,
      role,
      text,
      prio: o.prio || 2,
      at: o.at || Date.now(),
      gate: o.gate || null,
    };
    this.cues.push(cue);
    if (this.cues.length > 20) this.cues.shift();
    return cue;
  }

  /** Dựng câu từ kịch bản rồi đưa vào hàng đợi. */
  /** Đang trong trận (đang đánh cờ) thì nói ít nhất có thể. */
  inMatch() {
    return this.phaseOf() === 'playing';
  }

  level() {
    const t = this.cfg.voice && this.cfg.voice.talk;
    return t in LEVEL ? LEVEL[t] : 0;
  }

  say(key, vars, o = {}) {
    const it = this.script.item(key);
    if (!it) return null;
    if (minLevel(key, this.inMatch()) > this.level() && !(o.force)) return null; // mức nói thấp: bỏ các câu không quan trọng
    const text = this.script.render(key, vars, o.n);
    if (!text) return null;
    const cue = this.push(it.role, text, o);
    cue.re = { key, vars, n: o.n == null ? null : o.n };
    return cue;
  }

  nm(user, fallback) {
    return this.namer.say(user, fallback);
  }

  // ----- điều phối viên -----
  farmStart(first, now, secs) {
    this.say(first ? 'welcome' : 'farmStart', { giay: secs }, { at: now });
  }

  lobbyStart(first, now, secs) {
    this.say(first ? 'welcome' : 'lobbyStart', { giay: secs || this.cfg.lobbySeconds }, { at: now });
  }

  lobbyWarning(preview, now) {
    if (!preview.length) {
      this.say('lobbyEmpty', {}, { at: now });
      return;
    }
    const names = preview.map((u) => this.nm(u, 'một bạn ẩn danh'));
    this.say('lobbyWarn', { ten: names.join(' và '), ten1: names[0], ten2: names[1] || '' }, { at: now });
  }

  // ---------- giải đấu (tournament.js) ----------
  tourOpen(size, secs, now) {
    this.say('tourOpen', { so: size, giay: secs }, { at: now, prio: 3 });
  }

  tourBracket(seeds, now) {
    this.say('tourBracket', { so: seeds.length, ten1: this.nm(seeds[0], 'hạt giống số một'), ten2: this.nm(seeds[1], 'hạt giống số hai') }, { at: now, prio: 3 });
  }

  tourNext(name, a, b, now) {
    this.say('tourNext', { vong: name, ten1: this.nm(a, 'người chơi một'), ten2: this.nm(b, 'người chơi hai') }, { at: now + 800, prio: 3 });
  }

  tourChampion(u, now) {
    this.say('tourChampion', { ten: this.nm(u, 'nhà vô địch') }, { at: now + 2500, prio: 3 });
  }

  picked(champion, chosen, now) {
    if (champion) {
      this.say(
        'pickedChamp',
        { ten1: this.nm(champion, 'nhà vô địch'), ten2: this.nm(chosen[0], 'người chơi mới') },
        { at: now }
      );
    } else {
      this.say(
        'pickedPair',
        { ten1: this.nm(chosen[0], 'người chơi một'), ten2: this.nm(chosen[1], 'người chơi hai') },
        { at: now }
      );
    }
  }

  hostReset(now) {
    this.say('hostReset', {}, { at: now });
  }

  // ----- trọng tài -----
  coinToss(now) {
    this.say('coinToss', {}, { at: now + 1200 });
  }

  /** Đồng xu đã dừng: đọc ai cầm quân Trắng (đi trước). */
  coinResult(xUser, oUser, now) {
    this.say('coinResult', { ten1: this.nm(xUser, 'người chơi trắng'), ten2: this.nm(oUser, 'người chơi đen') }, { at: now, prio: 3 });
  }

  coin(xUser, oUser, now, flipMs) {
    this.say('coinToss', {}, { at: now + 1200 });
    this.say(
      'coinResult',
      { ten1: this.nm(xUser, 'người chơi trắng'), ten2: this.nm(oUser, 'người chơi đen') },
      { at: now + flipMs, prio: 3 }
    );
  }

  start(xUser, now) {
    this.say('startGame', { ten: this.nm(xUser, 'người chơi X') }, { at: now });
  }

  move(user, mark, mv, nextUser, n, now) {
    if (this.cfg.voice && this.cfg.voice.readMoves === false) return;
    if (this.level() < 2) return;
    const vars = {
      ten: this.nm(user, mark === 'X' ? 'người chơi trắng' : 'người chơi đen'),
      oco: spellMove({ piece: mv.piece, captured: mv.captured, to: mv.to, castle: mv.castle, promo: mv.promo, check: mv.check, mate: mv.mate }),
      tiep: nextUser ? this.nm(nextUser, mark === 'X' ? 'người chơi đen' : 'người chơi trắng') : '',
    };
    this.say(nextUser ? 'move' : 'moveEnd', vars, { at: now, gate: { k: 'move', n }, prio: 1, n });
  }

  timeoutAuto(user, mv, n, now) {
    this.say('timeoutAuto', { ten: this.nm(user, 'Người chơi'), oco: spellMove(mv) }, { at: now, gate: { k: 'move', n } });
  }

  warn10(user, now) {
    this.say('warn10', { ten: this.nm(user, 'Người chơi') }, { at: now, prio: 1 });
  }

  win(winner, loser, info, now) {
    const w = this.nm(winner, 'người thắng');
    const l = this.nm(loser, 'người thua');
    const gate = { k: 'result' };
    if (info.type === 'forfeit') {
      this.say('winForfeit', { ten: w, thua: l, lydo: info.why }, { at: now, gate, prio: 3 });
    } else {
      this.say('winGame', { ten: w, thua: l, so: '' }, { at: now, gate, prio: 3 });
    }
    this.say('congrats', { ten: w }, { at: now, gate });
    if (info.streak >= 2) this.say('streak', { ten: w, so: info.streak }, { at: now, gate });
    if (info.steppedDown) this.say('stepDown', { ten: w }, { at: now, gate });
    if (info.type !== 'forfeit' && !info.rankDown) this.say('loseComfort', { thua: l }, { at: now, gate });
  }

  rankUp(name, tierName, now) {
    this.say('rankUp', { ten: this.nm({ name }, 'vô danh'), canhgioi: tierName }, { at: now, gate: { k: 'result' }, prio: 2 });
  }

  rankDown(name, tierName, now, lost) {
    this.say('rankDown', { ten: this.nm({ name }, 'vô danh'), canhgioi: tierName, diem: lost || 0 }, { at: now, gate: { k: 'result' }, prio: 2 });
  }


  draw(now) {
    this.say('draw', {}, { at: now, gate: { k: 'result' }, prio: 3 });
  }

  // ----- cảm ơn -----
  /** Có bao nhiêu câu cảm ơn vừa được tạo trong 7 giây qua (chống đọc dồn dập). */
  recentThanks(now) {
    this.thanksLog = this.thanksLog.filter((t) => now - t < 7000);
    return this.thanksLog.length;
  }

  /** Cảm ơn thưa thớt để đỡ ồn. Mức ít: chỉ quà LỚN, cách nhau 30 giây. Mức vừa: cảm ơn hết nhưng cách nhau 12 giây (quà lớn không bị chặn). Mức nhiều: cảm ơn hết. */
  thanksGap(big, now, live = false) {
    const lv = Math.max(this.level(), live ? 1 : 0); // MC ảo bật: luôn cảm ơn (cách nhau ít nhất 12 giây với quà nhỏ)
    if (lv >= 2) return true;
    if (lv === 1) {
      if (!big && this.lastThanksAt != null && now - this.lastThanksAt < 12000) return false;
      this.lastThanksAt = now;
      return true;
    }
    if (!big) return false;
    if (this.lastThanksAt != null && now - this.lastThanksAt < 30000) return false;
    this.lastThanksAt = now;
    return true;
  }

  /** Chào người mới (lần bình luận đầu tiên). Chỉ khi chưa vào trận; cách nhau ít nhất 15 giây. */
  greet(user, now) {
    if (!user || this.seen.has(user.id)) return null;
    if (this.seen.size > 5000) this.seen.clear();
    this.seen.add(user.id);
    if (this.inMatch() || this.level() < 1) return null;
    if (this.lastGreetAt != null && now - this.lastGreetAt < 15000) return null;
    this.lastGreetAt = now;
    return this.say('greet', { ten: this.nm(user, 'bạn mới') }, { at: now + 800, prio: 1 });
  }

  /** Giải thích cách chơi lúc chờ. */
  howTo(now, delayMs) {
    return this.say('howTo', {}, { at: now + (delayMs || 9000), prio: 1 });
  }

  /** Cảm ơn dồn lại sau trận (quà tặng trong lúc đang đánh). */
  flushDeferred(now) {
    if (!this.deferred.length || this.inMatch()) return;
    const list = this.deferred.splice(0);
    list.sort((p, q) => q.total - p.total);
    for (const d of list.slice(0, 2)) {
      this.say(d.big ? 'giftBig' : 'giftThanks', d.vars, { at: now + 2500, prio: d.big ? 3 : 2, force: true });
    }
  }

  giftThanks(user, gift, now) {
    const total = (Number(gift.diamonds) || 0) * (Number(gift.count) || 1);
    const big = total >= ((this.cfg.voice && this.cfg.voice.bigGiftDiamonds) || 100);
    if (!big && this.recentThanks(now) >= 3) return null; // quá nhiều quà nhỏ cùng lúc: bỏ bớt
    const delay = (this.cfg.voice && this.cfg.voice.thanksDelayMs) || 2500;
    const vars = {
      ten: this.nm(user, 'một bạn ẩn danh'),
      qua: this.namer.sayText(gift.name, 'món quà'),
      so: gift.count || 1,
    };
    const live = this.thanksInMatch();
    if (this.inMatch() && this.level() < 2 && !live) {
      // đang trong trận: không nói, dồn lại cảm ơn sau trận
      if ((big || this.level() >= 1) && this.deferred.length < 6) this.deferred.push({ big, total, vars });
      return null;
    }
    if (!this.thanksGap(big, now, live)) return null;
    const cue = this.say(big ? 'giftBig' : 'giftThanks', vars, { at: now + delay, prio: big ? 3 : 2, force: live });
    if (cue) this.thanksLog.push(now);
    return cue;
  }

  /** Quà combo tăng số lượng: sửa lại câu cảm ơn nếu chưa tới lúc đọc. */
  updateGiftThanks(cue, count) {
    if (!cue || !cue.re || Date.now() >= cue.at) return;
    const vars = { ...cue.re.vars, so: count };
    const text = this.script.render(cue.re.key, vars, cue.re.n == null ? 0 : cue.re.n);
    if (text) {
      cue.text = text;
      cue.re.vars = vars;
    }
  }

  followThanks(user, now) {
    if (this.recentThanks(now) >= 3 || !this.thanksGap(false, now)) return;
    const cue = this.say('followThanks', { ten: this.nm(user, 'một bạn ẩn danh') }, { at: now + 1500 });
    if (cue) this.thanksLog.push(now);
  }

  /** Nhắc định kỳ. Luôn trả về câu để hiện lên màn hình; có đọc thành tiếng hay không tùy mức nói. */
  /** Người mới vào phòng (sự kiện "vào phòng" của TikTok / TikFinity, hoặc bình luận lần đầu): gom lại, đến giờ nhắc thì chào cả nhóm. */
  noteNewcomer(user) {
    if (!user || !user.id) return;
    if (!this.newcomers) this.newcomers = new Map();
    if (this.greetedBatch && this.greetedBatch.has(user.id)) return;
    this.newcomers.set(user.id, this.nm(user, 'bạn mới'));
    if (this.newcomers.size > 30) this.newcomers.delete(this.newcomers.keys().next().value);
  }

  remind(kind, now) {
    const pts = this.cfg.points || {};
    let key = kind === 'share' ? 'remindShare' : 'remindFollow';
    const vars = { diem: kind === 'share' ? pts.share : pts.follow };
    // có người mới vào từ lần nhắc trước: chào cả nhóm luôn trong câu nhắc
    if (this.newcomers && this.newcomers.size && !this.inMatch()) {
      const ids = Array.from(this.newcomers.keys()).slice(-6);
      const names = ids.map((id) => this.newcomers.get(id)).reverse();
      const k2 = kind === 'share' ? 'greetShare' : 'greetFollow';
      const it = this.script.item(k2);
      if (it && it.enabled) {
        key = k2;
        vars.ds = require('./thoai-them').nameList(names, 3);
        if (!this.greetedBatch) this.greetedBatch = new Set();
        for (const id of this.newcomers.keys()) this.greetedBatch.add(id);
        if (this.greetedBatch.size > 5000) this.greetedBatch.clear();
        this.newcomers.clear();
      }
    }
    const cue = this.say(key, vars, { at: now });
    if (cue) return cue;
    const text = this.script.render(key, vars);
    return text ? { text } : null;
  }

  extraTime(user, giay, now) {
    this.say('extraTime', { ten: this.nm(user, 'Bạn'), giay }, { at: now, prio: 1 });
  }

  // ----- xác nhận thả tim -----
  confirmAsk(users, giay, now) {
    const names = users.map((u) => this.nm(u, 'một bạn'));
    if (names.length >= 2) this.say('confirmAsk', { ten1: names[0], ten2: names[1], giay }, { at: now });
    else if (names.length === 1) this.say('confirmAskOne', { ten: names[0], giay }, { at: now });
  }

  confirmOk(user, now) {
    this.say('confirmOk', { ten: this.nm(user, 'Bạn') }, { at: now, prio: 1 });
  }

  confirmWarn(users, giay, now) {
    const names = users.map((u) => this.nm(u, 'bạn')).join(' và ');
    this.say('confirmWarn', { ten: names, giay }, { at: now, prio: 1 });
  }

  confirmFail(user, replacement, now) {
    if (replacement) this.say('confirmFail', { ten: this.nm(user, 'Bạn'), ten2: this.nm(replacement, 'một bạn khác') }, { at: now });
    else this.say('confirmFailNone', { ten: this.nm(user, 'Bạn') }, { at: now });
  }

  shareThanks(user, now) {
    if (this.recentThanks(now) >= 3 || !this.thanksGap(false, now)) return;
    const cue = this.say('shareThanks', { ten: this.nm(user, 'một bạn ẩn danh') }, { at: now + 1500 });
    if (cue) this.thanksLog.push(now);
  }
}

module.exports = { Commentator, spellSq, spellMove };
