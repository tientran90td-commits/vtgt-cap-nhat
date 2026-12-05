'use strict';
/*
 * SỐ Ô CỜ VUA: 64 ô được đánh số 1..64, đếm từ ô TRÊN-TRÁI nhìn trên màn hình (a8 = 1) sang phải rồi xuống hàng
 * (h8 = 8, a7 = 9, ..., e4 = 37, e2 = 53, h1 = 64). Quân trắng luôn ở dưới.
 * Đi quân bằng 2 số: ô xuất phát rồi ô đến, vd "53 37" = e2 -> e4. Gõ 2 lần cũng được ("53" rồi "37"),
 * hoặc chỉ gõ ô đến ("37") khi chỉ có 1 quân đi tới đó. Vẫn gõ kiểu cũ (e4, Nf3, mã f3) bình thường.
 * Công tắc "squareNumbers" ở bảng điều khiển; tắt thì file này không làm gì. Phần vẽ số trên bàn: public/board.js.
 */

let on = false;
const FILES = 'abcdefgh';

function setSquareNumbers(v) {
  on = !!v;
}
function getSquareNumbers() {
  return on;
}
/** Số (1..64) -> tên ô ("e4"). */
function squareOfNumber(n) {
  if (!(n >= 1 && n <= 64)) return null;
  return FILES[(n - 1) % 8] + (8 - Math.floor((n - 1) / 8));
}
/** Tên ô ("e4") -> số 1..64. */
function numberOfSquare(sq) {
  const f = FILES.indexOf(sq[0]);
  const r = parseInt(sq[1], 10);
  if (f < 0 || !(r >= 1 && r <= 8)) return 0;
  return (8 - r) * 8 + f + 1;
}
/** Tên ô để HIỆN / ĐỌC: đang dùng số ô -> "53", không -> "e2". */
function label(sq) {
  return on && sq ? String(numberOfSquare(sq)) : sq;
}
/** Đuôi " (ô 53)" gắn vào tin nhắn khi đang dùng số ô; không dùng thì rỗng. */
function tag(sq) {
  return on && sq ? ` (ô ${numberOfSquare(sq)})` : '';
}

/**
 * Cả bình luận chỉ gồm 1 hoặc 2 số 1..64 (có thể kèm @, "đi", "ô", "-", ">", "ạ/nhé"): đổi thành tên ô.
 * "53 37" -> "e2 e4", "@@37" -> "e4", "đi 53-37 nhé" -> "e2 e4". Không phải dạng đó thì trả nguyên văn.
 */
function convert(text) {
  if (!on) return text;
  const t = String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/@+/g, ' ');
  const m = t.match(/^[^a-z0-9]*(?:(?:di|danh|chon|o|so|den|toi|move|play)\s*#?\s*)?#?\s*(\d{1,2})(?:\s*(?:[-.,:>/]|den|toi|->)?\s*#?\s*(\d{1,2}))?(?:\s+(?:a|nha|nhe|nhen|di|ne|nao|ak|ah|oi))?[^a-z0-9]*$/);
  if (!m) return text;
  const a = squareOfNumber(parseInt(m[1], 10));
  if (!a) return text;
  if (m[2] === undefined) return a;
  const b = squareOfNumber(parseInt(m[2], 10));
  return b ? a + ' ' + b : text;
}

module.exports = { setSquareNumbers, getSquareNumbers, squareOfNumber, numberOfSquare, label, tag, convert };
