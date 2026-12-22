'use strict';
/**
 * Tính cách + tên MC RIÊNG cho từng nhân vật.
 *
 *   data/mc-ao-nhan-vat.json   { "nv:Noya": { "persona": "...", "mcName": "" }, "nv:Fenrys16": { ... } }
 *
 * Đổi nhân vật trong bảng điều khiển → MC ảo dùng luôn tính cách + tên của nhân vật đó
 * (vd Fenrys16 là Setsuna, Noya là Noya), không lẫn sang nhau.
 * Nhân vật chưa có tính cách riêng → dùng tính cách mặc định, tên = tên nhân vật.
 * File riêng (không nằm trong mc-ao.json) để bản game cũ đang chạy không ghi đè mất.
 */
const fs = require('fs');

class NhanVatRieng {
  constructor(file, log) {
    this.file = file;
    this.log = log || (() => {});
    this.map = {};
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (j && typeof j === 'object' && !Array.isArray(j)) this.map = j;
    } catch {
      /* chưa có file */
    }
  }

  has(model) {
    return !!(model && this.map[model]);
  }

  /** { persona, mcName } của nhân vật, hoặc null nếu chưa đặt riêng. */
  get(model) {
    const r = model && this.map[model];
    if (!r) return null;
    return { persona: typeof r.persona === 'string' ? r.persona : '', mcName: typeof r.mcName === 'string' ? r.mcName : '' };
  }

  /** Ghi tính cách / tên cho 1 nhân vật (chỉ các trường được truyền). */
  set(model, v) {
    if (!model || !v) return;
    const cur = { ...(this.map[model] || {}) };
    if (typeof v.persona === 'string') cur.persona = v.persona;
    if (typeof v.mcName === 'string') cur.mcName = v.mcName;
    this.map[model] = cur;
    this.save();
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.map, null, 1));
    } catch (e) {
      this.log('MC ảo: không lưu được tính cách riêng của nhân vật: ' + e.message);
    }
  }
}

module.exports = { NhanVatRieng };
