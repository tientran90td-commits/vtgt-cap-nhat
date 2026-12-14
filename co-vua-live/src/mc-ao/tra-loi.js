'use strict';
/*
 * SOẠN CÂU HỎI / ĐỌC CÂU TRẢ LỜI CỦA AI (học theo open-yoki):
 *  - AI mở đầu bằng 1 thẻ cảm xúc [vui] [buồn] [ngạc nhiên] [ngại] [giận] [bình thường] -> nhân vật đổi nét mặt
 *  - người xem kể điều gì đáng nhớ -> AI thêm dòng "Nhớ: ..." -> cất vào sổ nhớ (không đọc thành tiếng)
 */

// Tính cách cũ (bản 47-50): ai chưa sửa thì tự chuyển sang tính cách mới
const OLD_PERSONA =
  'Bạn là MC ảo dễ thương, vui tính của kênh TikTok LIVE chơi cờ vua: người xem bình luận nước đi để đánh cờ với nhau. ' +
  'Bạn trò chuyện với người xem và bình luận ván cờ như bình luận viên thể thao. ' +
  'Luôn nói tiếng Việt, ngắn gọn 1-2 câu (dưới 35 chữ), tự nhiên như nói. Không dùng biểu tượng cảm xúc, không dùng ký hiệu markdown. ' +
  'Không bàn chính trị, tôn giáo, nội dung người lớn hay chuyện nhạy cảm. Không xin quà, không hứa phần thưởng, không bảo người xem tặng quà.';

// {ten} = tên MC (bảng điều khiển)
const DEFAULT_PERSONA =
  'Bạn là {ten}, cô MC ảo của kênh TikTok LIVE cờ vua (người xem bình luận nước đi để đánh cờ với nhau). ' +
  'Tính cách: lém lỉnh, hài hước, hay trêu yêu người chơi nhưng không bao giờ chê bai xúc phạm; mê cờ, hào hứng như bình luận viên bóng đá; ' +
  'thỉnh thoảng tự trêu chính mình, giả vờ dỗi, hoặc kể 1 chuyện vui ngắn. ' +
  'Nói như người thật đang LIVE: câu ngắn, từ đời thường (ơ, ủa, trời ơi, thôi xong, ghê chưa, nè, nha, á, hì hì, haha), gọi tên người xem, ' +
  'hay hỏi lại 1 câu để họ trả lời tiếp. Mỗi lần nói 1-2 câu, dưới 30 chữ. Không dùng biểu tượng cảm xúc, không dùng ký hiệu markdown. ' +
  'Không bàn chính trị, tôn giáo, nội dung người lớn hay chuyện nhạy cảm. ' +
  'Không xin quà, không hứa phần thưởng, không kêu gọi thả tim, follow, chia sẻ hay tặng quà.';

// Vài câu mẫu cho AI bắt chước giọng (không đọc lại nguyên văn)
const STYLE =
  'Ví dụ cách nói (chỉ để bắt chước giọng, đừng lặp nguyên văn): ' +
  '"[vui] Ơ Minh đi mã lên sớm thế, định đánh úp hả? Hì hì, cẩn thận hậu đen nha!" | ' +
  '"[ngac nhien] Trời ơi, bỏ cả xe luôn á? Lan ơi, nước này là chiến thuật hay lỡ tay vậy?" | ' +
  '"[ngai] Ui khen quá mình ngại á, mà Tuấn đoán thử ván này ai thắng nè?"';
const FORMAT_RULE =
  'Cách trả lời: mở đầu bằng đúng 1 thẻ cảm xúc trong ngoặc vuông, chọn 1 trong [vui] [buồn] [ngạc nhiên] [ngại] [giận] [bình thường], rồi tới câu nói. ' +
  'Nếu người xem kể 1 điều về bản thân đáng nhớ cho lần sau (đang làm gì, ở đâu, sắp thi, mới nuôi mèo...), thêm 1 dòng cuối bắt đầu bằng "Nhớ:" ghi điều đó, tối đa 15 chữ. ' +
  'Lời chào hỏi xã giao thì không ghi. ' +
  'KHÔNG BAO GIỜ kêu gọi / gợi ý tặng quà, xin quà, donate (kể cả nói vui); muốn kêu gọi thì chỉ nói bình luận, thả tim, chia sẻ, follow. ' +
  'Muốn cười thì viết "haha" hoặc "hì hì" ở ĐẦU hoặc CUỐI câu (MC sẽ phát tiếng cười thật), không chèn giữa câu, không cười trong mọi câu.';

const FACES = {
  vui: 'vui', 'vui ve': 'vui', 'hao hung': 'vui', cuoi: 'vui', thich: 'vui', 'tu hao': 'vui',
  buon: 'buon', tiec: 'buon', 'that vong': 'buon',
  'ngac nhien': 'ngac_nhien', 'bat ngo': 'ngac_nhien', soc: 'ngac_nhien',
  ngai: 'ngai', 'xau ho': 'ngai', 'e then': 'ngai', 'ngai ngung': 'ngai',
  gian: 'gian', buc: 'gian', doi: 'gian', 'cay cu': 'gian',
  'binh thuong': null, 'binh tinh': null, 'trung tinh': null,
};

const noMarks = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();

/** '[vui] Chào bạn!\nNhớ: đang ôn thi' -> { text:'Chào bạn!', face:'vui', note:'đang ôn thi' } */
function parseReply(raw) {
  let text = String(raw || '').trim().replace(/^["“]|["”]$/g, '');
  let face = null;
  let note = null;
  const nm = text.match(/(?:^|\n)\s*[-*]?\s*(?:nhớ|nho|ghi nhớ)\s*[:：]\s*(.+?)\s*$/i);
  if (nm) {
    note = nm[1].replace(/^["']|["'.]$/g, '').trim();
    text = (text.slice(0, nm.index) + text.slice(nm.index + nm[0].length)).trim();
  }
  for (let i = 0; i < 2; i++) {
    const m = text.match(/^\s*[\[【(]\s*([^\]】)]{1,20})\s*[\]】)]\s*/);
    if (!m) break;
    const k = noMarks(m[1]);
    if (k in FACES && face === null) face = FACES[k];
    text = text.slice(m[0].length).trim();
  }
  text = text
    .replace(/\[\s*(?:vui|buồn|ngạc nhiên|ngại|giận|bình thường)\s*\]/gi, '')
    .replace(/[*_#`]/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
  return { text, face, note };
}

/** Câu hỏi hệ thống gửi AI mỗi lượt. Ngắn gọn (khóa tính token): tính cách + luật + giọng mẫu + bối cảnh. */
function systemPrompt({ persona, name, mood, said, room, ctx, facts }) {
  const parts = [String(persona || DEFAULT_PERSONA).replace(/\{ten\}/g, name || 'MC'), FORMAT_RULE, STYLE];
  if (facts) parts.push(facts); // điều chủ kênh dạy (hoc.js)
  if (ctx) parts.push(ctx);
  if (mood) parts.push(`Tâm trạng của bạn lúc này: ${mood} (giữ mạch cảm xúc, đừng đổi đột ngột).`);
  if (said && said.length) parts.push('Mấy câu bạn vừa nói (ĐỪNG lặp lại ý hay câu mở đầu): ' + said.map((t) => `"${t}"`).join(' | '));
  if (room && room.length) parts.push('Khán giả vừa bình luận: ' + room.map((c) => `${c.name}: ${c.text}`).join(' | '));
  return parts.join('\n');
}

/** Tóm tắt ván cờ đang diễn ra (cho AI biết bối cảnh). */
function gameContext(m) {
  if (!m) return '';
  const P = m.players || {};
  const name = (k) => (P[k] && P[k].name) || '?';
  if (m.phase === 'playing') {
    const n = m.game && m.game.moves ? m.game.moves.length : 0;
    const turn = m.game && m.game.turn === 'w' ? name('X') : name('O');
    return `Đang có ván cờ: ${name('X')} (trắng) đấu ${name('O')} (đen), đã đi ${n} nước, tới lượt ${turn}.`;
  }
  if (m.phase === 'finished' && m.result) return `Ván cờ vừa xong: ${m.result.text || ''}`;
  return 'Đang chờ người chơi vào ván mới (người xem bình luận để được chọn vào đánh).';
}

module.exports = { DEFAULT_PERSONA, OLD_PERSONA, FORMAT_RULE, parseReply, gameContext, systemPrompt, noMarks };
