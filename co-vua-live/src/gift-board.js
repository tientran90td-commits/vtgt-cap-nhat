'use strict';
/*
 * BẢNG QUÀ (module riêng):
 *  - TOP TẶNG QUÀ: tổng kim cương từng người đã tặng, nhớ mãi (lưu data/top-qua.json), hiện top N.
 *  - QUÀ VÁN NÀY: ai tặng quà trong ván đang đánh (tính từ lúc tung đồng xu tới hết ván), ván mới thì làm lại.
 * Điểm chọn người của quà tặng trong ván được "gửi lại" (interaction.js: bank) và cộng vào lúc cày điểm sau trận.
 */
const fs = require('fs');
const path = require('path');

class GiftBoard {
  constructor(file) {
    this.file = file;
    this.all = new Map(); // id -> { id, name, avatar, diamonds }
    this.round = new Map(); // id -> { id, name, avatar, diamonds, at }
    this.roundOn = false; // đang trong 1 ván (đồng xu -> hết ván)
    this.rev = 0;
    this.saveTimer = null;
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const e of d.list || []) if (e && e.id) this.all.set(e.id, { id: e.id, name: e.name || '?', avatar: e.avatar || '', diamonds: Number(e.diamonds) || 0 });
    } catch (e) {
      /* chưa có file */
    }
  }

  /** Có người tặng quà: diamonds = tổng kim cương lần tặng này. */
  add(user, diamonds) {
    const d = Math.max(0, Math.round(Number(diamonds) || 0));
    if (!user || !user.id || !d) return;
    const info = { name: user.name || user.uniqueId || 'Ẩn danh', avatar: user.avatar || '' };
    if (!String(user.id).startsWith('demo:')) {
      const a = this.all.get(user.id) || { id: user.id, diamonds: 0 };
      a.name = info.name;
      a.avatar = info.avatar || a.avatar || '';
      a.diamonds += d;
      this.all.set(user.id, a);
      this.saveSoon();
    }
    if (this.roundOn) {
      const r = this.round.get(user.id) || { id: user.id, diamonds: 0, at: Date.now() };
      r.name = info.name;
      r.avatar = info.avatar || r.avatar || '';
      r.diamonds += d;
      this.round.set(user.id, r);
    }
    this.rev++;
  }

  /** Bắt đầu ván mới (tung đồng xu): làm trống bảng "quà ván này". */
  startRound() {
    this.round.clear();
    this.roundOn = true;
    this.rev++;
  }

  /** Hết ván: thôi ghi bảng ván (vẫn hiện tới ván sau). */
  endRound() {
    this.roundOn = false;
  }

  /** Xóa người chơi thử (khán giả ảo). */
  purge(prefix) {
    for (const id of [...this.round.keys()]) if (id.startsWith(prefix)) this.round.delete(id);
    this.rev++;
  }

  reset() {
    this.all.clear();
    this.round.clear();
    this.rev++;
    this.saveSoon();
  }

  view(nTop, nRound) {
    if (this._v && this._v.rev === this.rev && this._v.n === nTop + ':' + nRound) return this._v.data;
    const sort = (a, b) => b.diamonds - a.diamonds;
    const pick = (e) => ({ id: e.id, name: e.name, avatar: e.avatar, diamonds: e.diamonds });
    const data = {
      top: [...this.all.values()].sort(sort).slice(0, nTop).map(pick),
      round: [...this.round.values()].sort((a, b) => sort(a, b) || a.at - b.at).slice(0, nRound).map(pick),
      roundOn: this.roundOn,
    };
    this._v = { rev: this.rev, n: nTop + ':' + nRound, data };
    return data;
  }

  saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 2000);
    if (this.saveTimer.unref) this.saveTimer.unref();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const list = [...this.all.values()].sort((a, b) => b.diamonds - a.diamonds).slice(0, 500);
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ list }));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) {
      /* bỏ qua, lần sau lưu lại */
    }
  }
}

module.exports = { GiftBoard };
