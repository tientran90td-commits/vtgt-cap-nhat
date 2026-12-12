/*
 * CHUỖI THẮNG + TỶ LỆ THẮNG (máy chủ: stats.record, đưa qua state.records; tắt ở bảng điều khiển "showRecords").
 * Hiện ở thẻ 2 người chơi (dòng nhỏ dưới tên) và ở từng người trong bảng cảnh giới.
 */
const fire = (n) => (n >= 3 ? '🔥' : n >= 1 ? '⚡' : '·');

/** Dòng cho thẻ người chơi. */
export function cardRecordText(s, person) {
  if (!s.records || !person) return '';
  const r = s.records[person.id];
  if (!r || !r.g) return 'Ván đầu tiên';
  return `${fire(r.streak)} Chuỗi ${r.streak} · Kỷ lục ${r.best} · Thắng ${r.rate}% (${r.w}/${r.g})`;
}

/** Dòng ngắn cho bảng cảnh giới. */
export function boardRecordText(r) {
  if (!r || !r.g) return '';
  return `${fire(r.streak)} Chuỗi ${r.streak} · KL ${r.best} · ${r.rate}% thắng`;
}

/** Cập nhật dòng thành tích trong 1 thẻ người chơi. */
export function setCardRecord(card, s, person) {
  const el = card.querySelector('.rec');
  if (!el) return;
  const t = cardRecordText(s, person);
  if (el.textContent !== t) el.textContent = t;
  el.classList.toggle('hidden', !t);
}
