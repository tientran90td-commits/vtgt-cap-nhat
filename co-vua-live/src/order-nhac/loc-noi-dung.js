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

// ----- LUÔN KHÔNG MỞ (không phụ thuộc danh sách chặn chủ phòng tự sửa; người có tặng quà order vẫn được mở) -----
// dòng nhạc xưa / dân gian (nhạc đám cưới trẻ như "Đúng người đúng thời điểm", "Cưới đi" vẫn mở)
const NHAC_XUA = [
  'trữ tình', 'nhạc trữ tình', 'bolero', 'nhạc vàng', 'nhạc sến', 'nhạc xưa', 'nhạc quê', 'dân ca', 'quan họ',
  'cải lương', 'ca cổ', 'vọng cổ', 'tân cổ', 'chèo', 'đờn ca tài tử', 'nhạc tiền chiến',
];
// nhạc thiếu nhi: chữ trên tên bài / tên video / thẻ / mô tả video
const THIEU_NHI = [
  'thiếu nhi', 'nhạc thiếu nhi', 'bài hát thiếu nhi', 'ca nhạc thiếu nhi', 'nhạc thiếu nhi vui nhộn', 'nhạc mầm non', 'mầm non',
  'mẫu giáo', 'nhạc cho bé', 'cho bé', 'bé học', 'bé hát', 'bé yêu hát', 'nhạc trẻ em', 'bài hát trẻ em', 'nhạc thiếu nhi hay nhất',
  'kids', 'kid songs', 'kids songs', 'children songs', 'children song', 'nursery rhymes', 'nursery rhyme', 'baby songs', 'baby shark',
  'cocomelon', 'pinkfong',
];
// bài thiếu nhi quen thuộc (người xem hay order để phá): xét tên bài + tên video
const BAI_THIEU_NHI = [
  'cháu lên ba', 'cả nhà thương nhau', 'con cò bé bé', 'bống bống bang bang', 'chú ếch con', 'con heo đất', 'một con vịt',
  'rửa mặt như mèo', 'chú voi con ở bản đôn', 'ba ngọn nến lung linh', 'bắc kim thang', 'em yêu trường em', 'cháu yêu bà',
  'bà ơi bà', 'cô và mẹ', 'mẹ yêu không nào', 'bé bé bằng bông', 'tập tầm vông', 'đàn gà con', 'gà trống mèo con và cún con',
  'cháu vẽ ông mặt trời', 'hoa bé ngoan', 'em là mầm non của đảng', 'lớp chúng ta đoàn kết', 'chú bộ đội', 'em đi giữa biển vàng',
  'bàn tay mẹ', 'mẹ ơi tại sao', 'con chim non', 'chim chích bông', 'cái mũi', 'nu na nu nống', 'chú mèo lười', 'ếch ộp',
  'em đi mẫu giáo', 'cô giáo em', 'ngày đầu tiên đi học', 'bé khỏe bé ngoan', 'con gà trống', 'chú chim nhỏ dễ thương',
];
const CHAN_CO_DINH = [...NHAC_XUA, ...THIEU_NHI].join(', ');
const TEN_BAI_CHAN = BAI_THIEU_NHI.join(', ');

/** Mọi chữ trong danh sách xuất hiện trong text (cùng cách so như chuBiChan), bỏ chữ nằm trong chữ khác đã có. */
function moiChu(text, list) {
  const out = [];
  for (const raw of String(list || '').split(/[,\n;]+/)) {
    const w = raw.trim();
    if (w && chuBiChan(text, w)) out.push(w);
  }
  return out.filter((w) => !out.some((o) => o !== w && bo(o).includes(bo(w))));
}

// dấu hiệu nhạc trẻ trong thẻ / mô tả video
const NHAC_TRE = 'nhạc trẻ, vpop, v-pop, ballad, pop, r&b, rnb, indie, acoustic, lofi, nhạc buồn, tâm trạng, gen z';

/**
 * Thẻ + mô tả video có chữ dòng nhạc xưa / thiếu nhi không. Thẻ video hay bị nhét chữ cho dễ tìm (vd MV nhạc trẻ ghi thêm
 * "nhạc trữ tình"), nên chỉ chặn khi có từ 2 chữ khác nhau trở lên (vd "bolero" + "nhạc vàng") VÀ không có dấu hiệu nhạc trẻ.
 * (Tên bài / tên video có chữ đó thì vẫn chặn ngay, xét ở chỗ khác.) Trả về chữ bị chặn hoặc ''.
 */
function xuaTrongThe(text) {
  const thay = moiChu(text, CHAN_CO_DINH);
  if (thay.length < 2) return '';
  const tre = moiChu(String(text).replace(/trẻ em|tre em/gi, ' '), NHAC_TRE);
  return tre.length ? '' : thay.slice(0, 2).join(' + ');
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

module.exports = { cham, chuBiChan, moiChu, xuaTrongThe, CHAN_MAC_DINH, CHAN_CO_DINH, TEN_BAI_CHAN, laNhacViet, NHAC_MANH };
