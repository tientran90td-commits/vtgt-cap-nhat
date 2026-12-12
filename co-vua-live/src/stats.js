'use strict';
/*
 * THÀNH TÍCH: số ván thắng của từng người, lưu vào data/thanh-tich.json
 * (tắt game bật lại vẫn còn). Xóa file đó nếu muốn làm lại từ đầu.
 */
const fs = require('fs');
const path = require('path');

const ELO_START = 1200; // điểm Elo ban đầu của mọi người
const ELO_NEW_GAMES = 5; // số ván đầu biến động mạnh (±100)

class Stats {
  constructor(file) {
    this.file = file;
    this.data = {};
    this.rev = 0; // tăng mỗi khi dữ liệu đổi (để nơi khác biết cần tính lại bảng rank)
    this.timer = null;
    this.load();
    process.on('exit', () => this.saveNow());
  }

  load() {
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {};
    } catch (e) {
      this.data = {};
    }
  }

  entry(user) {
    if (!this.data[user.id]) this.data[user.id] = { name: user.name, wins: 0, games: 0 };
    this.data[user.id].name = user.name || this.data[user.id].name;
    if (user.avatar) this.data[user.id].avatar = user.avatar; // nhớ ảnh đại diện để bảng rank còn hiện khi người đó đã thoát
    return this.data[user.id];
  }

  recordGame(user) {
    const e = this.entry(user);
    if (e.done == null) e.done = Math.max(e.wins || 0, e.games || 0); // số ván đã có kết quả (ván này chưa tính tới khi xong)
    e.games += 1;
    this.rev++;
    this.save();
  }

  recordWin(user) {
    const e = this.entry(user);
    this.finished(e);
    e.wins += 1;
    e.streak = (e.streak || 0) + 1; // chuỗi thắng hiện tại (thắng liên tiếp các ván mình đánh)
    e.best = Math.max(e.best || 0, e.streak); // kỷ lục chuỗi thắng
    this.rev++;
    this.save();
  }

  /** Đếm 1 ván ĐÃ KẾT THÚC (games đếm từ lúc tung xu, còn đây chỉ đếm ván có kết quả -> tỷ lệ thắng đúng cả khi đang đánh). */
  finished(e) {
    if (e.done == null) e.done = Math.max(e.wins || 0, (e.games || 0) - 1); // dữ liệu cũ: ước theo số ván đã vào trừ ván đang đánh
    e.done += 1;
  }

  /** Thua hoặc hòa: đếm ván, mất chuỗi thắng. */
  breakStreak(user) {
    const e = this.entry(user);
    this.finished(e);
    e.streak = 0;
    this.rev++;
    this.save();
  }

  /**
   * ĐIỂM ELO (như cờ vua quốc tế): ai cũng bắt đầu 1200. Sau mỗi ván: điểm mới = điểm cũ + K x (kết quả - kết quả dự đoán),
   * kết quả 1 = thắng, 0.5 = hòa, 0 = thua; dự đoán = 1 / (1 + 10^((Elo đối thủ - Elo mình) / 400)).
   * Hệ số K theo số ván ĐÃ ĐÁNH XONG của từng người (mỗi người dùng K của mình):
   *   5 ván đầu K = 200 (gặp người ngang sức: thắng/thua ±100) -> người mới mau về đúng thực lực;
   *   ván 6-15 K = 40 (±20); sau đó K = 24 (±12).
   * scoreA = kết quả của người a. Trả về { a: [Elo cũ, Elo mới], b: [...] }.
   */
  updateElo(a, b, scoreA) {
    const ea = this.entry(a);
    const eb = this.entry(b);
    const ra = ea.elo != null ? ea.elo : ELO_START;
    const rb = eb.elo != null ? eb.elo : ELO_START;
    const expA = 1 / (1 + Math.pow(10, (rb - ra) / 400));
    const k = (e) => ((e.done || 0) <= ELO_NEW_GAMES ? 200 : (e.done || 0) <= 15 ? 40 : 24);
    const na = Math.max(100, Math.round(ra + k(ea) * (scoreA - expA)));
    const nb = Math.max(100, Math.round(rb + k(eb) * (1 - scoreA - (1 - expA))));
    ea.elo = na;
    eb.elo = nb;
    this.rev++;
    this.save();
    return { a: [ra, na], b: [rb, nb] };
  }

  eloOf(id) {
    const e = this.data[id];
    return e && e.elo != null ? e.elo : ELO_START;
  }

  /** Thành tích để hiện: { w: số ván thắng, g: số ván đã đánh xong, streak: chuỗi hiện tại, best: kỷ lục, elo: điểm Elo }. */
  record(id) {
    const e = this.data[id];
    if (!e || !e.games) return null;
    const g = Math.max(e.done != null ? e.done : e.games, e.wins || 0);
    const elo = e.elo != null ? e.elo : ELO_START;
    if (!g) return { w: 0, g: 0, streak: 0, best: 0, elo };
    return { w: e.wins || 0, g, streak: e.streak || 0, best: e.best || 0, elo };
  }

  winsOf(id) {
    return (this.data[id] && this.data[id].wins) || 0;
  }

  /** Điểm đạo hạnh (quyết định rank). Dữ liệu cũ chưa có thì lấy bằng số ván thắng. */
  rpOf(id) {
    const e = this.data[id];
    if (!e) return 0;
    return e.rp != null ? e.rp : e.wins || 0;
  }

  setRp(user, v) {
    this.entry(user).rp = Math.max(0, Math.floor(v));
    this.rev++;
    this.save();
  }

  /** Người đã từng thắng ít nhất 1 ván, xếp theo điểm đạo hạnh (rank cao nhất) trở xuống. */
  ranked(n = 5) {
    return Object.entries(this.data)
      .filter(([, e]) => e.wins > 0)
      .map(([id, e]) => ({ id, name: e.name, avatar: e.avatar || '', wins: e.wins, rp: e.rp != null ? e.rp : e.wins, games: e.games, rec: this.record(id) }))
      .sort((a, b) => b.rp - a.rp || b.wins - a.wins || a.games - b.games)
      .slice(0, n)
      .map(({ games, ...rest }) => rest);
  }

  top(n = 5) {
    return Object.values(this.data)
      .filter((e) => e.wins > 0)
      .sort((a, b) => b.wins - a.wins || a.games - b.games)
      .slice(0, n)
      .map((e) => ({ name: e.name, wins: e.wins }));
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.saveNow();
    }, 2000);
  }

  saveNow() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (e) {
      /* không sao */
    }
  }
}

module.exports = { Stats };
