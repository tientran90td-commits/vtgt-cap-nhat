'use strict';
/*
 * HỎI THỂ LOẠI BÀI HÁT (module riêng của Order nhạc).
 * Trước khi nhận bài: hỏi AI Gemini (dùng chung khóa + địa chỉ API của MC ảo) bài này thuộc thể loại gì,
 * dựa trên tên bài, ca sĩ, tên video / kênh, thẻ + mô tả video và vài câu lời. Kết quả nhớ theo mã video (data/the-loai.json).
 * Chỉ ước lượng: AI có thể nhầm. Không hỏi được (chưa có khóa, hết lượt, mất mạng) thì game quay về lọc theo chữ như cũ.
 */
const fs = require('fs');
const path = require('path');

const LOAI = {
  nhac_tre: 'nhạc trẻ',
  ballad: 'ballad / nhạc buồn',
  pop: 'pop',
  rnb: 'R&B',
  indie: 'indie',
  acoustic: 'acoustic',
  rap: 'rap',
  hiphop_trap: 'hip hop / trap',
  remix_soi_dong: 'remix / EDM / sôi động',
  bolero_tru_tinh: 'bolero / trữ tình / nhạc vàng',
  dan_ca: 'dân ca / cải lương / nhạc cổ',
  thieu_nhi: 'thiếu nhi',
  nuoc_ngoai: 'nhạc nước ngoài',
  khong_ro: 'không rõ',
};

const HOI = `Bạn là chuyên gia âm nhạc Việt Nam, rành nhạc trẻ, rap Việt, bolero, nhạc thiếu nhi.
Người xem LIVE order 1 bài, đây là thông tin bài (tên video, kênh, thẻ, mô tả, vài câu lời nếu có).
Hãy xác định bài này THỰC SỰ là thể loại gì (dựa vào hiểu biết của bạn về bài + ca sĩ, không chỉ dựa vào chữ trong thẻ).
Trả lời DUY NHẤT 1 dòng JSON, không thêm chữ nào khác:
{"the_loai":"<1 trong: ${Object.keys(LOAI).join(', ')}>","rap":"<khong | mot_doan | chu_yeu>","chac":<0..1>,"ca_si":"<tên ca sĩ>","ly_do":"<tối đa 12 chữ>"}
Quy ước: "rap" = phần rap trong bài: khong (hát hoàn toàn), mot_doan (bài hát có 1 đoạn rap ngắn), chu_yeu (phần lớn là rap).
Nhạc trẻ buồn, ballad, pop, R&B, indie, acoustic, nhạc cưới trẻ đều KHÔNG phải bolero / trữ tình.
Bản remix / speed up / vinahouse của 1 bài ballad thì the_loai = remix_soi_dong.`;

class HoiTheLoai {
  constructor(dataDir, log = () => {}) {
    this.log = log;
    this.file = path.join(dataDir, 'the-loai.json');
    this.nho = {};
    try {
      this.nho = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {};
    } catch (e) {
      /* chưa có */
    }
  }

  luu() {
    try {
      const k = Object.keys(this.nho);
      if (k.length > 600) for (const x of k.slice(0, k.length - 600)) delete this.nho[x];
      fs.writeFileSync(this.file, JSON.stringify(this.nho));
    } catch (e) {
      /* bỏ qua */
    }
  }

  /**
   * ai: bộ gọi Gemini của MC ảo ({ ready(), chat() }), opt: { model, baseUrl }.
   * item: bài order. Trả về { loai, ten, rap, chac, ca_si, ly_do } hoặc null (không hỏi được).
   */
  async hoi(ai, opt, item, loiMau = '') {
    const vid = item.video && item.video.id;
    const key = vid || 'bai:' + String(item.song || '').toLowerCase();
    if (this.nho[key]) return this.nho[key];
    if (!ai || !ai.ready || !ai.ready()) return null;
    const v = item.video || {};
    const tt = [
      `Câu order: ${item.song}`,
      v.title ? `Tên video YouTube: ${v.title}` : '',
      v.kenh ? `Kênh: ${v.kenh}` : '',
      item.vinfo && item.vinfo.text ? `Thẻ + mô tả video:\n${String(item.vinfo.text).slice(0, 900)}` : '',
      loiMau ? `Vài câu lời:\n${loiMau.slice(0, 500)}` : '',
    ].filter(Boolean).join('\n');
    let out = '';
    try {
      out = await ai.chat([{ role: 'system', content: HOI }, { role: 'user', content: tt }], { model: opt.model, baseUrl: opt.baseUrl, maxTokens: 160, temperature: 0.1, timeoutMs: 20000 });
    } catch (e) {
      this.log('Order nhạc: hỏi thể loại lỗi: ' + (e.message || e));
      return null;
    }
    const m = /\{[\s\S]*\}/.exec(String(out || ''));
    if (!m) return null;
    let j;
    try {
      j = JSON.parse(m[0]);
    } catch (e) {
      return null;
    }
    const loai = LOAI[j.the_loai] ? j.the_loai : 'khong_ro';
    const kq = {
      loai,
      ten: LOAI[loai],
      rap: ['khong', 'mot_doan', 'chu_yeu'].includes(j.rap) ? j.rap : 'khong',
      chac: Math.max(0, Math.min(1, Number(j.chac) || 0)),
      ca_si: String(j.ca_si || '').slice(0, 60),
      ly_do: String(j.ly_do || '').slice(0, 80),
      at: Date.now(),
    };
    this.nho[key] = kq;
    this.luu();
    return kq;
  }
}

/**
 * Bài có bị chặn vì thể loại không. Trả về lý do (chuỗi) hoặc '' nếu được mở.
 * s: cài đặt Order nhạc (viOnly, nheOnly). Người có tặng quà order: không xét thể loại (chỉ chặn 18+ ở chỗ khác).
 */
function chanTheoLoai(tl, s) {
  if (!tl || tl.loai === 'khong_ro' || tl.chac < 0.5) return '';
  if (tl.loai === 'rap' || tl.loai === 'hiphop_trap' || tl.rap === 'chu_yeu') return 'thể loại: rap';
  if (tl.loai === 'bolero_tru_tinh' || tl.loai === 'dan_ca') return 'thể loại: ' + tl.ten;
  if (tl.loai === 'thieu_nhi') return 'thể loại: nhạc thiếu nhi';
  if (tl.loai === 'remix_soi_dong' && s.nheOnly !== false) return 'thể loại: ' + tl.ten;
  if (tl.loai === 'nuoc_ngoai' && s.viOnly !== false) return 'nhạc nước ngoài';
  return '';
}

/** AI chắc chắn bài thuộc dòng được mở (nhạc trẻ, ballad, pop...) -> bỏ qua chặn nhầm do chữ trong thẻ / mô tả video. */
function loaiDuocMo(tl) {
  return !!tl && tl.chac >= 0.6 && ['nhac_tre', 'ballad', 'pop', 'rnb', 'indie', 'acoustic'].includes(tl.loai) && tl.rap !== 'chu_yeu';
}

module.exports = { HoiTheLoai, chanTheoLoai, loaiDuocMo, LOAI };
