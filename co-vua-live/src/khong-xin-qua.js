'use strict';
/*
 * KHÔNG XIN QUÀ (module riêng): bỏ mọi câu kêu gọi "tặng quà" khỏi lời game / MC đọc, chỉ còn kêu gọi tương tác
 * (bình luận, thả tim, chia sẻ, follow) - tránh TikTok coi là kêu gọi trả tiền đổi lợi thế.
 * Lời CẢM ƠN quà (giftThanks, giftBig...) giữ nguyên: cảm ơn người đã tặng thì không phải xin quà.
 * Áp dụng cả với câu bạn tự sửa trong mục "Lời thoại".
 */

const KEEP_KEYS = new Set(['giftThanks', 'giftBig', 'giftCombo', 'giftTop']);

function noGiftAsk(text) {
  if (!text || !/tặng quà|quà tặng|gửi quà|donate/i.test(text)) return text;
  if (/tặng quà cho (đối thủ|đối phương|bên|người kia)/i.test(text) && !/(tặng|gửi) quà(?! cho (đối thủ|đối phương|bên|người kia))/i.test(text)) return text;
  let t = String(text)
    // "..., thả tim hoặc tặng quà để ..." / "... và tặng quà" / ", tặng quà"
    // (giữ thành ngữ "tặng quà cho đối thủ" = đi hớ)
    .replace(/\s*,?\s*(?:hoặc|và|hay|với|rồi)?\s*(?:tặng|gửi)\s+quà(?!\s+cho\s+(?:đối thủ|đối phương|bên|người kia))(?:\s+thật nhiều)?/gi, '')
    .replace(/\s*,?\s*(?:hoặc|và|hay)?\s*(?:quà tặng|donate)\b/gi, '')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return t;
}

module.exports = { noGiftAsk, KEEP_KEYS };
