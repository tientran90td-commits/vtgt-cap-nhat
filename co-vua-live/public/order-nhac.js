/*
 * BẢNG "ORDER NHẠC" trên màn hình LIVE (module riêng; máy chủ: src/order-nhac).
 * Nằm ở cột phải, dưới Bảng cảnh giới: hướng dẫn cách order, bài đang phát, vài bài chờ.
 */
let box = null;
let lastKey = '';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function ensureBox() {
  if (box) return box;
  const col = document.getElementById('rightCol');
  if (!col) return null;
  box = el('section', 'hidden');
  box.id = 'nhacBox';
  const head = el('div', 'nh-head');
  head.append(el('b', '', '🎵 ORDER NHẠC'), el('span', 'nh-how'));
  head.lastChild.innerHTML = 'Bình luận <i>ms: tên bài + ca sĩ</i>';
  box.append(head, el('div', 'nh-now'), el('ol', 'nh-list'));
  const rank = document.getElementById('rankBoard');
  if (rank && rank.nextSibling) col.insertBefore(box, rank.nextSibling);
  else col.appendChild(box);
  return box;
}

/** Đang phát bài order (để tắt nhạc nền game). */
export function nhacPlaying(s) {
  const n = s && s.nhac;
  return !!(n && n.on && n.playing && n.hushBgm);
}

export function renderNhac(s) {
  const n = s && s.nhac;
  const b = ensureBox();
  if (!b) return;
  const show = !!(n && n.on && n.showLive && !n.lyricOn); // đang dùng ô lời (góc dưới phải) thì ô lời hiện luôn bài tiếp theo, bỏ bảng này cho gọn
  b.classList.toggle('hidden', !show);
  if (!show) return;
  const key = JSON.stringify([n.playing && n.playing.id, n.queue.map((q) => q.id)]);
  if (key === lastKey) return;
  lastKey = key;
  const now = b.querySelector('.nh-now');
  now.replaceChildren();
  if (n.playing) {
    now.classList.remove('empty');
    now.append(el('span', 'nh-eq', ''), el('div', 'nh-song', n.playing.song), el('div', 'nh-by', 'theo yêu cầu của ' + n.playing.name));
    now.firstChild.innerHTML = '<i></i><i></i><i></i>';
  } else {
    now.classList.add('empty');
    now.append(el('div', 'nh-by', 'Chưa có bài nào, order ngay nhé!'));
  }
  const list = b.querySelector('.nh-list');
  list.replaceChildren(
    ...n.queue.slice(0, 3).map((q, i) => {
      const li = el('li');
      li.append(el('span', 'nh-i', String(i + 1)), el('div', 'nh-q'));
      li.lastChild.append(el('div', 'nh-qs', q.song), el('div', 'nh-qn', q.name));
      return li;
    })
  );
  if (n.queue.length > 3) list.append(el('li', 'nh-more', `+${n.queue.length - 3} bài nữa`));
}
