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

// ----- THỂ LOẠI / CA SĨ KHÔNG MỞ (chủ phòng tự sửa danh sách trong bảng điều khiển) -----
const CHAN_MAC_DINH = [
  'rap', 'trap', 'hip hop', 'hiphop', 'drill', 'diss', 'rapper', 'phonk', 'beef',
  // dòng nhạc xưa / dân gian (nhạc đám cưới trẻ như "Đúng người đúng thời điểm", "Cưới đi" vẫn mở)
  'trữ tình', 'nhạc trữ tình', 'bolero', 'nhạc vàng', 'nhạc sến', 'nhạc xưa', 'nhạc quê', 'dân ca', 'quan họ',
  'cải lương', 'ca cổ', 'vọng cổ', 'tân cổ', 'chèo', 'đờn ca tài tử', 'nhạc tiền chiến',
].join(', ');

function bo(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Chữ thường, giữ dấu, chỉ còn chữ + số. */
function giuDau(t) {
  return String(t || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Tìm chữ bị chặn trong tên bài / tên video (phải đứng thành từ riêng, không phân biệt hoa thường). Trả về chữ đó hoặc ''.
 *  - Chữ chặn KHÔNG dấu (vd "trap", "rap"): so đúng chữ không dấu -> "Trập trùng", "rắp" không bị bắt nhầm.
 *  - Chữ chặn CÓ dấu (vd "Đen Vâu"): người xem gõ có dấu hay không dấu ("den vau") đều bắt được.
 */
function chuBiChan(text, list) {
  const coDau = ' ' + giuDau(text) + ' ';
  const khongDau = ' ' + bo(text) + ' ';
  for (const raw of String(list || '').split(/[,\n;]+/)) {
    const w = giuDau(raw);
    if (!w) continue;
    const hasMark = bo(raw) !== w;
    if (hasMark ? khongDau.includes(' ' + bo(raw) + ' ') : coDau.includes(' ' + w + ' ')) return raw.trim();
  }
  return '';
}

// ----- CHỈ MỞ NHẠC VIỆT -----
const DAU_VIET = /[ăâđêôơưạảãáàẹẻẽéèịỉĩíìọỏõóòụủũúùỵỷỹýỳấầẩẫậắằẳẵặếềểễệốồổỗộớờởỡợứừửữự]/giu;
const SUB_NGOAI = /\b(vietsub|engsub|kara\s*vietsub|lyrics?\s*\+\s*vietsub|phiên âm|pinyin|romanized|thai\s*sub)\b/iu;

/** Tỉ lệ chữ có dấu tiếng Việt trong 1 đoạn chữ (0..1). */
function tiLeViet(t) {
  const letters = (String(t || '').match(/\p{L}/gu) || []).length;
  if (!letters) return 0;
  return (String(t).match(DAU_VIET) || []).length / letters;
}

/**
 * Có phải nhạc Việt không. title = tên video YouTube, lyrics = lời trong KHO LỜI (không tính phụ đề video, vì bài nước ngoài
 * hay có phụ đề dịch tiếng Việt). Lời có trong kho: xét lời (>= 8% chữ có dấu). Không có lời: xét tên video có dấu tiếng Việt
 * và không phải bản "Vietsub" (bài nước ngoài dịch lời).
 */
function laNhacViet({ title = '', song = '', lyrics = '' }) {
  if (SUB_NGOAI.test(title)) return false;
  if (String(lyrics).replace(/\s/g, '').length > 40) return tiLeViet(lyrics) >= 0.08;
  return tiLeViet(title) > 0 || tiLeViet(song) > 0.05;
}

// ----- KHÔNG MỞ BÀI QUÁ SÔI ĐỘNG, HÒ HÉT (nhạc bình thường: ballad, pop, acoustic, lofi... vẫn mở) -----
const NHAC_MANH = [
  'remix', 'tiktok remix', 'vinahouse', 'vina house', 'nonstop', 'non stop', 'mixset', 'dj', 'edm', 'bay phòng', 'quẩy',
  'bass boost', 'cực mạnh', 'căng cực', 'cực căng', 'dubstep', 'hardstyle', 'hardcore', 'techno', 'trance',
  'metal', 'metalcore', 'screamo', 'death metal',
].join(', ');

module.exports = { cham, chuBiChan, CHAN_MAC_DINH, laNhacViet, NHAC_MANH };
