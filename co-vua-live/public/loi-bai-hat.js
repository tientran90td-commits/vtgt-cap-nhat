/*
 * Ô LỜI BÀI HÁT trên cùng màn hình LIVE (module riêng, thay chỗ chữ "CỜ VUA LIVE").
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

function ensureBox() {
  if (box) return box;
  const top = document.getElementById('top');
  if (!top) return null;
  box = document.createElement('div');
  box.id = 'lyricBox';
  box.innerHTML = '<div class="ly-head"><span class="ly-eq"><i></i><i></i><i></i></span><b class="ly-song"></b><span class="ly-by"></span></div><div class="ly-body"><div class="ly-l1"></div><div class="ly-l2"></div></div>';
  top.insertBefore(box, top.firstChild);
  return box;
}

export function renderLyrics(s) {
  const n = s && s.nhac;
  const b = ensureBox();
  if (!b) return;
  const on = !!(n && n.on && n.lyricOn);
  document.getElementById('top').classList.toggle('lyricMode', on);
  if (!on) return;
  const p = n.playing;
  const key = p ? p.id + '|' + p.lyricAt + '|' + p.lyrics.length : 'none';
  if (key !== songKey) {
    songKey = key;
    lines = p && p.lyrics ? p.lyrics.split('\n') : [];
    startAt = performance.now();
    shownIdx = -1;
    b.classList.toggle('idle', !p);
    b.classList.toggle('nolyric', !!p && !lines.length);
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
  if (!lines.length) {
    if (shownIdx !== -3) {
      shownIdx = -3;
      l1.textContent = '♪ ♫ ♪';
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
