/*
 * Ô LỜI BÀI HÁT góc dưới bên phải màn hình LIVE, chỗ nhân vật MC (module riêng). Chỉ hiện khi đang phát bài order.
 * Bật ô này thì dòng chữ "CỜ VUA LIVE" trên cùng được ẩn đi.
 *  - Dòng trên: bài đang phát + người order.
 *  - Bên dưới: lời bài hát chủ phòng dán vào bảng điều khiển, tự chạy 2 dòng một, đổi sau mỗi vài giây.
 *  - Chưa có bài: nhắc cách order "ms: tên bài + ca sĩ".
 * Máy chủ: src/order-nhac (lời lưu ở data/loi-bai-hat.json).
 */
let box = null;
let songKey = '';
let lines = [];
let startAt = 0;
let shownIdx = -1;
let lastState = null;
let offset = 0; // giờ máy chủ - giờ máy này

function ensureBox() {
  if (box) return box;
  const wrap = document.getElementById('sceneWrap');
  if (!wrap) return null;
  box = document.createElement('div');
  box.id = 'lyricBox';
  box.innerHTML = '<div class="ly-head"><span class="ly-eq"><i></i><i></i><i></i></span><b class="ly-song"></b><span class="ly-by"></span></div><div class="ly-body"><div class="ly-l1"></div><div class="ly-l2"></div></div>';
  wrap.appendChild(box);
  return box;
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
  if (!showBox) return;
  if (s !== lastState) {
    lastState = s;
    if (s.serverNow) offset = s.serverNow - Date.now();
  }
  const p = n.playing;
  const key = p ? p.id + '|' + p.lyricAt + '|' + p.lyrics.length + '|' + (p.synced ? p.synced.length : 0) : 'none';
  if (key !== songKey) {
    songKey = key;
    lines = p && p.lyrics ? p.lyrics.split('\n') : [];
    startAt = performance.now();
    shownIdx = -1;
    b.classList.toggle('idle', !p);
    b.classList.toggle('sync', !!(p && p.synced));
    b.classList.toggle('nolyric', !!p && !lines.length && !p.synced);
    b.querySelector('.ly-song').textContent = p ? p.song : '🎵 ORDER NHẠC';
    b.querySelector('.ly-by').textContent = p ? 'theo yêu cầu của ' + p.name : '';
  }
  const l1 = b.querySelector('.ly-l1');
  const l2 = b.querySelector('.ly-l2');
  if (!p) {
    if (shownIdx !== -2) {
      shownIdx = -2;
      l1.innerHTML = 'Bình luận <i>ms: tên bài + ca sĩ</i> để order nhạc';
      l2.textContent = '';
    }
    return;
  }
  if (p.synced && p.synced.length) return syncedLine(b, p, l1, l2);
  if (!lines.length) {
    const t = p.finding ? '🔎 Đang tìm lời bài hát…' : '♪ ♫ ♪';
    if (shownIdx !== t) {
      shownIdx = t;
      l1.textContent = t;
      l2.textContent = '';
    }
    return;
  }
  const step = Math.max(2, Number(n.lyricSec) || 4) * 1000;
  const pairs = Math.ceil(lines.length / 2);
  const idx = Math.floor((performance.now() - startAt) / step) % pairs;
  if (idx === shownIdx) return;
  shownIdx = idx;
  const body = b.querySelector('.ly-body');
  body.classList.remove('swap');
  void body.offsetWidth; // chạy lại hiệu ứng chuyển dòng
  body.classList.add('swap');
  l1.textContent = lines[idx * 2] || '';
  l2.textContent = lines[idx * 2 + 1] || '';
}

/** Lời có mốc thời gian: hiện câu đang hát + câu kế tiếp, chạy theo giây từ lúc mở bài. */
function syncedLine(b, p, l1, l2) {
  const L = p.synced;
  if (!p.syncStart) {
    if (shownIdx !== 'wait') {
      shownIdx = 'wait';
      l1.textContent = '⏳ Đang mở bài…';
      l2.textContent = '';
    }
    return;
  }
  const t = Date.now() + offset - p.syncStart;
  let i = -1;
  for (let k = 0; k < L.length; k++) {
    if (L[k][0] <= t) i = k;
    else break;
  }
  const mark = i + '|' + p.syncStart;
  if (mark === shownIdx) return;
  shownIdx = mark;
  const body = b.querySelector('.ly-body');
  body.classList.remove('swap');
  void body.offsetWidth;
  body.classList.add('swap');
  // câu trống trong lời (đoạn nhạc dạo) -> hiện nốt nhạc
  const cur = i < 0 ? '♪ ♫ ♪' : L[i][1] || '♪ ♫ ♪';
  let nx = '';
  for (let k = i + 1; k < L.length && !nx; k++) nx = L[k][1];
  l1.textContent = cur;
  l2.textContent = nx;
}
