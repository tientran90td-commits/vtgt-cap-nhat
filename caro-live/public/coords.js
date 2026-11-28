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
export const colText = (x) => String.fromCharCode(65 + x);
export const rowText = (y) => (letters ? String.fromCharCode(65 + y) : String(y + 1));
export const cellText = (x, y) => (letters ? String.fromCharCode(97 + x) + String.fromCharCode(97 + y) : String.fromCharCode(65 + x) + (y + 1));
