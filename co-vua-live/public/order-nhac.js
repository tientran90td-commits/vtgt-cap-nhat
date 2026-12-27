/*
 * BẢNG "HÀNG ĐỢI NHẠC" trên màn hình LIVE (module riêng; máy chủ: src/order-nhac).
 * Nằm ĐÚNG CHỖ bảng "Cảm ơn ủng hộ" (bảng đó được ẩn đi): bài đang phát + 5 bài chờ, cách order.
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
  head.append(el('b', '', '🎵 HÀNG ĐỢI NHẠC'), el('span', 'nh-how'));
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
  const show = !!(n && n.on && n.showLive);
  b.classList.toggle('hidden', !show);
  document.body.classList.toggle('nhac-q', show); // ẩn bảng "Cảm ơn ủng hộ"
  if (!show) return;
  // đứng đúng chỗ bảng "Cảm ơn ủng hộ" (MC ảo có thể dời bảng đó sang cột khác)
  const gt = document.getElementById('giftTop');
  if (gt && gt.parentNode && b.nextSibling !== gt) gt.parentNode.insertBefore(b, gt);
  const key = JSON.stringify([n.playing && n.playing.id, n.queue.map((q) => q.id)]);
  if (key === lastKey) return;
  lastKey = key;
  const now = b.querySelector('.nh-now');
  now.replaceChildren();
  if (n.playing) {
    now.classList.remove('empty');
    now.append(el('span', 'nh-eq', ''), el('div', 'nh-song', n.playing.song), el('div', 'nh-by', n.playing.name));
    now.firstChild.innerHTML = '<i></i><i></i><i></i>';
  } else {
    now.classList.add('empty');
    now.append(el('div', 'nh-by', 'Chưa có bài, order ngay nhé!'));
  }
  const list = b.querySelector('.nh-list');
  const items = n.queue.slice(0, 5).map((q, i) => {
    const li = el('li');
    li.append(el('span', 'nh-i', String(i + 1)), el('div', 'nh-q'));
    li.lastChild.append(el('span', 'nh-qs', q.song), el('span', 'nh-qn', ' · ' + q.name));
    return li;
  });
  // luôn đủ 5 ô (ô trống mờ) cho bảng không nhảy kích thước
  for (let i = items.length; i < 5; i++) {
    const li = el('li', 'nh-free');
    li.append(el('span', 'nh-i', String(i + 1)), el('div', 'nh-q', '—'));
    items.push(li);
  }
  list.replaceChildren(...items);
  if (n.queue.length > 5) list.append(el('li', 'nh-more', `+${n.queue.length - 5} bài nữa`));
}

// ---------- MC / giọng đọc đang nói -> báo trang phát nhạc vặn nhỏ nhạc (không tắt nhạc) ----------
let duckOn = false;
let duckSent = 0;
/** Gọi mỗi khung hình từ live.js. speaking: đang có giọng nói; muted: màn LIVE này không phải màn phát tiếng. */
export function nhacDuck(s, speaking, muted, send) {
  const n = s && s.nhac;
  if (muted || !n || !n.on || !n.playing) return;
  const now = Date.now();
  const want = !!speaking;
  if (want !== duckOn || (want && now - duckSent > 5000)) {
    duckOn = want;
    duckSent = now;
    send({ type: 'cmd', cmd: 'nhac', act: 'duck', on: want });
  }
}
