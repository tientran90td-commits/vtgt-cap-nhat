'use strict';
/*
 * CƠ CHẾ GAME CHO MC ẢO (module riêng): dựng tóm tắt luật chơi ĐÚNG với cài đặt hiện tại của game
 * (cày điểm hay đua tương tác, bao nhiêu giây, điểm mỗi hành động, thắng có đánh tiếp không, lệnh !diem, !them...)
 * + tình hình ngay lúc này (đang đánh / đang cày điểm / đang chờ...). Chỉ gửi cho AI khi người xem hỏi kiểu
 * "làm sao để vào chơi", "lên bàn kiểu gì", "đi quân sao", "điểm tính thế nào" (đỡ tốn token).
 */

const bare = (t) =>
  String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9 !]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Người xem đang hỏi về cách chơi / cách vào chơi / điểm / lệnh? */
function asksRules(text) {
  const b = bare(text);
  return /(vao choi|len choi|len ban|vao ban|duoc choi|duoc danh|vao danh|choi (sao|kieu|the nao|nhu nao|ntn|duoc khong|voi)|danh (sao|kieu|the nao|nhu nao|ntn)|cach (choi|danh|vao|len|di)|lam (sao|the nao|nhu nao|ntn|gi)|di quan|di (sao|kieu|the nao|ntn)|tham gia|dang ky|xep hang|bang diem|tinh diem|diem tinh|diem (sao|the nao|ntn)|cay diem|bao gio (den|toi) luot|khi nao (duoc|den|toi)|luot (minh|em|toi)|!diem|!them|them gio|dau hang)/.test(b);
}

/** Tóm tắt luật theo cài đặt (cfg của game) + tình hình lúc này (match). */
function gameRules(cfg = {}, match = null) {
  const p = Object.assign({ comment: 1, like: 1, share: 60, follow: 100, giftBase: 150 }, cfg.points || {});
  const farm = !!cfg.farmOn;
  const farmSec = Number(cfg.farmSeconds) || 60;
  const lobbySec = Number(cfg.lobbySeconds) || 60;
  const L = [];
  L.push('LUẬT GAME CỜ VUA LIVE (đúng với game này, trả lời theo đây, nói ngắn gọn dễ hiểu):');
  if (farm) {
    L.push(
      `- Cách lên bàn: mỗi khi hết ván có ${farmSec} giây CÀY ĐIỂM. Trong lúc đó bình luận, thả tim, chia sẻ, follow, tặng quà để cộng điểm; ` +
        'ai đứng TOP điểm thì được lên bàn đánh ván kế tiếp. Ngoài lúc cày điểm thì tương tác không được cộng điểm.'
    );
  } else {
    L.push(`- Cách lên bàn: mỗi vòng có khoảng ${lobbySec} giây đua tương tác (bình luận, thả tim, chia sẻ, tặng quà); 2 người nhiều điểm nhất được lên bàn.`);
  }
  L.push(`- Điểm: mỗi bình luận +${p.comment}, mỗi tim +${p.like}, chia sẻ +${p.share}, follow +${p.follow}${cfg.giftPoints === false ? '' : ', tặng quà được cộng nhiều điểm (quà càng to càng nhiều)'}.`);
  if (Number(cfg.confirmSeconds) > 0) L.push(`- Được chọn rồi thì phải THẢ TIM để xác nhận vào chơi trong ${Number(cfg.confirmSeconds)} giây, không thì nhường suất cho người sau.`);
  L.push('- Rồi tung đồng xu chọn ai cầm quân trắng (đi trước).');
  if (cfg.winnerStays) L.push('- Người thắng được ở lại bàn đánh tiếp (giữ chuỗi thắng), người thua nhường chỗ.');
  L.push('- Đi quân: tới lượt mình thì bình luận 2 số: số ô có quân rồi số ô muốn đến (số ghi ở góc mỗi ô), vd "53 37". Cũng gõ được kiểu "e2 e4". Chiếu hết vua đối thủ là thắng.');
  L.push('- Lệnh: gõ "!diem" xem hạng và điểm của mình; người đang chơi gõ "!them" xin thêm giờ; gõ "đầu hàng" để chịu thua.');
  if (match) {
    const ph = match.phase;
    const now = {
      lobby: farm ? 'Đang chờ / đang cày điểm: tương tác ngay để lên TOP điểm.' : 'Đang đua tương tác chọn người chơi: tương tác ngay!',
      confirm: 'Đang chờ 2 người được chọn thả tim xác nhận.',
      coin: 'Đang tung đồng xu chọn bên.',
      playing: farm ? 'Đang có ván đấu: đợi hết ván rồi cày điểm (bình luận, thả tim, chia sẻ) để lên TOP là được chơi ván sau.' : 'Đang có ván đấu: đợi hết ván rồi tương tác để được chọn ván sau.',
      finished: farm ? 'Ván vừa xong: sắp bắt đầu cày điểm, chuẩn bị thả tim, bình luận!' : 'Ván vừa xong: sắp chọn người chơi mới.',
    }[ph];
    if (now) L.push('- Lúc này: ' + now);
  }
  return L.join('\n');
}

/** Câu trả lời mẫu khi chưa có AI. */
function quickAnswer(cfg = {}, name = 'bạn') {
  return cfg.farmOn
    ? `${name} ơi, hết ván có ${Number(cfg.farmSeconds) || 60} giây cày điểm, bình luận, thả tim, chia sẻ lên TOP điểm là được lên bàn chơi nha!`
    : `${name} ơi, bình luận, thả tim, tặng quà thật nhiều để lên TOP tương tác là được chọn lên bàn nha!`;
}

module.exports = { asksRules, gameRules, quickAnswer };
