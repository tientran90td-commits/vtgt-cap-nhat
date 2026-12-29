/*
 * Ô LỜI BÀI HÁT góc dưới bên phải màn hình LIVE, chỗ nhân vật MC (module riêng). Chỉ hiện khi đang phát bài order.
 * Bật ô này thì dòng chữ "CỜ VUA LIVE" trên cùng được ẩn đi.
 *  - Hiện cả bài lời thành danh sách, hát tới câu nào câu đó SÁNG lên, danh sách LƯỚT LÊN để câu đang hát luôn ở giữa.
 *  - Lời có mốc thời gian (tự tìm): chạy đúng theo giây từ lúc mở bài.
 *  - Lời không có mốc (bạn tự dán / kho lời không có giây): mỗi câu sáng vài giây rồi sang câu sau.
 * Máy chủ: src/order-nhac (lời lưu ở data/loi-bai-hat.json).
 */
let box = null;
let songKey = '';
let lines = []; // [[ms | null, câu]]
let startAt = 0; // lời không có mốc: tính từ lúc này
let cur = -2;
let lastState = null;
let offset = 0; // giờ máy chủ - giờ máy này

function ensureBox() {
  if (box) return box;
  const wrap = document.getElementById('sceneWrap');
  if (!wrap) return null;
  box = document.createElement('div');
  box.id = 'lyricBox';
  box.innerHTML = '<div class="ly-head"><span class="ly-eq"><i></i><i></i><i></i></span><b class="ly-song"></b></div><div class="ly-view"><div class="ly-track"></div></div><div class="ly-next"></div>';
  wrap.appendChild(box);
  return box;
}

function buildTrack(b, p) {
  const track = b.querySelector('.ly-track');
  if (p.synced && p.synced.length) lines = p.synced.map(([t, x]) => [t, x || '♪ ♫ ♪']);
  else if (p.lyrics) lines = p.lyrics.split('\n').map((x) => [null, x]);
  else lines = [];
  track.replaceChildren(
    ...(lines.length ? lines : [[null, p.finding ? '🔎 Đang tìm lời bài hát…' : '♪ ♫ ♪']]).map(([, x]) => {
      const d = document.createElement('div');
      d.className = 'ly-line';
      d.textContent = x;
      return d;
    })
  );
  b.classList.toggle('nolyric', !lines.length);
  b.classList.toggle('plain', !!lines.length && lines[0][0] == null); // lời không có mốc giây: không tô sáng câu (tránh lệch tiếng hát)
  track.style.transition = 'none';
  track.style.transform = 'translateY(0)';
  cur = -2;
}

/** Câu đang hát (−1 = chưa tới câu đầu). */
function currentIndex(p, n) {
  if (!lines.length) return 0;
  if (lines[0][0] != null) {
    if (!p.syncStart) return -1;
    const t = Date.now() + offset - p.syncStart;
    let i = -1;
    for (let k = 0; k < lines.length && lines[k][0] <= t; k++) i = k;
    return i;
  }
  // lời không có mốc giây nhưng biết độ dài bài + giây đang phát: chia đều lời theo bài (bỏ 8% đầu/cuối là nhạc dạo)
  const sec = p.video && p.video.sec;
  if (sec && p.syncStart) {
    const t = (Date.now() + offset - p.syncStart) / 1000;
    const f = (t - sec * 0.08) / (sec * 0.84);
    if (f < 0) return -1;
    return Math.min(lines.length - 1, Math.floor(f * lines.length));
  }
  const step = Math.max(2, Number(n.lyricSec) || 4) * 1000;
  return Math.floor((performance.now() - startAt) / step) % lines.length;
}

function moveTo(b, idx) {
  const view = b.querySelector('.ly-view');
  const track = b.querySelector('.ly-track');
  const all = track.children;
  for (let k = 0; k < all.length; k++) {
    all[k].classList.toggle('on', k === idx);
    all[k].classList.toggle('done', k < idx);
  }
  // câu đang hát nằm giữa khung (chưa tới câu đầu thì câu đầu nằm giữa)
  const el = all[Math.max(0, idx)];
  if (!el) return;
  const y = el.offsetTop + el.offsetHeight / 2 - view.clientHeight / 2;
  track.style.transition = '';
  track.style.transform = `translateY(${(-Math.max(0, y)).toFixed(1)}px)`;
}

export function renderLyrics(s) {
  const n = s && s.nhac;
  const b = ensureBox();
  if (!b) return;
  const on = !!(n && n.on && n.lyricOn);
  document.getElementById('top').classList.toggle('lyricMode', on);
  const showBox = on && !!n.playing;
  b.classList.toggle('show', showBox);
  document.body.classList.toggle('lyric-on', showBox); // đẩy bong bóng lời MC lên trên ô lời
  if (!showBox) {
    songKey = '';
    return;
  }
  if (s !== lastState) {
    lastState = s;
    if (s.serverNow) offset = s.serverNow - Date.now();
  }
  const p = n.playing;
  const key = [p.id, p.lyricAt, p.lyrics.length, p.synced ? p.synced.length : 0, p.finding ? 1 : 0, p.khop ? 1 : 0].join('|'); // lời vừa được khớp theo tiếng hát -> dựng lại
  if (key !== songKey) {
    songKey = key;
    b.querySelector('.ly-song').textContent = p.song + ' · ' + p.name;
    buildTrack(b, p);
    startAt = performance.now();
  }
  // bài tiếp theo (thay cho bảng Order nhạc cho gọn)
  const q = n.queue || [];
  const nx = q.length ? `⏭ Tiếp: ${q[0].song} · ${q[0].name}${q.length > 1 ? ` (+${q.length - 1})` : ''}` : '🎵 Gõ ms: tên bài + ca sĩ để order';
  const nxEl = b.querySelector('.ly-next');
  if (nxEl.textContent !== nx) nxEl.textContent = nx;
  const idx = currentIndex(p, n);
  if (idx !== cur) {
    cur = idx;
    moveTo(b, idx);
  }
}
