'use strict';
/*
 * SỐ Ô: mỗi ô trên bàn có một SỐ cố định, đếm từ ô trên-trái sang phải, hết hàng thì xuống hàng dưới (bàn 15x15: 1..225).
 * Người xem chỉ cần gõ số đó (vd "37") là đi quân, khỏi gõ tọa độ. Vẫn gõ tọa độ kiểu cũ (nn, j9) được như thường.
 * Công tắc "cellNumbers" ở bảng điều khiển. Tắt thì file này không làm gì cả.
 * Số 1 = ô TRÊN-TRÁI NHÌN TRÊN MÀN HÌNH (hàng y = size-1 trong game, vì hàng 0 nằm dưới cùng); public/coords.js tính y hệt.
 */

let on = false;
let size = 15;

function setCellNumbers(enabled, boardSize) {
  on = !!enabled;
  if (Number(boardSize) >= 5) size = Number(boardSize);
}
function getCellNumbers() {
  return on;
}
/** Số của ô (x = cột, y = hàng, tính từ 0). */
function cellNumberOf(x, y) {
  return (size - 1 - y) * size + x + 1;
}

const VERBS = '(?:danh|di|dat|chon|vao|den|go|move|play|nuoc|o|so)';

/**
 * Cả bình luận chỉ là MỘT số (có thể kèm biểu tượng, "đi", "ô", "#", "ạ/nha/nhé"): "37", "#37", "ô 37", "đi 37 nhé".
 * Trả { ok:true, x, y, loose:true } hoặc null. Số ngoài 1..size*size thì không phải nước đi (người xem gõ số lung tung: 888, 0...).
 * loose:true -> người chơi gõ số mà chưa tới lượt / ô đã có quân thì BỎ QUA im lặng, không báo lỗi (như bên letter-coords.js).
 */
function parseCellNumber(raw) {
  if (!on) return null;
  const { cleanText, stripDiacritics } = require('./commands'); // nạp lúc gọi để tránh vòng lặp require
  const t = stripDiacritics(cleanText(String(raw == null ? '' : raw).replace(/@+\s*(?=\d)/g, ' '), false));
  const m = t.match(new RegExp('^[^a-z0-9]*(?:' + VERBS + '\\s*#?\\s*)?#?\\s*(\\d{1,3})(?:\\s+(?:a|nha|nhe|nhen|di|ne|nao|ak|ah|oi))?[^a-z0-9]*$'));
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (n < 1 || n > size * size) return null;
  return { ok: true, x: (n - 1) % size, y: size - 1 - Math.floor((n - 1) / size), loose: true };
}

module.exports = { setCellNumbers, getCellNumbers, cellNumberOf, parseCellNumber };
