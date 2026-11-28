'use strict';
/*
 * ĐỌC NƯỚC ĐI KIỂU 2 CHỮ: cột rồi hàng đều là chữ A..O, ví dụ "nn", "aa", "dd", "n n", "đánh nn".
 * Gõ nhầm dấu vẫn nhận: "ââ", "ăa", "đd", "á a" đều tính là "aa" (bỏ dấu tiếng Việt trước khi đọc).
 * Chỉ nhận khi CẢ BÌNH LUẬN là 2 chữ (có thể kèm biểu tượng, chữ "ạ / nha / nhé", động từ "đánh / đi" phía trước)
 * để câu nói thường không bị đọc nhầm thành nước đi. Kết quả có cờ loose:true: người chơi gõ chữ thường
 * ("hh", "ok") mà ô đó đã có quân / chưa tới lượt thì bị BỎ QUA, không báo lỗi (xem match.js).
 */

const VERBS = '(?:danh|di|dat|chon|vao|den|go|move|play|nuoc)';
const TAILS = '(?:a|nha|nhe|nhen|nhaa|di|ne|nao|ak|ah|oi)';

function parseLetterPair(raw, size = 15) {
  const { cleanText, stripDiacritics } = require('./commands'); // nạp lúc gọi để tránh vòng lặp require
  // "@nn": dấu @ thêm vào trước tọa độ (để bình luận không bị TikTok ẩn) -> vẫn nhận; còn @tên dài thì bị bỏ như thường
  const t = stripDiacritics(cleanText(String(raw == null ? '' : raw).replace(/@+\s*(?=[^\s@]{1,3}(?:\s|$))/g, ' '), false));
  if (!t) return null;
  const letters = 'abcdefghijklmnopqrstuvwxyz'.slice(0, size);
  const L = `[${letters}]`;
  // [chữ cái / ký tự lạ] (động từ) cột [phân cách] hàng (đuôi) [ký tự lạ]
  const re = new RegExp(`^[^a-z0-9]*(?:${VERBS}\\s+)?(${L})\\s*[-.,:/_*]?\\s*(${L})(?:\\s+${TAILS})?[^a-z0-9]*$`);
  const m = t.match(re);
  if (!m) return null;
  const x = letters.indexOf(m[1]);
  const y = letters.indexOf(m[2]);
  if (x < 0 || y < 0) return null;
  return { ok: true, x, y, loose: true };
}

module.exports = { parseLetterPair };
