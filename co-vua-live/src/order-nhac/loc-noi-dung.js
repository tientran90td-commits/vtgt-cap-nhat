'use strict';
/*
 * LỌC BÀI 18+ (module riêng của Order nhạc).
 * Chấm mức độ "nặng" của bài theo tên bài, tên video và lời bài (nếu tìm được):
 *   'ok'    : bình thường
 *   'nhe'   : hơi hơi (vài từ chửi thề nhẹ, gợi ý nhẹ)  -> chỉ nhận khi người order có tặng quà order nhạc
 *   'nang'  : nặng (nhiều từ thô tục / tình dục, video ghi 18+ / explicit) -> không mở, nhắc chọn bài khác
 * Danh sách từ chỉ là ước lượng, có thể sót hoặc bắt nhầm: chủ phòng luôn bỏ / mở lại được bằng tay trong bảng điều khiển.
 */

const L = '\\p{L}';
const word = (list) => new RegExp(`(?<![${L}\\d])(${list.join('|')})(?![${L}\\d])`, 'giu');

// từ nặng: thô tục mạnh, tình dục rõ ràng, miệt thị
const HEAVY = word([
  'địt', 'đụ', 'lồn', 'cặc', 'buồi', 'đĩ', 'dâm', 'làm tình', 'chịch', 'xoạc', 'nứng', 'bú cu', 'bú liếm',
  'fuck\\w*', 'motherfuck\\w*', 'pussy', 'dick', 'cock', 'cum', 'porn\\w*', 'sex', 'sexy', 'nude', 'naked', 'horny',
  'nigga\\w*', 'nigger\\w*', 'whore', 'slut\\w*', 'blowjob', 'xxx',
]);
// từ nhẹ: chửi thề nhẹ, nói tục nhẹ
const MILD = word([
  'đéo', 'đm', 'đmm', 'dm', 'vcl', 'vkl', 'vl', 'vãi', 'vãi l\\w*', 'cc', 'clgt', 'đcm', 'dcm', 'cứt', 'mẹ mày', 'bố mày', 'chó má',
  'shit\\w*', 'bitch\\w*', 'damn', 'ass', 'asshole', 'bastard', 'hoe', 'hell',
]);
// tên video / tên bài ghi thẳng là bản 18+
const TAG_18 = /(18\s*\+|\bnsfw\b|\bexplicit\b|\buncensored\b|\bkhông che\b)/iu;

function count(re, text) {
  const m = String(text || '').match(re);
  return m ? m.length : 0;
}

/** Chấm 1 bài. lyrics = toàn bộ lời (chuỗi), title = tên video, song = câu order. */
function cham({ song = '', title = '', lyrics = '' }) {
  const head = `${song} ${title}`;
  if (TAG_18.test(head) || count(HEAVY, head) > 0) return { muc: 'nang', ly_do: 'tên bài / video ghi 18+ hoặc có từ thô tục' };
  const h = count(HEAVY, lyrics);
  const m = count(MILD, lyrics);
  if (h >= 3) return { muc: 'nang', ly_do: `lời có ${h} từ thô tục / tình dục` };
  if (h > 0 || m >= 1) return { muc: 'nhe', ly_do: `lời có ${h + m} từ không hay` };
  return { muc: 'ok', ly_do: '' };
}

module.exports = { cham };
