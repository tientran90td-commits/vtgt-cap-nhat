/*
 * 2 BẢNG QUÀ dưới bảng cảnh giới (cột phải, tránh vùng bình luận TikTok bên trái):
 *  - 🎁 TOP TẶNG QUÀ: nhớ mãi (máy chủ lưu data/top-qua.json)
 *  - 💝 QUÀ VÁN NÀY: ai tặng quà trong ván đang đánh; điểm quà đó được cộng vào lượt chọn người sau trận
 * Dữ liệu: state.gifts = { top: [...], round: [...], roundOn } (src/gift-board.js).
 */
let lastKey = '';

function row(e, i, avatarSrc, cls) {
  const li = document.createElement('li');
  if (cls) li.className = cls;
  const no = document.createElement('b');
  no.className = 'gb-no';
  no.textContent = i < 3 ? ['🥇', '🥈', '🥉'][i] : String(i + 1);
  const av = document.createElement('div');
  av.className = 'gb-av';
  const sp = document.createElement('span');
  sp.textContent = [...String(e.name || '?').trim()][0] || '?';
  av.appendChild(sp);
  if (e.avatar) {
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = avatarSrc(e.avatar);
    img.onerror = () => img.remove();
    av.appendChild(img);
  }
  const nm = document.createElement('span');
  nm.className = 'gb-name';
  nm.textContent = e.name;
  const d = document.createElement('span');
  d.className = 'gb-d';
  d.textContent = '💎' + (e.diamonds >= 10000 ? (e.diamonds / 1000).toFixed(e.diamonds >= 100000 ? 0 : 1) + 'k' : e.diamonds);
  li.append(no, av, nm, d);
  return li;
}

function fill(ol, list, avatarSrc, empty, fresh) {
  ol.replaceChildren();
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'gb-hint';
    li.textContent = empty;
    ol.appendChild(li);
    return;
  }
  list.forEach((e, i) => ol.appendChild(row(e, i, avatarSrc, fresh && fresh.has(e.id) ? 'gb-new' : '')));
}

let lastRound = new Map();
export function renderGiftBoards(s, avatarSrc) {
  const g = s.gifts;
  const top = document.getElementById('giftTop');
  const round = document.getElementById('giftRound');
  if (!top || !round) return;
  top.classList.toggle('hidden', !g);
  document.body.classList.toggle('gb-on', !!g);
  round.classList.toggle('hidden', !g || (!g.roundOn && !(g.round || []).length));
  if (!g) return;
  const key = JSON.stringify([g.top, g.round, g.roundOn]);
  if (key === lastKey) return;
  lastKey = key;
  // người vừa tặng thêm trong ván: nháy sáng dòng của họ
  const fresh = new Set();
  for (const e of g.round || []) if ((lastRound.get(e.id) || 0) < e.diamonds) fresh.add(e.id);
  lastRound = new Map((g.round || []).map((e) => [e.id, e.diamonds]));
  fill(document.getElementById('giftTopList'), g.top || [], avatarSrc, 'Chưa có ai tặng quà', null);
  fill(document.getElementById('giftRoundList'), g.round || [], avatarSrc, 'Tặng quà trong ván để được cộng điểm lên bàn ván sau', fresh);
}
