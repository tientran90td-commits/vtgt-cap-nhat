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

/** Hàng NHÃN MÀU dưới tên người chơi (dễ nhìn trên điện thoại): [🔥 chuỗi] [Elo] — nhãn 🛡 do setCardFair thêm. */
function chip(text, cls) {
  const c = document.createElement('span');
  c.className = 'tag ' + cls;
  c.textContent = text;
  return c;
}
export function setCardRecord(card, s, person) {
  const el = card.querySelector('.rec');
  if (!el) return;
  let chips = [];
  if (s.records && person) {
    const r = s.records[person.id];
    const ch = s.phase === 'finished' && s.result && s.result.elo && s.result.elo[person.id];
    if (!r || !r.g) chips.push(['Ván đầu tiên', 't-new']);
    else if (r.streak >= 1) chips.push([`${fire(r.streak)} Chuỗi thắng ${r.streak}`, r.streak >= 3 ? 't-fire' : 't-streak']);
  }
  const key = JSON.stringify(chips);
  if (el.dataset.k !== key) {
    el.dataset.k = key;
    el.replaceChildren(...chips.map(([t, c]) => chip(t, c)));
  }
  el.classList.toggle('hidden', !chips.length);
}

/** Dòng "🛡 Chính xác ..%" dưới tên người đang chơi (chống gian lận, state.fairLive; không có điểm nghi ngờ). */
export function setCardFair(card, s, person, mark) {
  const el = card.querySelector('.fp');
  if (!el) return;
  const f = s.fairLive;
  const p = f && person && f[mark] && f[mark].id === person.id ? f[mark] : null;
  const show = !!f && !!person && (s.phase === 'playing' || s.phase === 'finished');
  let t = '';
  if (show) t = p && p.acc != null ? `🛡 Độ chính xác ${p.acc}%` : '🛡 Máy đang chấm nước đi';
  if (el.textContent !== t) el.textContent = t;
  el.className = 'tag t-fp fp' + (t ? '' : ' hidden');
  el.title = p && p.acc != null ? `Độ chính xác ${p.acc}% sau ${p.n} nước máy đã chấm` : '';
}

/* ---------- KIỂU CHESS.COM ---------- */

/** Elo trong ngoặc ngay sau tên: "(1300)"; hết ván: "(1300 +100)" xanh / đỏ. */
export function setCardElo(card, s, person) {
  const el = card.querySelector('.elo');
  if (!el) return;
  let t = '';
  let cls = 'elo';
  if (s.records && person) {
    const r = s.records[person.id];
    const ch = s.phase === 'finished' && s.result && s.result.elo && s.result.elo[person.id];
    if (ch) {
      const d = ch[1] - ch[0];
      t = `(${ch[1]} ${d >= 0 ? '+' + d : d})`;
      cls += d >= 0 ? ' up' : ' down';
    } else t = `(${r ? r.elo : 1200})`;
  }
  if (el.textContent !== t) el.textContent = t;
  el.className = cls + (t ? '' : ' hidden');
  el.title = t ? 'Điểm Elo' : '';
}

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const ICON = { w: { p: '♙', n: '♘', b: '♗', r: '♖', q: '♕' }, b: { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' } };
/** Quân đã ăn được + chênh lệch quân (như Chess.com): bên trắng hiện quân đen đã ăn, kèm "+3" nếu đang hơn quân. */
export function capturedLine(s, mark) {
  const caps = { X: [], O: [] };
  const val = { X: 0, O: 0 };
  for (const m of s.moves || []) {
    if (m.cap && VAL[m.cap]) {
      caps[m.m].push(m.cap);
      val[m.m] += VAL[m.cap];
    }
    if (m.promo && VAL[m.promo]) val[m.m] += VAL[m.promo] - 1; // phong cấp: lời thêm quân
  }
  const list = caps[mark].sort((a, b) => VAL[a] - VAL[b]);
  const diff = val[mark] - val[mark === 'X' ? 'O' : 'X'];
  if (!list.length && diff <= 0) return '';
  const col = mark === 'X' ? 'b' : 'w'; // quân bị ăn là của bên kia
  return list.map((p) => ICON[col][p]).join('') + (diff > 0 ? `  +${diff}` : '');
}
