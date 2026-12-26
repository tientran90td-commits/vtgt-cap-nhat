/*
 * ĐỒNG HỒ TỔNG CỦA VÁN: hiện ngay giữa 2 thẻ người chơi (chỗ chữ VS), cho biết ván đã đánh bao lâu.
 * Bắt đầu chạy lúc ván bắt đầu, dừng lại khi ván kết thúc. Thời gian lấy từ máy chủ (gameStartedAt / gameEndedAt).
 */
const $ = (id) => document.getElementById(id);

function fmt(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function renderGameClock(s, eff, now) {
  const vs = $('vs');
  const el = $('gameClock');
  if (!vs || !el) return;
  const show = !!(s && s.gameStartedAt && (eff === 'playing' || eff === 'finished'));
  vs.classList.toggle('clock', show);
  el.classList.toggle('hidden', !show);
  if (!show) return;
  const end = s.gameEndedAt && eff === 'finished' ? s.gameEndedAt : now;
  const txt = fmt(end - s.gameStartedAt);
  if (el.textContent !== txt) el.textContent = txt;
  vs.classList.toggle('done', eff === 'finished');
}
