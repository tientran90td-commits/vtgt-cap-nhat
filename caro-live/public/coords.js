/*
 * CÁCH GHI TỌA ĐỘ TRÊN BÀN CỜ (dùng chung cho viền bàn, chữ trong ô, bàn 3D).
 *  - kiểu CHỮ (mặc định): cột A..O, hàng cũng A..O (hàng dưới cùng = A). Mỗi ô là 2 chữ: cột rồi hàng, ví dụ "nn", "aa", "dd".
 *  - kiểu cũ: cột A..O, hàng số 1..15 (ví dụ "J9").
 * Server (src/game.js) dùng cùng quy ước để tin nhắn / MC đọc đúng ô đang hiện trên màn hình.
 */
let letters = true;

/** Trả về true nếu kiểu ghi vừa đổi (để vẽ lại bàn). */
export function setCoordLetters(on) {
  const v = on !== false;
  if (v === letters) return false;
  letters = v;
  return true;
}
export const coordLetters = () => letters;

/* SỐ Ô (server: src/cell-numbers.js): mỗi ô 1 số, đếm từ ô TRÊN-TRÁI trên màn hình, sang phải rồi xuống hàng. Bàn 15x15: 1..225. */
let numbers = false;
let nsize = 15;
/** Trả về true nếu vừa đổi (để vẽ lại chữ trong ô). */
export function setCellNumbers(on, size) {
  const v = on === true;
  const s = Number(size) >= 5 ? Number(size) : 15;
  if (v === numbers && s === nsize) return false;
  numbers = v;
  nsize = s;
  return true;
}
export const cellNumbersOn = () => numbers;

export const colText = (x) => String.fromCharCode(65 + x);
export const rowText = (y) => (letters ? String.fromCharCode(65 + y) : String(y + 1));
export const cellText = (x, y) => (numbers ? String((nsize - 1 - y) * nsize + x + 1) : letters ? String.fromCharCode(97 + x) + String.fromCharCode(97 + y) : String.fromCharCode(65 + x) + (y + 1));
