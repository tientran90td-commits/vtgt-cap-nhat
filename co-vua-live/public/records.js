/*
 * CHUỖI THẮNG + KỶ LỤC + ĐIỂM ELO (máy chủ: stats.record / updateElo, đưa qua state.records; tắt ở bảng điều khiển "showRecords").
 * Hết ván: thẻ người chơi hiện thêm Elo được cộng / bị trừ (state.result.elo).
 * Hiện ở thẻ 2 người chơi (dòng nhỏ dưới tên) và ở từng người trong bảng cảnh giới.
 */
const fire = (n) => (n >= 3 ? '🔥' : n >= 1 ? '⚡' : '·');

/** Dòng cho thẻ người chơi. */
export function cardRecordText(s, person) {
  if (!s.records || !person) return '';
  const r = s.records[person.id];
  const ch = s.phase === 'finished' && s.result && s.result.elo && s.result.elo[person.id];
  if (ch) {
    const d = ch[1] - ch[0];
    const rr = r || { streak: 0, best: 0 };
    return `${fire(rr.streak)} Chuỗi ${rr.streak} · Elo ${ch[1]} (${d >= 0 ? '+' + d : d})`;
  }
  if (!r || !r.g) return `Ván đầu tiên · Elo ${r ? r.elo : 1200}`;
  return `${fire(r.streak)} Chuỗi ${r.streak} · Kỷ lục ${r.best} · Elo ${r.elo}`;
}

/** Dòng ngắn cho bảng cảnh giới. */
export function boardRecordText(r) {
  if (!r || !r.g) return '';
  return `${fire(r.streak)} Chuỗi ${r.streak} · KL ${r.best} · Elo ${r.elo}`;
}

/** Cập nhật dòng thành tích trong 1 thẻ người chơi. */
export function setCardRecord(card, s, person) {
  const el = card.querySelector('.rec');
  if (!el) return;
  const t = cardRecordText(s, person);
  if (el.textContent !== t) el.textContent = t;
  el.classList.toggle('hidden', !t);
}

/** Dòng "🛡 Chính xác ..%" dưới tên người đang chơi (chống gian lận, state.fairLive; không có điểm nghi ngờ). */
export function setCardFair(card, s, person, mark) {
  const el = card.querySelector('.fp');
  if (!el) return;
  const f = s.fairLive;
  const p = f && person && f[mark] && f[mark].id === person.id ? f[mark] : null;
  const show = !!f && !!person && (s.phase === 'playing' || s.phase === 'finished');
  let t = '';
  if (show) t = p && p.acc != null ? `🛡 Chính xác ${p.acc}% · ${p.n} nước` : '🛡 Máy đang giám sát ván này';
  if (el.textContent !== t) el.textContent = t;
  el.classList.toggle('hidden', !t);
}
